from __future__ import annotations

import os
import re
import tempfile
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, File, Form, HTTPException, Response, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from backend import db
from backend.auth import (
    create_session_token,
    get_current_admin_optional,
    hash_password,
    require_admin,
    verify_password,
)
from backend.config import (
    FRONTEND_DIST_DIR,
    MAX_UPLOAD_BYTES,
    SESSION_COOKIE_NAME,
    SESSION_TTL_SECONDS,
    UPLOADS_DIR,
    ensure_storage_dirs,
)
from backend.engine.ai_reviewer import run_ai_review, test_ai_connection
from backend.engine.checker import assemble_check_response, run_deterministic_checks
from backend.engine.report_pdf import generate_compliance_pdf
from backend.engine.rule_extractor import build_sample_summary, extract_rules_from_document
from backend.engine.whatsapp_summary import build_whatsapp_summary
from backend.models import (
    AISettingsPublic,
    AISettingsUpdate,
    AdminLoginRequest,
    AdminPasswordUpdate,
    CheckResponse,
    RuleSet,
    TemplateDetail,
    TemplateSummary,
    TemplateUpdateRequest,
)
from backend.parser import parse_proposal_file
from backend.seed import seed_initial_data


@asynccontextmanager
async def lifespan(_app: FastAPI):
    seed_initial_data()
    yield


app = FastAPI(
    title="HLP Proposal Checker · CCC IIUM",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _safe_filename(name: str) -> str:
    base = os.path.basename(name or "proposal.docx")
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", base).strip("_")
    return cleaned or "proposal.docx"


def _validate_extension(filename: str) -> str:
    low = (filename or "").lower()
    if low.endswith(".docx"):
        return "docx"
    if low.endswith(".pdf"):
        return "pdf"
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Unsupported file format. Only .docx and .pdf files are supported.",
    )


async def _read_upload_checked(upload: UploadFile) -> tuple[bytes, str]:
    filename = upload.filename or "proposal.docx"
    ext = _validate_extension(filename)
    content = await upload.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds maximum size limit ({MAX_UPLOAD_BYTES // (1024 * 1024)} MB).",
        )
    return content, ext


def _to_template_summary(row: dict) -> TemplateSummary:
    return TemplateSummary(
        id=row["id"],
        name=row["name"],
        category=row["category"],
        description=row["description"],
        filename=row["filename"],
        file_type=row["file_type"],
        is_default=row["is_default"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        sample_summary=row["sample_summary"],
    )


def _to_template_detail(row: dict) -> TemplateDetail:
    return TemplateDetail(
        id=row["id"],
        name=row["name"],
        category=row["category"],
        description=row["description"],
        filename=row["filename"],
        file_type=row["file_type"],
        is_default=row["is_default"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        sample_summary=row["sample_summary"],
        rules=RuleSet.model_validate(row["rules"]),
    )


# =============================================================================
# PUBLIC ROUTES (Program Managers & Secretaries)
# =============================================================================


@app.get("/api/health")
def health():
    ai_cfg = db.get_effective_ai_config()
    return {
        "status": "ok",
        "templates_count": len(db.list_templates()),
        "ai_configured": bool(ai_cfg["ai_enabled"] and ai_cfg["has_api_key"]),
        "ai_provider": ai_cfg["ai_provider"],
        "ai_model": ai_cfg["ai_model"],
    }


@app.get("/api/templates", response_model=list[TemplateSummary])
def list_templates():
    return [_to_template_summary(r) for r in db.list_templates()]


@app.get("/api/templates/{template_id}", response_model=TemplateDetail)
def get_template(template_id: str):
    row = db.get_template(template_id)
    if not row:
        raise HTTPException(status_code=404, detail="Template not found.")
    return _to_template_detail(row)


@app.get("/api/templates/{template_id}/download")
def download_template_sample(template_id: str):
    row = db.get_template(template_id)
    if not row:
        raise HTTPException(status_code=404, detail="Template not found.")
    path = Path(row["file_path"])
    if not path.exists():
        raise HTTPException(status_code=404, detail="Template file is missing on server.")
    media = (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        if row["file_type"] == "docx"
        else "application/pdf"
    )
    return FileResponse(path=str(path), filename=row["filename"], media_type=media)


@app.post("/api/check", response_model=CheckResponse)
async def check_proposal(
    file: UploadFile = File(...),
    template_id: Optional[str] = Form(default=None),
    run_ai: bool = Form(default=True),
    reference_date: Optional[str] = Form(default=None),
):
    templates = db.list_templates()
    if not templates:
        raise HTTPException(status_code=503, detail="No reference sample template is configured yet.")

    tpl_row = db.get_template(template_id) if template_id else None
    if template_id and not tpl_row:
        raise HTTPException(status_code=404, detail="Selected template not found.")
    if not tpl_row:
        tpl_row = next((t for t in templates if t["is_default"]), templates[0])

    content, ext = await _read_upload_checked(file)
    orig_name = file.filename or f"proposal.{ext}"

    tmp_path: Optional[str] = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=f".{ext}") as tmp:
            tmp.write(content)
            tmp_path = tmp.name
        parsed_doc = parse_proposal_file(tmp_path, filename=orig_name)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Could not parse the uploaded {ext.upper()} file. Ensure it is not corrupted or password-protected ({str(exc)[:140]}).",
        )
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

    parsed_ref = None
    if reference_date:
        from datetime import date as _dt_date
        try:
            parsed_ref = _dt_date.fromisoformat(reference_date.strip()[:10])
        except ValueError:
            parsed_ref = None

    rules = RuleSet.model_validate(tpl_row["rules"])
    issues, passed = run_deterministic_checks(parsed_doc, rules, reference_date=parsed_ref)

    ai_cfg = db.get_effective_ai_config()
    ai_summary, ai_issues, ai_passed = await run_ai_review(
        parsed_doc,
        rules.ai_rules,
        ai_cfg,
        run_ai=run_ai,
    )
    all_issues = issues + ai_issues
    all_passed = passed + ai_passed

    # Preliminary assembly to compute exact score & verdict before WhatsApp summary
    prelim = assemble_check_response(
        template_id=tpl_row["id"],
        template_name=tpl_row["name"],
        doc=parsed_doc,
        rules=rules,
        issues=all_issues,
        passed_checks=all_passed,
        ai_review=ai_summary,
        whatsapp_summary="",
    )
    wa_text = build_whatsapp_summary(
        template_name=tpl_row["name"],
        draft_filename=orig_name,
        overall_score=prelim.overall_score,
        verdict_label=prelim.verdict_label,
        issues=prelim.issues,
        ai_review=ai_summary,
    )
    prelim.whatsapp_summary = wa_text
    return prelim


@app.post("/api/check/report/pdf")
def export_report_pdf(report: CheckResponse):
    try:
        pdf_bytes = generate_compliance_pdf(report)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to generate PDF report: {exc}")
    stem = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(report.draft_filename).stem).strip("_") or "proposal"
    headers = {"Content-Disposition": f'attachment; filename="HLP_Check_Report_{stem}.pdf"'}
    return Response(content=pdf_bytes, media_type="application/pdf", headers=headers)


