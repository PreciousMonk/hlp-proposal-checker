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

    from backend.models import SignatoryRoleRule

    seeds = [
        {
            "id": "hlp-standard",
            "name": "HLP Standard Proposal Template",
            "category": "HLP Internal",
            "description": (
                "Official Huffaz Leadership Program (HLP) proposal template: A4 portrait, "
                "1.0 in margins, Times New Roman 12 pt, cover page with HLP/IIUM logos, "
                "9 structured sections, Committee & Expenditure tables, and HLP Approval block."
            ),
            "source_file": "HLP_Proposal_Template.docx",
            "is_default": True,
        },
        {
            "id": "hlp-ccc-standard",
            "name": "HLP → CCC Standard Proposal (6-Signatory MADANI)",
            "category": "HLP → CCC",
            "description": (
                "Official HLP-to-CCC submission format: A4, 1.0 in margins, Times New Roman 12 pt, "
                "10 sections (Programme Schedule, Budget Implication, MADANI S.C.R.I.P.T), "
                "and the 6-signatory HLP + CCC chain."
            ),
            "source_file": "HLP_CCC_Standard_Proposal_Template.docx",
            "is_default": False,
        },
        {
            "id": "ccc-ccap-madani",
            "name": "CCC-Level Proposal Format (CCAP / MADANI)",
            "category": "CCC / CCAP",
            "description": (
                "Credited Co-Curricular Centre (CCC) full proposal format with justified "
                "Times New Roman 12 pt body text, MADANI S.C.R.I.P.T impact alignment, "
                "Programme Details & Schedule tables, Expenses/Fees budget tables, and CCC Director sign-off."
            ),
            "source_file": "CCC_Proposal_Maqasid_Quran_Tafsir.docx",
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
        elif item["id"] == "hlp-ccc-standard":
            rules.layout_rules.cover_page_required = True
            rules.layout_rules.cover_fields_required = []
            rules.layout_rules.cover_logos_min = 1
            rules.layout_rules.page_numbers_required = False
            rules.structure_rules.require_madani_script = True
            for tb in rules.structure_rules.required_tables:
                if tb.table_type == "budget":
                    tb.expected_columns = ["No.", "Particulars", "Quantity", "Total (RM)"]
            rules.structure_rules.signatory_roles = [
                SignatoryRoleRule(role_label="Prepared by", aliases=["Prepared by", "Prepared By", "Disediakan oleh"], expected_person_hint=None, expected_title_hint="Programme Manager", required=True, severity="must_fix"),
                SignatoryRoleRule(role_label="Checked / Verified by", aliases=["Checked by", "Checked By", "Verified by", "Verified By"], expected_person_hint=None, expected_title_hint="Ameerah / President, Huffaz Leadership Programme", required=True, severity="must_fix"),
                SignatoryRoleRule(role_label="Recommended by", aliases=["Recommended by", "Recommended By"], expected_person_hint="PROF. DR. NURUL FADZLIN BINTI HASBULLAH", expected_title_hint="Head of Huffaz Leadership Programme", required=True, severity="must_fix"),
                SignatoryRoleRule(role_label="Recommended by", aliases=["Recommended by", "Recommended By"], expected_person_hint="FAIZAL KAMAL BIN MOHAMED", expected_title_hint="Senior Assistant Director, Credited Co-Curricular Centre", required=True, severity="must_fix"),
                SignatoryRoleRule(role_label="Recommended by", aliases=["Recommended by", "Recommended By"], expected_person_hint="NORHASLINA BINTI MOHD SHARIF", expected_title_hint="Senior Assistant Director, Credited Co-Curricular Centre", required=True, severity="must_fix"),
                SignatoryRoleRule(role_label="Approved by", aliases=["Approved by", "Approved By", "Diluluskan oleh"], expected_person_hint="MADAM SHAHRIZAD BINTI SA-IDUL HAJ", expected_title_hint="Director, Credited Co-Curricular Centre", required=True, severity="must_fix"),
            ]
        elif item["id"] == "ccc-ccap-madani":
            rules.layout_rules.margins.top_in = 1.0
            rules.layout_rules.margins.bottom_in = 1.0
            rules.layout_rules.margins.left_in = 1.0
            rules.layout_rules.margins.right_in = 1.0
            rules.layout_rules.margins.tolerance_in = 0.35
            rules.layout_rules.margins.severity = "warning"
            rules.layout_rules.cover_logos_min = 1
            for sig in rules.structure_rules.signatory_roles:
                if "SHAHRUL" in (sig.expected_person_hint or "").upper() or sig.expected_title_hint == "Dean":
                    sig.required = False
        summary = build_sample_summary(parsed)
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
