from __future__ import annotations

import re
from typing import Optional

from backend.models import (
    AIRules,
    LayoutRules,
    MarginRule,
    RequiredSectionRule,
    RequiredTableRule,
    RuleSet,
    SampleSummary,
    SanityRules,
    SignatoryRoleRule,
    StructureRules,
    VerdictThresholds,
)
from backend.parser.schema import ParsedDocument, canonicalize_heading_title

_FONT_ALIAS_MAP = {
    "Times New Roman": ["Times New Roman", "TimesNewRoman", "Times", "Nimbus Roman"],
    "Arial": ["Arial", "ArialMT", "Helvetica"],
    "Calibri": ["Calibri"],
    "Cambria": ["Cambria"],
    "Georgia": ["Georgia"],
    "Garamond": ["Garamond"],
    "Aptos": ["Aptos"],
}

_SECTION_ALIASES: dict[str, list[str]] = {
    "introduction_background": ["introduction", "background", "rationale", "pendahuluan", "latar belakang"],
    "introduction": ["introduction", "pendahuluan", "pengenalan"],
    "background": ["background", "rationale", "latar belakang", "rasional"],
    "objectives": ["objectives", "objective", "aims", "objektif", "matlamat"],
    "impact": ["impact", "programme impact", "expected outcome", "expected outcomes", "impak", "madani"],
    "details": ["details of the programme", "programme details", "program details", "butiran program", "maklumat program"],
    "tentative": ["programme tentatives", "programme tentative", "programme schedule", "tentative", "schedule", "tentatif", "aturcara"],
    "committee": ["committee members", "list of committees", "committee", "organising committee", "jawatankuasa", "ahli jawatankuasa"],
    "budget": ["expenditure", "budget implication", "budget", "financial", "belanjawan", "perbelanjaan", "anggaran perbelanjaan"],
    "conclusion": ["conclusion", "penutup", "kesimpulan"],
    "approval": ["approval", "endorsement", "pengesahan", "kelulusan"],
    "approval_conclusion": ["approval and conclusion", "conclusion and approval", "approval", "endorsement", "conclusion", "penutup", "pengesahan", "kelulusan"],
}

_TABLE_LABELS: dict[str, str] = {
    "details": "Programme Details Table",
    "tentative": "Programme Tentative / Schedule Table",
    "committee": "Committee Members Table",
    "budget": "Expenditure / Budget Table",
    "approval": "Approval & Signatory Block",
}

_SIGNATORY_PATTERN = re.compile(
    r"(prepared\s*by|checked\s*by|verified\s*by|recommended\s*by|supported\s*by|endorsed\s*by|approved\s*by|"
    r"disediakan\s*oleh|disemak\s*oleh|disahkan\s*oleh|disokong\s*oleh|diluluskan\s*oleh)\s*:?",
    re.IGNORECASE,
)


def _canonical_signatory_role(label: str) -> tuple[str, list[str]]:
    low = label.lower().strip()
    if "prepared" in low or "disediakan" in low:
        return "Prepared by", ["Prepared by", "Prepared By", "Disediakan oleh"]
    if "checked" in low or "verified" in low or "disemak" in low or "disahkan" in low:
        return "Checked / Verified by", ["Checked by", "Checked By", "Verified by", "Verified By", "Disemak oleh", "Disahkan oleh"]
    if "recommended" in low or "supported" in low or "endorsed" in low or "disokong" in low:
        return "Recommended by", ["Recommended by", "Recommended By", "Supported by", "Endorsed by", "Disokong oleh"]
    if "approved" in low or "diluluskan" in low:
        return "Approved by", ["Approved by", "Approved By", "Diluluskan oleh"]
    return label.strip(), [label.strip()]


def _extract_details_fields(doc: ParsedDocument) -> list[str]:
    fields: list[str] = []
    # Check details table first
    for tbl in doc.tables:
        if tbl.table_type == "details":
            for row in tbl.rows:
                if row and row[0].strip():
                    fields.append(row[0].strip().rstrip(":"))
            if fields:
                return fields

    # Fallback: check paragraphs under details heading (e.g. "Name of Programme:", "Day:", etc.)
    in_details = False
    for b in doc.blocks:
        if b.kind == "heading":
            ckey = canonicalize_heading_title(b.text)
            in_details = ckey == "details"
            continue
        if in_details and b.kind == "paragraph":
            if ":" in b.text:
                lbl = b.text.split(":", 1)[0].strip()
                if 2 <= len(lbl) <= 35:
                    fields.append(lbl)
    return fields


