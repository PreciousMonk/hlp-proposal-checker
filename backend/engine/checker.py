from __future__ import annotations

import re
from datetime import date, datetime, timezone
from typing import Optional

from backend.engine.sanity_checks import run_sanity_checks
from backend.models import (
    AIReviewSummary,
    CategoryScore,
    CheckIssue,
    CheckResponse,
    PassedCheck,
    PreviewBlock,
    RuleSet,
    Severity,
)
from backend.parser.schema import ParsedDocument, canonicalize_heading_title

_SEVERITY_RANK = {"must_fix": 3, "warning": 2, "info": 1}


def _approx_paper_dims(page_size: str) -> tuple[float, float]:
    ps = page_size.strip().lower()
    if ps == "a4":
        return 210.0, 297.0
    if ps == "letter":
        return 215.9, 279.4
    m = re.match(r"(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)", ps)
    if m:
        return float(m.group(1)), float(m.group(2))
    return 210.0, 297.0


def _font_matches(found_font: Optional[str], expected_font: str, aliases: list[str]) -> bool:
    if not found_font:
        return False
    f_low = found_font.lower().replace(" ", "")
    candidates = [expected_font] + aliases
    for cand in candidates:
        c_low = cand.lower().replace(" ", "")
        if c_low == f_low or c_low in f_low or f_low in c_low:
            return True
    return False


def _col_semantic_match(expected_col: str, actual_headers: list[str]) -> bool:
    exp = expected_col.lower().strip()
    joined = [h.lower().strip() for h in actual_headers]
    if any(exp in h or h in exp for h in joined if h):
        return True
    synonym_groups = [
        ("time", "masa", "session"),
        ("tentative", "tentatives", "programme", "program", "activity", "topic", "perkara", "aktiviti"),
        ("matric", "matrik", "matric no", "matric number"),
        ("position", "role", "jawatan"),
        ("particular", "item", "butiran", "perkara", "description"),
        ("amount", "total", "price", "jumlah", "rm", "cost"),
        ("name", "nama"),
    ]
    for grp in synonym_groups:
        if any(k in exp for k in grp):
            if any(any(k in h for k in grp) for h in joined):
                return True
    return False


def _detail_field_match(expected_field: str, found_fields: list[str]) -> bool:
    exp = expected_field.lower().strip()
    for f in found_fields:
        fl = f.lower().strip()
        if exp in fl or fl in exp:
            return True
        if ("programme" in exp or "program" in exp) and ("programme" in fl or "program" in fl):
            return True
        if "participant" in exp and ("participant" in fl or "peserta" in fl or "pax" in fl):
            return True
        if "date" in exp and ("date" in fl or "tarikh" in fl):
            return True
        if "day" in exp and ("day" in fl or "hari" in fl or "date / day" in fl):
            return True
        if "time" in exp and ("time" in fl or "masa" in fl):
            return True
        if "venue" in exp and ("venue" in fl or "tempat" in fl or "location" in fl):
            return True
        if "speaker" in exp and ("speaker" in fl or "penceramah" in fl or "vip" in fl):
            return True
    return False


def _collect_details_fields(doc: ParsedDocument) -> tuple[list[str], Optional[str]]:
    fields: list[str] = []
    block_id: Optional[str] = None
    for tbl in doc.tables:
        if tbl.table_type == "details":
            block_id = tbl.block_id
            for row in tbl.rows:
                if row and row[0].strip():
                    fields.append(row[0].strip().rstrip(":"))
            if fields:
                return fields, block_id

    in_details = False
    for b in doc.blocks:
        if b.kind == "heading":
            in_details = canonicalize_heading_title(b.text) == "details"
            if in_details and block_id is None:
                block_id = b.block_id
            continue
        if in_details and b.kind == "paragraph" and ":" in b.text:
            lbl = b.text.split(":", 1)[0].strip()
            if 2 <= len(lbl) <= 40:
                fields.append(lbl)
    return fields, block_id


