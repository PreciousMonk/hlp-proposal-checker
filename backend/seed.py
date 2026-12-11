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
        if item["id"] == "ccc-ccap-madani":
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