# =============================================================================
# HLP ADMIN AUTH & MANAGEMENT ROUTES
# =============================================================================


@app.post("/api/admin/login")
def admin_login(body: AdminLoginRequest, response: Response):
    user = db.get_admin_user(body.username.strip())
    if not user or not verify_password(body.password, user["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid username or password.")
    token = create_session_token(user["username"])
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=SESSION_TTL_SECONDS,
        httponly=True,
        samesite="lax",
    )
    return {
        "authenticated": True,
        "username": user["username"],
        "is_default_password": bool(user["is_default_password"]),
        "token": token,
    }


@app.post("/api/admin/logout")
def admin_logout(response: Response):
    response.delete_cookie(SESSION_COOKIE_NAME)
    return {"authenticated": False}


@app.get("/api/admin/me")
def admin_me(admin: Optional[dict] = Depends(get_current_admin_optional)):
    if not admin:
        return {"authenticated": False, "username": None, "is_default_password": False}
    return {
        "authenticated": True,
        "username": admin["username"],
        "is_default_password": bool(admin["is_default_password"]),
    }


@app.put("/api/admin/password")
def admin_update_password(body: AdminPasswordUpdate, admin: dict = Depends(require_admin)):
    if not verify_password(body.current_password, admin["password_hash"]):
        raise HTTPException(status_code=400, detail="Current password is incorrect.")
    if len(body.new_password) < 6:
        raise HTTPException(status_code=400, detail="New password must be at least 6 characters.")
    db.upsert_admin_user(admin["username"], hash_password(body.new_password), is_default_password=False)
    return {"updated": True, "is_default_password": False}


@app.post("/api/admin/templates", response_model=TemplateDetail, status_code=201)
async def admin_upload_template(
    file: UploadFile = File(...),
    name: str = Form(...),
    category: str = Form(default="HLP Internal"),
    description: str = Form(default=""),
    set_default: bool = Form(default=False),
    _admin: dict = Depends(require_admin),
):
    ensure_storage_dirs()
    content, ext = await _read_upload_checked(file)
    orig_name = _safe_filename(file.filename or f"sample.{ext}")
    tid = f"tpl-{uuid.uuid4().hex[:10]}"
    dest = UPLOADS_DIR / f"{tid}_{orig_name}"
    dest.write_bytes(content)

    try:
        parsed = parse_proposal_file(str(dest), filename=orig_name)
    except Exception as exc:
        if dest.exists():
            dest.unlink()
        raise HTTPException(status_code=400, detail=f"Could not parse sample file: {str(exc)[:160]}")

    rules = extract_rules_from_document(parsed)
    summary = build_sample_summary(parsed)
    row = db.insert_template(
        template_id=tid,
        name=name.strip() or orig_name,
        category=category.strip() or "HLP Internal",
        description=description.strip() or f"Uploaded reference sample ({orig_name}).",
        filename=orig_name,
        file_path=str(dest),
        file_type=parsed.file_type,
        is_default=set_default,
        rules=rules.model_dump(),
        sample_summary=summary.model_dump(),
    )
    return _to_template_detail(row)