def run_deterministic_checks(
    doc: ParsedDocument,
    rules: RuleSet,
    reference_date: Optional[date] = None,
) -> tuple[list[CheckIssue], list[PassedCheck]]:
    issues: list[CheckIssue] = []
    passed: list[PassedCheck] = []
    cnt = 1

    def next_id(prefix: str) -> str:
        nonlocal cnt
        val = f"{prefix}-{cnt}"
        cnt += 1
        return val

    # =========================================================================
    # LAYER 1: PAGE LAYOUT & TYPOGRAPHY
    # =========================================================================
    lr = rules.layout_rules
    pm = doc.primary_page

    # 1.1 Paper size & orientation
    allowed_sizes = [s.strip() for s in re.split(r"[|/]", lr.page_size or "A4") if s.strip()]
    exp_pairs = [_approx_paper_dims(s) for s in allowed_sizes]
    w_ok = any(abs(pm.width_mm - ew) <= 8.0 and abs(pm.height_mm - eh) <= 8.0 for ew, eh in exp_pairs)
    size_label = " or ".join(allowed_sizes) if len(allowed_sizes) > 1 else lr.page_size
    exp_dim_str = " or ".join(f"{ew:.0f} × {eh:.0f} mm" for ew, eh in exp_pairs)
    if not w_ok:
        issues.append(
            CheckIssue(
                id=next_id("lay"),
                category="layout_typography",
                severity="must_fix",
                code="PAPER_SIZE_MISMATCH",
                title=f"Paper size is not {size_label}",
                message=f"The sample template allows {size_label} ({exp_dim_str}), whereas the draft uses {pm.width_mm:.1f} × {pm.height_mm:.1f} mm.",
                expected=f"{size_label} ({exp_dim_str}, {lr.orientation})",
                found=f"{pm.width_mm:.1f} × {pm.height_mm:.1f} mm ({pm.orientation})",
                location="Document Page Setup",
                fix_steps=f"In Word or Google Docs, go to Layout -> Size (or File -> Page Setup) and set Paper Size to {size_label}.",
            )
        )
    else:
        passed.append(
            PassedCheck(
                id=next_id("layp"),
                category="layout_typography",
                title=f"Paper size matches {size_label}",
                detail=f"Detected {pm.width_mm:.1f} × {pm.height_mm:.1f} mm ({pm.orientation}).",
            )
        )

    # 1.2 Page margins
    if lr.margins.enabled:
        tol = max(lr.margins.tolerance_in, 0.35) if pm.margins_estimated else lr.margins.tolerance_in
        diffs: list[str] = []
        checks = [
            ("Top", lr.margins.top_in, pm.margin_top_in),
            ("Bottom", lr.margins.bottom_in, pm.margin_bottom_in),
            ("Left", lr.margins.left_in, pm.margin_left_in),
            ("Right", lr.margins.right_in, pm.margin_right_in),
        ]
        for side, exp_v, fnd_v in checks:
            if pm.margins_estimated and side in ("Top", "Bottom"):
                if fnd_v < 0.45:
                    diffs.append(f"{side}: {fnd_v:.2f} in (expected >= 0.45 in)")
            elif abs(fnd_v - exp_v) > tol:
                diffs.append(f"{side}: {fnd_v:.2f} in (expected {exp_v:.2f} in)")
        if diffs:
            issues.append(
                CheckIssue(
                    id=next_id("lay"),
                    category="layout_typography",
                    severity="warning" if pm.margins_estimated else lr.margins.severity,
                    code="MARGIN_MISMATCH",
                    title="Page margins do not match the HLP sample",
                    message="One or more page margins fall outside the sample template's tolerance."
                    + (" (Note: margins are estimated from PDF text bounds.)" if pm.margins_estimated else ""),
                    expected=f"Top {lr.margins.top_in:.2f}, Bottom {lr.margins.bottom_in:.2f}, Left {lr.margins.left_in:.2f}, Right {lr.margins.right_in:.2f} in (±{tol:.2f})",
                    found="; ".join(diffs),
                    location="Document Margins",
                    fix_steps=(
                        f"Set document margins to Top {lr.margins.top_in:.2f}\", Bottom {lr.margins.bottom_in:.2f}\", "
                        f"Left {lr.margins.left_in:.2f}\", Right {lr.margins.right_in:.2f}\" under Layout -> Margins."
                    ),
                )
            )
        else:
            passed.append(
                PassedCheck(
                    id=next_id("layp"),
                    category="layout_typography",
                    title="Page margins within sample range",
                    detail=f"T={pm.margin_top_in:.2f}\", B={pm.margin_bottom_in:.2f}\", L={pm.margin_left_in:.2f}\", R={pm.margin_right_in:.2f}\".",
                )
            )

    if lr.check_margin_consistency and not pm.margins_consistent:
        issues.append(
            CheckIssue(
                id=next_id("lay"),
                category="layout_typography",
                severity="warning",
                code="INCONSISTENT_SECTION_MARGINS",
                title="Page margins change across sections in this document",
                message=f"Found {pm.section_count} document sections with differing margins.",
                expected="Consistent margins across all sections",
                found=f"{pm.section_count} sections with differing margins",
                location="Document Sections",
                fix_steps="Select All (Ctrl+A) and apply uniform margins to 'Whole Document' in Page Setup.",
            )
        )

    # 1.3 Body font family & mixed-font check
    if not _font_matches(doc.dominant_body_font, lr.body_font, lr.body_font_aliases):
        issues.append(
            CheckIssue(
                id=next_id("lay"),
                category="layout_typography",
                severity="must_fix",
                code="FONT_FAMILY_MISMATCH",
                title=f"Body font does not match sample ({lr.body_font})",
                message=f"The sample template uses {lr.body_font}, whereas the dominant body font in your draft is {doc.dominant_body_font or 'Unknown'}.",
                expected=lr.body_font,
                found=doc.dominant_body_font or "Unrecognized font",
                location="Document Body Typography",
                fix_steps=f"Select the entire document (Ctrl+A) and set the font family to {lr.body_font}.",
            )
        )
    else:
        # Check for non-matching outlier fonts
        total_fp = sum(doc.font_distribution.values()) or 1
        outlier_fonts = [
            f"{fn} ({cnt_p} para)"
            for fn, cnt_p in doc.font_distribution.items()
            if not _font_matches(fn, lr.body_font, lr.body_font_aliases) and (cnt_p / total_fp) >= 0.15
        ]
        if outlier_fonts:
            issues.append(
                CheckIssue(
                    id=next_id("lay"),
                    category="layout_typography",
                    severity="warning",
                    code="MIXED_FONT_FAMILIES",
                    title="Mixed fonts detected in body paragraphs",
                    message=f"Most text uses {lr.body_font}, but some paragraphs use other fonts: {', '.join(outlier_fonts)}.",
                    expected=f"Consistent {lr.body_font} throughout body text",
                    found=", ".join(outlier_fonts),
                    location="Body Paragraphs",
                    fix_steps=f"Select All (Ctrl+A) and unify the font to {lr.body_font}.",
                )
            )
        else:
            passed.append(
                PassedCheck(
                    id=next_id("layp"),
                    category="layout_typography",
                    title=f"Body font matches {lr.body_font}",
                    detail=f"Dominant body font is {doc.dominant_body_font}.",
                )
            )

    # 1.4 Body font size
    if doc.dominant_body_size_pt is not None:
        if abs(doc.dominant_body_size_pt - lr.body_font_size_pt) > lr.body_font_size_tolerance_pt:
            issues.append(
                CheckIssue(
                    id=next_id("lay"),
                    category="layout_typography",
                    severity="must_fix",
                    code="FONT_SIZE_MISMATCH",
                    title=f"Body font size is {doc.dominant_body_size_pt:g} pt instead of {lr.body_font_size_pt:g} pt",
                    message=f"The sample template specifies {lr.body_font_size_pt:g} pt for body text.",
                    expected=f"{lr.body_font_size_pt:g} pt (±{lr.body_font_size_tolerance_pt:g} pt)",
                    found=f"{doc.dominant_body_size_pt:g} pt",
                    location="Document Body Typography",
                    fix_steps=f"Set body paragraph font size to {lr.body_font_size_pt:g} pt.",
                )
            )
        else:
            passed.append(
                PassedCheck(
                    id=next_id("layp"),
                    category="layout_typography",
                    title=f"Body font size matches {lr.body_font_size_pt:g} pt",
                    detail=f"Dominant body text size is {doc.dominant_body_size_pt:g} pt.",
                )
            )

    # 1.4b Table typography check
    if lr.check_table_fonts:
        tbls_with_fonts = [t for t in doc.tables if t.total_font_chars > 0 and t.font_distribution]
        if tbls_with_fonts:
            bad_tbl_fonts: list[str] = []
            bad_tbl_bid: Optional[str] = None
            bad_tbl_sizes: list[str] = []
            bad_sz_bid: Optional[str] = None
            min_tbl_pt = lr.table_min_font_size_pt
            max_tbl_pt = lr.body_font_size_pt + 2.0

            for tbl in tbls_with_fonts:
                non_match = sum(
                    ch for f, ch in tbl.font_distribution.items() if not _font_matches(f, lr.body_font, lr.body_font_aliases)
                )
                if non_match / tbl.total_font_chars > 0.30:
                    bad_tbl_fonts.append(f"p.{tbl.page_hint}: {tbl.dominant_font or 'Other'}")
                    if bad_tbl_bid is None:
                        bad_tbl_bid = tbl.block_id
                if tbl.dominant_size_pt is not None and (tbl.dominant_size_pt < min_tbl_pt - 0.5 or tbl.dominant_size_pt > max_tbl_pt):
                    bad_tbl_sizes.append(f"p.{tbl.page_hint}: {tbl.dominant_size_pt:g}pt")
                    if bad_sz_bid is None:
                        bad_sz_bid = tbl.block_id

            if bad_tbl_fonts:
                issues.append(
                    CheckIssue(
                        id=next_id("lay"),
                        category="layout_typography",
                        severity="warning",
                        code="TABLE_FONT_MISMATCH",
                        title=f"{len(bad_tbl_fonts)} table(s) use a non-{lr.body_font} font",
                        message=f"Table content should match {lr.body_font} for uniform proposal styling.",
                        expected=lr.body_font,
                        found=", ".join(bad_tbl_fonts[:4]),
                        location="Document Tables",
                        fix_steps=f"Select affected tables and unify font family to {lr.body_font}.",
                        block_id=bad_tbl_bid,
                    )
                )
            else:
                passed.append(
                    PassedCheck(
                        id=next_id("layp"),
                        category="layout_typography",
                        title=f"Table fonts consistent ({lr.body_font})",
                        detail=f"Verified font family across {len(tbls_with_fonts)} table(s).",
                    )
                )

            if bad_tbl_sizes:
                issues.append(
                    CheckIssue(
                        id=next_id("lay"),
                        category="layout_typography",
                        severity="warning",
                        code="TABLE_FONT_SIZE_ISSUE",
                        title=f"{len(bad_tbl_sizes)} table(s) have font size outside {min_tbl_pt:g}–{max_tbl_pt:g} pt",
                        message=f"Table text should stay between {min_tbl_pt:g} pt and {max_tbl_pt:g} pt for clear print legibility.",
                        expected=f"{min_tbl_pt:g}–{lr.body_font_size_pt:g} pt",
                        found=", ".join(bad_tbl_sizes[:4]),
                        location="Document Tables",
                        fix_steps=f"Set table font size to {min_tbl_pt:g}–{lr.body_font_size_pt:g} pt.",
                        block_id=bad_sz_bid,
                    )
                )

    # 1.5 Heading formatting (Bold / Uppercase)
    lvl1 = [h for h in doc.headings if h.level == 1]
    if lvl1:
        if lr.heading_must_be_bold:
            non_bold = [h for h in lvl1 if not h.is_bold]
            if non_bold:
                sev: Severity = "must_fix" if len(non_bold) >= 3 else "warning"
                issues.append(
                    CheckIssue(
                        id=next_id("lay"),
                        category="layout_typography",
                        severity=sev,
                        code="HEADINGS_NOT_BOLD",
                        title=f"{len(non_bold)} section heading(s) are not bold",
                        message="Section headings in the sample template are styled in bold.",
                        expected="Bold section headings",
                        found=", ".join(h.clean_title for h in non_bold[:4]),
                        location=f"Page {non_bold[0].page_hint} ({non_bold[0].clean_title})",
                        fix_steps="Apply Bold formatting to all main section headings.",
                        block_id=non_bold[0].block_id,
                    )
                )
        if lr.heading_must_be_uppercase:
            non_upper = [h for h in lvl1 if not h.is_uppercase]
            if non_upper:
                issues.append(
                    CheckIssue(
                        id=next_id("lay"),
                        category="layout_typography",
                        severity="warning",
                        code="HEADINGS_NOT_UPPERCASE",
                        title=f"{len(non_upper)} section heading(s) are not ALL CAPS",
                        message="Main section headings in the sample template use ALL UPPERCASE.",
                        expected="ALL UPPERCASE section headings",
                        found=", ".join(h.clean_title for h in non_upper[:4]),
                        location=f"Page {non_upper[0].page_hint} ({non_upper[0].clean_title})",
                        fix_steps="Convert main section headings to ALL UPPERCASE (e.g. INTRODUCTION, OBJECTIVES).",
                        block_id=non_upper[0].block_id,
                    )
                )

    # 1.6 Alignment & Line spacing
    if lr.body_alignment == "both" and doc.file_type == "docx":
        body_paras = [b for b in doc.blocks if b.kind == "paragraph" and len(b.text) > 40]
        if body_paras:
            justified_ratio = sum(1 for b in body_paras if b.alignment == "both") / len(body_paras)
            if justified_ratio < 0.5:
                issues.append(
                    CheckIssue(
                        id=next_id("lay"),
                        category="layout_typography",
                        severity="warning",
                        code="BODY_ALIGNMENT_NOT_JUSTIFIED",
                        title="Body paragraphs are not Justified",
                        message="The sample template formats narrative paragraphs with Justified alignment.",
                        expected="Justified alignment on body paragraphs",
                        found=f"{round(justified_ratio * 100)}% of body paragraphs justified",
                        location="Body Paragraphs",
                        fix_steps="Select narrative body paragraphs and apply Justify alignment (Ctrl+J).",
                    )
                )

    if lr.check_line_spacing and lr.line_spacing is not None and doc.dominant_line_spacing is not None:
        ls_tol = max(lr.line_spacing_tolerance, 0.35) if doc.file_type == "pdf" else lr.line_spacing_tolerance
        if abs(doc.dominant_line_spacing - lr.line_spacing) > ls_tol:
            issues.append(
                CheckIssue(
                    id=next_id("lay"),
                    category="layout_typography",
                    severity="warning",
                    code="LINE_SPACING_MISMATCH",
                    title=f"Line spacing ({doc.dominant_line_spacing}) differs from sample ({lr.line_spacing})",
                    message="Body paragraph line spacing differs noticeably from the reference sample.",
                    expected=f"{lr.line_spacing}× line spacing (±{ls_tol})",
                    found=f"{doc.dominant_line_spacing}×",
                    location="Body Paragraphs",
                    fix_steps=f"Set paragraph line spacing to {lr.line_spacing} under Format -> Line Spacing.",
                )
            )
        else:
            passed.append(
                PassedCheck(
                    id=next_id("layp"),
                    category="layout_typography",
                    title="Line spacing consistent",
                    detail=f"Body line spacing is ~{doc.dominant_line_spacing}.",
                )
            )

    # 1.7 Cover page, cover logos, cover fields & page numbers
    if lr.cover_page_required:
        if not doc.cover_page_detected:
            issues.append(
                CheckIssue(
                    id=next_id("lay"),
                    category="layout_typography",
                    severity="must_fix",
                    code="MISSING_COVER_PAGE",
                    title="Cover page block is missing",
                    message="The sample starts with a cover page (programme title/organiser/logos) before Section 1.",
                    expected="Dedicated cover page with IIUM/HLP logos and programme details",
                    found="Document starts directly with body headings or lacks cover elements",
                    location="Page 1 (Cover Page)",
                    fix_steps="Insert the official HLP cover page with logos, Proposal Title, Date, Time, Venue, and Organiser.",
                )
            )
        if lr.cover_logos_min > 0 and doc.first_page_image_count < lr.cover_logos_min:
            sev_logo: Severity = "must_fix" if doc.first_page_image_count == 0 else "warning"
            issues.append(
                CheckIssue(
                    id=next_id("lay"),
                    category="layout_typography",
                    severity=sev_logo,
                    code="MISSING_COVER_LOGOS",
                    title=f"Cover page has {doc.first_page_image_count} logo/image(s) (sample has {lr.cover_logos_min})",
                    message="The sample cover page displays official IIUM / HLP header logos.",
                    expected=f"At least {lr.cover_logos_min} logo/image(s) on Cover Page",
                    found=f"{doc.first_page_image_count} image(s) on Page 1",
                    location="Page 1 (Cover Page)",
                    fix_steps="Keep the official IIUM and HLP logos from the sample template at the top of Page 1.",
                )
            )
        elif lr.cover_logos_min > 0:
            passed.append(
                PassedCheck(
                    id=next_id("layp"),
                    category="layout_typography",
                    title="Cover page logo(s) present",
                    detail=f"Found {doc.first_page_image_count} image/logo(s) on Page 1.",
                    location="Page 1",
                )
            )

        if lr.cover_fields_required and len(lr.cover_fields_required) >= 3:
            found_cov_keys = [k.lower() for k in doc.cover_fields.keys()]
            missing_cov = [
                cf for cf in lr.cover_fields_required
                if not any(cf.lower() in fk or fk in cf.lower() for fk in found_cov_keys)
            ]
            if missing_cov:
                issues.append(
                    CheckIssue(
                        id=next_id("lay"),
                        category="layout_typography",
                        severity="warning",
                        code="MISSING_COVER_FIELDS",
                        title=f"Cover page missing {len(missing_cov)} standard field(s)",
                        message="The HLP cover page normally displays Proposal On, Date, Time, Venue, and Organiser.",
                        expected=", ".join(lr.cover_fields_required),
                        found="Missing: " + ", ".join(missing_cov),
                        location="Page 1 (Cover Page)",
                        fix_steps=f"Add {', '.join(missing_cov)} to the cover page layout.",
                    )
                )

    if lr.page_numbers_required and not doc.has_page_numbers and doc.page_count_est >= 2:
        issues.append(
            CheckIssue(
                id=next_id("lay"),
                category="layout_typography",
                severity="warning",
                code="MISSING_PAGE_NUMBERS",
                title="Page numbers not detected in header or footer",
                message="The sample template includes page numbers.",
                expected="Page numbers in header or footer",
                found="No page numbers detected",
                location="Document Header / Footer",
                fix_steps="Insert automatic page numbering via Insert -> Page Number.",
            )
        )

    # =========================================================================
    # LAYER 2: STRUCTURE, TABLES & SIGNATORIES
    # =========================================================================
    sr = rules.structure_rules
    draft_lvl1 = [h for h in doc.headings if h.level == 1]
    draft_by_key: dict[str, list] = {}
    for h in draft_lvl1:
        draft_by_key.setdefault(h.canonical_key, []).append(h)

    # 2.1 Required sections & ordering
    matched_positions: list[tuple[str, int, str]] = []  # (title, draft_index, block_id)
    missing_sections: list[str] = []
    present_sections_count = 0

    def _find_section_match(sec_rule) -> Optional[tuple[int, str]]:
        # 1. Exact canonical key
        for idx, dh in enumerate(draft_lvl1):
            if dh.canonical_key == sec_rule.canonical_key:
                return idx, dh.block_id
        # 2. Split/combined intro+background handling
        if sec_rule.canonical_key == "introduction_background":
            intro_idx = next((i for i, h in enumerate(draft_lvl1) if h.canonical_key == "introduction"), None)
            if intro_idx is not None:
                return intro_idx, draft_lvl1[intro_idx].block_id
            bg_idx = next((i for i, h in enumerate(draft_lvl1) if h.canonical_key == "background"), None)
            if bg_idx is not None:
                return bg_idx, draft_lvl1[bg_idx].block_id
        if sec_rule.canonical_key in ("introduction", "background"):
            comb_idx = next((i for i, h in enumerate(draft_lvl1) if h.canonical_key == "introduction_background"), None)
            if comb_idx is not None:
                return comb_idx, draft_lvl1[comb_idx].block_id
        if sec_rule.canonical_key == "approval_conclusion":
            ac_idx = next((i for i, h in enumerate(draft_lvl1) if h.canonical_key in ("approval", "conclusion")), None)
            if ac_idx is not None:
                return ac_idx, draft_lvl1[ac_idx].block_id
        if sec_rule.canonical_key in ("approval", "conclusion"):
            ac_idx = next((i for i, h in enumerate(draft_lvl1) if h.canonical_key == "approval_conclusion"), None)
            if ac_idx is not None:
                return ac_idx, draft_lvl1[ac_idx].block_id
        # 3. Alias substring match
        for idx, dh in enumerate(draft_lvl1):
            t_low = dh.clean_title.lower()
            if any(al.lower() in t_low or t_low in al.lower() for al in sec_rule.aliases if al):
                return idx, dh.block_id
        # 4. Level-2 subsection fallback (e.g. 6.1 PROGRAMME SCHEDULE)
        sub_hit = next((h for h in doc.headings if h.level == 2 and h.canonical_key == sec_rule.canonical_key), None)
        if sub_hit is not None:
            blk_pos = {b.block_id: i for i, b in enumerate(doc.blocks)}
            s_pos = blk_pos.get(sub_hit.block_id, 0)
            prec = max(0, sum(1 for h in draft_lvl1 if blk_pos.get(h.block_id, 0) < s_pos) - 1)
            return prec, sub_hit.block_id
        # 5. Second "PROGRAMME DETAILS" heading paired with a tentative schedule table
        if sec_rule.canonical_key == "tentative" and any(t.table_type == "tentative" for t in doc.tables):
            det_idxs = [i for i, h in enumerate(draft_lvl1) if h.canonical_key == "details"]
            if len(det_idxs) >= 2:
                return det_idxs[1], draft_lvl1[det_idxs[1]].block_id
        return None

    for sec in sr.required_sections:
        if not sec.required:
            continue
        match = _find_section_match(sec)
        if match is None:
            missing_sections.append(sec.display_title)
            issues.append(
                CheckIssue(
                    id=next_id("str"),
                    category="structure_signatories",
                    severity=sec.severity,
                    code="MISSING_REQUIRED_SECTION",
                    title=f"Missing required section: {sec.display_title}",
                    message=f"Could not find section '{sec.display_title}' from the HLP sample template.",
                    expected=(f"{sec.expected_number}. " if sec.expected_number else "") + sec.display_title,
                    found="Section not found in document headings",
                    location="Document Structure",
                    fix_steps=f"Add the '{sec.display_title}' heading and its corresponding content.",
                )
            )
        else:
            present_sections_count += 1
            matched_positions.append((sec.display_title, match[0], match[1]))

    if not missing_sections and sr.required_sections:
        passed.append(
            PassedCheck(
                id=next_id("strp"),
                category="structure_signatories",
                title=f"All {present_sections_count} required sections present",
                detail="Every required section from the HLP sample proposal was found.",
            )
        )

    # 2.2 Section order check
    if sr.check_section_order and len(matched_positions) >= 2:
        out_of_order = []
        last_idx = -1
        for title, didx, bid in matched_positions:
            if didx < last_idx:
                out_of_order.append((title, bid))
            last_idx = max(last_idx, didx)
        if out_of_order:
            issues.append(
                CheckIssue(
                    id=next_id("str"),
                    category="structure_signatories",
                    severity="warning",
                    code="SECTION_ORDER_MISMATCH",
                    title="Section order differs from the HLP sample",
                    message=f"Section(s) {', '.join(t for t, _ in out_of_order)} appear out of the sample template's sequence.",
                    expected=" -> ".join(s.display_title for s in sr.required_sections if s.required),
                    found=" -> ".join(h.clean_title for h in draft_lvl1),
                    location="Section Headings",
                    fix_steps="Reorder sections to match the HLP sample proposal sequence.",
                    block_id=out_of_order[0][1],
                )
            )
        elif not missing_sections:
            passed.append(
                PassedCheck(
                    id=next_id("strp"),
                    category="structure_signatories",
                    title="Section sequence follows the sample order",
                    detail="All sections appear in the expected order.",
                )
            )

    # 2.3 Section numbering continuity check (gaps & duplicates)
    if sr.check_section_numbering and draft_lvl1:
        parsed_nums: list[tuple[int, str, str]] = []
        for h in draft_lvl1:
            if h.number_prefix:
                try:
                    major = int(float(h.number_prefix))
                    parsed_nums.append((major, h.clean_title, h.block_id))
                except ValueError:
                    pass
        if len(parsed_nums) >= 3:
            gaps: list[str] = []
            for i in range(1, len(parsed_nums)):
                prev_n, _, _ = parsed_nums[i - 1]
                cur_n, cur_t, _ = parsed_nums[i]
                if cur_n - prev_n > 1:
                    gaps.append(f"jumps from {prev_n} to {cur_n} ({cur_t})")
                elif cur_n == prev_n:
                    gaps.append(f"duplicate number {cur_n} ({cur_t})")
            if gaps:
                issues.append(
                    CheckIssue(
                        id=next_id("str"),
                        category="structure_signatories",
                        severity="warning",
                        code="SECTION_NUMBERING_GAP",
                        title="Section numbering has a gap or duplicate number",
                        message="Detected non-consecutive section numbering: " + "; ".join(gaps) + ".",
                        expected="Sequential section numbers (1, 2, 3, ...)",
                        found=", ".join(str(n) for n, _, _ in parsed_nums),
                        location="Section Headings",
                        fix_steps="Renumber section headings sequentially starting from 1 with no skips or duplicates.",
                        block_id=parsed_nums[0][2],
                    )
                )

    # 2.4 Required Tables & Columns
    for req_tbl in sr.required_tables:
        if not req_tbl.required:
            continue
        matching_tbls = [t for t in doc.tables if t.table_type == req_tbl.table_type]
        # Special case: Details can be a 2-col table OR key:value lines under Details heading
        if req_tbl.table_type == "details" and not matching_tbls:
            det_fields, det_bid = _collect_details_fields(doc)
            if len(det_fields) >= 3:
                passed.append(
                    PassedCheck(
                        id=next_id("strp"),
                        category="structure_signatories",
                        title=f"{req_tbl.label} / Details fields present",
                        detail=f"Found {len(det_fields)} structured programme detail fields.",
                        block_id=det_bid,
                    )
                )
                continue

        if not matching_tbls:
            issues.append(
                CheckIssue(
                    id=next_id("str"),
                    category="structure_signatories",
                    severity=req_tbl.severity,
                    code="MISSING_REQUIRED_TABLE",
                    title=f"Missing {req_tbl.label}",
                    message=f"Could not find a {req_tbl.label} matching the sample template.",
                    expected=f"{req_tbl.label}" + (f" with columns: {', '.join(req_tbl.expected_columns)}" if req_tbl.expected_columns else ""),
                    found="Table not found",
                    location="Document Tables",
                    fix_steps=f"Include the {req_tbl.label} from the official HLP sample.",
                )
            )
            continue

        # Check expected columns
        if req_tbl.expected_columns:
            col_pool = matching_tbls
            if req_tbl.table_type == "budget":
                exp_only = [t for t in matching_tbls if getattr(t, "budget_kind", None) != "income"]
                if exp_only:
                    col_pool = exp_only
            all_actual_headers = [h for t in col_pool for h in t.headers]
            missing_cols = [c for c in req_tbl.expected_columns if not _col_semantic_match(c, all_actual_headers)]
            if req_tbl.table_type == "tentative" and missing_cols:
                has_time_sched = _col_semantic_match("time", all_actual_headers) and (
                    _col_semantic_match("activity", all_actual_headers) or _col_semantic_match("tentative", all_actual_headers)
                )
                has_sess_sched = (
                    _col_semantic_match("session", all_actual_headers)
                    and _col_semantic_match("date", all_actual_headers)
                    and (_col_semantic_match("topic", all_actual_headers) or _col_semantic_match("day", all_actual_headers))
                )
                if has_time_sched or has_sess_sched:
                    missing_cols = []
            if missing_cols:
                issues.append(
                    CheckIssue(
                        id=next_id("str"),
                        category="structure_signatories",
                        severity="warning",
                        code="TABLE_MISSING_COLUMNS",
                        title=f"{req_tbl.label} is missing column(s): {', '.join(missing_cols)}",
                        message=f"The sample's {req_tbl.label} includes columns that are missing here.",
                        expected=", ".join(req_tbl.expected_columns),
                        found=", ".join(col_pool[0].headers),
                        location=f"Page {col_pool[0].page_hint} ({req_tbl.label})",
                        fix_steps=f"Add column(s) {', '.join(missing_cols)} to the {req_tbl.label}.",
                        block_id=col_pool[0].block_id,
                    )
                )
            else:
                passed.append(
                    PassedCheck(
                        id=next_id("strp"),
                        category="structure_signatories",
                        title=f"{req_tbl.label} structure verified",
                        detail=f"Found {len(matching_tbls)} table(s) with expected columns.",
                        block_id=matching_tbls[0].block_id,
                    )
                )
        else:
            passed.append(
                PassedCheck(
                    id=next_id("strp"),
                    category="structure_signatories",
                    title=f"{req_tbl.label} present",
                    detail=f"Found {len(matching_tbls)} matching block(s).",
                    block_id=matching_tbls[0].block_id,
                )
            )

    # 2.5 Required Details fields
    if sr.required_details_fields:
        found_details, det_bid = _collect_details_fields(doc)
        missing_det = [df for df in sr.required_details_fields if not _detail_field_match(df, found_details)]
        if missing_det:
            sev_det: Severity = "must_fix" if len(missing_det) >= 3 else "warning"
            issues.append(
                CheckIssue(
                    id=next_id("str"),
                    category="structure_signatories",
                    severity=sev_det,
                    code="MISSING_DETAILS_FIELDS",
                    title=f"Details section missing {len(missing_det)} field(s)",
                    message=f"Missing standard programme detail field(s): {', '.join(missing_det)}.",
                    expected=", ".join(sr.required_details_fields),
                    found=", ".join(found_details) if found_details else "None detected",
                    location="Details of the Programme",
                    fix_steps=f"Add {', '.join(missing_det)} under Details of the Programme.",
                    block_id=det_bid,
                )
            )

    # 2.6 MADANI S.C.R.I.P.T elements if required
    if sr.require_madani_script:
        low_txt = doc.full_text.lower()
        script_terms = ["sustainability", "care", "respect", "innovation", "prosperity", "trust"]
        matched_script = sum(1 for t in script_terms if t in low_txt)
        if "madani" not in low_txt and "s.c.r.i.p.t" not in low_txt and matched_script < 4:
            issues.append(
                CheckIssue(
                    id=next_id("str"),
                    category="structure_signatories",
                    severity="must_fix",
                    code="MISSING_MADANI_SCRIPT",
                    title="MADANI S.C.R.I.P.T impact alignment not found",
                    message="The CCC/MADANI sample requires aligning Programme Impact with IIUM Mission & MADANI S.C.R.I.P.T values.",
                    expected="MADANI S.C.R.I.P.T elements (Sustainability, Care, Respect, Innovation, Prosperity, Trust)",
                    found="MADANI / S.C.R.I.P.T framework not detected in Impact section",
                    location="Programme Impact",
                    fix_steps="Explicitly map the programme's impact to relevant MADANI S.C.R.I.P.T pillars.",
                )
            )
        else:
            passed.append(
                PassedCheck(
                    id=next_id("strp"),
                    category="structure_signatories",
                    title="MADANI S.C.R.I.P.T impact alignment included",
                    detail="Detected MADANI / S.C.R.I.P.T alignment in the proposal.",
                )
            )

    # 2.7 Signatory & Approval Chain (Missing roles, Hierarchy Order, Officer Names/Titles, Date lines)
    if sr.signatory_roles:
        approval_tables = [t for t in doc.tables if t.table_type == "approval"]
        table_app_text = " ".join(" ".join(r) for t in approval_tables for r in t.rows)
        app_para_chunks: list[tuple[str, str]] = []
        in_app = False
        for b in doc.blocks:
            if b.kind == "heading":
                ck = canonicalize_heading_title(b.text)
                if ck in ("approval", "approval_conclusion"):
                    in_app = True
                elif in_app and ck not in ("conclusion", "budget"):
                    break
                continue
            if in_app and b.kind != "table" and (b.text or "").strip():
                app_para_chunks.append((b.block_id, b.text.strip()))
        para_app_blob = " ".join(txt for _, txt in app_para_chunks)
        approval_text = f"{table_app_text} {para_app_blob}".strip()

        sig_pat = re.compile(
            r"(prepared\s*by|checked\s*by|verified\s*by|acknowledge[d]?\s*by|recommended\s*by|supported\s*by|endorsed\s*by|approved\s*by|"
            r"disediakan\s*oleh|disemak\s*oleh|disahkan\s*oleh|disokong\s*oleh|diluluskan\s*oleh)\s*[:,]?",
            re.IGNORECASE,
        )

        def _sig_rank(lbl: str) -> tuple[str, int]:
            low = lbl.lower()
            if "prepared" in low or "disediakan" in low:
                return "Prepared by", 1
            if "checked" in low or "verified" in low or "acknowledge" in low or "disemak" in low or "disahkan" in low:
                return "Checked / Verified by", 2
            if "recommended" in low or "supported" in low or "endorsed" in low or "disokong" in low:
                return "Recommended by", 3
            if "approved" in low or "diluluskan" in low:
                return "Approved by", 4
            return lbl.strip(), 5

        name_noise = {"prof", "dr", "madam", "mdm", "puan", "pn", "encik", "en", "mr", "ms", "mrs", "ir", "ts", "ustaz", "ustazah", "dato", "datin", "datuk", "tan", "sri", "emeritus", "binti", "bt", "bin", "b", "hj", "hjh"}

        def _clean_name_toks(s: str) -> list[str]:
            s_c = re.sub(r"[\u200b\u200c\u200d\ufeff’'`.,()\-]", " ", s or "").lower()
            return [w for w in (re.sub(r"[^a-z0-9]", "", t) for t in s_c.split()) if len(w) >= 2 and w not in name_noise]

        def _ed1(a: str, b: str) -> bool:
            if a == b:
                return True
            if abs(len(a) - len(b)) > 1:
                return False
            diffs = i = j = 0
            while i < len(a) and j < len(b):
                if a[i] == b[j]:
                    i += 1
                    j += 1
                else:
                    diffs += 1
                    if diffs > 1:
                        return False
                    if len(a) > len(b):
                        i += 1
                    elif len(b) > len(a):
                        j += 1
                    else:
                        i += 1
                        j += 1
            return diffs + (len(a) - i) + (len(b) - j) <= 1

        def _person_matches(exp_name: str, blob: str) -> bool:
            etoks = _clean_name_toks(exp_name)
            btoks = _clean_name_toks(blob)
            if not etoks:
                return True
            ec, bc = "".join(etoks), "".join(btoks)
            if ec in bc or bc in ec:
                return True
            hits = sum(1 for et in etoks if any(bt == et or (len(et) >= 5 and len(bt) >= 5 and _ed1(et, bt)) for bt in btoks))
            return (hits / len(etoks)) >= 0.7

        stop_title_words = {"iium", "gombak", "campus", "centre", "the", "and", "for"}

        def _title_matches(exp_title: str, blob: str) -> bool:
            el = exp_title.lower()
            bl = blob.lower()
            if "secretary" in el and "programme manager" not in el and "program manager" not in el:
                return "secretary" in bl
            if re.search(r"(lecturer|trainer|instructor|facilitator)", el):
                return bool(re.search(r"(lecturer|trainer|instructor|facilitator|advisor|head.*huffaz|head.*\bhlp\b)", bl))
            if "deputy director" in el:
                return "deputy director" in bl
            if re.search(r"(finance director|executive finance)", el):
                return bool(re.search(r"(finance director|executive finance|finance division)", bl))
            if "deputy rector" in el:
                return "deputy rector" in bl
            if re.search(r"\brector\b", el) and "deputy" not in el:
                return bool(re.search(r"\brector\b", bl) and "deputy rector" not in bl)
            el_no_asst = re.sub(r"(?:senior\s+)?assistant\s+director", "", el)
            if re.search(r"(senior assistant director|administrative officer|ccc|credited co-curricular)", el) and "director" not in el_no_asst:
                if re.search(r"(senior assistant director|assistant director|administrative officer|sen\.\s*administrative|credited co-curricular|\bccc\b)", bl):
                    return True
            if "director" in el and "assistant" not in el and "deputy" not in el and "finance" not in el:
                if re.search(r"\bdirector\b", bl) and "assistant director" not in bl and "deputy director" not in bl and "finance director" not in bl:
                    return True
            if re.search(r"\bhead\b", el) and re.search(r"\bhead\b", bl) and re.search(r"(huffaz|\bhlp\b)", bl):
                return True
            if re.search(r"(programme manager|program manager)", el) and re.search(r"(programme manager|program manager|secretary|project manager)", bl):
                return True
            if re.search(r"(ameerah|president|exco)", el) and re.search(r"(ameerah|ameer|president|exco|huffaz leadership)", bl):
                return True
            twords = [w for w in re.sub(r"[^a-z0-9\s]", " ", el).split() if len(w) >= 4 and w not in stop_title_words]
            return True if not twords else any(w in bl for w in twords)

        parsed_cells: list[dict] = []
        for t in approval_tables:
            for row in t.rows:
                for cell in row:
                    if not cell.strip():
                        continue
                    ms = sig_pat.search(cell)
                    if not ms:
                        continue
                    rl, rnk = _sig_rank(ms.group(1))
                    parsed_cells.append(
                        {
                            "role_label": rl,
                            "rank": rnk,
                            "has_date": bool(re.search(r"\b(date|tarikh)\b", cell, re.IGNORECASE)),
                            "raw_cell": cell,
                            "block_id": t.block_id,
                        }
                    )

        existing_norms = [re.sub(r"[^a-z0-9]", "", pc["raw_cell"].lower()) for pc in parsed_cells]
        sig_matches = list(sig_pat.finditer(para_app_blob))
        for idx, m in enumerate(sig_matches):
            seg_start = m.start()
            seg_end = sig_matches[idx + 1].start() if idx + 1 < len(sig_matches) else len(para_app_blob)
            seg_text = para_app_blob[seg_start:seg_end].strip()
            after_lbl_norm = re.sub(r"[^a-z0-9]", "", para_app_blob[m.end():seg_end].lower())
            seg_norm = re.sub(r"[^a-z0-9]", "", seg_text.lower())
            already_present = False
            if after_lbl_norm and any((after_lbl_norm[:24] in ex) or (seg_norm and seg_norm in ex) for ex in existing_norms):
                already_present = True
            elif not after_lbl_norm and seg_norm and any(seg_norm in ex for ex in existing_norms):
                already_present = True
            if not already_present and seg_text:
                rl, rnk = _sig_rank(m.group(1))
                parsed_cells.append(
                    {
                        "role_label": rl,
                        "rank": rnk,
                        "has_date": bool(re.search(r"\b(date|tarikh)\b", seg_text, re.IGNORECASE)),
                        "raw_cell": seg_text,
                        "block_id": app_para_chunks[0][0] if app_para_chunks else (approval_tables[0].block_id if approval_tables else None),
                    }
                )

        app_low = approval_text.lower()
        app_block_id = approval_tables[0].block_id if approval_tables else (app_para_chunks[0][0] if app_para_chunks else None)

        if sr.check_signatory_order and len(parsed_cells) >= 2:
            max_rank = 0
            ooo_sigs: list[str] = []
            for pc in parsed_cells:
                if pc["rank"] <= 4 and pc["rank"] < max_rank:
                    ooo_sigs.append(pc["role_label"])
                if pc["rank"] <= 4:
                    max_rank = max(max_rank, pc["rank"])
            if ooo_sigs:
                issues.append(
                    CheckIssue(
                        id=next_id("sig"),
                        category="structure_signatories",
                        severity="must_fix",
                        code="SIGNATORY_ORDER_WRONG",
                        title="Approval signatory chain is out of hierarchy order",
                        message=f"Found '{', '.join(ooo_sigs)}' appearing after a higher approval level.",
                        expected="Prepared by -> Checked / Verified by -> Recommended by -> Approved by",
                        found=" -> ".join(c["role_label"] for c in parsed_cells),
                        location="Approval / Endorsement Section",
                        fix_steps="Arrange signature boxes in strict approval order: Prepared by -> Checked/Verified by -> Recommended by -> Approved by.",
                        block_id=app_block_id,
                    )
                )

        role_counts: dict[str, int] = {}
        for r in sr.signatory_roles:
            if r.required:
                role_counts[r.role_label] = role_counts.get(r.role_label, 0) + 1

        missing_roles: list[str] = []
        for role in sr.signatory_roles:
            if not role.required:
                continue
            candidates = [role.role_label] + role.aliases
            matching_cells = [
                pc for pc in parsed_cells
                if pc["role_label"] == role.role_label or any(c.lower() in pc["raw_cell"].lower() for c in candidates if c)
            ]
            slot_missing = False
            if (
                role_counts.get(role.role_label, 0) > 1
                and len(matching_cells) < role_counts[role.role_label]
                and role.expected_person_hint
            ):
                p_hit = any(_person_matches(role.expected_person_hint, pc["raw_cell"]) for pc in matching_cells)
                t_hit = bool(
                    role.expected_title_hint
                    and any(_title_matches(role.expected_title_hint, pc["raw_cell"]) for pc in matching_cells)
                )
                if not p_hit and not t_hit:
                    slot_missing = True

            if (not matching_cells and not any(c.lower() in app_low for c in candidates if c)) or slot_missing:
                missing_roles.append(role.role_label)
                slot_desc = f" ({role.expected_title_hint or role.expected_person_hint})" if slot_missing else ""
                issues.append(
                    CheckIssue(
                        id=next_id("sig"),
                        category="structure_signatories",
                        severity=role.severity,
                        code="MISSING_SIGNATORY_ROLE",
                        title=f"Missing approval signatory: {role.role_label}{slot_desc}",
                        message=f"The sample's Approval section includes '{role.role_label}{slot_desc}', which was not found in your Approval block.",
                        expected=role.role_label + (f" ({role.expected_title_hint})" if role.expected_title_hint else ""),
                        found="Signatory role not found in Approval section",
                        location="Approval / Endorsement Section",
                        fix_steps=f"Add a '{role.role_label}' signature block" + (f" for {role.expected_person_hint}" if role.expected_person_hint else "") + ".",
                        block_id=app_block_id,
                    )
                )
            else:
                best_cell = matching_cells[0] if matching_cells else None
                if role.expected_person_hint and len(matching_cells) > 1:
                    hit = next((pc for pc in matching_cells if _person_matches(role.expected_person_hint, pc["raw_cell"])), None)
                    if hit:
                        best_cell = hit
                match_blob = best_cell["raw_cell"] if best_cell else (" ".join(c["raw_cell"] for c in matching_cells) if matching_cells else app_low)
                all_role_blob = " ".join(c["raw_cell"] for c in matching_cells) if matching_cells else app_low
                cell_bid = best_cell["block_id"] if best_cell else app_block_id
                if role.expected_person_hint and not _person_matches(role.expected_person_hint, all_role_blob):
                    issues.append(
                        CheckIssue(
                            id=next_id("sig"),
                            category="structure_signatories",
                            severity="warning",
                            code="SIGNATORY_PERSON_DIFFERS",
                            title=f"Verify signatory name for {role.role_label}",
                            message=f"The sample lists '{role.expected_person_hint}' under {role.role_label}, which was not found verbatim.",
                            expected=role.expected_person_hint,
                            found="Different name or placeholder in Approval block",
                            location="Approval / Endorsement Section",
                            fix_steps=f"Confirm the current official holder for {role.role_label} (sample lists {role.expected_person_hint}).",
                            block_id=cell_bid,
                        )
                    )
                if sr.check_signatory_titles and role.expected_title_hint and "[position]" not in role.expected_title_hint.lower():
                    if not _title_matches(role.expected_title_hint, match_blob):
                        issues.append(
                            CheckIssue(
                                id=next_id("sig"),
                                category="structure_signatories",
                                severity="warning",
                                code="SIGNATORY_TITLE_MISMATCH",
                                title=f"Verify officer designation for {role.role_label}",
                                message=f"Sample specifies '{role.expected_title_hint}' for this signatory slot.",
                                expected=role.expected_title_hint,
                                found="Officer designation differs or not detected",
                                location="Approval / Endorsement Section",
                                fix_steps=f"Confirm officer designation under '{role.role_label}' matches CCC requirements.",
                                block_id=cell_bid,
                            )
                        )

        if sr.check_signatory_dates and parsed_cells:
            missing_dates = [c for c in parsed_cells if not c["has_date"]]
            if missing_dates:
                issues.append(
                    CheckIssue(
                        id=next_id("sig"),
                        category="structure_signatories",
                        severity="warning",
                        code="SIGNATORY_MISSING_DATE_LINE",
                        title=f"{len(missing_dates)} signatory box(es) missing a Date field",
                        message="Every approval signature box requires a Date line.",
                        expected="Date: field inside each approval box",
                        found=", ".join(c["role_label"] for c in missing_dates),
                        location="Approval / Endorsement Section",
                        fix_steps="Add 'Date:' inside each approval signature cell.",
                        block_id=missing_dates[0]["block_id"],
                    )
                )

        if not missing_roles:
            passed.append(
                PassedCheck(
                    id=next_id("strp"),
                    category="structure_signatories",
                    title="Approval signatory chain complete",
                    detail="Found all required signatory roles (" + ", ".join(r.role_label for r in sr.signatory_roles if r.required) + ").",
                    block_id=app_block_id,
                )
            )

    # =========================================================================
    # LAYER 3: PRACTICAL SANITY CHECKS
    # =========================================================================
    san_issues, san_passed = run_sanity_checks(doc, rules.sanity_rules, reference_date=reference_date)
    issues.extend(san_issues)
    passed.extend(san_passed)

    return issues, passed


