from __future__ import annotations

import os
import re
import zipfile
from collections import Counter
from typing import Any, Optional
from lxml import etree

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

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main"
R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
V_NS = "urn:schemas-microsoft-com:vml"
NS = {"w": W_NS, "a": A_NS, "r": R_NS, "v": V_NS}


def _w(tag: str) -> str:
    return f"{{{W_NS}}}{tag}"


def _twips_to_mm(val: Optional[str]) -> Optional[float]:
    if not val:
        return None
    try:
        return round(int(val) * 25.4 / 1440.0, 2)
    except ValueError:
        return None


def _twips_to_in(val: Optional[str]) -> Optional[float]:
    if not val:
        return None
    try:
        return round(int(val) / 1440.0, 2)
    except ValueError:
        return None


def _parse_theme_fonts(z: zipfile.ZipFile) -> dict[str, str]:
    theme_fonts = {"major": "Calibri", "minor": "Calibri"}
    if "word/theme/theme1.xml" not in z.namelist():
        return theme_fonts
    try:
        root = etree.fromstring(z.read("word/theme/theme1.xml"))
        major = root.find(".//a:fontScheme/a:majorFont/a:latin", NS)
        minor = root.find(".//a:fontScheme/a:minorFont/a:latin", NS)
        if major is not None and major.get("typeface"):
            theme_fonts["major"] = major.get("typeface", "Calibri")
        if minor is not None and minor.get("typeface"):
            theme_fonts["minor"] = minor.get("typeface", "Calibri")
    except Exception:
        pass
    return theme_fonts


def _extract_rpr_props(rpr: Optional[etree._Element], theme_fonts: dict[str, str]) -> dict[str, Any]:
    props: dict[str, Any] = {}
    if rpr is None:
        return props
    rf = rpr.find("w:rFonts", NS)
    if rf is not None:
        font = rf.get(_w("ascii")) or rf.get(_w("hAnsi")) or rf.get(_w("cs"))
        if not font:
            theme_key = rf.get(_w("asciiTheme")) or rf.get(_w("hAnsiTheme")) or ""
            if "major" in theme_key:
                font = theme_fonts.get("major")
            elif "minor" in theme_key:
                font = theme_fonts.get("minor")
        if font:
            props["font"] = normalize_font_name(font)
    sz = rpr.find("w:sz", NS)
    if sz is not None and sz.get(_w("val")):
        try:
            props["size_pt"] = round(int(sz.get(_w("val"))) / 2.0, 1)
        except ValueError:
            pass
    b = rpr.find("w:b", NS)
    if b is not None:
        val = b.get(_w("val"))
        props["bold"] = val not in ("0", "false", "False")
    return props


def _extract_ppr_props(ppr: Optional[etree._Element], theme_fonts: dict[str, str]) -> dict[str, Any]:
    props: dict[str, Any] = {}
    if ppr is None:
        return props
    jc = ppr.find("w:jc", NS)
    if jc is not None and jc.get(_w("val")):
        props["alignment"] = jc.get(_w("val"))
    sp = ppr.find("w:spacing", NS)
    if sp is not None:
        line = sp.get(_w("line"))
        line_rule = sp.get(_w("lineRule"), "auto")
        if line and line_rule == "auto":
            try:
                props["line_spacing"] = round(int(line) / 240.0, 2)
            except ValueError:
                pass
    rpr = ppr.find("w:rPr", NS)
    if rpr is not None:
        props["rpr"] = _extract_rpr_props(rpr, theme_fonts)
    return props


