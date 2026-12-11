from __future__ import annotations

import os
import tempfile
from pathlib import Path

import docx
from docx.shared import Inches, Pt
import pytest
from reportlab.lib.pagesizes import LETTER
from reportlab.pdfgen import canvas

# Isolate test storage before importing backend modules
_TEST_TMP = tempfile.mkdtemp(prefix="hlp_checker_test_")
os.environ["HLP_STORAGE_DIR"] = _TEST_TMP
os.environ["HLP_ADMIN_USERNAME"] = "admin"
os.environ["HLP_ADMIN_PASSWORD"] = "hlp-admin-2026"

from fastapi.testclient import TestClient  # noqa: E402
from backend.main import app  # noqa: E402
from backend.parser import parse_proposal_file  # noqa: E402

SEED_DIR = Path(__file__).resolve().parent.parent / "backend" / "seed_samples"
HLP_TEMPLATE = SEED_DIR / "HLP_Proposal_Template.docx"
CCC_SAMPLE = SEED_DIR / "CCC_Proposal_Maqasid_Quran_Tafsir.docx"


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def _make_compliant_hlp_docx(path: Path) -> None:
    d = docx.Document()
    sec = d.sections[0]
    sec.page_width = docx.shared.Mm(210)
    sec.page_height = docx.shared.Mm(297)
    sec.top_margin = Inches(1.0)
    sec.bottom_margin = Inches(1.0)
    sec.left_margin = Inches(1.0)
    sec.right_margin = Inches(1.0)

    style = d.styles["Normal"]
    style.font.name = "Times New Roman"
    style.font.size = Pt(12)

    # Create a tiny valid PNG to act as cover logos
    from PIL import Image
    img_path = path.parent / "logo.png"
    Image.new("RGB", (80, 80), (7, 105, 102)).save(img_path)

    p_logo = d.add_paragraph()
    p_logo.add_run().add_picture(str(img_path), width=Inches(0.8))
    p_logo.add_run().add_picture(str(img_path), width=Inches(0.8))

    for lbl, val in [
        ("Proposal On:", "HLP Youth Quranic Leadership Seminar"),
        ("Date:", "15 August 2026"),
        ("Time:", "8:30 AM - 4:30 PM"),
        ("Venue:", "Main Auditorium, IIUM Gombak"),
        ("Organiser:", "Huffaz Leadership Program (HLP)"),
    ]:
        p = d.add_paragraph(f"{lbl} {val}")
        p.runs[0].font.name = "Times New Roman"
        p.runs[0].font.size = Pt(15)

    d.add_page_break()

    sections = [
        ("1. INTRODUCTION & BACKGROUND OF THE PROGRAMME", "This proposal requests approval for the HLP Youth Quranic Leadership Seminar at IIUM Gombak."),
        ("2. OBJECTIVES OF THE PROGRAMME", "1. To strengthen Quranic leadership values among IIUM students.\n2. To build ethical communication skills."),
        ("3. IMPACT OF THE PROGRAMME (HLP SD)", "Participants gain practical leadership experience grounded in Quranic ethics."),
        (
            "4. DETAILS OF THE PROGRAMME",
            "Name of Programme: HLP Youth Quranic Leadership Seminar\nDay: Saturday\nDate: 15 August 2026\nTime: 8:30 AM - 4:30 PM\nVenue: Main Auditorium, IIUM Gombak\nSpeaker: Dr. Ahmad Kamil\nParticipants: 120 IIUM Students",
        ),
    ]
    for title, body in sections:
        hp = d.add_paragraph()
        hr = hp.add_run(title)
        hr.bold = True
        hr.font.name = "Times New Roman"
        hr.font.size = Pt(12)
        for line in body.split("\n"):
            bp = d.add_paragraph()
            br = bp.add_run(line)
            br.font.name = "Times New Roman"
            br.font.size = Pt(12)

    # 5. PROGRAMME TENTATIVES
    hp = d.add_paragraph()
    hr = hp.add_run("5. PROGRAMME TENTATIVES")
    hr.bold = True
    t_tent = d.add_table(rows=3, cols=2)
    t_tent.rows[0].cells[0].text = "TIME"
    t_tent.rows[0].cells[1].text = "TENTATIVES"
    t_tent.rows[1].cells[0].text = "8:30 AM - 9:00 AM"
    t_tent.rows[1].cells[1].text = "Registration & Breakfast"
    t_tent.rows[2].cells[0].text = "9:00 AM - 11:00 AM"
    t_tent.rows[2].cells[1].text = "Keynote Session"

    # 6. COMMITTEE MEMBERS
    hp = d.add_paragraph()
    hr = hp.add_run("6. COMMITTEE MEMBERS")
    hr.bold = True
    t_comm = d.add_table(rows=3, cols=4)
    for idx, htxt in enumerate(["No.", "Name", "Matric No.", "Position"]):
        t_comm.rows[0].cells[idx].text = htxt
    t_comm.rows[1].cells[0].text = "1."
    t_comm.rows[1].cells[1].text = "ALI BIN AHMAD"
    t_comm.rows[1].cells[2].text = "2318203"
    t_comm.rows[1].cells[3].text = "Program Manager"
    t_comm.rows[2].cells[0].text = "2."
    t_comm.rows[2].cells[1].text = "SITI NUR AISYAH"
    t_comm.rows[2].cells[2].text = "2410970"
    t_comm.rows[2].cells[3].text = "Secretary"

    # 7. EXPENDITURE
    hp = d.add_paragraph()
    hr = hp.add_run("7. EXPENDITURE")
    hr.bold = True
    t_bud = d.add_table(rows=4, cols=4)
    for idx, htxt in enumerate(["No.", "Particular", "Amount", "Total"]):
        t_bud.rows[0].cells[idx].text = htxt
    t_bud.rows[1].cells[0].text = "1."
    t_bud.rows[1].cells[1].text = "Speaker Honorarium"
    t_bud.rows[1].cells[2].text = "RM 300.00"
    t_bud.rows[1].cells[3].text = "RM 300.00"
    t_bud.rows[2].cells[0].text = "2."
    t_bud.rows[2].cells[1].text = "Bunting & Banner"
    t_bud.rows[2].cells[2].text = "RM 150.00"
    t_bud.rows[2].cells[3].text = "RM 150.00"
    t_bud.rows[3].cells[1].text = "Total"
    t_bud.rows[3].cells[3].text = "RM 450.00"

    # 8. CONCLUSION
    hp = d.add_paragraph()
    hr = hp.add_run("8. CONCLUSION")
    hr.bold = True
    bp = d.add_paragraph("We seek the endorsement and approval of Huffaz Leadership Program for this initiative.")

    # 9. APPROVAL
    hp = d.add_paragraph()
    hr = hp.add_run("9. APPROVAL")
    hr.bold = True
    t_app = d.add_table(rows=2, cols=2)
    t_app.rows[0].cells[0].text = "Prepared by:\nALI BIN AHMAD\nProgram Manager\nHuffaz Leadership Programme\nDate: 1/7/2026"
    t_app.rows[0].cells[1].text = "Checked by:\nSITI NUR AISYAH\nSecretary\nHuffaz Leadership Programme\nDate: 2/7/2026"
    t_app.rows[1].cells[0].text = "Approved by:\nPROF. DR. NURUL FADZLIN BT HASBULLAH\nHead of Huffaz Leadership Programme\nDate:"

    d.save(str(path))