def _extract_signatory_roles(doc: ParsedDocument) -> list[SignatoryRoleRule]:
    seen: set[str] = set()
    roles: list[SignatoryRoleRule] = []
    for tbl in doc.tables:
        if tbl.table_type != "approval":
            continue
        for row in tbl.rows:
            for cell in row:
                if not cell.strip():
                    continue
                m = _SIGNATORY_PATTERN.search(cell)
                if not m:
                    continue
                canonical_role, aliases = _canonical_signatory_role(m.group(1))
                lines = [ln.strip() for ln in cell.split("/") if ln.strip()]
                person_hint: Optional[str] = None
                title_hint: Optional[str] = None
                for ln in lines[1:]:
                    low = ln.lower()
                    if low.startswith("date") or low.startswith("tarikh"):
                        continue
                    if ln in ("(NAME)", "[Position]", "(Name)", "[Name]") or re.fullmatch(r"[\(\[].*[\)\]]", ln) and "name" in low:
                        continue
                    if person_hint is None and not any(
                        t in low for t in ("head of", "director", "dean", "officer", "huffaz leadership", "centre", "programme manager")
                    ):
                        cleaned_name = re.sub(r"\s*date\s*:.*$", "", ln.strip("()"), flags=re.IGNORECASE).strip()
                        if len(cleaned_name) >= 4 and "position" not in low:
                            person_hint = cleaned_name
                    elif title_hint is None and any(
                        t in low for t in ("head of", "director", "dean", "programme manager", "officer")
                    ):
                        title_hint = re.sub(r"\s*date\s*:.*$", "", ln.strip("()"), flags=re.IGNORECASE).strip()
                dedup_key = f"{canonical_role}|{(person_hint or title_hint or '').lower()}"
                if dedup_key in seen:
                    continue
                seen.add(dedup_key)
                roles.append(
                    SignatoryRoleRule(
                        role_label=canonical_role,
                        aliases=aliases,
                        expected_person_hint=None if canonical_role == "Prepared by" else person_hint,
                        expected_title_hint=title_hint,
                        required=True,
                        severity="must_fix",
                    )
                )
    return roles