class _StyleResolver:
    def __init__(self, z: zipfile.ZipFile, theme_fonts: dict[str, str]):
        self.theme_fonts = theme_fonts
        self.doc_default_rpr: dict[str, Any] = {}
        self.doc_default_ppr: dict[str, Any] = {}
        self.styles: dict[str, dict[str, Any]] = {}
        self.default_para_style_id: Optional[str] = None

        if "word/styles.xml" not in z.namelist():
            return
        root = etree.fromstring(z.read("word/styles.xml"))
        dd = root.find("w:docDefaults", NS)
        if dd is not None:
            rpr = dd.find("w:rPrDefault/w:rPr", NS)
            ppr = dd.find("w:pPrDefault/w:pPr", NS)
            self.doc_default_rpr = _extract_rpr_props(rpr, theme_fonts)
            self.doc_default_ppr = _extract_ppr_props(ppr, theme_fonts)

        for st in root.findall("w:style", NS):
            sid = st.get(_w("styleId"))
            stype = st.get(_w("type"))
            if not sid or stype != "paragraph":
                continue
            name_el = st.find("w:name", NS)
            based_el = st.find("w:basedOn", NS)
            ppr = _extract_ppr_props(st.find("w:pPr", NS), theme_fonts)
            rpr = _extract_rpr_props(st.find("w:rPr", NS), theme_fonts)
            entry = {
                "style_id": sid,
                "name": name_el.get(_w("val")) if name_el is not None else sid,
                "based_on": based_el.get(_w("val")) if based_el is not None else None,
                "ppr": ppr,
                "rpr": rpr,
            }
            if sid in self.styles:
                # Merge if duplicate Normal entries exist, keeping non-empty values
                prev = self.styles[sid]
                prev["ppr"] = {**prev["ppr"], **entry["ppr"]}
                prev["rpr"] = {**prev["rpr"], **entry["rpr"]}
                if entry["based_on"] and not prev["based_on"]:
                    prev["based_on"] = entry["based_on"]
            else:
                self.styles[sid] = entry
            if st.get(_w("default")) == "1":
                self.default_para_style_id = sid

        if not self.default_para_style_id and "Normal" in self.styles:
            self.default_para_style_id = "Normal"

    def resolve_style(self, style_id: Optional[str]) -> tuple[dict[str, Any], dict[str, Any], str]:
        target = style_id or self.default_para_style_id
        chain: list[dict[str, Any]] = []
        visited: set[str] = set()
        curr = target
        while curr and curr in self.styles and curr not in visited:
            visited.add(curr)
            st = self.styles[curr]
            chain.append(st)
            curr = st.get("based_on")
        if self.default_para_style_id and self.default_para_style_id not in visited and self.default_para_style_id in self.styles:
            chain.append(self.styles[self.default_para_style_id])

        merged_ppr = dict(self.doc_default_ppr)
        merged_rpr = dict(self.doc_default_rpr)
        for st in reversed(chain):
            merged_ppr.update(st["ppr"])
            merged_rpr.update(st["rpr"])
            if "rpr" in st["ppr"]:
                merged_rpr.update(st["ppr"]["rpr"])

        style_name = self.styles[target]["name"] if target and target in self.styles else (target or "Normal")
        return merged_ppr, merged_rpr, style_name


def _parse_numbering(z: zipfile.ZipFile) -> tuple[dict[str, str], dict[str, dict[str, tuple[str, str, int]]]]:
    num_to_abstract: dict[str, str] = {}
    abstract_levels: dict[str, dict[str, tuple[str, str, int]]] = {}
    if "word/numbering.xml" not in z.namelist():
        return num_to_abstract, abstract_levels
    root = etree.fromstring(z.read("word/numbering.xml"))
    for num in root.findall("w:num", NS):
        nid = num.get(_w("numId"))
        ab = num.find("w:abstractNumId", NS)
        if nid and ab is not None and ab.get(_w("val")):
            num_to_abstract[nid] = ab.get(_w("val"), "")
    for ab in root.findall("w:abstractNum", NS):
        aid = ab.get(_w("abstractNumId"))
        if not aid:
            continue
        lvls: dict[str, tuple[str, str, int]] = {}
        for lvl in ab.findall("w:lvl", NS):
            ilvl = lvl.get(_w("ilvl"), "0")
            fmt_el = lvl.find("w:numFmt", NS)
            txt_el = lvl.find("w:lvlText", NS)
            st_el = lvl.find("w:start", NS)
            fmt = fmt_el.get(_w("val"), "decimal") if fmt_el is not None else "decimal"
            ltxt = txt_el.get(_w("val"), "%1.") if txt_el is not None else "%1."
            try:
                start = int(st_el.get(_w("val"), "1")) if st_el is not None else 1
            except ValueError:
                start = 1
            lvls[ilvl] = (fmt, ltxt, start)
        abstract_levels[aid] = lvls
    return num_to_abstract, abstract_levels