def _make_broken_pdf(path: Path) -> None:
    from reportlab.platypus import SimpleDocTemplate, Paragraph as RLParagraph, Spacer as RLSpacer, Table as RLTable, TableStyle as RLTableStyle
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib import colors

    styles = getSampleStyleSheet()
    doc = SimpleDocTemplate(str(path), pagesize=LETTER, leftMargin=50, rightMargin=50, topMargin=50, bottomMargin=50)
    story = [
        RLParagraph("<b>1. Introduction</b>", styles["Normal"]),
        RLParagraph("Draft missing logos, wrong paper size (Letter), wrong font (Helvetica 10pt).", styles["Normal"]),
        RLSpacer(1, 8),
        RLParagraph("<b>6. PROGRAMME TENTATIVES</b>", styles["Normal"]),
        RLTable(
            [["Session", "Date", "Day", "Topic"], ["1", "8 Sept 2026", "Friday", "Opening"]],
            style=RLTableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.black)]),
        ),
        RLSpacer(1, 8),
        RLParagraph("<b>8. EXPENDITURE</b>", styles["Normal"]),
        RLTable(
            [["No.", "Particular", "Amount", "Total"], ["1.", "Banner", "RM 100.00", "RM 100.00"], ["", "Total", "", "RM 999.00"]],
            style=RLTableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.black)]),
        ),
        RLSpacer(1, 8),
        RLParagraph("Placeholder left: (NAME) [Position] ____", styles["Normal"]),
    ]
    doc.build(story)