def extract_rules_from_document(doc: ParsedDocument) -> RuleSet:
    pm = doc.primary_page
    # Page size
    if 200 <= pm.width_mm <= 220 and 285 <= pm.height_mm <= 310:
        page_size = "A4"
    elif 210 <= pm.width_mm <= 222 and 272 <= pm.height_mm <= 286:
        page_size = "Letter"
    else:
        page_size = f"{round(pm.width_mm)}x{round(pm.height_mm)}mm"

    # Margins: handle irregular/tiny margins gracefully
    min_margin = min(pm.margin_top_in, pm.margin_bottom_in, pm.margin_left_in, pm.margin_right_in)
    extraction_note: Optional[str] = None
    if min_margin < 0.45:
        margin_severity = "warning"
        margin_tol = 0.35
        extraction_note = (
            "This sample has very tight or multi-section margins (minimum "
            f"{min_margin:.2f} in, common in PDF-converted files). Margin checks were set to Warning "
            "with ±0.35 in tolerance — HLP Admin can tighten or adjust targets anytime."
        )
    else:
        margin_severity = "must_fix"
        margin_tol = 0.2

    body_font = doc.dominant_body_font or "Times New Roman"
    font_aliases = _FONT_ALIAS_MAP.get(body_font, [body_font])
    body_size = doc.dominant_body_size_pt or 12.0

    # Alignment: only enforce if >= 60% of body paragraphs use the same alignment (e.g. 'both' justified)
    body_paras = [b for b in doc.blocks if b.kind == "paragraph" and b.text and not b.text.startswith("*")]
    body_alignment: Optional[str] = None
    if body_paras and doc.dominant_body_alignment:
        matching_align = sum(1 for b in body_paras if b.alignment == doc.dominant_body_alignment)
        if matching_align / len(body_paras) >= 0.6 and doc.dominant_body_alignment in ("both", "center", "left"):
            if doc.dominant_body_alignment == "both":
                body_alignment = "both"

    # Heading formatting rules
    lvl1_headings = [h for h in doc.headings if h.level == 1]
    heading_bold = True
    heading_upper = True
    if lvl1_headings:
        bold_ratio = sum(1 for h in lvl1_headings if h.is_bold) / len(lvl1_headings)
        upper_ratio = sum(1 for h in lvl1_headings if h.is_uppercase) / len(lvl1_headings)
        heading_bold = bold_ratio >= 0.65
        heading_upper = upper_ratio >= 0.65

    layout_rules = LayoutRules(
        page_size=page_size,
        orientation=pm.orientation,
        margins=MarginRule(
            top_in=pm.margin_top_in,
            bottom_in=pm.margin_bottom_in,
            left_in=pm.margin_left_in,
            right_in=pm.margin_right_in,
            tolerance_in=margin_tol,
            enabled=True,
            severity=margin_severity,  # type: ignore[arg-type]
        ),
        check_margin_consistency=pm.margins_consistent,
        body_font=body_font,
        body_font_aliases=font_aliases,
        body_font_size_pt=body_size,
        body_font_size_tolerance_pt=0.5,
        check_table_fonts=True,
        table_min_font_size_pt=10.0,
        heading_must_be_bold=heading_bold,
        heading_must_be_uppercase=heading_upper,
        body_alignment=body_alignment,
        check_line_spacing=True,
        line_spacing=doc.dominant_line_spacing,
        line_spacing_tolerance=0.25,
        cover_page_required=doc.cover_page_detected,
        cover_fields_required=list(doc.cover_fields.keys()),
        cover_logos_min=doc.first_page_image_count if doc.cover_page_detected else 0,
        page_numbers_required=doc.has_page_numbers,
        header_footer_required=doc.has_header_text or doc.has_footer_text,
        extraction_note=extraction_note,
    )

    # Structure rules: sections
    seen_keys: set[str] = set()
    req_sections: list[RequiredSectionRule] = []
    for h in lvl1_headings:
        if h.canonical_key in seen_keys:
            continue
        seen_keys.add(h.canonical_key)
        req_sections.append(
            RequiredSectionRule(
                canonical_key=h.canonical_key,
                display_title=h.clean_title,
                expected_number=h.number_prefix,
                required=True,
                severity="must_fix",
                aliases=_SECTION_ALIASES.get(h.canonical_key, [h.clean_title.lower()]),
            )
        )

    # Required tables
    seen_tables: set[str] = set()
    req_tables: list[RequiredTableRule] = []
    has_matric = False
    for tbl in doc.tables:
        if tbl.table_type == "other":
            continue
        if tbl.table_type == "committee" and any("matric" in h.lower() or "matrik" in h.lower() for h in tbl.headers):
            has_matric = True
        if tbl.table_type in seen_tables:
            continue
        seen_tables.add(tbl.table_type)
        exp_cols = []
        if tbl.table_type in ("tentative", "committee", "budget"):
            exp_cols = [h for h in tbl.headers if h.strip()]
        req_tables.append(
            RequiredTableRule(
                table_type=tbl.table_type,
                label=_TABLE_LABELS.get(tbl.table_type, tbl.table_type.title()),
                expected_columns=exp_cols,
                required=True,
                severity="must_fix",
            )
        )

    req_details = _extract_details_fields(doc)
    signatory_roles = _extract_signatory_roles(doc)
    require_madani = "madani" in doc.full_text.lower() or "s.c.r.i.p.t" in doc.full_text.lower()

    structure_rules = StructureRules(
        required_sections=req_sections,
        check_section_order=True,
        check_section_numbering=True,
        required_tables=req_tables,
        required_details_fields=req_details,
        signatory_roles=signatory_roles,
        check_signatory_order=True,
        check_signatory_titles=True,
        check_signatory_dates=True,
        require_committee_matric_numbers=has_matric,
        require_madani_script=require_madani,
    )

    # Forbidden template instructional phrases
    forbidden: list[str] = []
    for note in doc.template_notes_found:
        if note not in forbidden:
            forbidden.append(note)
    for phrase in (
        "add briefly about",
        "the background of the programme)",
        "write it as simply as possible",
        "[Introduce the purpose of the proposal]",
        "*If there is any income, please specify. If not, kindly remove this section",
        "*make sure get the signature in order",
    ):
        if phrase.lower() in doc.full_text.lower() and phrase not in forbidden:
            forbidden.append(phrase)

    sanity_rules = SanityRules(
        detect_placeholders=True,
        forbidden_template_phrases=forbidden,
        check_budget_math=True,
        check_budget_numbering=True,
        check_date_time_consistency=True,
        check_matric_format=True,
        check_cover_details_consistency=True,
        check_submission_lead_time=True,
        min_submission_lead_days=21,
        submission_lead_severity="must_fix",
        check_budget_policy=True,
        require_budget_grand_total=True,
        max_refreshment_per_pax_rm=10.0,
        max_total_budget_rm=3000.0,
        check_budget_deficit=True,
    )

    return RuleSet(
        layout_rules=layout_rules,
        structure_rules=structure_rules,
        sanity_rules=sanity_rules,
        ai_rules=AIRules(),
        verdict_thresholds=VerdictThresholds(),
    )


def build_sample_summary(doc: ParsedDocument) -> SampleSummary:
    pm = doc.primary_page
    if 200 <= pm.width_mm <= 220 and 285 <= pm.height_mm <= 310:
        page_size = "A4"
    elif 210 <= pm.width_mm <= 222 and 272 <= pm.height_mm <= 286:
        page_size = "Letter"
    else:
        page_size = f"{round(pm.width_mm)}×{round(pm.height_mm)}mm"

    lvl1 = [h for h in doc.headings if h.level == 1]
    tables_detected = []
    for t in doc.tables:
        if t.table_type != "other" and t.table_type not in tables_detected:
            tables_detected.append(t.table_type)

    sig_roles = [r.role_label for r in _extract_signatory_roles(doc)]

    return SampleSummary(
        page_size=page_size,
        margins_in={
            "top": pm.margin_top_in,
            "bottom": pm.margin_bottom_in,
            "left": pm.margin_left_in,
            "right": pm.margin_right_in,
        },
        body_font=doc.dominant_body_font or "Unknown",
        body_font_size_pt=doc.dominant_body_size_pt or 12.0,
        cover_logos_count=doc.first_page_image_count,
        section_count=len(lvl1),
        section_titles=[h.clean_title for h in lvl1],
        tables_detected=tables_detected,
        signatory_roles=sig_roles,
        page_count_est=doc.page_count_est,
        margins_estimated=pm.margins_estimated,
    )
