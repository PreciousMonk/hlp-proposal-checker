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


def _make_compliant_hlp_docx(
    path: Path,
    *,
    days_ahead: int = 45,
    cover_date_override: str | None = None,
    table_font: str = "Times New Roman",
    refreshment_pax_rate: float | None = None,
    swap_signatories: bool = False,
) -> None:
    from datetime import date, timedelta

    target_dt = date.today() + timedelta(days=days_ahead)
    target_date_str = target_dt.strftime("%d %B %Y")
    target_weekday = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][target_dt.weekday()]
    cover_date_str = cover_date_override or target_date_str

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

    from PIL import Image
    img_path = path.parent / "logo.png"
    Image.new("RGB", (80, 80), (7, 105, 102)).save(img_path)

    p_logo = d.add_paragraph()
    p_logo.add_run().add_picture(str(img_path), width=Inches(0.8))
    p_logo.add_run().add_picture(str(img_path), width=Inches(0.8))

    for lbl, val in [
        ("Proposal On:", "HLP Youth Quranic Leadership Seminar"),
        ("Date:", cover_date_str),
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
            f"Name of Programme: HLP Youth Quranic Leadership Seminar\nDay: {target_weekday}\nDate: {target_date_str}\nTime: 8:30 AM - 4:30 PM\nVenue: Main Auditorium, IIUM Gombak\nSpeaker: Dr. Ahmad Kamil\nParticipants: 120 IIUM Students",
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
    if table_font != "Times New Roman":
        for row in t_comm.rows:
            for cell in row.cells:
                for p in cell.paragraphs:
                    for r in p.runs:
                        r.font.name = table_font

    # 7. EXPENDITURE
    hp = d.add_paragraph()
    hr = hp.add_run("7. EXPENDITURE")
    hr.bold = True
    t_bud = d.add_table(rows=4, cols=4)
    for idx, htxt in enumerate(["No.", "Particular", "Amount", "Total"]):
        t_bud.rows[0].cells[idx].text = htxt
    if refreshment_pax_rate is not None:
        t_bud.rows[1].cells[0].text = "1."
        t_bud.rows[1].cells[1].text = f"Refreshments @ RM{refreshment_pax_rate:.2f} X 20 Pax"
        tot_ref = refreshment_pax_rate * 20
        t_bud.rows[1].cells[2].text = f"RM {tot_ref:,.2f}"
        t_bud.rows[1].cells[3].text = f"RM {tot_ref:,.2f}"
        t_bud.rows[2].cells[0].text = "2."
        t_bud.rows[2].cells[1].text = "Bunting & Banner"
        t_bud.rows[2].cells[2].text = "RM 150.00"
        t_bud.rows[2].cells[3].text = "RM 150.00"
        t_bud.rows[3].cells[1].text = "Total"
        t_bud.rows[3].cells[3].text = f"RM {tot_ref + 150.0:,.2f}"
    else:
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
    d.add_paragraph("We seek the endorsement and approval of Huffaz Leadership Program for this initiative.")

    # 9. APPROVAL
    hp = d.add_paragraph()
    hr = hp.add_run("9. APPROVAL")
    hr.bold = True
    t_app = d.add_table(rows=2, cols=2)
    prep_txt = "Prepared by:\nALI BIN AHMAD\nProgram Manager\nHuffaz Leadership Programme\nDate: 1/7/2026"
    chk_txt = "Checked by:\nSITI NUR AISYAH\nSecretary\nHuffaz Leadership Programme\nDate: 2/7/2026"
    app_txt = "Approved by:\nPROF. DR. NURUL FADZLIN BT HASBULLAH\nHead of Huffaz Leadership Programme\nDate:"
    if swap_signatories:
        t_app.rows[0].cells[0].text = app_txt
        t_app.rows[0].cells[1].text = chk_txt
        t_app.rows[1].cells[0].text = prep_txt
    else:
        t_app.rows[0].cells[0].text = prep_txt
        t_app.rows[0].cells[1].text = chk_txt
        t_app.rows[1].cells[0].text = app_txt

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
    assert len(tpls) == 3
    ids = {t["id"] for t in tpls}
    assert ids == {"hlp-standard", "ccc-below-20k", "ccc-above-20k"}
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
            data={"template_id": "ccc-below-20k", "run_ai": "false", "reference_date": "2026-06-12"},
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
    assert "DATE_WEEKDAY_MISMATCH" not in codes
    assert "SUBMISSION_LEAD_TIME_TOO_SHORT" not in codes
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
    assert "INCONSISTENT_SECTION_MARGINS" in codes
    assert "HEADINGS_NOT_BOLD" in codes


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
    assert client.delete("/api/admin/templates/ccc-below-20k").status_code == 401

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


def test_short_lead_time_triggers_must_fix(client, tmp_path):
    p = tmp_path / "short_lead.docx"
    _make_compliant_hlp_docx(p, days_ahead=10)
    with open(p, "rb") as f:
        res = client.post(
            "/api/check",
            data={"template_id": "hlp-standard", "run_ai": "false"},
            files={"file": ("short_lead.docx", f, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
    assert res.status_code == 200
    issues = {i["code"]: i for i in res.json()["issues"]}
    assert "SUBMISSION_LEAD_TIME_TOO_SHORT" in issues
    assert issues["SUBMISSION_LEAD_TIME_TOO_SHORT"]["severity"] == "must_fix"


def test_refreshment_cap_and_table_font_and_signatory_order_and_cover_mismatch(client, tmp_path):
    p = tmp_path / "policy_defects.docx"
    _make_compliant_hlp_docx(
        p,
        days_ahead=35,
        cover_date_override="01 January 2029",
        table_font="Calibri",
        refreshment_pax_rate=15.0,
        swap_signatories=True,
    )
    with open(p, "rb") as f:
        res = client.post(
            "/api/check",
            data={"template_id": "hlp-standard", "run_ai": "false"},
            files={"file": ("policy_defects.docx", f, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
    assert res.status_code == 200
    issues = res.json()["issues"]
    codes = {i["code"] for i in issues}
    assert "BUDGET_REFRESHMENT_CAP_EXCEEDED" in codes
    assert "SIGNATORY_ORDER_WRONG" in codes
    assert "COVER_DETAILS_MISMATCH" in codes
    assert "TABLE_FONT_MISMATCH" in codes


def _make_ccc_test_docx(
    path: Path,
    *,
    paper_letter: bool = True,
    font_name: str = "Tahoma",
    font_pt: float = 11.0,
    total_exp: float = 1500.0,
    include_escalation_sigs: bool = False,
) -> None:
    from datetime import date, timedelta
    from PIL import Image

    target_dt = date.today() + timedelta(days=45)
    target_date_str = target_dt.strftime("%d %B %Y")
    target_weekday = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][target_dt.weekday()]

    d = docx.Document()
    sec = d.sections[0]
    if paper_letter:
        sec.page_width = docx.shared.Mm(215.9)
        sec.page_height = docx.shared.Mm(279.4)
    else:
        sec.page_width = docx.shared.Mm(210.0)
        sec.page_height = docx.shared.Mm(297.0)
    sec.top_margin = Inches(1.0)
    sec.bottom_margin = Inches(1.0)
    sec.left_margin = Inches(1.0)
    sec.right_margin = Inches(1.0)

    style = d.styles["Normal"]
    style.font.name = font_name
    style.font.size = Pt(font_pt)

    img_path = path.parent / "ccc_banner.png"
    Image.new("RGB", (180, 35), (7, 105, 102)).save(img_path)
    d.add_paragraph().add_run().add_picture(str(img_path), width=Inches(1.8))
    d.add_paragraph("PROPOSAL ON").runs[0].font.name = font_name
    p_title = d.add_paragraph("CCC Leadership Symposium 2026")
    p_title.runs[0].font.name = font_name
    p_title.runs[0].font.size = Pt(14)

    for title, body in [
        ("1. INTRODUCTION", "Proposal to seek Credited Co-Curricular Centre approval."),
        ("2. BACKGROUND OF THE PROGRAMME", "Aligned with IIUM co-curricular leadership outcomes."),
        ("3. OBJECTIVE OF THE PROGRAMME", "1. Foster leadership.\n2. Cultivate teamwork."),
        ("4. PROGRAMME IMPACT", "MADANI S.C.R.I.P.T: Sustainability, Care & Compassion, Respect, Innovation, Prosperity, Trust."),
    ]:
        hp = d.add_paragraph()
        hr = hp.add_run(title)
        hr.bold = True
        hr.font.name = font_name
        hr.font.size = Pt(font_pt)
        bp = d.add_paragraph(body)
        bp.runs[0].font.name = font_name
        bp.runs[0].font.size = Pt(font_pt)

    d.add_paragraph().add_run("5. DETAILS OF THE PROGRAMME").bold = True
    t_det = d.add_table(rows=5, cols=2)
    for idx, (k, v) in enumerate([
        ("Name of Programme", "CCC Leadership Symposium 2026"),
        ("Date / Day", f"{target_date_str} ({target_weekday})"),
        ("Venue", "Main Auditorium, IIUM Gombak"),
        ("Organiser", "Huffaz Leadership Program (HLP)"),
        ("Participants", "100 IIUM Students"),
    ]):
        t_det.rows[idx].cells[0].text = k
        t_det.rows[idx].cells[1].text = v

    d.add_paragraph().add_run("6. PROGRAMME SCHEDULE").bold = True
    t_tent = d.add_table(rows=2, cols=2)
    t_tent.rows[0].cells[0].text = "TIME"
    t_tent.rows[0].cells[1].text = "PROGRAMME"
    t_tent.rows[1].cells[0].text = "8:30 AM - 12:30 PM"
    t_tent.rows[1].cells[1].text = "Opening & Keynote"

    d.add_paragraph().add_run("7. LIST OF COMMITTEES").bold = True
    t_comm = d.add_table(rows=2, cols=4)
    for idx, htxt in enumerate(["No.", "Name", "Matric No.", "Position"]):
        t_comm.rows[0].cells[idx].text = htxt
    t_comm.rows[1].cells[0].text = "1."
    t_comm.rows[1].cells[1].text = "ALI BIN AHMAD"
    t_comm.rows[1].cells[2].text = "2318203"
    t_comm.rows[1].cells[3].text = "Programme Manager"

    d.add_paragraph().add_run("8. BUDGET IMPLICATION").bold = True
    d.add_paragraph("8.1 Expenses:")
    t_exp = d.add_table(rows=3, cols=4)
    for idx, htxt in enumerate(["NO.", "PARTICULAR", "QUANTITY", "AMOUNT (RM)"]):
        t_exp.rows[0].cells[idx].text = htxt
    t_exp.rows[1].cells[0].text = "1."
    t_exp.rows[1].cells[1].text = "Logistics & Speaker Package"
    t_exp.rows[1].cells[2].text = "1"
    t_exp.rows[1].cells[3].text = f"RM {total_exp:,.2f}"
    t_exp.rows[2].cells[1].text = "TOTAL"
    t_exp.rows[2].cells[3].text = f"RM {total_exp:,.2f}"

    d.add_paragraph("8.2 Return On Investment:")
    t_roi = d.add_table(rows=3, cols=3)
    for idx, htxt in enumerate(["NO.", "PARTICULAR", "AMOUNT (RM)"]):
        t_roi.rows[0].cells[idx].text = htxt
    t_roi.rows[1].cells[0].text = "1."
    t_roi.rows[1].cells[1].text = "CCC Grant & Sponsorship"
    t_roi.rows[1].cells[2].text = f"RM {total_exp:,.2f}"
    t_roi.rows[2].cells[1].text = "TOTAL"
    t_roi.rows[2].cells[2].text = f"RM {total_exp:,.2f}"

    d.add_paragraph().add_run("9. APPROVAL AND CONCLUSION").bold = True
    d.add_paragraph("........................................")
    d.add_paragraph("Date:")

    sig_slots = [
        ("Prepared By:\nSITI NUR AISYAH\nSecretary of Programme\nDate:", "Checked By:\nALI BIN AHMAD\nProgramme Manager\nDate:"),
        ("Verified By:\nDR. AHMAD KAMIL\nLecturer / Advisor\nDate:", "Acknowledged By:\nMDM. RAHAIDAH RAMLI\nSenior Assistant Director\nCredited Co-Curricular Centre\nDate:"),
    ]
    if include_escalation_sigs:
        sig_slots.extend([
            ("Recommended By:\nMDM. RUZAI SYARILILI AIYU ABD RASHID\nDeputy Director\nCredited Co-Curricular Centre\nDate:", "Recommended By:\nMDM. SHAHRIZAD SA-IDUL HAJ\nDirector\nCredited Co-Curricular Centre\nDate:"),
            ("Recommended By:\nPROF. DATO' DR. MOHAMAD FAUZAN BIN NOORDIN\nDeputy Rector\nStudent Development and Community Engagement\nDate:", "Approved By:\nMDM. NAAIMAH BT MAT @ AHMAD RADZI\nExecutive Finance Director\nFinance Division\nDate:"),
            ("Approved By:\nPROF. EMERITUS DATUK DR. OSMAN BAKAR\nRector International Islamic University Malaysia\nDate:", ""),
        ])
    else:
        sig_slots.append(
            ("Recommended By:\nMDM. RUZAI SYARILILI AIYU ABD RASHID\nDeputy Director\nCredited Co-Curricular Centre\nDate:", "Approved By:\nMDM. SHAHRIZAD SA-IDUL HAJ\nDirector\nCredited Co-Curricular Centre\nDate:")
        )

    t_app = d.add_table(rows=len(sig_slots), cols=2)
    for r_i, (left_t, right_t) in enumerate(sig_slots):
        t_app.rows[r_i].cells[0].text = left_t
        t_app.rows[r_i].cells[1].text = right_t

    for tbl in d.tables:
        for row in tbl.rows:
            for cell in row.cells:
                for p_el in cell.paragraphs:
                    for run in p_el.runs:
                        run.font.name = font_name
                        run.font.size = Pt(font_pt)

    d.save(str(path))


def test_ccc_below_20k_seed_and_dual_font_letter_and_20k_cap(client, tmp_path):
    tpl_res = client.get("/api/templates/ccc-below-20k")
    assert tpl_res.status_code == 200
    tpl = tpl_res.json()
    assert len(tpl["rules"]["structure_rules"]["signatory_roles"]) == 6
    assert tpl["rules"]["sanity_rules"]["max_total_budget_rm"] == 20000.0

    # Compliant Below-RM20K Letter Tahoma 11pt draft passes with 0 must_fix
    ok_path = tmp_path / "ccc_below_ok.docx"
    _make_ccc_test_docx(ok_path, paper_letter=True, font_name="Tahoma", font_pt=11.0, total_exp=1500.0, include_escalation_sigs=False)
    with open(ok_path, "rb") as f:
        res_ok = client.post(
            "/api/check",
            data={"template_id": "ccc-below-20k", "run_ai": "false"},
            files={"file": ("ccc_below_ok.docx", f, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
    assert res_ok.status_code == 200
    b_ok = res_ok.json()
    assert b_ok["must_fix_count"] == 0, f"Unexpected must_fix issues: {[i for i in b_ok['issues'] if i['severity'] == 'must_fix']}"
    ok_codes = {i["code"] for i in b_ok["issues"]}
    assert "PAPER_SIZE_MISMATCH" not in ok_codes
    assert "FONT_FAMILY_MISMATCH" not in ok_codes
    assert "UNFILLED_BLANK_LINE" not in ok_codes
    assert "EMPTY_DETAIL_FIELD" not in ok_codes
    assert "SIGNATORY_PERSON_DIFFERS" not in ok_codes

    # Over-RM20K budget checked against ccc-below-20k triggers must_fix BUDGET_TOTAL_CAP_EXCEEDED
    over_path = tmp_path / "ccc_below_over20k.docx"
    _make_ccc_test_docx(over_path, paper_letter=False, font_name="Times New Roman", font_pt=12.0, total_exp=25000.0, include_escalation_sigs=False)
    with open(over_path, "rb") as f:
        res_over = client.post(
            "/api/check",
            data={"template_id": "ccc-below-20k", "run_ai": "false"},
            files={"file": ("ccc_below_over20k.docx", f, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
    assert res_over.status_code == 200
    cap_issues = [i for i in res_over.json()["issues"] if i["code"] == "BUDGET_TOTAL_CAP_EXCEEDED"]
    assert cap_issues and cap_issues[0]["severity"] == "must_fix"


def test_ccc_above_20k_escalation_and_below_threshold_warning(client, tmp_path):
    tpl_res = client.get("/api/templates/ccc-above-20k")
    assert tpl_res.status_code == 200
    tpl = tpl_res.json()
    assert len(tpl["rules"]["structure_rules"]["signatory_roles"]) == 9
    assert tpl["rules"]["sanity_rules"]["max_total_budget_rm"] is None
    assert tpl["rules"]["sanity_rules"]["min_total_budget_rm"] == 20000.0

    # Submitting a 6-sig RM 5,000 Below-20K draft against ccc-above-20k triggers missing escalation must_fix + below-threshold warning
    short_path = tmp_path / "ccc_6sig_5k.docx"
    _make_ccc_test_docx(short_path, paper_letter=False, font_name="Times New Roman", font_pt=12.0, total_exp=5000.0, include_escalation_sigs=False)
    with open(short_path, "rb") as f:
        res_short = client.post(
            "/api/check",
            data={"template_id": "ccc-above-20k", "run_ai": "false"},
            files={"file": ("ccc_6sig_5k.docx", f, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
    assert res_short.status_code == 200
    b_short = res_short.json()
    short_codes = {i["code"] for i in b_short["issues"]}
    assert "MISSING_SIGNATORY_ROLE" in short_codes
    assert "BUDGET_BELOW_THRESHOLD" in short_codes
    assert b_short["must_fix_count"] >= 2

    # Compliant 9-sig RM 25,000 A4 Times New Roman 12pt draft passes ccc-above-20k with 0 must_fix
    full_path = tmp_path / "ccc_above_ok.docx"
    _make_ccc_test_docx(full_path, paper_letter=False, font_name="Times New Roman", font_pt=12.0, total_exp=25000.0, include_escalation_sigs=True)
    with open(full_path, "rb") as f:
        res_full = client.post(
            "/api/check",
            data={"template_id": "ccc-above-20k", "run_ai": "false"},
            files={"file": ("ccc_above_ok.docx", f, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
    assert res_full.status_code == 200
    b_full = res_full.json()
    assert b_full["must_fix_count"] == 0, f"Unexpected must_fix issues: {[i for i in b_full['issues'] if i['severity'] == 'must_fix']}"
    full_codes = {i["code"] for i in b_full["issues"]}
    assert "BUDGET_TOTAL_CAP_EXCEEDED" not in full_codes
    assert "BUDGET_BELOW_THRESHOLD" not in full_codes
    assert "SIGNATORY_PERSON_DIFFERS" not in full_codes


def test_malformed_currency_typo_and_single_day_tentative_table(client, tmp_path):
    p = tmp_path / "typo_and_tent.docx"
    _make_compliant_hlp_docx(p, days_ahead=45)
    d = docx.Document(str(p))
    # Change 2-col tentative column header to ["TIME", "PROGRAMME"]
    d.tables[0].rows[0].cells[1].text = "PROGRAMME"
    # Inject real-world currency prefix typo ("R300.00" instead of "RM 300.00")
    d.tables[2].rows[1].cells[3].text = "R300.00"
    d.save(str(p))

    with open(p, "rb") as f:
        res = client.post(
            "/api/check",
            data={"template_id": "hlp-standard", "run_ai": "false"},
            files={"file": ("typo_and_tent.docx", f, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        )
    assert res.status_code == 200
    codes = {i["code"] for i in res.json()["issues"]}
    assert "MALFORMED_CURRENCY_TYPO" in codes
    assert "TABLE_MISSING_COLUMNS" not in codes