def test_seed_templates_loaded(client):
    res = client.get("/api/templates")
    assert res.status_code == 200
    tpls = res.json()
    assert len(tpls) == 2
    ids = {t["id"] for t in tpls}
    assert "hlp-standard" in ids
    assert "ccc-ccap-madani" in ids
    default_tpl = next(t for t in tpls if t["is_default"])
    assert default_tpl["id"] == "hlp-standard"
    assert default_tpl["sample_summary"]["page_size"] == "A4"
    assert default_tpl["sample_summary"]["body_font"] == "Times New Roman"
    assert default_tpl["sample_summary"]["section_count"] == 9


def test_parsers_extract_real_samples():
    hlp_doc = parse_proposal_file(str(HLP_TEMPLATE))
    assert hlp_doc.primary_page.margin_top_in == 1.0
    assert hlp_doc.dominant_body_font == "Times New Roman"
    assert hlp_doc.dominant_body_size_pt == 12.0
    assert hlp_doc.first_page_image_count == 2
    assert len([h for h in hlp_doc.headings if h.level == 1]) == 9
    assert any(t.table_type == "committee" for t in hlp_doc.tables)
    assert any(t.table_type == "approval" for t in hlp_doc.tables)

    ccc_doc = parse_proposal_file(str(CCC_SAMPLE))
    assert ccc_doc.dominant_body_font == "Times New Roman"
    assert ccc_doc.dominant_body_size_pt == 12.0
    assert len([h for h in ccc_doc.headings if h.level == 1]) == 10
    assert any(t.table_type == "budget" for t in ccc_doc.tables)
    assert any(t.table_type == "approval" for t in ccc_doc.tables)