def _parse_sect_pr(sect: etree._Element) -> PageMetrics:
    pg_sz = sect.find("w:pgSz", NS)
    pg_mar = sect.find("w:pgMar", NS)
    w_mm = _twips_to_mm(pg_sz.get(_w("w")) if pg_sz is not None else None) or 210.0
    h_mm = _twips_to_mm(pg_sz.get(_w("h")) if pg_sz is not None else None) or 297.0
    orient_attr = pg_sz.get(_w("orient")) if pg_sz is not None else None
    orient = "landscape" if (orient_attr == "landscape" or w_mm > h_mm) else "portrait"
    m_top = _twips_to_in(pg_mar.get(_w("top")) if pg_mar is not None else None)
    m_bot = _twips_to_in(pg_mar.get(_w("bottom")) if pg_mar is not None else None)
    m_left = _twips_to_in(pg_mar.get(_w("left")) if pg_mar is not None else None)
    m_right = _twips_to_in(pg_mar.get(_w("right")) if pg_mar is not None else None)
    return PageMetrics(
        width_mm=w_mm,
        height_mm=h_mm,
        orientation="landscape" if orient == "landscape" else "portrait",
        margin_top_in=m_top if m_top is not None else 1.0,
        margin_bottom_in=m_bot if m_bot is not None else 1.0,
        margin_left_in=m_left if m_left is not None else 1.0,
        margin_right_in=m_right if m_right is not None else 1.0,
    )


def _iter_body_elements(parent: etree._Element):
    for child in parent:
        tag = etree.QName(child).localname
        if tag in ("p", "tbl"):
            yield child
        elif tag == "sdt":
            sdt_content = child.find("w:sdtContent", NS)
            if sdt_content is not None:
                yield from _iter_body_elements(sdt_content)


def _classify_table(headers: list[str], rows: list[list[str]], heading_ctx: Optional[str]) -> str:
    header_joined = " ".join(headers).lower()
    all_joined = " ".join(" ".join(r) for r in rows[:8]).lower()
    ctx = (heading_ctx or "").lower()

    if any(k in all_joined for k in ("prepared by", "checked by", "verified by", "acknowledge by", "acknowledged by", "endorsed by", "approved by", "recommended by", "disediakan oleh", "disemak oleh", "disahkan oleh", "diluluskan oleh")):
        return "approval"
    if any(k in header_joined for k in ("particular", "unit price", "amount", "expenditure", "total (rm)", "budget", "butiran", "perbelanjaan", "anggaran")) or any(
        k in ctx for k in ("expenditure", "budget", "financial", "belanjawan", "perbelanjaan", "fees", "income")
    ):
        if any(k in header_joined for k in ("particular", "amount", "total", "price", "item", "kuantiti", "jumlah", "no.")):
            return "budget"
    if any(k in header_joined for k in ("matric", "position", "role", "committee", "jawatan", "no. matrik")):
        return "committee"
    if any(k in header_joined for k in ("tentative", "tentatives", "activity", "programme", "program", "session", "topic", "perkara", "aktiviti")) and any(
        k in header_joined for k in ("time", "date", "masa", "tarikh", "session")
    ):
        return "tentative"
    details_keys = ("name of programme", "name of program", "programme title", "program title", "venue", "date", "time", "day", "organiser", "organizer", "target participant")
    if (
        len(rows) >= 3
        and len(rows[0]) == 2
        and not any(k in header_joined for k in ("time", "masa", "session"))
        and sum(1 for r in rows if any(k in (r[0] if r else "").lower() for k in details_keys)) >= 2
    ):
        return "details"
    if any(k in ctx for k in ("tentative", "schedule", "aturcara", "jadual")) and rows and len(rows[0]) >= 2:
        return "tentative"
    if any(k in ctx for k in ("committee", "jawatankuasa")):
        return "committee"
    if any(k in ctx for k in ("detail", "butiran", "maklumat")) or (
        len(rows) >= 3 and len(rows[0]) == 2 and any(k in all_joined for k in ("name of programme", "venue", "date", "organiser", "target participant"))
    ):
        return "details"
    return "other"


_NUMBERED_HEADING_RE = re.compile(r"^\s*(\d+(?:\.\d+)?)(?:[\.\)]+\s*|\s+)([A-Za-z].*)$")
_BLANK_LINE_RE = re.compile(r"^[\s_\.…\-–—:]+$")
_COVER_LABEL_RE = re.compile(r"^(proposal\s*on|title|program(?:me)?\s*name|date|time|venue|organiser|organizer|prepared\s*by)\s*[:\-–]?\s*(.*)$", re.IGNORECASE)
_SECTION_KEYWORDS = (
    "introduction",
    "background",
    "rationale",
    "objective",
    "impact",
    "details of",
    "programme details",
    "program details",
    "tentative",
    "programme schedule",
    "program schedule",
    "committee",
    "list of committees",
    "expenditure",
    "budget",
    "conclusion",
    "approval",
    "endorsement",
    "pendahuluan",
    "latar belakang",
    "objektif",
    "impak",
    "butiran",
    "tentatif",
    "jawatankuasa",
    "perbelanjaan",
    "belanjawan",
    "penutup",
    "pengesahan",
    "kelulusan",
)


