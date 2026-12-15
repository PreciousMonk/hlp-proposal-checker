from __future__ import annotations

import re
from typing import Literal, Optional
from pydantic import BaseModel, Field


class PageMetrics(BaseModel):
    width_mm: float = 210.0
    height_mm: float = 297.0
    orientation: Literal["portrait", "landscape"] = "portrait"
    margin_top_in: float = 1.0
    margin_bottom_in: float = 1.0
    margin_left_in: float = 1.0
    margin_right_in: float = 1.0
    section_count: int = 1
    margins_consistent: bool = True
    margins_estimated: bool = False


class ParsedHeading(BaseModel):
    block_id: str
    raw_text: str
    clean_title: str
    canonical_key: str
    number_prefix: Optional[str] = None
    level: int = 1
    page_hint: int = 1
    is_bold: bool = False
    is_uppercase: bool = False
    font_family: Optional[str] = None
    font_size_pt: Optional[float] = None


class ParsedTable(BaseModel):
    block_id: str
    table_type: Literal["details", "tentative", "committee", "budget", "approval", "other"] = "other"
    budget_kind: Optional[Literal["income", "expenditure"]] = None
    heading_context: Optional[str] = None
    prev_paragraph_context: Optional[str] = None
    headers: list[str] = Field(default_factory=list)
    rows: list[list[str]] = Field(default_factory=list)
    has_images: bool = False
    page_hint: int = 1
    font_distribution: dict[str, int] = Field(default_factory=dict)
    size_distribution: dict[str, int] = Field(default_factory=dict)
    dominant_font: Optional[str] = None
    dominant_size_pt: Optional[float] = None
    total_font_chars: int = 0


class ParsedBlock(BaseModel):
    block_id: str
    kind: Literal["cover_field", "heading", "paragraph", "table", "page_break"]
    page_hint: int = 1
    text: str = ""
    style_name: Optional[str] = None
    font_family: Optional[str] = None
    font_size_pt: Optional[float] = None
    is_bold: bool = False
    alignment: Optional[str] = None
    line_spacing: Optional[float] = None
    image_count: int = 0
    table_type: Optional[str] = None
    rows: Optional[list[list[str]]] = None
    section_index: int = 0
    is_heading_candidate: bool = False


class ParsedDocument(BaseModel):
    file_type: Literal["docx", "pdf"]
    filename: str
    page_count_est: int = 1
    pages: list[PageMetrics] = Field(default_factory=list)
    primary_page: PageMetrics = Field(default_factory=PageMetrics)
    dominant_body_font: Optional[str] = None
    dominant_body_size_pt: Optional[float] = None
    dominant_body_alignment: Optional[str] = None
    dominant_line_spacing: Optional[float] = None
    font_distribution: dict[str, int] = Field(default_factory=dict)
    size_distribution: dict[str, int] = Field(default_factory=dict)
    cover_page_detected: bool = False
    cover_fields: dict[str, str] = Field(default_factory=dict)
    first_page_image_count: int = 0
    total_image_count: int = 0
    has_header_text: bool = False
    has_footer_text: bool = False
    has_page_numbers: bool = False
    header_image_count: int = 0
    headings: list[ParsedHeading] = Field(default_factory=list)
    tables: list[ParsedTable] = Field(default_factory=list)
    blocks: list[ParsedBlock] = Field(default_factory=list)
    template_notes_found: list[str] = Field(default_factory=list)
    full_text: str = ""


_LEADING_NUM_RE = re.compile(r"^\s*(\d+(?:\.\d+)?)(?:[\.\)]+\s*|\s+)([A-Za-z].*)$")
_TRAILING_NOTE_RE = re.compile(
    r"\s*(?:\((?:add|write|state|please|if|max|min|optional|insert)[^)]*\)?|\s*-\s*write it.*$)",
    re.IGNORECASE,
)


def strip_heading_prefix_and_notes(raw_text: str) -> tuple[Optional[str], str]:
    clean_raw = re.sub(r"[\u200b\u200c\u200d\ufeff]", "", raw_text)
    text = re.sub(r"\s+", " ", clean_raw).strip()
    num_prefix: Optional[str] = None
    m = _LEADING_NUM_RE.match(text)
    if m:
        num_val = m.group(1)
        # Avoid treating standalone years like "2026 Event" as a section number unless followed by '.'
        if "." in text[: len(num_val) + 2] or float(num_val) <= 25:
            num_prefix = num_val
            text = m.group(2).strip()
    cleaned = _TRAILING_NOTE_RE.sub("", text).strip(" :-–—")
    return num_prefix, cleaned or text


