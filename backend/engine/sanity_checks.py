from __future__ import annotations

import re
from datetime import date
from typing import Optional

from backend.models import CheckIssue, PassedCheck, SanityRules
from backend.parser.schema import ParsedDocument, ParsedTable, canonicalize_heading_title

_BLANK_FILL_RE = re.compile(r"(?:_{4,}|…{3,}|\.{7,})")
_PLACEHOLDER_TOKEN_RE = re.compile(
    r"(\(NAME\)|\[Position\]|\[Name\]|\[Insert[^\]]*\]|\[Introduce[^\]]*\]|\b(?:TBD|TBA|XXXX+|DD/MM/YYYY)\b)",
    re.IGNORECASE,
)
_EMPTY_LABEL_RE = re.compile(
    r"^(name\s+of\s+programme|day|date|time|venue|speaker|participants|organiser|organizer|proposal\s+on)\s*:\s*$",
    re.IGNORECASE,
)
_MATRIC_RE = re.compile(r"^(?:\d{7}|[gG]\d{6,7})$")

# Budget parsing patterns
_RM_NUMBER_RE = re.compile(r"(?:rm\s*)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)", re.IGNORECASE)
_INLINE_MULT_RE_1 = re.compile(
    r"(?:@|rm\s*)(\d+(?:,\d{3})*(?:\.\d+)?)\s*\)?\s*[x×*]\s*(\d+)\s*(?:pax|units?|pcs|copies|sets|sessions?|days?|packs?|participants?)?",
    re.IGNORECASE,
)
_INLINE_MULT_RE_2 = re.compile(
    r"(\d+)\s*(?:pax|units?|pcs|copies|sets|sessions?|days?|packs?|participants?)\s*[x×*@]\s*(?:rm\s*)?(\d+(?:,\d{3})*(?:\.\d+)?)",
    re.IGNORECASE,
)

# Date and weekday parsing
_MONTH_MAP = {
    "jan": 1, "january": 1, "januari": 1,
    "feb": 2, "february": 2, "februari": 2,
    "mar": 3, "march": 3, "mac": 3,
    "apr": 4, "april": 4,
    "may": 5, "mei": 5,
    "jun": 6, "june": 6, "jun": 6,
    "jul": 7, "july": 7, "julai": 7,
    "aug": 8, "august": 8, "ogos": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10, "oktober": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12, "disember": 12,
}
_WEEKDAY_MAP = {
    "monday": 0, "isnin": 0,
    "tuesday": 1, "selasa": 1,
    "wednesday": 2, "rabu": 2,
    "thursday": 3, "khamis": 3,
    "friday": 4, "jumaat": 4,
    "saturday": 5, "sabtu": 5,
    "sunday": 6, "ahad": 6,
}
_WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
_TEXT_DATE_RE = re.compile(
    r"\b(\d{1,2})\s+(" + "|".join(_MONTH_MAP.keys()) + r")\.?\s+(\d{4})\b",
    re.IGNORECASE,
)
_SLASH_DATE_RE = re.compile(r"\b(\d{1,2})/(\d{1,2})/(\d{4})\b")
_TIME_RANGE_RE = re.compile(
    r"(\d{1,2})[:\.](\d{2})\s*(am|pm)?\s*[-–—to]+\s*(\d{1,2})[:\.](\d{2})\s*(am|pm)?",
    re.IGNORECASE,
)


def _parse_money(text: str) -> Optional[float]:
    if not text or not text.strip():
        return None
    cleaned = text.strip()
    # Reject things that look like just percentages or dates
    if "%" in cleaned or "/" in cleaned:
        return None
    matches = _RM_NUMBER_RE.findall(cleaned)
    if not matches:
        return None
    try:
        return float(matches[-1].replace(",", ""))
    except ValueError:
        return None


def _parse_int(text: str) -> Optional[int]:
    m = re.search(r"\b(\d+)\b", text or "")
    if not m:
        return None
    try:
        return int(m.group(1))
    except ValueError:
        return None


def _parse_date(text: str) -> Optional[date]:
    if not text:
        return None
    m1 = _TEXT_DATE_RE.search(text)
    if m1:
        day_n = int(m1.group(1))
        month_n = _MONTH_MAP.get(m1.group(2).lower())
        year_n = int(m1.group(3))
        if month_n:
            try:
                return date(year_n, month_n, day_n)
            except ValueError:
                return None
    m2 = _SLASH_DATE_RE.search(text)
    if m2:
        d, mo, yr = int(m2.group(1)), int(m2.group(2)), int(m2.group(3))
        try:
            return date(yr, mo, d)
        except ValueError:
            try:
                return date(yr, d, mo)
            except ValueError:
                return None
    return None


def _parse_weekday(text: str) -> Optional[int]:
    low = (text or "").lower()
    for name, idx in _WEEKDAY_MAP.items():
        if re.search(rf"\b{name}\b", low):
            return idx
    return None


def _to_minutes(hour: int, minute: int, ampm: Optional[str]) -> int:
    h = hour
    if ampm:
        ap = ampm.lower()
        if ap == "pm" and h < 12:
            h += 12
        elif ap == "am" and h == 12:
            h = 0
    return h * 60 + minute


_SIGNATORY_ROLE_RANK = 0
_STOPWORDS = {"proposal", "on", "programme", "program", "the", "of", "for", "and", "in", "with", "to", "a", "an", "course", "by"}
_REFRESHMENT_RE = re.compile(
    r"\b(refreshment|refreshments|food|meal|meals|breakfast|lunch|dinner|supper|jamuan|makanan|minuman|catering|katering|bento|pack)\b",
    re.IGNORECASE,
)


def _sig_tokens(txt: str) -> list[str]:
    return [w for w in re.sub(r"[^a-z0-9\s]", " ", (txt or "").lower()).split() if len(w) >= 3 and w not in _STOPWORDS]


def _is_placeholder_val(val: Optional[str]) -> bool:
    if not val or not val.strip():
        return True
    return bool(re.search(r"(?:_{3,}|…{2,}|\.{5,}|dd/mm/yyyy|\btbd\b|\btba\b|\[\s*insert|\[\s*position|\(name\))", val, re.IGNORECASE))