def _is_heading_paragraph(
    text: str,
    style_name: str,
    style_id: Optional[str],
    is_bold: bool,
    has_num_pr: bool,
    num_ilvl: str,
    passed_cover: bool,
) -> tuple[bool, int]:
    clean = re.sub(r"[\u200b\u200c\u200d\ufeff]", "", text or "").strip()
    if not clean or _BLANK_LINE_RE.match(clean):
        return False, 1
    if clean.startswith("*"):
        return False, 1
    if re.match(r"^\d{1,2}[.:]\d{2}\s*(?:a\.?m\.?|p\.?m\.?)", clean, re.IGNORECASE):
        return False, 1
    if re.search(r"\b\d{7}\b", clean) or re.search(r"\b01\d[- ]?\d{7,8}\b", clean):
        return False, 1
    if re.match(r"^(?:appendix\b|speaker['’]?s\s+background|background\s+of\s+speaker)", clean, re.IGNORECASE):
        return True, 2
    low = clean.lower()
    st_low = (style_name or "").lower()
    sid_low = (style_id or "").lower()

    # Sub-headings like Expenses:, Fees:
    if "heading 4" in st_low or sid_low == "heading4":
        return True, 2

    # Cover page titles before section 1
    if not passed_cover and any(k in low for k in ("proposal on", "advancing ")) and not _NUMBERED_HEADING_RE.match(clean):
        return False, 1
    if low.startswith("proposal on") and len(clean) < 80 and not _NUMBERED_HEADING_RE.match(clean):
        return False, 1

    # Explicit Word Heading 1/2/3 styles (after cover or matching section keyword)
    if any(h in st_low or h in sid_low for h in ("heading 1", "heading 2", "heading 3", "heading1", "heading2", "heading3")):
        if len(clean) <= 130:
            if not passed_cover and not (has_num_pr or any(k in low for k in _SECTION_KEYWORDS)):
                return False, 1
            return True, 1

    # Strip trailing template instruction notes before analyzing heading shape
    num_prefix, core_clean = strip_heading_prefix_and_notes(clean)
    if num_prefix is not None and len(clean) <= 160:
        if re.search(r"\.[1-9]", num_prefix):
            return True, 2
        if _BLANK_LINE_RE.match(core_clean):
            return False, 1
        alpha_chars = [c for c in core_clean if c.isalpha()]
        upper_ratio = (sum(1 for c in alpha_chars if c.isupper()) / len(alpha_chars)) if alpha_chars else 0.0
        if (is_bold or upper_ratio >= 0.65) and not core_clean.lower().startswith("to "):
            return True, 1
        if any(k in core_clean.lower() for k in _SECTION_KEYWORDS) and len(core_clean.split()) <= 12:
            return True, 1

    # Standalone ALL-CAPS heading like "BUDGET IMPLICATION"
    alpha_chars = [c for c in core_clean if c.isalpha()]
    if alpha_chars and len(core_clean) <= 80:
        upper_ratio = sum(1 for c in alpha_chars if c.isupper()) / len(alpha_chars)
        if upper_ratio >= 0.85 and any(k in core_clean.lower() for k in _SECTION_KEYWORDS):
            return True, 1

    # Auto-numbered ilvl 0 uppercase short heading
    if has_num_pr and num_ilvl == "0" and len(clean) <= 100 and any(k in low for k in _SECTION_KEYWORDS):
        return True, 1

    return False, 1