def canonicalize_heading_title(title: str) -> str:
    _, cleaned = strip_heading_prefix_and_notes(title)
    low = cleaned.lower()

    has_intro = any(k in low for k in ("introduction", "pendahuluan", "pengenalan"))
    has_bg = any(k in low for k in ("background", "latar belakang", "rationale", "rasional"))
    if has_intro and has_bg:
        return "introduction_background"
    if has_intro:
        return "introduction"
    if has_bg:
        return "background"
    if any(k in low for k in ("objective", "objektif", "aim", "matlamat")):
        return "objectives"
    if any(k in low for k in ("impact", "impak", "outcome", "madani", "hlp sd", "benefit")):
        return "impact"
    if any(k in low for k in ("detail", "butiran", "maklumat program", "particulars of the programme")):
        return "details"
    if any(k in low for k in ("tentative", "tentatif", "schedule", "itinerary", "aturcara", "atur cara", "jadual")):
        return "tentative"
    if any(k in low for k in ("committee", "jawatankuasa", "organization chart", "organisational chart", "ajk")):
        return "committee"
    if any(k in low for k in ("expenditure", "budget", "financial", "belanjawan", "perbelanjaan", "kewangan", "income")):
        return "budget"
    if any(k in low for k in ("approval", "endorsement", "kelulusan", "pengesahan", "perakuan")) and any(
        k in low for k in ("conclusion", "penutup", "kesimpulan", "closing")
    ):
        return "approval_conclusion"
    if any(k in low for k in ("conclusion", "penutup", "kesimpulan", "closing")):
        return "conclusion"
    if any(k in low for k in ("approval", "endorsement", "kelulusan", "pengesahan", "perakuan")):
        return "approval"
    slug = re.sub(r"[^a-z0-9]+", "_", low).strip("_")
    return slug[:48] or "section"


def normalize_font_name(font: Optional[str]) -> Optional[str]:
    if not font:
        return None
    f = font.strip()
    # Strip PDF subset tag like ABCDEF+TimesNewRomanPSMT
    if "+" in f and len(f.split("+", 1)[0]) == 6:
        f = f.split("+", 1)[1]
    low = f.lower().replace("-", "").replace(" ", "")
    if "timesnewroman" in low or low in ("times", "timesroman", "timesbold", "timesitalic", "timesbolditalic", "timespsmt", "nimbusroman", "liberationserif"):
        return "Times New Roman"
    if "arial" in low or "helvetica" in low:
        return "Arial"
    if "calibri" in low:
        return "Calibri"
    if "cambria" in low:
        return "Cambria"
    if "garamond" in low:
        return "Garamond"
    if "georgia" in low:
        return "Georgia"
    if "tahoma" in low:
        return "Tahoma"
    if "verdana" in low:
        return "Verdana"
    if "aptos" in low:
        return "Aptos"
    return f


def classify_budget_kind(
    heading_ctx: Optional[str],
    prev_para_ctx: Optional[str],
    rows: list[list[str]],
) -> Literal["income", "expenditure"]:
    local = (prev_para_ctx or "").lower()
    joined_rows = " ".join(" ".join(r) for r in rows).lower()
    if re.search(
        r"\b(income|estimated\s+income|total\s+income|revenue|fees?:|registration\s*fee|yuran|pendapatan|sponsorship|grant\s+received|ccc\s+allocation|return\s+on\s+investment|roi)\b",
        local,
    ):
        return "income"
    if re.search(r"\b(expenses?:|estimated\s+expenses|total\s+expenses|expenditure|perbelanjaan|anggaran\s+perbelanjaan|cost)\b", local):
        return "expenditure"
    if re.search(r"\b(registration\s*fee|yuran|ticket|sponsorship\s+from|pendapatan|hlp\s+fund|trust\s+fund|total\s+income|return\s+on\s+investment)\b", joined_rows):
        return "income"
    h = (heading_ctx or "").lower()
    if ("income" in h or "return on investment" in h) and "expenditure" not in h:
        return "income"
    return "expenditure"