def _collect_details_kv(doc: ParsedDocument) -> tuple[dict[str, str], Optional[str]]:
    kv: dict[str, str] = {}
    bid: Optional[str] = None
    for tbl in doc.tables:
        if tbl.table_type == "details":
            bid = tbl.block_id
            for row in tbl.rows:
                if row and row[0].strip():
                    k = row[0].strip().rstrip(":").lower()
                    v = " ".join(c.strip() for c in row[1:] if c.strip())
                    kv[k] = v
            if kv:
                return kv, bid
    from backend.parser.schema import canonicalize_heading_title
    in_det = False
    for b in doc.blocks:
        if b.kind == "heading":
            in_det = canonicalize_heading_title(b.text) == "details"
            if in_det and bid is None:
                bid = b.block_id
            continue
        if in_det and b.kind == "paragraph" and ":" in b.text:
            k, v = b.text.split(":", 1)
            kl = k.strip().lower()
            if 2 <= len(kl) <= 45:
                kv[kl] = v.strip()
    return kv, bid


def run_sanity_checks(
    doc: ParsedDocument,
    rules: SanityRules,
    reference_date: Optional[date] = None,
) -> tuple[list[CheckIssue], list[PassedCheck]]:
    issues: list[CheckIssue] = []
    passed: list[PassedCheck] = []
    counter = 1

    def next_id(prefix: str) -> str:
        nonlocal counter
        val = f"san-{prefix}-{counter}"
        counter += 1
        return val

    # 1. Placeholders, grouped blanks, and leftover sample instructions
    if rules.detect_placeholders:
        placeholder_hits = 0
        blank_groups: dict[str, list[tuple[str, str]]] = {}
        in_app_sec = False

        for blk in doc.blocks:
            text = blk.text or ""
            if not text:
                continue
            if blk.kind == "heading":
                ck = canonicalize_heading_title(text)
                if ck in ("approval", "approval_conclusion"):
                    in_app_sec = True
                elif in_app_sec and ck not in ("conclusion", "budget"):
                    in_app_sec = False
                continue
            loc = "Cover Page" if blk.kind == "cover_field" else f"Page {blk.page_hint}"

            if _BLANK_FILL_RE.search(text):
                if in_app_sec or re.search(
                    r"(?:prepared|checked|verified|recommended|acknowledge[d]?|endorsed|approved)\s*by",
                    text,
                    re.IGNORECASE,
                ):
                    continue
                placeholder_hits += 1
                blank_groups.setdefault(loc, []).append((blk.block_id, text))
                continue

            m_tok = _PLACEHOLDER_TOKEN_RE.search(text)
            if m_tok:
                placeholder_hits += 1
                issues.append(
                    CheckIssue(
                        id=next_id("token"),
                        category="sanity_checks",
                        severity="must_fix",
                        code="PLACEHOLDER_TOKEN",
                        title=f"Unedited template placeholder '{m_tok.group(1)}'",
                        message="A placeholder marker from the template was left in the draft.",
                        expected="Filled-in name, position, or actual text",
                        found=text[:140],
                        location=loc,
                        fix_steps=f"Replace '{m_tok.group(1)}' with the real value before submission.",
                        block_id=blk.block_id,
                    )
                )
                continue

            if blk.kind == "paragraph" and _EMPTY_LABEL_RE.match(text):
                if in_app_sec and re.match(r"^(?:date|tarikh)\s*:\s*$", text.strip(), re.IGNORECASE):
                    continue
                placeholder_hits += 1
                issues.append(
                    CheckIssue(
                        id=next_id("emptyfld"),
                        category="sanity_checks",
                        severity="must_fix",
                        code="EMPTY_DETAIL_FIELD",
                        title=f"Empty programme detail field '{text}'",
                        message="This required detail label has no value filled in after the colon.",
                        expected=f"{text} <actual value>",
                        found=text,
                        location=loc,
                        fix_steps=f"Fill in the information after '{text}'.",
                        block_id=blk.block_id,
                    )
                )
                continue

            for phrase in rules.forbidden_template_phrases:
                if phrase.strip() and phrase.lower() in text.lower():
                    placeholder_hits += 1
                    issues.append(
                        CheckIssue(
                            id=next_id("instr"),
                            category="sanity_checks",
                            severity="must_fix",
                            code="LEFTOVER_TEMPLATE_INSTRUCTION",
                            title="Leftover template instruction note detected",
                            message="Instructional guidance from the HLP sample template was left inside the proposal.",
                            expected="Template instructions removed before finalising the proposal",
                            found=text[:140],
                            location=loc,
                            fix_steps=f"Remove the sample instruction ('{phrase[:70]}') from the document.",
                            block_id=blk.block_id,
                        )
                    )
                    break

        for loc, grp in blank_groups.items():
            issues.append(
                CheckIssue(
                    id=next_id("blank"),
                    category="sanity_checks",
                    severity="must_fix",
                    code="UNFILLED_BLANK_LINE",
                    title=f"{len(grp)} unfilled blank underscore / dotted lines on {loc}" if len(grp) > 1 else "Unfilled blank underscore / dotted placeholder found",
                    message=(
                        f"Found {len(grp)} unedited template blank line(s) on {loc}."
                        if len(grp) > 1
                        else "A template blank line ('____' or '……') has not been replaced with real content."
                    ),
                    expected="Actual programme information without underscore/dotted template blanks",
                    found=" | ".join(t[:40] for _, t in grp[:3]),
                    location=loc,
                    fix_steps="Replace the blank lines with actual proposal details or delete unused lines.",
                    block_id=grp[0][0],
                )
            )

        for tbl in doc.tables:
            if tbl.table_type == "tentative" and len(tbl.rows) >= 2:
                data_rows = tbl.rows[1:]
                non_empty_rows = [r for r in data_rows if any(c.strip() for c in r)]
                if not non_empty_rows:
                    placeholder_hits += 1
                    issues.append(
                        CheckIssue(
                            id=next_id("emptytbl"),
                            category="sanity_checks",
                            severity="must_fix",
                            code="EMPTY_TENTATIVE_TABLE",
                            title="Programme Tentative table has no entries",
                            message="The tentative schedule table is completely empty.",
                            expected="Filled schedule rows with time and activities",
                            found="All schedule rows blank",
                            location=f"Page {tbl.page_hint} ({tbl.heading_context or 'Programme Tentatives'})",
                            fix_steps="Fill in each time slot and activity in the Programme Tentatives table.",
                            block_id=tbl.block_id,
                        )
                    )
            elif tbl.table_type == "committee" and len(tbl.rows) >= 2:
                blank_name_rows = sum(1 for r in tbl.rows[1:] if any(c.strip() for c in r) and len(r) >= 2 and not r[1].strip())
                if blank_name_rows >= 2:
                    placeholder_hits += 1
                    issues.append(
                        CheckIssue(
                            id=next_id("emptycomm"),
                            category="sanity_checks",
                            severity="must_fix",
                            code="EMPTY_COMMITTEE_NAMES",
                            title=f"{blank_name_rows} committee row(s) are missing student names",
                            message="Committee positions are listed without filled student names.",
                            expected="Every listed committee position filled with Name and Matric No.",
                            found=f"{blank_name_rows} unfilled committee row(s)",
                            location=f"Page {tbl.page_hint} ({tbl.heading_context or 'Committee Members'})",
                            fix_steps="Enter the full name and matric number for every committee role, or remove unused rows.",
                            block_id=tbl.block_id,
                        )
                    )

        if placeholder_hits == 0:
            passed.append(
                PassedCheck(
                    id=next_id("pass"),
                    category="sanity_checks",
                    title="No leftover template placeholders or blank fields",
                    detail="No unedited underscores, [Position]/(NAME) tokens, or template instruction notes were found.",
                )
            )

    # 1b. Cover vs Details Cross-Check + 21-Day Submission Lead-Time
    det_kv, det_bid = _collect_details_kv(doc)

    def _get_det(*keys: str) -> Optional[str]:
        for k, v in det_kv.items():
            if any(p in k for p in keys) and v:
                return v
        return None

    det_title = _get_det("name of programme", "name of program", "programme title", "program title", "title", "nama program")
    det_date_str = _get_det("date", "tarikh")
    det_time_str = _get_det("time", "masa")
    det_venue_str = _get_det("venue", "tempat", "platform")
    cov_lower = {k.lower(): v for k, v in doc.cover_fields.items()}
    first_h1_idx = next((i for i, b in enumerate(doc.blocks) if b.kind == "heading"), min(10, len(doc.blocks)))
    cover_corpus = " ".join(b.text for b in doc.blocks[:first_h1_idx] if b.text)

    if rules.check_cover_details_consistency:
        cross_errs = 0
        cov_title = cov_lower.get("proposal on") or cov_lower.get("title") or cov_lower.get("programme name")
        if not cov_title:
            first_h_idx = next((idx for idx, b in enumerate(doc.blocks) if b.kind == "heading"), min(10, len(doc.blocks)))
            for b in doc.blocks[:first_h_idx]:
                t = (b.text or "").strip()
                if (
                    8 <= len(t) <= 140
                    and not t.startswith("[")
                    and not re.match(
                        r"^(name of|date|time|venue|organi|international islamic|huffaz leadership|credited co-curricular|tawhidic|ummatic)",
                        t,
                        re.IGNORECASE,
                    )
                ):
                    cov_title = t
                    break
        if cov_title and det_title and not _is_placeholder_val(cov_title) and not _is_placeholder_val(det_title):
            cov_toks = set(_sig_tokens(cover_corpus))
            det_toks = _sig_tokens(det_title)
            if len(det_toks) >= 2:
                matched = sum(1 for w in det_toks if w in cov_toks)
                if matched / len(det_toks) < 0.30:
                    cross_errs += 1
                    issues.append(
                        CheckIssue(
                            id=next_id("cross"),
                            category="sanity_checks",
                            severity="warning",
                            code="COVER_DETAILS_MISMATCH",
                            title="Programme title on Cover differs from Details section",
                            message="The cover page title does not match Name of Programme in Details.",
                            expected=cov_title,
                            found=det_title,
                            location="Cover Page & Programme Details",
                            fix_steps="Update Cover Title and Details Programme Name to match.",
                            block_id=det_bid,
                        )
                    )
        cov_date_str = cov_lower.get("date")
        if cov_date_str and det_date_str and not _is_placeholder_val(cov_date_str) and not _is_placeholder_val(det_date_str):
            cd = _parse_date(cov_date_str)
            dd = _parse_date(det_date_str)
            if cd and dd and cd != dd:
                cross_errs += 1
                issues.append(
                    CheckIssue(
                        id=next_id("crossd"),
                        category="sanity_checks",
                        severity="must_fix",
                        code="COVER_DETAILS_MISMATCH",
                        title="Programme date on Cover conflicts with Details section",
                        message=f"Cover page states '{cov_date_str}' whereas Details states '{det_date_str}'.",
                        expected=cov_date_str,
                        found=det_date_str,
                        location="Cover Page & Programme Details",
                        fix_steps="Ensure Cover Page and Details Table state the exact same event date.",
                        block_id=det_bid,
                    )
                )
        cov_venue = cov_lower.get("venue")
        if cov_venue and det_venue_str and not _is_placeholder_val(cov_venue) and not _is_placeholder_val(det_venue_str):
            vt1 = set(_sig_tokens(cov_venue))
            vt2 = _sig_tokens(det_venue_str)
            if vt1 and vt2 and not any(w in vt1 for w in vt2):
                cross_errs += 1
                issues.append(
                    CheckIssue(
                        id=next_id("crossv"),
                        category="sanity_checks",
                        severity="warning",
                        code="COVER_DETAILS_MISMATCH",
                        title="Venue on Cover differs from Details section",
                        message=f"Cover venue '{cov_venue}' differs from Details venue '{det_venue_str}'.",
                        expected=cov_venue,
                        found=det_venue_str,
                        location="Cover Page & Programme Details",
                        fix_steps="Synchronize event venue across Cover Page and Details section.",
                        block_id=det_bid,
                    )
                )
        cov_time = cov_lower.get("time")
        if cov_time and det_time_str and not _is_placeholder_val(cov_time) and not _is_placeholder_val(det_time_str):
            nt1 = re.sub(r"[^0-9apm]", "", cov_time.lower())
            nt2 = re.sub(r"[^0-9apm]", "", det_time_str.lower())
            if len(nt1) >= 2 and len(nt2) >= 2 and nt1[:3] not in nt2 and nt2[:3] not in nt1:
                cross_errs += 1
                issues.append(
                    CheckIssue(
                        id=next_id("crosst"),
                        category="sanity_checks",
                        severity="warning",
                        code="COVER_DETAILS_MISMATCH",
                        title="Programme time on Cover differs from Details section",
                        message=f"Cover states '{cov_time}', while Details states '{det_time_str}'.",
                        expected=cov_time,
                        found=det_time_str,
                        location="Cover Page & Programme Details",
                        fix_steps="Align programme start/end times across Cover and Details.",
                        block_id=det_bid,
                    )
                )
        if cross_errs == 0 and det_title:
            passed.append(
                PassedCheck(
                    id=next_id("pass"),
                    category="sanity_checks",
                    title="Cover & Programme Details aligned",
                    detail="No date, venue, time, or title conflicts detected.",
                )
            )

    # 1c. Submission lead-time rule
    prog_start_date: Optional[date] = None
    prog_date_display: Optional[str] = None
    prog_date_bid: Optional[str] = None
    date_candidates: list[tuple[Optional[str], Optional[str]]] = [(det_date_str, det_bid), (cov_lower.get("date"), None)]
    for tbl in doc.tables:
        if tbl.table_type == "tentative" and len(tbl.rows) >= 2:
            hdrs = [h.lower() for h in tbl.rows[0]]
            dcol = next((i for i, h in enumerate(hdrs) if "date" in h or "tarikh" in h), None)
            if dcol is not None and dcol < len(tbl.rows[1]):
                date_candidates.append((tbl.rows[1][dcol], tbl.block_id))

    for cand, cbid in date_candidates:
        if cand and not _is_placeholder_val(cand):
            dt = _parse_date(cand)
            if dt:
                prog_start_date = dt
                prog_date_display = cand
                prog_date_bid = cbid
                break

    if rules.check_submission_lead_time and prog_start_date is not None:
        ref_dt = reference_date or date.today()
        days_until = (prog_start_date - ref_dt).days
        min_lead = rules.min_submission_lead_days
        iso = prog_start_date.isoformat()
        if days_until < 0:
            issues.append(
                CheckIssue(
                    id=next_id("past"),
                    category="sanity_checks",
                    severity=rules.submission_lead_severity,
                    code="PROGRAMME_DATE_IN_PAST",
                    title=f"Programme date ({iso}) is in the past",
                    message=f"Programme start date ({prog_date_display}) is {abs(days_until)} day(s) before today.",
                    expected=f"At least {min_lead} days from submission date",
                    found=f"{iso} ({abs(days_until)} days ago)",
                    location="Programme Schedule / Details",
                    fix_steps=f"Update programme date to a future date at least {min_lead} days ahead.",
                    block_id=prog_date_bid,
                )
            )
        elif days_until < min_lead:
            issues.append(
                CheckIssue(
                    id=next_id("lead"),
                    category="sanity_checks",
                    severity=rules.submission_lead_severity,
                    code="SUBMISSION_LEAD_TIME_TOO_SHORT",
                    title=f"Programme date is only {days_until} day(s) away (min {min_lead} days)",
                    message=f"CCC / HLP requires proposals at least {min_lead} days before programme start ({iso}).",
                    expected=f">= {min_lead} days lead time",
                    found=f"{days_until} days ({iso})",
                    location="Programme Schedule / Details",
                    fix_steps=f"Push event date >= {min_lead} days forward or attach approved short-notice exemption.",
                    block_id=prog_date_bid,
                )
            )
        else:
            passed.append(
                PassedCheck(
                    id=next_id("pass"),
                    category="sanity_checks",
                    title=f"Submission lead time compliant ({days_until} days)",
                    detail=f"Start date {iso} satisfies >= {min_lead}-day rule.",
                    block_id=prog_date_bid,
                )
            )

    # 2. RM Budget table arithmetic, numbering & policy checks
    budget_tables = [t for t in doc.tables if t.table_type == "budget"]
    if (rules.check_budget_math or rules.check_budget_policy) and budget_tables:
        from backend.parser.schema import classify_budget_kind
        budget_math_errors = 0
        budget_num_errors = 0
        total_exp = 0.0
        total_inc = 0.0
        has_exp_tbl = False
        has_inc_tbl = False
        max_ref_cap = rules.max_refreshment_per_pax_rm
        max_tot_cap = rules.max_total_budget_rm

        for tidx, tbl in enumerate(budget_tables):
            if len(tbl.rows) < 2:
                continue
            b_kind = tbl.budget_kind or classify_budget_kind(tbl.heading_context, tbl.prev_paragraph_context, tbl.rows)
            headers = [h.strip().lower() for h in tbl.rows[0]]
            no_col = next((i for i, h in enumerate(headers) if h in ("no", "no.", "bil", "bil.")), None)
            desc_col = next((i for i, h in enumerate(headers) if any(k in h for k in ("particular", "item", "butiran", "perkara"))), None)
            qty_col = next((i for i, h in enumerate(headers) if any(k in h for k in ("qty", "quantity", "kuantiti"))), None)
            unit_col = next((i for i, h in enumerate(headers) if any(k in h for k in ("unit price", "unit cost", "price", "harga"))), None)

            total_col = next((i for i, h in enumerate(headers) if "total" in h or "jumlah" in h), None)
            if total_col is None:
                amount_cols = [i for i, h in enumerate(headers) if "amount" in h or "rm" in h]
                total_col = amount_cols[-1] if amount_cols else (len(headers) - 1)
            if unit_col is None and any("amount" in h for h in headers) and any("total" in h for h in headers):
                unit_col = next(i for i, h in enumerate(headers) if "amount" in h)

            tbl_loc = f"Page {tbl.page_hint} (Budget Table {tidx + 1})"
            stated_grand_total: Optional[float] = None
            row_amounts: list[float] = []
            row_qty_products: list[float] = []
            row_details: list[dict] = []
            item_numbers: list[int] = []
            empty_budget_items = 0

            for r_idx, row in enumerate(tbl.rows[1:], start=1):
                joined = " ".join(row).lower()
                if not any(c.strip() for c in row):
                    continue
                if any(k in joined for k in ("total", "jumlah")) and (len(row) < len(headers) or not (desc_col is not None and desc_col < len(row) and row[desc_col].strip() and "total" not in row[desc_col].lower())):
                    for cell in reversed(row):
                        val = _parse_money(cell)
                        if val is not None:
                            stated_grand_total = val
                            break
                    continue

                if desc_col is not None and desc_col < len(row) and row[desc_col].strip().lower() in ("total", "grand total", "jumlah", "total (rm)"):
                    for cell in reversed(row):
                        val = _parse_money(cell)
                        if val is not None:
                            stated_grand_total = val
                            break
                    continue

                desc_text = row[desc_col].strip() if (desc_col is not None and desc_col < len(row)) else " ".join(row)
                amt_text = row[total_col].strip() if total_col < len(row) else (row[-1].strip() if row else "")
                if amt_text and re.search(r"\bR\s*\d[\d,]*(?:\.\d{2})?\b", amt_text, re.IGNORECASE):
                    fixed_amt = re.sub(r"\bR\s*(\d)", r"RM \1", amt_text, flags=re.IGNORECASE)
                    issues.append(
                        CheckIssue(
                            id=next_id("san"),
                            category="sanity_checks",
                            severity="warning",
                            code="MALFORMED_CURRENCY_TYPO",
                            title=f"Currency typo '{amt_text}' (missing 'M' in RM)",
                            message=f"Budget row '{desc_text[:60]}' contains '{amt_text}' instead of 'RM ...'.",
                            expected=fixed_amt,
                            found=amt_text,
                            location=tbl_loc,
                            fix_steps=f"Update '{amt_text}' to '{fixed_amt}'.",
                            block_id=tbl.block_id,
                        )
                    )
                row_amt = _parse_money(amt_text)

                if not desc_text and row_amt is None:
                    empty_budget_items += 1
                    continue

                if no_col is not None and no_col < len(row) and row[no_col].strip():
                    n_val = _parse_int(row[no_col])
                    if n_val is not None:
                        item_numbers.append(n_val)

                inline_u: Optional[float] = None
                inline_q: Optional[int] = None
                if desc_text and row_amt is not None and rules.check_budget_math:
                    m1 = _INLINE_MULT_RE_1.search(desc_text)
                    m2 = _INLINE_MULT_RE_2.search(desc_text) if not m1 else None
                    calc_expected: Optional[float] = None
                    calc_expr = ""
                    if m1:
                        inline_u = float(m1.group(1).replace(",", ""))
                        inline_q = int(m1.group(2))
                        calc_expected = round(inline_u * inline_q, 2)
                        calc_expr = f"RM {inline_u:,.2f} × {inline_q}"
                    elif m2:
                        inline_q = int(m2.group(1))
                        inline_u = float(m2.group(2).replace(",", ""))
                        calc_expected = round(inline_u * inline_q, 2)
                        calc_expr = f"{inline_q} × RM {inline_u:,.2f}"

                    if calc_expected is not None and abs(calc_expected - row_amt) > 0.05:
                        budget_math_errors += 1
                        issues.append(
                            CheckIssue(
                                id=next_id("bline"),
                                category="sanity_checks",
                                severity="must_fix",
                                code="BUDGET_LINE_ARITHMETIC_MISMATCH",
                                title=f"Budget line calculation mismatch in '{desc_text[:50]}'",
                                message=(
                                    f"The description states {calc_expr} = RM {calc_expected:,.2f}, "
                                    f"which does not match the stated amount RM {row_amt:,.2f}."
                                ),
                                expected=f"RM {calc_expected:,.2f} ({calc_expr})",
                                found=f"RM {row_amt:,.2f}",
                                location=f"{tbl_loc}, Row {r_idx}",
                                fix_steps=(
                                    f"Correct the row amount from RM {row_amt:,.2f} to RM {calc_expected:,.2f}, "
                                    "or update the unit price / participant count in the Particular description and recalculate the table total."
                                ),
                                block_id=tbl.block_id,
                            )
                        )

                qty_val = _parse_int(row[qty_col]) if (qty_col is not None and qty_col < len(row)) else None
                unit_val = _parse_money(row[unit_col]) if (unit_col is not None and unit_col < len(row)) else None
                if rules.check_budget_math and qty_val is not None and unit_val is not None and row_amt is not None and unit_col != total_col:
                    exp_col_tot = round(qty_val * unit_val, 2)
                    if abs(exp_col_tot - row_amt) > 0.05:
                        budget_math_errors += 1
                        issues.append(
                            CheckIssue(
                                id=next_id("bcol"),
                                category="sanity_checks",
                                severity="must_fix",
                                code="BUDGET_COL_MULTIPLICATION_ERROR",
                                title=f"Row total mismatch for '{desc_text[:45]}'",
                                message=f"Quantity ({qty_val}) × Unit Price (RM {unit_val:,.2f}) = RM {exp_col_tot:,.2f}, but Total shows RM {row_amt:,.2f}.",
                                expected=f"RM {exp_col_tot:,.2f}",
                                found=f"RM {row_amt:,.2f}",
                                location=f"{tbl_loc}, Row {r_idx}",
                                fix_steps=f"Update the row total to RM {exp_col_tot:,.2f} and recompute the grand total.",
                                block_id=tbl.block_id,
                            )
                        )

                if row_amt is not None:
                    row_amounts.append(row_amt)
                    if qty_val is not None and unit_col is None:
                        row_qty_products.append(round(qty_val * row_amt, 2))
                    else:
                        row_qty_products.append(row_amt)
                    row_details.append(
                        {
                            "r_idx": r_idx,
                            "desc": desc_text,
                            "row_amt": row_amt,
                            "qty": qty_val,
                            "unit": unit_val,
                            "inline_u": inline_u,
                        }
                    )

            if empty_budget_items > 0 and not row_amounts:
                budget_math_errors += 1
                issues.append(
                    CheckIssue(
                        id=next_id("bempty"),
                        category="sanity_checks",
                        severity="must_fix",
                        code="EMPTY_BUDGET_TABLE",
                        title="Budget / Expenditure table has no filled items",
                        message="Line items and RM amounts in the expenditure table are blank.",
                        expected="Filled budget line items and RM total",
                        found="Blank expenditure rows",
                        location=tbl_loc,
                        fix_steps="Enter each expense item, quantity/unit cost, and total in RM (or state RM 0.00 if no cost).",
                        block_id=tbl.block_id,
                    )
                )

            is_unit_col_mode = False
            direct_sum = round(sum(row_amounts), 2)
            qty_sum = round(sum(row_qty_products), 2)

            if stated_grand_total is None and row_amounts and rules.check_budget_policy and rules.require_budget_grand_total:
                budget_math_errors += 1
                issues.append(
                    CheckIssue(
                        id=next_id("btotmiss"),
                        category="sanity_checks",
                        severity="must_fix",
                        code="MISSING_BUDGET_TOTAL_ROW",
                        title="Budget table is missing a TOTAL row",
                        message=f"Filled budget table lacks a clear TOTAL / GRAND TOTAL row summing RM {direct_sum:,.2f}.",
                        expected=f"TOTAL row with RM {direct_sum:,.2f}",
                        found="No TOTAL row",
                        location=tbl_loc,
                        fix_steps=f"Add a bottom summary row labeled TOTAL (RM {direct_sum:,.2f}).",
                        block_id=tbl.block_id,
                    )
                )
            elif stated_grand_total is not None and row_amounts and rules.check_budget_math:
                if abs(stated_grand_total - direct_sum) <= 0.05:
                    pass
                elif qty_col is not None and unit_col is None and abs(stated_grand_total - qty_sum) <= 0.05:
                    is_unit_col_mode = True
                    issues.append(
                        CheckIssue(
                            id=next_id("bambig"),
                            category="sanity_checks",
                            severity="warning",
                            code="BUDGET_UNIT_VS_TOTAL_COLUMN",
                            title="Budget table 'AMOUNT (RM)' holds Unit Prices rather than Line Totals",
                            message=(
                                f"Quantity × Amount sums to RM {qty_sum:,.2f} (matching TOTAL RM {stated_grand_total:,.2f}), "
                                f"whereas summing the Amount column directly gives RM {direct_sum:,.2f}."
                            ),
                            expected="Separate Unit Price (RM) and Line Total (RM) columns for financial clarity",
                            found=f"Column header '{tbl.rows[0][total_col]}' mixes unit costs with grand total",
                            location=tbl_loc,
                            fix_steps="Rename the column to 'UNIT PRICE (RM)' and add a 'TOTAL (RM)' column showing Quantity × Unit Price per row.",
                            block_id=tbl.block_id,
                        )
                    )
                else:
                    budget_math_errors += 1
                    issues.append(
                        CheckIssue(
                            id=next_id("btotal"),
                            category="sanity_checks",
                            severity="must_fix",
                            code="BUDGET_GRAND_TOTAL_MISMATCH",
                            title="Budget table TOTAL does not equal sum of line items",
                            message=f"The stated TOTAL is RM {stated_grand_total:,.2f}, while the line items sum to RM {direct_sum:,.2f}.",
                            expected=f"RM {direct_sum:,.2f}",
                            found=f"RM {stated_grand_total:,.2f}",
                            location=tbl_loc,
                            fix_steps=f"Verify each item's amount and update the TOTAL row to RM {direct_sum:,.2f}.",
                            block_id=tbl.block_id,
                        )
                    )

            if rules.check_budget_policy and max_ref_cap > 0 and b_kind == "expenditure":
                for rd in row_details:
                    if not _REFRESHMENT_RE.search(rd["desc"]):
                        continue
                    per_pax: Optional[float] = None
                    if rd["inline_u"] is not None:
                        per_pax = rd["inline_u"]
                    elif rd["unit"] is not None and unit_col != total_col:
                        per_pax = rd["unit"]
                    elif is_unit_col_mode:
                        per_pax = rd["row_amt"]
                    elif rd["qty"] is not None and rd["qty"] >= 1:
                        per_pax = rd["row_amt"] / rd["qty"]
                    else:
                        pm = re.search(r"(\d+)\s*(?:pax|orang|participants?)", rd["desc"], re.IGNORECASE)
                        if pm and int(pm.group(1)) >= 1:
                            per_pax = rd["row_amt"] / int(pm.group(1))
                    if per_pax is not None and per_pax > max_ref_cap + 0.01:
                        issues.append(
                            CheckIssue(
                                id=next_id("bref"),
                                category="sanity_checks",
                                severity="warning",
                                code="BUDGET_REFRESHMENT_CAP_EXCEEDED",
                                title=f"Refreshment rate (RM {per_pax:,.2f}/pax) exceeds RM {max_ref_cap:,.2f}/pax cap",
                                message=f"'{rd['desc']}' calculates to RM {per_pax:,.2f} per pax.",
                                expected=f"<= RM {max_ref_cap:,.2f} / pax",
                                found=f"RM {per_pax:,.2f} / pax",
                                location=f"{tbl_loc}, Row {rd['r_idx']}",
                                fix_steps=f"Adjust refreshment rate to <= RM {max_ref_cap:,.2f}/pax or note external sponsorship.",
                                block_id=tbl.block_id,
                            )
                        )

            tbl_total = stated_grand_total if stated_grand_total is not None else (qty_sum if is_unit_col_mode else direct_sum)
            if b_kind == "income":
                has_inc_tbl = True
                total_inc += tbl_total
            else:
                has_exp_tbl = True
                total_exp += tbl_total

            if rules.check_budget_numbering and item_numbers:
                expected_seq = list(range(1, len(item_numbers) + 1))
                if item_numbers != expected_seq:
                    budget_num_errors += 1
                    issues.append(
                        CheckIssue(
                            id=next_id("bnum"),
                            category="sanity_checks",
                            severity="warning",
                            code="BUDGET_NUMBERING_GAP",
                            title="Budget item numbering does not start at 1 or skips numbers",
                            message=f"Line item numbers read {item_numbers} instead of sequential {expected_seq}.",
                            expected=", ".join(str(n) for n in expected_seq),
                            found=", ".join(str(n) for n in item_numbers),
                            location=tbl_loc,
                            fix_steps="Renumber the budget items sequentially starting from 1.",
                            block_id=tbl.block_id,
                        )
                    )

        if rules.check_budget_policy:
            if max_tot_cap is not None and max_tot_cap > 0 and has_exp_tbl and total_exp > max_tot_cap + 0.01:
                is_20k_gate = max_tot_cap >= 19999.0
                issues.append(
                    CheckIssue(
                        id=next_id("bcap"),
                        category="sanity_checks",
                        severity="must_fix" if is_20k_gate else "warning",
                        code="BUDGET_TOTAL_CAP_EXCEEDED",
                        title=f"Total expenditure (RM {total_exp:,.2f}) exceeds RM {max_tot_cap:,.2f} limit",
                        message=(
                            f"Total planned expenditure (RM {total_exp:,.2f}) exceeds RM {max_tot_cap:,.2f}, requiring CCC Above RM 20K approval escalation (Deputy Rector, Finance Director, Rector)."
                            if is_20k_gate
                            else f"Total planned expenditure is RM {total_exp:,.2f}, above guideline (RM {max_tot_cap:,.2f})."
                        ),
                        expected=f"<= RM {max_tot_cap:,.2f}",
                        found=f"RM {total_exp:,.2f}",
                        location="Expenditure Summary",
                        fix_steps=(
                            "Budget exceeds RM 20,000.00 — switch to the CCC Official Student Proposal (Above RM 20K) template which requires Deputy Rector, Executive Finance Director, and Rector approval."
                            if is_20k_gate
                            else f"Trim total expenditure within RM {max_tot_cap:,.2f} or document external sponsorship."
                        ),
                        block_id=budget_tables[0].block_id,
                    )
                )
            min_tot_cap = rules.min_total_budget_rm
            if min_tot_cap is not None and min_tot_cap > 0 and has_exp_tbl and total_exp > 0 and total_exp <= min_tot_cap:
                issues.append(
                    CheckIssue(
                        id=next_id("bmin"),
                        category="sanity_checks",
                        severity="warning",
                        code="BUDGET_BELOW_THRESHOLD",
                        title=f"Total expenditure (RM {total_exp:,.2f}) is <= RM {min_tot_cap:,.2f}",
                        message=(
                            f"Total planned expenditure is RM {total_exp:,.2f}. For budgets up to RM {min_tot_cap:,.2f}, "
                            "CCC uses the 6-signatory Below RM 20K template (up to Director of CCC)."
                        ),
                        expected=f"> RM {min_tot_cap:,.2f} (or use Below RM 20K template)",
                        found=f"RM {total_exp:,.2f}",
                        location="Expenditure Summary",
                        fix_steps="Switch to the CCC Official Student Proposal (Below RM 20K) template unless Rector approval is specifically required.",
                        block_id=budget_tables[0].block_id,
                    )
                )
            if rules.check_budget_deficit and has_inc_tbl and has_exp_tbl and total_exp > total_inc + 0.01:
                has_fund_note = bool(
                    re.search(
                        r"(ccc\s*(grant|fund|allocation|budget)|funded\s+by\s+ccc|sponsorship|tajaan|peruntukan\s+ccc|club\s+fund)",
                        doc.full_text,
                        re.IGNORECASE,
                    )
                )
                if not has_fund_note:
                    issues.append(
                        CheckIssue(
                            id=next_id("bdef"),
                            category="sanity_checks",
                            severity="warning",
                            code="BUDGET_DEFICIT_UNEXPLAINED",
                            title=f"Expenditure (RM {total_exp:,.2f}) exceeds Income (RM {total_inc:,.2f})",
                            message=f"Draft shows a RM {total_exp - total_inc:,.2f} deficit with no stated CCC grant or sponsorship source.",
                            expected="Balanced budget or stated CCC allocation / sponsor covering deficit",
                            found=f"Expenditure RM {total_exp:,.2f} vs Income RM {total_inc:,.2f}",
                            location="Budget Section",
                            fix_steps="Add income/sponsorship rows or explicitly state CCC allocation covering the shortfall.",
                            block_id=budget_tables[0].block_id,
                        )
                    )

        if budget_math_errors == 0 and budget_num_errors == 0:
            passed.append(
                PassedCheck(
                    id=next_id("pass"),
                    category="sanity_checks",
                    title="Budget arithmetic and item numbering verified",
                    detail=f"Checked {len(budget_tables)} budget table(s); line calculations and totals are consistent.",
                )
            )

    # 3. Date, Weekday, Time & Matric Number checks
    if rules.check_date_time_consistency:
        date_errors = 0
        # Check tentative / schedule tables for Date <-> Day match and time order
        for tbl in doc.tables:
            if tbl.table_type != "tentative" or len(tbl.rows) < 2:
                continue
            headers = [h.strip().lower() for h in tbl.rows[0]]
            date_col = next((i for i, h in enumerate(headers) if "date" in h or "tarikh" in h), None)
            day_col = next((i for i, h in enumerate(headers) if h == "day" or "hari" in h), None)
            time_col = next((i for i, h in enumerate(headers) if "time" in h or "masa" in h), None)

            prev_end_min: Optional[int] = None
            prev_date_str: Optional[str] = None
            for r_idx, row in enumerate(tbl.rows[1:], start=1):
                if date_col is not None and day_col is not None and date_col < len(row) and day_col < len(row):
                    dt = _parse_date(row[date_col])
                    wk = _parse_weekday(row[day_col])
                    if dt and wk is not None and dt.weekday() != wk:
                        date_errors += 1
                        issues.append(
                            CheckIssue(
                                id=next_id("wkday"),
                                category="sanity_checks",
                                severity="must_fix",
                                code="DATE_WEEKDAY_MISMATCH",
                                title=f"Calendar date and weekday do not match ({row[date_col]})",
                                message=f"{row[date_col]} is actually a {_WEEKDAY_NAMES[dt.weekday()]}, not {row[day_col]}.",
                                expected=_WEEKDAY_NAMES[dt.weekday()],
                                found=row[day_col],
                                location=f"Page {tbl.page_hint} (Schedule Row {r_idx})",
                                fix_steps=f"Update the Day column to '{_WEEKDAY_NAMES[dt.weekday()]}' or verify the calendar date.",
                                block_id=tbl.block_id,
                            )
                        )

                if time_col is not None and time_col < len(row):
                    tm = _TIME_RANGE_RE.search(row[time_col])
                    if tm:
                        sh, sm, sap, eh, em, eap = tm.groups()
                        eff_sap = sap or eap
                        eff_eap = eap or sap
                        s_min = _to_minutes(int(sh), int(sm), eff_sap)
                        e_min = _to_minutes(int(eh), int(em), eff_eap)
                        # If e.g. 11:30 AM - 1:00 PM where sap/eap present, e_min > s_min; if 8:00 - 1:00 (no AM/PM), skip ambiguous noon
                        if sap and eap and e_min <= s_min:
                            date_errors += 1
                            issues.append(
                                CheckIssue(
                                    id=next_id("time"),
                                    category="sanity_checks",
                                    severity="must_fix",
                                    code="INVALID_TIME_RANGE",
                                    title=f"Tentative time slot ends before it starts ({row[time_col]})",
                                    message="The end time is earlier than or equal to the start time.",
                                    expected="End time later than start time",
                                    found=row[time_col],
                                    location=f"Page {tbl.page_hint} (Schedule Row {r_idx})",
                                    fix_steps="Check AM/PM markers and correct the time slot.",
                                    block_id=tbl.block_id,
                                )
                            )
                        cur_date = row[date_col] if (date_col is not None and date_col < len(row)) else "single"
                        if prev_end_min is not None and prev_date_str == cur_date and s_min < prev_end_min and sap and eap:
                            date_errors += 1
                            issues.append(
                                CheckIssue(
                                    id=next_id("torder"),
                                    category="sanity_checks",
                                    severity="warning",
                                    code="TIME_SLOT_OVERLAP",
                                    title=f"Schedule time slot '{row[time_col]}' overlaps or is out of order",
                                    message="This activity starts before the previous slot ends.",
                                    expected="Chronological non-overlapping schedule slots",
                                    found=row[time_col],
                                    location=f"Page {tbl.page_hint} (Schedule Row {r_idx})",
                                    fix_steps="Reorder the schedule rows or adjust overlapping start/end times.",
                                    block_id=tbl.block_id,
                                )
                            )
                        prev_end_min = e_min
                        prev_date_str = cur_date

        # Check Details table Date / Day consistency
        for tbl in doc.tables:
            if tbl.table_type == "details":
                for r_idx, row in enumerate(tbl.rows):
                    if len(row) >= 2 and "date" in row[0].lower():
                        val = row[1]
                        dt = _parse_date(val)
                        wk = _parse_weekday(val)
                        if dt and wk is not None and dt.weekday() != wk:
                            date_errors += 1
                            issues.append(
                                CheckIssue(
                                    id=next_id("detwk"),
                                    category="sanity_checks",
                                    severity="must_fix",
                                    code="DETAILS_DATE_WEEKDAY_MISMATCH",
                                    title="Programme Date and Day in Details section do not match",
                                    message=f"{dt.strftime('%d %b %Y')} falls on a {_WEEKDAY_NAMES[dt.weekday()]}, not the stated day.",
                                    expected=_WEEKDAY_NAMES[dt.weekday()],
                                    found=val,
                                    location=f"Page {tbl.page_hint} (Details of Programme)",
                                    fix_steps=f"Verify the date/day pair in Details of the Programme ({dt.strftime('%d %b %Y')} is {_WEEKDAY_NAMES[dt.weekday()]}).",
                                    block_id=tbl.block_id,
                                )
                            )

        if date_errors == 0:
            passed.append(
                PassedCheck(
                    id=next_id("pass"),
                    category="sanity_checks",
                    title="Dates, weekdays, and schedule timing consistent",
                    detail="All detected calendar dates match their stated weekdays and schedule slots are valid.",
                )
            )

    # 4. IIUM Matric number check
    if rules.check_matric_format:
        bad_matrics: list[str] = []
        comm_tbls = [t for t in doc.tables if t.table_type == "committee"]
        for tbl in comm_tbls:
            if len(tbl.rows) < 2:
                continue
            headers = [h.strip().lower() for h in tbl.rows[0]]
            m_col = next((i for i, h in enumerate(headers) if "matric" in h or "matrik" in h), None)
            if m_col is None:
                continue
            for row in tbl.rows[1:]:
                if m_col < len(row):
                    val = row[m_col].strip()
                    if not val or re.match(r"^(?:number|matric|no\.?)$", val, re.IGNORECASE):
                        continue
                    if not _MATRIC_RE.match(val):
                        bad_matrics.append(val)
            if bad_matrics:
                issues.append(
                    CheckIssue(
                        id=next_id("matric"),
                        category="sanity_checks",
                        severity="warning",
                        code="INVALID_MATRIC_NUMBER",
                        title="Unusual IIUM matric number format detected",
                        message=f"Matric number(s) {', '.join(bad_matrics[:4])} do not match standard 7-digit IIUM format (e.g. 2318203).",
                        expected="7-digit IIUM matric number (e.g. 2318203 or G2312345)",
                        found=", ".join(bad_matrics[:4]),
                        location=f"Page {tbl.page_hint} (Committee List)",
                        fix_steps="Double-check the committee members' matric numbers for missing digits or typos.",
                        block_id=tbl.block_id,
                    )
                )
            elif any(len(r) > m_col and r[m_col].strip() for r in tbl.rows[1:]):
                passed.append(
                    PassedCheck(
                        id=next_id("pass"),
                        category="sanity_checks",
                        title="Committee IIUM matric numbers valid",
                        detail="All filled committee matric numbers match the 7-digit IIUM format.",
                        location=f"Page {tbl.page_hint}",
                        block_id=tbl.block_id,
                    )
                )

    return issues, passed