def assemble_check_response(
    *,
    template_id: str,
    template_name: str,
    doc: ParsedDocument,
    rules: RuleSet,
    issues: list[CheckIssue],
    passed_checks: list[PassedCheck],
    ai_review: AIReviewSummary,
    whatsapp_summary: str,
) -> CheckResponse:
    cat_meta = [
        ("layout_typography", "Layout & Typography", 0.30 if ai_review.status != "completed" else 0.25),
        ("structure_signatories", "Structure & Signatories", 0.40 if ai_review.status != "completed" else 0.35),
        ("sanity_checks", "Practical Sanity Checks", 0.30 if ai_review.status != "completed" else 0.25),
        ("ai_content", "AI Content & Language", 0.0 if ai_review.status != "completed" else 0.15),
    ]

    category_scores: list[CategoryScore] = []
    weighted_sum = 0.0
    weight_total = 0.0

    for cat_key, cat_label, weight in cat_meta:
        cat_issues = [i for i in issues if i.category == cat_key]
        cat_passed = [p for p in passed_checks if p.category == cat_key]
        mf = sum(1 for i in cat_issues if i.severity == "must_fix")
        wn = sum(1 for i in cat_issues if i.severity == "warning")

        if cat_key == "ai_content" and ai_review.status != "completed":
            summary = (
                "AI review skipped — no API key configured (deterministic checks complete)."
                if ai_review.status == "skipped_no_key"
                else ("AI review disabled for this check." if ai_review.status == "skipped_disabled" else f"AI review unavailable: {ai_review.error_message or 'error'}")
            )
            category_scores.append(
                CategoryScore(
                    category="ai_content",
                    label=cat_label,
                    score=100,
                    status="skipped",
                    must_fix_count=0,
                    warning_count=0,
                    passed_count=0,
                    summary=summary,
                )
            )
            continue

        score = max(0, min(100, 100 - (mf * 18) - (wn * 6)))
        status = "fail" if mf > 0 else ("warning" if wn > 0 else "pass")
        if mf == 0 and wn == 0:
            summary = f"All {len(cat_passed)} check(s) passed."
        else:
            parts = []
            if mf:
                parts.append(f"{mf} must-fix")
            if wn:
                parts.append(f"{wn} warning(s)")
            summary = ", ".join(parts) + "."

        category_scores.append(
            CategoryScore(
                category=cat_key,  # type: ignore[arg-type]
                label=cat_label,
                score=score,
                status=status,  # type: ignore[arg-type]
                must_fix_count=mf,
                warning_count=wn,
                passed_count=len(cat_passed),
                summary=summary,
            )
        )
        weighted_sum += score * weight
        weight_total += weight

    overall_score = round(weighted_sum / weight_total) if weight_total > 0 else 100
    must_fix_count = sum(1 for i in issues if i.severity == "must_fix")
    warning_count = sum(1 for i in issues if i.severity == "warning")
    info_count = sum(1 for i in issues if i.severity == "info")

    if must_fix_count == 0 and overall_score >= rules.verdict_thresholds.ready_min_score:
        verdict = "ready"
        verdict_label = "Ready for HLP / CCC Submission"
        verdict_summary = (
            "Your proposal adheres to the selected HLP sample format with zero critical errors."
            + (" Review minor warnings before final export." if warning_count else "")
        )
    elif must_fix_count <= rules.verdict_thresholds.minor_max_must_fix and overall_score >= 60:
        verdict = "minor_revision"
        verdict_label = "Minor Revisions Needed"
        verdict_summary = (
            f"Close to submission-ready: resolve {must_fix_count} must-fix item(s) and {warning_count} warning(s) below."
        )
    else:
        verdict = "major_revision"
        verdict_label = "Needs Major Revision"
        verdict_summary = (
            f"Found {must_fix_count} must-fix issue(s) and {warning_count} warning(s) that would risk rejection by HLP / CCC."
        )

    # Map issues onto preview blocks for side-by-side inline highlights
    block_issue_map: dict[str, list[CheckIssue]] = {}
    for iss in issues:
        if iss.block_id:
            block_issue_map.setdefault(iss.block_id, []).append(iss)

    preview_blocks: list[PreviewBlock] = []
    for b in doc.blocks:
        if b.kind == "page_break":
            continue
        linked = block_issue_map.get(b.block_id, [])
        highest: Optional[Severity] = None
        if linked:
            highest = max(linked, key=lambda x: _SEVERITY_RANK[x.severity]).severity
        preview_blocks.append(
            PreviewBlock(
                block_id=b.block_id,
                kind=b.kind,
                page_hint=b.page_hint,
                text=b.text,
                style_name=b.style_name,
                font_family=b.font_family,
                font_size_pt=b.font_size_pt,
                is_bold=b.is_bold,
                alignment=b.alignment,
                image_count=b.image_count,
                table_type=b.table_type,
                rows=b.rows,
                issue_ids=[x.id for x in linked],
                highest_severity=highest,
            )
        )

    # Sort issues: must_fix first, then warning, then info
    sorted_issues = sorted(issues, key=lambda x: -_SEVERITY_RANK[x.severity])

    return CheckResponse(
        template_id=template_id,
        template_name=template_name,
        draft_filename=doc.filename,
        draft_file_type=doc.file_type,
        checked_at=datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        overall_score=overall_score,
        verdict=verdict,  # type: ignore[arg-type]
        verdict_label=verdict_label,
        verdict_summary=verdict_summary,
        must_fix_count=must_fix_count,
        warning_count=warning_count,
        info_count=info_count,
        passed_count=len(passed_checks),
        category_scores=category_scores,
        issues=sorted_issues,
        passed_checks=passed_checks,
        preview_blocks=preview_blocks,
        ai_review=ai_review,
        whatsapp_summary=whatsapp_summary,
        metadata={
            "page_size": f"{doc.primary_page.width_mm:.0f} × {doc.primary_page.height_mm:.0f} mm",
            "margins_in": {
                "top": doc.primary_page.margin_top_in,
                "bottom": doc.primary_page.margin_bottom_in,
                "left": doc.primary_page.margin_left_in,
                "right": doc.primary_page.margin_right_in,
            },
            "margins_estimated": doc.primary_page.margins_estimated,
            "dominant_font": doc.dominant_body_font,
            "dominant_size_pt": doc.dominant_body_size_pt,
            "page_count_est": doc.page_count_est,
            "sections_found": len([h for h in doc.headings if h.level == 1]),
            "tables_found": len(doc.tables),
        },
    )