@app.put("/api/admin/templates/{template_id}", response_model=TemplateDetail)
def admin_update_template(
    template_id: str,
    body: TemplateUpdateRequest,
    _admin: dict = Depends(require_admin),
):
    updated = db.update_template(
        template_id,
        name=body.name.strip() if body.name is not None else None,
        category=body.category.strip() if body.category is not None else None,
        description=body.description.strip() if body.description is not None else None,
        is_default=body.is_default,
        rules=body.rules.model_dump() if body.rules is not None else None,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Template not found.")
    return _to_template_detail(updated)


@app.post("/api/admin/templates/{template_id}/reextract", response_model=TemplateDetail)
def admin_reextract_template(template_id: str, _admin: dict = Depends(require_admin)):
    row = db.get_template(template_id)
    if not row:
        raise HTTPException(status_code=404, detail="Template not found.")
    if not Path(row["file_path"]).exists():
        raise HTTPException(status_code=404, detail="Stored sample file is missing.")
    parsed = parse_proposal_file(row["file_path"], filename=row["filename"])
    rules = extract_rules_from_document(parsed)
    summary = build_sample_summary(parsed)
    updated = db.update_template(
        template_id,
        rules=rules.model_dump(),
        sample_summary=summary.model_dump(),
    )
    assert updated is not None
    return _to_template_detail(updated)


@app.delete("/api/admin/templates/{template_id}")
def admin_delete_template(template_id: str, _admin: dict = Depends(require_admin)):
    all_tpls = db.list_templates()
    if len(all_tpls) <= 1:
        raise HTTPException(
            status_code=400,
            detail="Cannot delete the last remaining sample template. Upload another sample first.",
        )
    deleted = db.delete_template(template_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Template not found.")
    fpath = Path(deleted["file_path"])
    if fpath.exists():
        try:
            fpath.unlink()
        except OSError:
            pass
    return {"deleted": True, "id": template_id}


@app.get("/api/admin/settings", response_model=AISettingsPublic)
def admin_get_settings(_admin: dict = Depends(require_admin)):
    cfg = db.get_effective_ai_config()
    return AISettingsPublic(
        ai_enabled=cfg["ai_enabled"],
        ai_provider=cfg["ai_provider"],
        ai_model=cfg["ai_model"],
        ai_base_url=cfg["ai_base_url"],
        has_api_key=cfg["has_api_key"],
        masked_api_key=cfg["masked_api_key"],
        key_source=cfg["key_source"],
    )


@app.put("/api/admin/settings", response_model=AISettingsPublic)
def admin_update_settings(body: AISettingsUpdate, _admin: dict = Depends(require_admin)):
    updates = {
        "ai_enabled": "true" if body.ai_enabled and body.ai_provider != "disabled" else "false",
        "ai_provider": body.ai_provider,
        "ai_model": body.ai_model.strip() or ("gemini-2.5-flash" if body.ai_provider == "gemini" else "gpt-4o-mini"),
        "ai_base_url": body.ai_base_url.strip() or "https://api.openai.com/v1",
    }
    if body.clear_api_key:
        updates["ai_api_key"] = ""
    elif body.ai_api_key is not None and body.ai_api_key.strip():
        updates["ai_api_key"] = body.ai_api_key.strip()
    db.set_settings(updates)
    cfg = db.get_effective_ai_config()
    return AISettingsPublic(
        ai_enabled=cfg["ai_enabled"],
        ai_provider=cfg["ai_provider"],
        ai_model=cfg["ai_model"],
        ai_base_url=cfg["ai_base_url"],
        has_api_key=cfg["has_api_key"],
        masked_api_key=cfg["masked_api_key"],
        key_source=cfg["key_source"],
    )


@app.post("/api/admin/settings/ai/test")
async def admin_test_ai(_admin: dict = Depends(require_admin)):
    cfg = db.get_effective_ai_config()
    ok, msg = await test_ai_connection(cfg)
    return {"ok": ok, "message": msg}


# =============================================================================
# STATIC FRONTEND SERVING (Production / Single-Service)
# =============================================================================

if (FRONTEND_DIST_DIR / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST_DIR / "assets")), name="assets")


@app.api_route("/{full_path:path}", methods=["GET", "HEAD"])
def serve_spa(full_path: str):
    if full_path.startswith("api/") or full_path == "api":
        return JSONResponse({"detail": "Not Found"}, status_code=404)
    index_file = FRONTEND_DIST_DIR / "index.html"
    if index_file.exists():
        # Serve static root files like favicon if present
        candidate = (FRONTEND_DIST_DIR / full_path).resolve()
        if full_path and candidate.is_file() and str(candidate).startswith(str(FRONTEND_DIST_DIR.resolve())):
            return FileResponse(str(candidate))
        return FileResponse(str(index_file))
    return JSONResponse(
        {
            "message": "HLP Proposal Checker API is running. Build frontend (npm run build) to serve the web UI here."
        }
    )
