from __future__ import annotations

import os
import re
from collections import Counter
from typing import Optional

import pymupdf
import pdfplumber

from backend.parser.docx_parser import (
    _BLANK_LINE_RE,
    _COVER_LABEL_RE,
    _SECTION_KEYWORDS,
    _classify_table,
)
from backend.parser.schema import (
    PageMetrics,
    ParsedBlock,
    ParsedDocument,
    ParsedHeading,
    ParsedTable,
    canonicalize_heading_title,
    classify_budget_kind,
    normalize_font_name,
    strip_heading_prefix_and_notes,
)

_PT_TO_MM = 25.4 / 72.0
_PT_TO_IN = 1.0 / 72.0
_PDF_DATE_RE = re.compile(
    r"\b(\d{1,2}\s+(?:jan|january|januari|feb|february|februari|mar|march|mac|apr|april|may|mei|jun|june|jul|july|julai|aug|august|ogos|sep|sept|september|oct|october|oktober|nov|november|dec|december|disember)\.?\s+\d{4}|\d{1,2}/\d{1,2}/\d{4})\b",
    re.IGNORECASE,
)


def _compact_table_rows(rows: list[list[str]]) -> list[list[str]]:
    non_empty_rows = [r for r in rows if any(c.strip() for c in r)]
    if not non_empty_rows:
        return []
    max_cols = max(len(r) for r in non_empty_rows)
    padded = [r + [""] * (max_cols - len(r)) for r in non_empty_rows]
    keep_cols = [c for c in range(max_cols) if any(r[c].strip() for r in padded)]
    if not keep_cols:
        return []
    compacted = [[r[c] for c in keep_cols] for r in padded]
    if len(compacted) >= 2 and len(compacted[0]) >= 3:
        changed = True
        while changed and len(compacted[0]) >= 3:
            changed = False
            ncols = len(compacted[0])
            for c in range(ncols - 1):
                if all(not (r[c].strip() and r[c + 1].strip()) for r in compacted):
                    for r in compacted:
                        r[c] = r[c].strip() or r[c + 1].strip()
                        del r[c + 1]
                    changed = True
                    break
    return compacted


