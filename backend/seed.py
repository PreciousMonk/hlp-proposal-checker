from __future__ import annotations

import shutil
from pathlib import Path

from backend import db
from backend.auth import hash_password
from backend.config import (
    ADMIN_USERNAME,
    DEFAULT_ADMIN_PASSWORD,
    SEED_SAMPLES_DIR,
    UPLOADS_DIR,
    ensure_storage_dirs,
)
from backend.engine.rule_extractor import build_sample_summary, extract_rules_from_document
from backend.parser import parse_proposal_file


def seed_initial_data() -> None:
    ensure_storage_dirs()
    db.init_db()

    # Seed default admin user if missing
    if db.get_admin_user(ADMIN_USERNAME) is None:
        db.upsert_admin_user(
            username=ADMIN_USERNAME,
            password_hash=hash_password(DEFAULT_ADMIN_PASSWORD),
            is_default_password=True,
        )

    # Seed official HLP templates if templates table is empty
    if db.list_templates():
        return

    from backend.engine.rule_extractor import _SECTION_ALIASES
    from backend.models import RequiredSectionRule, RequiredTableRule, SignatoryRoleRule

    def _build_ccc_sections() -> list[RequiredSectionRule]:
        spec = [
            ("introduction", "INTRODUCTION", "1"),
            ("background", "BACKGROUND OF THE PROGRAMME", "2"),
            ("objectives", "OBJECTIVE OF THE PROGRAMME", "3"),
            ("impact", "PROGRAMME IMPACT", "4"),
            ("details", "DETAILS OF THE PROGRAMME", "5"),
            ("tentative", "PROGRAMME SCHEDULE", "6"),
            ("committee", "LIST OF COMMITTEES", "7"),
            ("budget", "BUDGET IMPLICATION", "8"),
            ("approval_conclusion", "APPROVAL AND CONCLUSION", "9"),
        ]
        return [
            RequiredSectionRule(
                canonical_key=ck,
                display_title=title,
                expected_number=num,
                required=True,
                severity="must_fix",
                aliases=_SECTION_ALIASES.get(ck, [title.lower()]),
            )
            for ck, title, num in spec
        ]

    def _build_ccc_tables() -> list[RequiredTableRule]:
        return [
            RequiredTableRule(table_type="details", label="Programme Details Table", expected_columns=[], required=True, severity="must_fix"),
            RequiredTableRule(table_type="tentative", label="Programme Tentative / Schedule Table", expected_columns=["TIME", "PROGRAMME"], required=True, severity="must_fix"),
            RequiredTableRule(table_type="committee", label="Committee Members Table", expected_columns=["No.", "Name", "Matric No.", "Position"], required=False, severity="warning"),
            RequiredTableRule(table_type="budget", label="Expenditure / Budget Table", expected_columns=["NO.", "PARTICULAR", "QUANTITY", "AMOUNT (RM)"], required=True, severity="must_fix"),
            RequiredTableRule(table_type="approval", label="Approval & Signatory Block", expected_columns=[], required=True, severity="must_fix"),
        ]

    def _build_ccc_base_signatories() -> list[SignatoryRoleRule]:
        return [
            SignatoryRoleRule(role_label="Prepared by", aliases=["Prepared by", "Prepared By", "Disediakan oleh"], expected_person_hint=None, expected_title_hint="Secretary of Programme", required=True, severity="must_fix"),
            SignatoryRoleRule(role_label="Checked by", aliases=["Checked by", "Checked By", "Disemak oleh"], expected_person_hint=None, expected_title_hint="Programme Manager", required=True, severity="must_fix"),
            SignatoryRoleRule(role_label="Verified by", aliases=["Verified by", "Verified By", "Disahkan oleh"], expected_person_hint=None, expected_title_hint="Lecturer / Trainer / Instructor / Facilitator", required=True, severity="must_fix"),
            SignatoryRoleRule(role_label="Acknowledged by", aliases=["Acknowledged by", "Acknowledge by", "Acknowledge By", "Acknowledged By"], expected_person_hint="MDM. RAHAIDAH RAMLI", expected_title_hint="Senior Assistant Director, Credited Co-Curricular Centre", required=True, severity="must_fix"),
            SignatoryRoleRule(role_label="Recommended by", aliases=["Recommended by", "Recommended By", "Disokong oleh"], expected_person_hint="MDM. RUZAI SYARILILI AIYU ABD RASHID", expected_title_hint="Deputy Director, Credited Co-Curricular Centre", required=True, severity="must_fix"),
        ]

    seeds = [
        {
            "id": "hlp-standard",
            "name": "HLP Standard Proposal Template",
            "category": "HLP Internal",
            "description": (
                "Official Huffaz Leadership Program (HLP) internal proposal template: A4 portrait, "
                "1.0 in margins, Times New Roman 12 pt, cover page with HLP/IIUM logos, "
                "9 structured sections, Committee & Expenditure tables, and 3-signatory HLP Approval block."
            ),
            "source_file": "HLP_Proposal_Template.docx",
            "is_default": True,
        },
        {
            "id": "ccc-below-20k",
            "name": "CCC Official Student Proposal (Below RM 20K)",
            "category": "CCC Official (≤ RM 20K)",
            "description": (
                "Official CCC template for student budgets up to RM 20,000: Letter or A4, Tahoma 11 pt (or Times New Roman 12 pt), "
                "9 sections incl. MADANI S.C.R.I.P.T, Return On Investment & Approval/Conclusion, and 6-signatory CCC approval up to Director of CCC."
            ),
            "source_file": "CCC_Student_Proposal_Template_Below_RM20K.pdf",
            "is_default": False,
        },
        {
            "id": "ccc-above-20k",
            "name": "CCC Official Student Proposal (Above RM 20K)",
            "category": "CCC Official (> RM 20K)",
            "description": (
                "Official CCC escalation template for budgets exceeding RM 20,000: same 9-section CCC format with "
                "9 signatories escalating from Director of CCC to Deputy Rector (SDCE), Executive Finance Director, and Rector IIUM."
            ),
            "source_file": "CCC_Student_Proposal_Template_Above_RM20K.pdf",
            "is_default": False,
        },
    ]

    for item in seeds:
        src = SEED_SAMPLES_DIR / item["source_file"]
        if not src.exists():
            continue
        dest = UPLOADS_DIR / f"{item['id']}_{item['source_file']}"
        shutil.copy2(src, dest)
        parsed = parse_proposal_file(str(dest), filename=item["source_file"])
        rules = extract_rules_from_document(parsed)
        if item["id"] == "hlp-standard":
            rules.layout_rules.cover_logos_min = 1
        elif item["id"] in ("ccc-below-20k", "ccc-above-20k"):
            lr = rules.layout_rules
            lr.page_size = "A4|Letter"
            lr.body_font = "Tahoma / Times New Roman"
            lr.body_font_aliases = ["Tahoma", "Times New Roman", "TimesNewRoman", "Times", "Nimbus Roman"]
            lr.body_font_size_pt = 11.5
            lr.body_font_size_tolerance_pt = 0.6
            lr.margins.top_in = 1.0
            lr.margins.bottom_in = 1.0
            lr.margins.left_in = 1.0
            lr.margins.right_in = 1.0
            lr.margins.tolerance_in = 0.35
            lr.margins.severity = "warning"
            lr.cover_page_required = False
            lr.cover_fields_required = []
            lr.cover_logos_min = 1
            lr.page_numbers_required = False
            lr.body_alignment = None
            lr.check_line_spacing = False
            lr.extraction_note = "Official CCC Student Proposal PDF template: allows Letter or A4 and Tahoma 11 pt or Times New Roman 12 pt."

            sr = rules.structure_rules
            sr.required_sections = _build_ccc_sections()
            sr.require_madani_script = True
            sr.required_details_fields = ["Name of Programme", "Date / Day", "Venue", "Organiser", "Participants"]
            sr.required_tables = _build_ccc_tables()
            sr.check_signatory_order = True
            sr.check_signatory_titles = True
            sr.check_signatory_dates = True

            if item["id"] == "ccc-below-20k":
                sr.signatory_roles = _build_ccc_base_signatories() + [
                    SignatoryRoleRule(role_label="Approved by", aliases=["Approved by", "Approved By", "Diluluskan oleh"], expected_person_hint="MDM. SHAHRIZAD SA-IDUL HAJ", expected_title_hint="Director, Credited Co-Curricular Centre", required=True, severity="must_fix"),
                ]
                rules.sanity_rules.max_total_budget_rm = 20000.0
                rules.sanity_rules.min_total_budget_rm = None
            else:
                sr.signatory_roles = _build_ccc_base_signatories() + [
                    SignatoryRoleRule(role_label="Recommended by", aliases=["Recommended by", "Recommended By", "Disokong oleh"], expected_person_hint="MDM. SHAHRIZAD SA-IDUL HAJ", expected_title_hint="Director, Credited Co-Curricular Centre", required=True, severity="must_fix"),
                    SignatoryRoleRule(role_label="Recommended by", aliases=["Recommended by", "Recommended By", "Disokong oleh"], expected_person_hint="PROF. DATO' DR. MOHAMAD FAUZAN BIN NOORDIN", expected_title_hint="Deputy Rector, Student Development and Community Engagement", required=True, severity="must_fix"),
                    SignatoryRoleRule(role_label="Approved by", aliases=["Approved by", "Approved By", "Diluluskan oleh"], expected_person_hint="MDM. NAAIMAH BT MAT @ AHMAD RADZI", expected_title_hint="Executive Finance Director, Finance Division", required=True, severity="must_fix"),
                    SignatoryRoleRule(role_label="Approved by", aliases=["Approved by", "Approved By", "Diluluskan oleh"], expected_person_hint="PROF. EMERITUS DATUK DR. OSMAN BAKAR", expected_title_hint="Rector, International Islamic University Malaysia", required=True, severity="must_fix"),
                ]
                rules.sanity_rules.max_total_budget_rm = None
                rules.sanity_rules.min_total_budget_rm = 20000.0
            rules.sanity_rules.max_refreshment_per_pax_rm = 10.0

        summary = build_sample_summary(parsed)
        if item["id"] in ("ccc-below-20k", "ccc-above-20k"):
            summary.page_size = "A4 / Letter"
            summary.body_font = "Tahoma / Times New Roman"
            summary.body_font_size_pt = 11.0
            summary.section_count = len(rules.structure_rules.required_sections)
            summary.section_titles = [s.display_title for s in rules.structure_rules.required_sections]
            summary.signatory_roles = [r.role_label for r in rules.structure_rules.signatory_roles]
        db.insert_template(
            template_id=item["id"],
            name=item["name"],
            category=item["category"],
            description=item["description"],
            filename=item["source_file"],
            file_path=str(dest),
            file_type=parsed.file_type,
            is_default=bool(item["is_default"]),
            rules=rules.model_dump(),
            sample_summary=summary.model_dump(),
        )