def test_check_blank_hlp_template_catches_unedited_placeholders(client):
    with open(HLP_TEMPLATE, "rb") as f:
        res = client.post(
            "/api/check",
            data={"template_id": "hlp-standard", "run_ai": "false"},
            files={"file": ("HLP_Proposal_Template.docx", f, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
    assert res.status_code == 200
    body = res.json()
    codes = {i["code"] for i in body["issues"]}
    assert "UNFILLED_BLANK_LINE" in codes or "PLACEHOLDER_TOKEN" in codes
    assert "LEFTOVER_TEMPLATE_INSTRUCTION" in codes
    assert body["must_fix_count"] >= 3
    assert body["verdict"] != "ready"
    # Layout & structure should still pass
    lay_score = next(c for c in body["category_scores"] if c["category"] == "layout_typography")
    assert lay_score["score"] >= 90


def test_check_ccc_proposal_catches_real_budget_errors(client):
    from backend.engine.sanity_checks import _parse_money

    assert _parse_money("RM 5000.00") == 5000.0
    assert _parse_money("RM 5,200.50") == 5200.5
    assert _parse_money("RM 150.00") == 150.0

    with open(CCC_SAMPLE, "rb") as f:
        res = client.post(
            "/api/check",
            data={"template_id": "ccc-ccap-madani", "run_ai": "false"},
            files={"file": ("CCC_Proposal_Maqasid_Quran_Tafsir.docx", f, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
    assert res.status_code == 200
    body = res.json()
    codes = {i["code"] for i in body["issues"]}
    # Real math bug: RM50 x 20 Pax = RM 1,000.00 vs RM 200.00 (only 1 line error; RM 5000.00 & RM 5200.00 total are valid)
    line_errs = [i for i in body["issues"] if i["code"] == "BUDGET_LINE_ARITHMETIC_MISMATCH"]
    assert len(line_errs) == 1
    assert "BUDGET_GRAND_TOTAL_MISMATCH" not in codes
    assert "BUDGET_NUMBERING_GAP" in codes
    # Verify Tuesday 2026 schedule dates did NOT trigger false weekday mismatch
    assert "DATE_WEEKDAY_MISMATCH" not in codes
    assert "HLP Proposal Check Summary" in body["whatsapp_summary"]


def test_check_ccc_against_hlp_template_detects_format_differences(client):
    with open(CCC_SAMPLE, "rb") as f:
        res = client.post(
            "/api/check",
            data={"template_id": "hlp-standard", "run_ai": "false"},
            files={"file": ("CCC_Proposal.docx", f, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
    assert res.status_code == 200
    body = res.json()
    codes = {i["code"] for i in body["issues"]}
    assert "MARGIN_MISMATCH" in codes
    assert "MISSING_COVER_LOGOS" in codes


def test_compliant_synthetic_docx_is_ready(client, tmp_path):
    good_path = tmp_path / "good_hlp.docx"
    _make_compliant_hlp_docx(good_path)
    with open(good_path, "rb") as f:
        res = client.post(
            "/api/check",
            data={"template_id": "hlp-standard", "run_ai": "false"},
            files={"file": ("good_hlp.docx", f, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
    assert res.status_code == 200
    body = res.json()
    assert body["must_fix_count"] == 0, f"Unexpected must_fix issues: {[i for i in body['issues'] if i['severity']=='must_fix']}"
    assert body["verdict"] == "ready"
    assert body["overall_score"] >= 85

    # Also verify PDF report export works on this CheckResponse
    pdf_res = client.post("/api/check/report/pdf", json=body)
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert pdf_res.content.startswith(b"%PDF-")


def test_broken_pdf_catches_defects(client, tmp_path):
    bad_pdf = tmp_path / "broken.pdf"
    _make_broken_pdf(bad_pdf)
    with open(bad_pdf, "rb") as f:
        res = client.post(
            "/api/check",
            data={"template_id": "hlp-standard", "run_ai": "false"},
            files={"file": ("broken.pdf", f, "application/pdf")},
        )
    assert res.status_code == 200
    body = res.json()
    codes = {i["code"] for i in body["issues"]}
    assert "PAPER_SIZE_MISMATCH" in codes
    assert "FONT_FAMILY_MISMATCH" in codes
    assert "FONT_SIZE_MISMATCH" in codes
    assert "MISSING_REQUIRED_SECTION" in codes
    assert "BUDGET_GRAND_TOTAL_MISMATCH" in codes
    assert "DATE_WEEKDAY_MISMATCH" in codes
    assert "PLACEHOLDER_TOKEN" in codes or "UNFILLED_BLANK_LINE" in codes
    assert body["verdict"] == "major_revision"


def test_download_sample_and_admin_auth_flow(client, tmp_path):
    # Public download works
    dl = client.get("/api/templates/hlp-standard/download")
    assert dl.status_code == 200
    assert len(dl.content) > 50_000

    # Admin routes blocked without login
    assert client.get("/api/admin/settings").status_code == 401
    assert client.delete("/api/admin/templates/ccc-ccap-madani").status_code == 401

    # Login
    login = client.post("/api/admin/login", json={"username": "admin", "password": "hlp-admin-2026"})
    assert login.status_code == 200
    token = login.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # AI settings masked
    s_upd = client.put(
        "/api/admin/settings",
        headers=headers,
        json={
            "ai_enabled": True,
            "ai_provider": "gemini",
            "ai_model": "gemini-2.5-flash",
            "ai_base_url": "https://api.openai.com/v1",
            "ai_api_key": "AIzaSyTestSecretKey9876",
        },
    )
    assert s_upd.status_code == 200
    assert s_upd.json()["has_api_key"] is True
    assert s_upd.json()["masked_api_key"] == "••••9876"
    assert "AIzaSyTestSecretKey" not in s_upd.text

    # Upload custom template, edit rule, delete it
    custom_docx = tmp_path / "custom_sample.docx"
    _make_compliant_hlp_docx(custom_docx)
    with open(custom_docx, "rb") as f:
        up = client.post(
            "/api/admin/templates",
            headers=headers,
            data={"name": "HLP Collaboration Sample", "category": "Collaboration", "description": "Test"},
            files={"file": ("custom_sample.docx", f, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
    assert up.status_code == 201
    new_tid = up.json()["id"]

    # Update template name
    upd = client.put(f"/api/admin/templates/{new_tid}", headers=headers, json={"name": "HLP Collab v2"})
    assert upd.status_code == 200
    assert upd.json()["name"] == "HLP Collab v2"

    # Delete custom template
    dele = client.delete(f"/api/admin/templates/{new_tid}", headers=headers)
    assert dele.status_code == 200