def parse_pdf(file_path: str, filename: Optional[str] = None) -> ParsedDocument:
    fname = filename or os.path.basename(file_path)
    doc = pymupdf.open(file_path)

    pages_metrics: list[PageMetrics] = []
    blocks: list[ParsedBlock] = []
    headings: list[ParsedHeading] = []
    tables: list[ParsedTable] = []
    cover_fields: dict[str, str] = {}
    template_notes_found: list[str] = []

    font_dist: Counter[str] = Counter()
    size_dist: Counter[str] = Counter()

    first_page_image_count = 0
    total_image_count = 0
    has_header_text = False
    has_footer_text = False
    has_page_numbers = False

    block_counter = 0
    passed_cover = False
    pending_cover_label: Optional[str] = None
    saw_proposal_bare = False
    last_heading_ctx: Optional[str] = None
    last_para_ctx: str = ""

    # First collect pdfplumber tables per page so we can include them per page
    plumber_tables_by_page: dict[int, list[dict]] = {}
    try:
        with pdfplumber.open(file_path) as pdoc:
            for pidx, page in enumerate(pdoc.pages):
                found_tbls = page.find_tables() or []
                cleaned_tables: list[dict] = []
                for tbl_obj in found_tbls:
                    raw_tbl = tbl_obj.extract() or []
                    rows = [
                        [re.sub(r"[\u200b\u200c\u200d\ufeff]", "", re.sub(r"\s+", " ", (cell or ""))).strip() for cell in row]
                        for row in raw_tbl
                        if row
                    ]
                    compacted = _compact_table_rows(rows)
                    if compacted:
                        cleaned_tables.append({"rows": compacted, "top": float(tbl_obj.bbox[1])})
                plumber_tables_by_page[pidx] = cleaned_tables
    except Exception:
        plumber_tables_by_page = {}

    for pidx in range(len(doc)):
        page = doc[pidx]
        rect = page.rect
        w_mm = round(rect.width * _PT_TO_MM, 2)
        h_mm = round(rect.height * _PT_TO_MM, 2)
        orient = "landscape" if rect.width > rect.height else "portrait"

        imgs = page.get_images(full=True)
        total_image_count += len(imgs)
        if pidx == 0:
            first_page_image_count = len(imgs)

        page_dict = page.get_text("dict")
        # Estimate margins from text blocks outside extreme top/bottom 5% header/footer band
        x0s, x1s, y0s, y1s = [], [], [], []
        page_lines: list[dict] = []

        raw_spans: list[dict] = []
        for blk in page_dict.get("blocks", []):
            if blk.get("type") != 0:
                continue
            for line in blk.get("lines", []):
                for s in line.get("spans", []):
                    stxt = re.sub(r"[\u200b\u200c\u200d\ufeff]", "", s.get("text", ""))
                    if not stxt.strip():
                        continue
                    sbox = s.get("bbox") or line["bbox"]
                    raw_spans.append(
                        {
                            "text": stxt,
                            "bbox": sbox,
                            "font": s.get("font"),
                            "size": float(s.get("size", 12.0)),
                            "flags": s.get("flags", 0),
                        }
                    )

        buckets: list[dict] = []
        for sp in sorted(raw_spans, key=lambda x: ((x["bbox"][1] + x["bbox"][3]) / 2.0, x["bbox"][0])):
            ymid = (sp["bbox"][1] + sp["bbox"][3]) / 2.0
            placed = False
            for bk in buckets:
                if abs(ymid - bk["ymid"]) <= 4.0:
                    bk["spans"].append(sp)
                    bk["ymid"] = sum((x["bbox"][1] + x["bbox"][3]) / 2.0 for x in bk["spans"]) / len(bk["spans"])
                    placed = True
                    break
            if not placed:
                buckets.append({"ymid": ymid, "spans": [sp]})
        buckets.sort(key=lambda b: b["ymid"])

        for bk in buckets:
            spans = sorted(bk["spans"], key=lambda x: x["bbox"][0])
            parts = [spans[0]["text"]]
            prev_x1 = spans[0]["bbox"][2]
            for s in spans[1:]:
                gap = s["bbox"][0] - prev_x1
                if gap > max(1.8, s["size"] * 0.16) and not parts[-1].endswith(" ") and not s["text"].startswith(" "):
                    parts.append(" ")
                parts.append(s["text"])
                prev_x1 = max(prev_x1, s["bbox"][2])
            line_text = re.sub(r"\s+", " ", "".join(parts)).strip()
            if not line_text:
                continue
            lx0 = min(s["bbox"][0] for s in spans)
            ly0 = min(s["bbox"][1] for s in spans)
            lx1 = max(s["bbox"][2] for s in spans)
            ly1 = max(s["bbox"][3] for s in spans)

            if ly0 < rect.height * 0.055:
                has_header_text = True
                if re.search(r"^(?:page\s*)?\d+(?:\s*(?:/|of)\s*\d+)?$", line_text, re.IGNORECASE):
                    has_page_numbers = True
            elif ly1 > rect.height * 0.935:
                has_footer_text = True
                if re.search(r"^(?:page\s*)?\d+(?:\s*(?:/|of)\s*\d+)?$", line_text, re.IGNORECASE):
                    has_page_numbers = True
            else:
                x0s.append(lx0)
                x1s.append(lx1)
                y0s.append(ly0)
                y1s.append(ly1)

            span_fonts: Counter[str] = Counter()
            span_sizes: Counter[float] = Counter()
            bold_chars = 0
            total_chars = 0
            for s in spans:
                stxt = s["text"].strip()
                if not stxt:
                    continue
                w = len(stxt)
                fn = normalize_font_name(s.get("font"))
                if fn:
                    span_fonts[fn] += w
                sz = round(s["size"], 1)
                span_sizes[sz] += w
                raw_fn = (s.get("font") or "").lower()
                if (s["flags"] & 16) or "bold" in raw_fn:
                    bold_chars += w
                total_chars += w

            page_lines.append(
                {
                    "text": line_text,
                    "bbox": (lx0, ly0, lx1, ly1),
                    "font": span_fonts.most_common(1)[0][0] if span_fonts else None,
                    "size": span_sizes.most_common(1)[0][0] if span_sizes else None,
                    "bold": (bold_chars >= total_chars * 0.6) if total_chars else False,
                }
            )

        m_left = round(min(x0s) * _PT_TO_IN, 2) if x0s else 1.0
        m_right = round((rect.width - max(x1s)) * _PT_TO_IN, 2) if x1s else 1.0
        m_top = round(min(y0s) * _PT_TO_IN, 2) if y0s else 1.0
        m_bottom = round((rect.height - max(y1s)) * _PT_TO_IN, 2) if y1s else 1.0
        pages_metrics.append(
            PageMetrics(
                width_mm=w_mm,
                height_mm=h_mm,
                orientation="landscape" if orient == "landscape" else "portrait",
                margin_top_in=max(0.0, m_top),
                margin_bottom_in=max(0.0, m_bottom),
                margin_left_in=max(0.0, m_left),
                margin_right_in=max(0.0, m_right),
                section_count=len(doc),
                margins_estimated=True,
            )
        )

        # Group non-header/footer lines into logical blocks and detect headings
        if pidx == 0 and len(imgs) > 0 and (not page_lines or page_lines[0]["bbox"][1] > 80):
            block_id = f"b-{block_counter}"
            block_counter += 1
            blocks.append(
                ParsedBlock(
                    block_id=block_id,
                    kind="cover_field",
                    page_hint=1,
                    text=f"[{len(imgs)} logo/image(s) on cover page]",
                    image_count=len(imgs),
                )
            )

        for ln in page_lines:
            text = ln["text"]
            ly0, ly1 = ln["bbox"][1], ln["bbox"][3]
            is_hdr_band = ly0 < rect.height * 0.055 or ly1 > rect.height * 0.935
            if is_hdr_band and not re.match(r"^\s*\d+(?:\.\d+)?[\.\)]?\s+[A-Za-z]", text):
                continue

            is_bold = ln["bold"]
            font = ln["font"]
            size = ln["size"]

            # Heading check for PDF
            is_heading = False
            h_level = 1
            low = text.lower()
            is_time_or_ident = (
                bool(re.match(r"^\d{1,2}[.:]\d{2}\s*(?:a\.?m\.?|p\.?m\.?)", text, re.IGNORECASE))
                or bool(re.search(r"\b\d{7}\b", text))
                or bool(re.search(r"\b01\d[- ]?\d{7,8}\b", text))
            )
            num_prefix, core_clean = strip_heading_prefix_and_notes(text)
            if not is_time_or_ident and not text.startswith("*"):
                if re.match(r"^(?:appendix\b|speaker['’]?s\s+background|background\s+of\s+speaker)", text, re.IGNORECASE):
                    is_heading = True
                    h_level = 2
                elif num_prefix is not None and len(text) <= 160:
                    if re.search(r"\.[1-9]", num_prefix):
                        is_heading = True
                        h_level = 2
                    elif not _BLANK_LINE_RE.match(core_clean):
                        if text.endswith(":") and not any(k in core_clean.lower() for k in _SECTION_KEYWORDS):
                            pass
                        else:
                            alpha = [c for c in core_clean if c.isalpha()]
                            up_ratio = (sum(1 for c in alpha if c.isupper()) / len(alpha)) if alpha else 0.0
                            if (is_bold or up_ratio >= 0.65) and not core_clean.lower().startswith("to "):
                                is_heading = True
                            elif any(k in core_clean.lower() for k in _SECTION_KEYWORDS) and len(core_clean.split()) <= 12:
                                is_heading = True
                elif len(core_clean) <= 90:
                    alpha = [c for c in core_clean if c.isalpha()]
                    up_ratio = (sum(1 for c in alpha if c.isupper()) / len(alpha)) if alpha else 0.0
                    if up_ratio >= 0.85 and not text.endswith(":") and any(k in core_clean.lower() for k in _SECTION_KEYWORDS):
                        is_heading = True
                        if low.rstrip(":") in ("expenses", "fees"):
                            h_level = 2

            kind = "paragraph"
            if is_heading and h_level == 1:
                passed_cover = True
                pending_cover_label = None
                saw_proposal_bare = False
                kind = "heading"
            elif is_heading and h_level == 2:
                kind = "heading"
            elif not passed_cover and pidx == 0:
                m_cov = _COVER_LABEL_RE.match(text)
                is_bp = bool(re.search(r"(international islamic university|huffaz leadership|credited co-curricular|tawhidic|ummatic)", text, re.IGNORECASE))
                if m_cov:
                    kind = "cover_field"
                    lbl = m_cov.group(1).strip().title()
                    val = m_cov.group(2).strip()
                    if val:
                        cover_fields[lbl] = val
                        pending_cover_label = None
                        saw_proposal_bare = False
                    else:
                        cover_fields.setdefault(lbl, "")
                        pending_cover_label = lbl
                        saw_proposal_bare = bool(re.match(r"^proposal\s*on$", text.strip(), re.IGNORECASE))
                elif pending_cover_label:
                    kind = "cover_field"
                    cover_fields[pending_cover_label] = text
                    pending_cover_label = None
                    saw_proposal_bare = False
                elif saw_proposal_bare and 6 <= len(text) <= 150:
                    kind = "cover_field"
                    cover_fields["Proposal On"] = text
                    saw_proposal_bare = False
                elif _PDF_DATE_RE.search(text) and "Date" not in cover_fields and len(text) < 70:
                    kind = "cover_field"
                    cover_fields["Date"] = text
                elif not _BLANK_LINE_RE.match(text) and not is_bp and "Proposal On" not in cover_fields and 8 <= len(text) <= 140:
                    kind = "cover_field"
                    cover_fields["Proposal On"] = text

            block_id = f"b-{block_counter}"
            block_counter += 1

            if kind == "heading" and h_level == 1:
                num_prefix, clean_title = strip_heading_prefix_and_notes(text)
                alpha = [c for c in clean_title if c.isalpha()]
                is_upper = (sum(1 for c in alpha if c.isupper()) / len(alpha) >= 0.75) if alpha else False
                headings.append(
                    ParsedHeading(
                        block_id=block_id,
                        raw_text=text,
                        clean_title=clean_title,
                        canonical_key=canonicalize_heading_title(clean_title),
                        number_prefix=num_prefix,
                        level=1,
                        page_hint=pidx + 1,
                        is_bold=is_bold,
                        is_uppercase=is_upper,
                        font_family=font,
                        font_size_pt=size,
                    )
                )
                last_heading_ctx = clean_title
                last_para_ctx = ""
            elif kind == "heading" and h_level == 2:
                _, clean_title = strip_heading_prefix_and_notes(text)
                headings.append(
                    ParsedHeading(
                        block_id=block_id,
                        raw_text=text,
                        clean_title=clean_title,
                        canonical_key=canonicalize_heading_title(clean_title),
                        number_prefix=None,
                        level=2,
                        page_hint=pidx + 1,
                        is_bold=is_bold,
                        is_uppercase=False,
                        font_family=font,
                        font_size_pt=size,
                    )
                )
                last_para_ctx = text
            else:
                last_para_ctx = text

            if kind == "paragraph" and not _BLANK_LINE_RE.match(text) and not text.startswith("*"):
                if font:
                    font_dist[font] += 1
                if size:
                    size_dist[f"{size:g}"] += 1

            if text.startswith("*") or re.search(r"\[(introduce|position|insert|write|name)", text, re.IGNORECASE):
                template_notes_found.append(text)

            blocks.append(
                ParsedBlock(
                    block_id=block_id,
                    kind=kind,  # type: ignore[arg-type]
                    page_hint=pidx + 1,
                    text=text,
                    font_family=font,
                    font_size_pt=size,
                    is_bold=is_bold,
                    is_heading_candidate=(kind == "heading"),
                )
            )

        # Append extracted tables for this page
        for tinfo in plumber_tables_by_page.get(pidx, []):
            rows = tinfo["rows"]
            tbl_top = tinfo["top"]
            prec_ctx = [
                ln["text"]
                for ln in page_lines
                if ln["bbox"][3] <= tbl_top + 6.0
                and (
                    re.match(r"^\d+(?:\.\d+)?\s+[A-Za-z]", ln["text"])
                    or any(
                        k in ln["text"].lower()
                        for k in ("expenses", "return on investment", "income", "fees", "committee", "tentative", "schedule", "details")
                    )
                )
            ]
            tbl_para_ctx = prec_ctx[-1] if prec_ctx else last_para_ctx
            headers = rows[0] if rows else []
            ttype = _classify_table(headers, rows, last_heading_ctx)
            b_kind = classify_budget_kind(last_heading_ctx, tbl_para_ctx, rows) if ttype == "budget" else None
            block_id = f"b-{block_counter}"
            block_counter += 1
            tables.append(
                ParsedTable(
                    block_id=block_id,
                    table_type=ttype,  # type: ignore[arg-type]
                    budget_kind=b_kind,
                    heading_context=last_heading_ctx,
                    prev_paragraph_context=tbl_para_ctx,
                    headers=headers,
                    rows=rows,
                    page_hint=pidx + 1,
                )
            )
            blocks.append(
                ParsedBlock(
                    block_id=block_id,
                    kind="table",
                    page_hint=pidx + 1,
                    text="\n".join(" | ".join(r) for r in rows),
                    table_type=ttype,
                    budget_kind=b_kind,
                    rows=rows,
                )
            )

    page_count = len(doc)
    doc.close()

    if not pages_metrics:
        pages_metrics = [PageMetrics(margins_estimated=True)]

    # Use body pages (skip cover if >1 pages) for primary margin estimate
    margin_pool = pages_metrics[1:] if len(pages_metrics) > 1 else pages_metrics
    primary = PageMetrics(
        width_mm=pages_metrics[0].width_mm,
        height_mm=pages_metrics[0].height_mm,
        orientation=pages_metrics[0].orientation,
        margin_top_in=round(min(p.margin_top_in for p in margin_pool), 2),
        margin_bottom_in=round(min(p.margin_bottom_in for p in margin_pool), 2),
        margin_left_in=round(min(p.margin_left_in for p in margin_pool), 2),
        margin_right_in=round(min(p.margin_right_in for p in margin_pool), 2),
        section_count=page_count,
        margins_consistent=True,
        margins_estimated=True,
    )

    dom_font = font_dist.most_common(1)[0][0] if font_dist else None
    dom_size = float(size_dist.most_common(1)[0][0]) if size_dist else None
    cover_detected = bool(cover_fields or first_page_image_count >= 1)

    return ParsedDocument(
        file_type="pdf",
        filename=fname,
        page_count_est=max(1, page_count),
        pages=pages_metrics,
        primary_page=primary,
        dominant_body_font=dom_font,
        dominant_body_size_pt=dom_size,
        dominant_body_alignment=None,
        dominant_line_spacing=None,
        font_distribution=dict(font_dist),
        size_distribution=dict(size_dist),
        cover_page_detected=cover_detected,
        cover_fields=cover_fields,
        first_page_image_count=first_page_image_count,
        total_image_count=total_image_count,
        has_header_text=has_header_text,
        has_footer_text=has_footer_text,
        has_page_numbers=has_page_numbers,
        headings=headings,
        tables=tables,
        blocks=blocks,
        template_notes_found=template_notes_found,
        full_text="\n".join(b.text for b in blocks if b.text),
    )