def parse_docx(file_path: str, filename: Optional[str] = None) -> ParsedDocument:
    fname = filename or os.path.basename(file_path)
    with zipfile.ZipFile(file_path) as z:
        theme_fonts = _parse_theme_fonts(z)
        style_resolver = _StyleResolver(z, theme_fonts)
        num_to_abs, abs_levels = _parse_numbering(z)

        # Header / footer inspection
        has_header_text = False
        has_footer_text = False
        has_page_numbers = False
        header_image_count = 0
        for name in z.namelist():
            if not name.endswith(".xml") or name.endswith(".rels"):
                continue
            if "header" in name or "footer" in name:
                hroot = etree.fromstring(z.read(name))
                htext = "".join(t.text or "" for t in hroot.findall(".//w:t", NS)).strip()
                instr = " ".join(i.text or "" for i in hroot.findall(".//w:instrText", NS))
                flds = " ".join(f.get(_w("instr"), "") for f in hroot.findall(".//w:fldSimple", NS))
                imgs = len(hroot.findall(".//a:blip", NS)) + len(hroot.findall(".//v:imagedata", NS))
                if "header" in name:
                    if htext:
                        has_header_text = True
                    header_image_count += imgs
                if "footer" in name:
                    if htext:
                        has_footer_text = True
                    header_image_count += imgs
                if "PAGE" in instr.upper() or "PAGE" in flds.upper() or hroot.findall(".//w:pgNum", NS):
                    has_page_numbers = True

        doc_root = etree.fromstring(z.read("word/document.xml"))
        body = doc_root.find("w:body", NS)
        if body is None:
            raise ValueError("Invalid .docx file: missing w:body")

        # Extract all section metrics in order
        all_sect_prs = body.findall(".//w:sectPr", NS)
        section_metrics = [_parse_sect_pr(s) for s in all_sect_prs] or [PageMetrics()]

        blocks: list[ParsedBlock] = []
        headings: list[ParsedHeading] = []
        tables: list[ParsedTable] = []
        cover_fields: dict[str, str] = {}
        template_notes_found: list[str] = []

        page_hint = 1
        first_page_image_count = 0
        total_image_count = 0
        section_idx = 0
        passed_cover = False
        block_counter = 0
        auto_num_counters: dict[tuple[str, str], int] = {}
        pending_cover_label: Optional[str] = None
        last_heading_ctx: Optional[str] = None
        last_para_ctx: str = ""

        # Pre-collect paragraph lines to allow multi-line heading continuation joining? Better: handle cleanly per paragraph
        body_items = list(_iter_body_elements(body))
        for idx, el in enumerate(body_items):
            tag = etree.QName(el).localname
            if tag == "p":
                ppr = el.find("w:pPr", NS)
                style_id_el = ppr.find("w:pStyle", NS) if ppr is not None else None
                style_id = style_id_el.get(_w("val")) if style_id_el is not None else None
                st_ppr, st_rpr, style_name = style_resolver.resolve_style(style_id)
                p_ppr = _extract_ppr_props(ppr, theme_fonts)

                alignment = p_ppr.get("alignment") or st_ppr.get("alignment")
                line_spacing = p_ppr.get("line_spacing") or st_ppr.get("line_spacing")

                num_pr = ppr.find("w:numPr", NS) if ppr is not None else None
                has_num_pr = num_pr is not None
                num_id = ""
                num_ilvl = "0"
                if num_pr is not None:
                    nid_el = num_pr.find("w:numId", NS)
                    ilvl_el = num_pr.find("w:ilvl", NS)
                    num_id = nid_el.get(_w("val"), "") if nid_el is not None else ""
                    num_ilvl = ilvl_el.get(_w("val"), "0") if ilvl_el is not None else "0"

                # Check explicit page break / lastRenderedPageBreak
                has_explicit_pb = bool(el.findall(".//w:br[@w:type='page']", NS)) or (
                    ppr is not None and ppr.find("w:pageBreakBefore", NS) is not None
                )
                has_rendered_pb = bool(el.findall(".//w:lastRenderedPageBreak", NS))
                inline_sect = ppr.find("w:sectPr", NS) if ppr is not None else None
                sect_is_page_break = False
                if inline_sect is not None:
                    stype_el = inline_sect.find("w:type", NS)
                    stype_val = stype_el.get(_w("val")) if stype_el is not None else None
                    if stype_val != "continuous":
                        sect_is_page_break = True

                # Extract runs
                run_fonts: Counter[str] = Counter()
                run_sizes: Counter[float] = Counter()
                bold_chars = 0
                total_alpha_chars = 0
                texts: list[str] = []

                p_rpr_override = p_ppr.get("rpr", {})
                for r in el.findall(".//w:r", NS):
                    # Ignore field instruction text
                    if r.find("w:instrText", NS) is not None and r.find("w:t", NS) is None:
                        continue
                    r_text = "".join(
                        (ch.text or "")
                        if etree.QName(ch).localname == "t"
                        else (" " if etree.QName(ch).localname in ("br", "cr", "tab") else "")
                        for ch in r
                    )
                    r_props = _extract_rpr_props(r.find("w:rPr", NS), theme_fonts)
                    eff_font = r_props.get("font") or p_rpr_override.get("font") or st_rpr.get("font")
                    eff_size = r_props.get("size_pt") or p_rpr_override.get("size_pt") or st_rpr.get("size_pt")
                    eff_bold = r_props.get("bold") if "bold" in r_props else (p_rpr_override.get("bold") if "bold" in p_rpr_override else st_rpr.get("bold", False))
                    if r_text.strip():
                        weight = len(r_text.strip())
                        if eff_font:
                            run_fonts[eff_font] += weight
                        if eff_size:
                            run_sizes[eff_size] += weight
                        total_alpha_chars += weight
                        if eff_bold:
                            bold_chars += weight
                    if r_text:
                        texts.append(r_text)

                full_text = re.sub(r"\s+", " ", "".join(texts)).strip()
                imgs = len(el.findall(".//a:blip", NS)) + len(el.findall(".//v:imagedata", NS))
                total_image_count += imgs
                if page_hint == 1 and not passed_cover:
                    first_page_image_count += imgs

                if el.findall(".//w:pgNum", NS) or "PAGE" in " ".join(i.text or "" for i in el.findall(".//w:instrText", NS)).upper():
                    has_page_numbers = True

                p_font = run_fonts.most_common(1)[0][0] if run_fonts else st_rpr.get("font")
                p_size = run_sizes.most_common(1)[0][0] if run_sizes else st_rpr.get("size_pt")
                p_bold = (bold_chars >= total_alpha_chars * 0.6) if total_alpha_chars > 0 else bool(st_rpr.get("bold", False))

                if full_text or imgs:
                    is_heading, h_level = _is_heading_paragraph(
                        full_text, style_name, style_id, p_bold, has_num_pr, num_ilvl, passed_cover
                    )

                    # Compute display prefix if auto-numbered
                    auto_prefix: Optional[str] = None
                    if has_num_pr and num_id and num_id != "0":
                        abs_id = num_to_abs.get(num_id, "")
                        fmt_tuple = abs_levels.get(abs_id, {}).get(num_ilvl)
                        key = (num_id, num_ilvl)
                        if key not in auto_num_counters:
                            start_val = fmt_tuple[2] if fmt_tuple else 1
                            auto_num_counters[key] = start_val
                        else:
                            auto_num_counters[key] += 1
                        cnt = auto_num_counters[key]
                        if fmt_tuple and fmt_tuple[0] == "decimal" and is_heading and h_level == 1:
                            auto_prefix = f"{cnt}"

                    # Cover fields detection before first major heading
                    kind = "paragraph"
                    if is_heading and h_level == 1:
                        passed_cover = True
                        pending_cover_label = None
                        kind = "heading"
                    elif is_heading and h_level == 2:
                        kind = "heading"
                    elif not passed_cover:
                        m_cov = _COVER_LABEL_RE.match(full_text)
                        if m_cov and (":" in full_text or m_cov.group(1).strip().title() not in cover_fields):
                            kind = "cover_field"
                            lbl = m_cov.group(1).strip().title()
                            val = m_cov.group(2).strip()
                            if val:
                                cover_fields[lbl] = val
                                pending_cover_label = None
                            else:
                                cover_fields.setdefault(lbl, "")
                                pending_cover_label = lbl
                        elif pending_cover_label:
                            kind = "cover_field"
                            cover_fields[pending_cover_label] = full_text
                            pending_cover_label = None
                        elif imgs > 0 or ("proposal" in full_text.lower() and len(full_text) < 120):
                            kind = "cover_field"

                    block_id = f"b-{block_counter}"
                    block_counter += 1

                    display_text = full_text
                    if kind == "heading" and h_level == 1:
                        explicit_num, clean_title = strip_heading_prefix_and_notes(full_text)
                        eff_num = explicit_num or auto_prefix
                        if explicit_num is None and auto_prefix:
                            display_text = f"{auto_prefix}. {full_text}"
                        ckey = canonicalize_heading_title(clean_title)
                        alpha = [c for c in clean_title if c.isalpha()]
                        is_upper = (sum(1 for c in alpha if c.isupper()) / len(alpha) >= 0.75) if alpha else False
                        headings.append(
                            ParsedHeading(
                                block_id=block_id,
                                raw_text=display_text,
                                clean_title=clean_title,
                                canonical_key=ckey,
                                number_prefix=eff_num,
                                level=1,
                                page_hint=page_hint,
                                is_bold=p_bold,
                                is_uppercase=is_upper,
                                font_family=p_font,
                                font_size_pt=p_size,
                            )
                        )
                        last_heading_ctx = clean_title
                        last_para_ctx = ""
                    elif kind == "heading" and h_level == 2:
                        _, clean_title = strip_heading_prefix_and_notes(full_text)
                        headings.append(
                            ParsedHeading(
                                block_id=block_id,
                                raw_text=full_text,
                                clean_title=clean_title,
                                canonical_key=canonicalize_heading_title(clean_title),
                                level=2,
                                page_hint=page_hint,
                                is_bold=p_bold,
                                is_uppercase=False,
                                font_family=p_font,
                                font_size_pt=p_size,
                            )
                        )
                        last_para_ctx = full_text
                    elif full_text:
                        last_para_ctx = full_text

                    # Collect template instruction notes if any
                    if full_text.startswith("*") or (
                        re.search(r"\[(introduce|position|insert|write|name)", full_text, re.IGNORECASE)
                    ):
                        template_notes_found.append(full_text)

                    blocks.append(
                        ParsedBlock(
                            block_id=block_id,
                            kind=kind,  # type: ignore[arg-type]
                            page_hint=page_hint,
                            text=display_text if display_text else (f"[{imgs} logo/image(s)]" if imgs else ""),
                            style_name=style_name,
                            font_family=p_font,
                            font_size_pt=p_size,
                            is_bold=p_bold,
                            alignment=alignment,
                            line_spacing=line_spacing,
                            image_count=imgs,
                            section_index=section_idx,
                            is_heading_candidate=(kind == "heading"),
                        )
                    )

                if has_explicit_pb or has_rendered_pb or sect_is_page_break:
                    page_hint += 1
                if inline_sect is not None and section_idx + 1 < len(section_metrics):
                    section_idx += 1

            elif tag == "tbl":
                rows_data: list[list[str]] = []
                tbl_imgs = len(el.findall(".//a:blip", NS)) + len(el.findall(".//v:imagedata", NS))
                total_image_count += tbl_imgs
                tbl_fonts: Counter[str] = Counter()
                tbl_sizes: Counter[str] = Counter()
                tbl_font_chars = 0

                for tr in el.findall("w:tr", NS):
                    row_cells: list[str] = []
                    for tc in tr.findall("w:tc", NS):
                        cell_parts = []
                        for p in tc.findall(".//w:p", NS):
                            cppr = p.find("w:pPr", NS)
                            cst_el = cppr.find("w:pStyle", NS) if cppr is not None else None
                            cst_id = cst_el.get(_w("val")) if cst_el is not None else None
                            _, cst_rpr, _ = style_resolver.resolve_style(cst_id)
                            cp_ov = _extract_ppr_props(cppr, theme_fonts).get("rpr", {})
                            p_texts = []
                            for r in p.findall(".//w:r", NS):
                                if r.find("w:instrText", NS) is not None and r.find("w:t", NS) is None:
                                    continue
                                rt = "".join(
                                    (ch.text or "")
                                    if etree.QName(ch).localname == "t"
                                    else (" " if etree.QName(ch).localname in ("br", "cr", "tab") else "")
                                    for ch in r
                                )
                                rp = _extract_rpr_props(r.find("w:rPr", NS), theme_fonts)
                                ef = rp.get("font") or cp_ov.get("font") or cst_rpr.get("font")
                                es = rp.get("size_pt") or cp_ov.get("size_pt") or cst_rpr.get("size_pt")
                                if rt.strip():
                                    w = len(rt.strip())
                                    if ef:
                                        tbl_fonts[ef] += w
                                        tbl_font_chars += w
                                    if es:
                                        tbl_sizes[f"{es:g}"] += w
                                if rt:
                                    p_texts.append(rt)
                            pt = re.sub(r"\s+", " ", "".join(p_texts)).strip()
                            if pt:
                                cell_parts.append(pt)
                        row_cells.append(" / ".join(cell_parts))
                    rows_data.append(row_cells)

                headers = rows_data[0] if rows_data else []
                ttype = _classify_table(headers, rows_data, f"{last_heading_ctx or ''} {last_para_ctx}".strip() or None)
                bkind = classify_budget_kind(last_heading_ctx, last_para_ctx, rows_data) if ttype == "budget" else None
                dom_tbl_font = tbl_fonts.most_common(1)[0][0] if tbl_fonts else None
                dom_tbl_size = float(tbl_sizes.most_common(1)[0][0]) if tbl_sizes else None
                block_id = f"b-{block_counter}"
                block_counter += 1

                tables.append(
                    ParsedTable(
                        block_id=block_id,
                        table_type=ttype,  # type: ignore[arg-type]
                        budget_kind=bkind,
                        heading_context=last_heading_ctx,
                        prev_paragraph_context=last_para_ctx or None,
                        headers=headers,
                        rows=rows_data,
                        has_images=tbl_imgs > 0,
                        page_hint=page_hint,
                        font_distribution=dict(tbl_fonts),
                        size_distribution=dict(tbl_sizes),
                        dominant_font=dom_tbl_font,
                        dominant_size_pt=dom_tbl_size,
                        total_font_chars=tbl_font_chars,
                    )
                )
                flat_text = "\n".join(" | ".join(r) for r in rows_data if any(c.strip() for c in r))
                blocks.append(
                    ParsedBlock(
                        block_id=block_id,
                        kind="table",
                        page_hint=page_hint,
                        text=flat_text,
                        table_type=ttype,
                        rows=rows_data,
                        image_count=tbl_imgs,
                        section_index=section_idx,
                    )
                )

        # Compute body typography distributions (only real body paragraphs)
        font_dist: Counter[str] = Counter()
        size_dist: Counter[str] = Counter()
        align_dist: Counter[str] = Counter()
        spacing_dist: Counter[float] = Counter()
        section_para_counts: Counter[int] = Counter()

        for b in blocks:
            if b.kind == "paragraph" and b.text and not _BLANK_LINE_RE.match(b.text) and not b.text.startswith("*"):
                section_para_counts[b.section_index] += 1
                if b.font_family:
                    font_dist[b.font_family] += 1
                if b.font_size_pt:
                    size_dist[f"{b.font_size_pt:g}"] += 1
                if b.alignment:
                    align_dist[b.alignment] += 1
                if b.line_spacing:
                    spacing_dist[b.line_spacing] += 1

        if not font_dist:
            for b in blocks:
                if b.kind in ("paragraph", "heading", "cover_field") and b.font_family:
                    font_dist[b.font_family] += 1
                if b.kind in ("paragraph", "heading", "cover_field") and b.font_size_pt:
                    size_dist[f"{b.font_size_pt:g}"] += 1

        dom_font = font_dist.most_common(1)[0][0] if font_dist else None
        dom_size = float(size_dist.most_common(1)[0][0]) if size_dist else None
        dom_align = align_dist.most_common(1)[0][0] if align_dist else None
        dom_spacing = spacing_dist.most_common(1)[0][0] if spacing_dist else None

        # Determine primary page metrics (prefer the section with the most body paragraphs, or last/first)
        if section_para_counts:
            best_sec_idx = section_para_counts.most_common(1)[0][0]
            primary = section_metrics[min(best_sec_idx, len(section_metrics) - 1)].model_copy()
        else:
            primary = section_metrics[0].model_copy()
        primary.section_count = len(section_metrics)
        if len(section_metrics) > 1:
            tops = [s.margin_top_in for s in section_metrics]
            bots = [s.margin_bottom_in for s in section_metrics]
            lefts = [s.margin_left_in for s in section_metrics]
            rights = [s.margin_right_in for s in section_metrics]
            primary.margins_consistent = (
                (max(tops) - min(tops) <= 0.25)
                and (max(bots) - min(bots) <= 0.25)
                and (max(lefts) - min(lefts) <= 0.25)
                and (max(rights) - min(rights) <= 0.25)
            )

        cover_detected = bool(
            cover_fields
            or first_page_image_count >= 1
            or any(b.kind == "cover_field" for b in blocks)
        )

        # Estimate page count meaningfully if explicit page breaks are absent
        est_pages = max(page_hint, max((b.page_hint for b in blocks), default=1))
        if est_pages == 1 and len("\n".join(b.text for b in blocks)) > 2500:
            est_pages = max(2, len("\n".join(b.text for b in blocks)) // 2200)

        full_text_all = "\n".join(b.text for b in blocks if b.text)

        return ParsedDocument(
            file_type="docx",
            filename=fname,
            page_count_est=est_pages,
            pages=section_metrics,
            primary_page=primary,
            dominant_body_font=dom_font,
            dominant_body_size_pt=dom_size,
            dominant_body_alignment=dom_align,
            dominant_line_spacing=dom_spacing,
            font_distribution=dict(font_dist),
            size_distribution=dict(size_dist),
            cover_page_detected=cover_detected,
            cover_fields=cover_fields,
            first_page_image_count=first_page_image_count,
            total_image_count=total_image_count,
            has_header_text=has_header_text,
            has_footer_text=has_footer_text,
            has_page_numbers=has_page_numbers,
            header_image_count=header_image_count,
            headings=headings,
            tables=tables,
            blocks=blocks,
            template_notes_found=template_notes_found,
            full_text=full_text_all,
        )
