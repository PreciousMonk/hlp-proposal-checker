from __future__ import annotations

import re
from datetime import date
from typing import Optional

from backend.models import CheckIssue, PassedCheck, SanityRules
from backend.parser.schema import ParsedDocument, ParsedTable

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


def run_sanity_checks(
    doc: ParsedDocument,
    rules: SanityRules,
) -> tuple[list[CheckIssue], list[PassedCheck]]:
    issues: list[CheckIssue] = []
    passed: list[PassedCheck] = []
    counter = 1

    def next_id(prefix: str) -> str:
        nonlocal counter
        val = f"san-{prefix}-{counter}"
        counter += 1
        return val

    # 1. Placeholders, blanks, and leftover sample instructions
    if rules.detect_placeholders:
        placeholder_hits = 0
        for blk in doc.blocks:
            text = blk.text or ""
            if not text:
                continue
            loc = f"Page {blk.page_hint}"
            if blk.kind == "cover_field":
                loc = "Cover Page"

            # Blank underline / dot fills
            if _BLANK_FILL_RE.search(text):
                placeholder_hits += 1
                issues.append(
                    CheckIssue(
                        id=next_id("blank"),
                        category="sanity_checks",
                        severity="must_fix",
                        code="UNFILLED_BLANK_LINE",
                        title="Unfilled blank underscore / dotted placeholder found",
                        message="A template blank line ('____' or '……') has not been replaced with real content.",
                        expected="Actual programme information without underscore/dotted template blanks",
                        found=text[:120],
                        location=loc,
                        fix_steps="Replace the blank line with your actual proposal text or delete the placeholder line.",
                        block_id=blk.block_id,
                    )
                )
                continue

            # Explicit placeholder tokens like (NAME), [Position], [Introduce...]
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

            # Empty Details field lines like "Date:" or "Venue:"
            if blk.kind == "paragraph" and _EMPTY_LABEL_RE.match(text):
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

            # Leftover sample instruction phrases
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

        # Empty table checks (tentative / budget / committee)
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
                blank_name_rows = 0
                for r in tbl.rows[1:]:
                    # Check if row has a position/role but empty name
                    if any(c.strip() for c in r) and len(r) >= 2 and not r[1].strip():
                        blank_name_rows += 1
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

    # 2. RM Budget table arithmetic & numbering checks
    budget_tables = [t for t in doc.tables if t.table_type == "budget"]
    if rules.check_budget_math and budget_tables:
        budget_math_errors = 0
        budget_num_errors = 0

        for tidx, tbl in enumerate(budget_tables):
            if len(tbl.rows) < 2:
                continue
            headers = [h.strip().lower() for h in tbl.rows[0]]
            no_col = next((i for i, h in enumerate(headers) if h in ("no", "no.", "bil", "bil.")), None)
            desc_col = next((i for i, h in enumerate(headers) if any(k in h for k in ("particular", "item", "butiran", "perkara"))), None)
            qty_col = next((i for i, h in enumerate(headers) if any(k in h for k in ("qty", "quantity", "kuantiti"))), None)
            unit_col = next((i for i, h in enumerate(headers) if any(k in h for k in ("unit price", "unit cost", "price", "harga"))), None)

            # Identify total/amount column carefully: prefer 'total', then rightmost 'amount'/'jumlah'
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
            item_numbers: list[int] = []
            empty_budget_items = 0

            for r_idx, row in enumerate(tbl.rows[1:], start=1):
                joined = " ".join(row).lower()
                if not any(c.strip() for c in row):
                    continue
                if any(k in joined for k in ("total", "jumlah")) and (len(row) < len(headers) or not (desc_col is not None and desc_col < len(row) and row[desc_col].strip() and "total" not in row[desc_col].lower())):
                    # This is a TOTAL summary row
                    for cell in reversed(row):
                        val = _parse_money(cell)
                        if val is not None:
                            stated_grand_total = val
                            break
                    continue

                # Also handle TOTAL in desc_col
                if desc_col is not None and desc_col < len(row) and row[desc_col].strip().lower() in ("total", "grand total", "jumlah"):
                    for cell in reversed(row):
                        val = _parse_money(cell)
                        if val is not None:
                            stated_grand_total = val
                            break
                    continue

                desc_text = row[desc_col].strip() if (desc_col is not None and desc_col < len(row)) else " ".join(row)
                amt_text = row[total_col].strip() if total_col < len(row) else (row[-1].strip() if row else "")
                row_amt = _parse_money(amt_text)

                if not desc_text and row_amt is None:
                    empty_budget_items += 1
                    continue

                if no_col is not None and no_col < len(row) and row[no_col].strip():
                    n_val = _parse_int(row[no_col])
                    if n_val is not None:
                        item_numbers.append(n_val)

                # Inline multiplication check in Particular text (e.g., "@ RM50) X 20 Pax" vs stated RM 200.00)
                if desc_text and row_amt is not None:
                    m1 = _INLINE_MULT_RE_1.search(desc_text)
                    m2 = _INLINE_MULT_RE_2.search(desc_text) if not m1 else None
                    calc_expected: Optional[float] = None
                    calc_expr = ""
                    if m1:
                        u = float(m1.group(1).replace(",", ""))
                        q = int(m1.group(2))
                        calc_expected = round(u * q, 2)
                        calc_expr = f"RM {u:,.2f} × {q}"
                    elif m2:
                        q = int(m2.group(1))
                        u = float(m2.group(2).replace(",", ""))
                        calc_expected = round(u * q, 2)
                        calc_expr = f"{q} × RM {u:,.2f}"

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

                # Column qty * unit vs row_amt check
                qty_val = _parse_int(row[qty_col]) if (qty_col is not None and qty_col < len(row)) else None
                unit_val = _parse_money(row[unit_col]) if (unit_col is not None and unit_col < len(row)) else None
                if qty_val is not None and unit_val is not None and row_amt is not None and unit_col != total_col:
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

            # Grand total check
            if stated_grand_total is not None and row_amounts:
                direct_sum = round(sum(row_amounts), 2)
                qty_sum = round(sum(row_qty_products), 2)
                if abs(stated_grand_total - direct_sum) <= 0.05:
                    pass
                elif qty_col is not None and unit_col is None and abs(stated_grand_total - qty_sum) <= 0.05:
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

            # Sequential numbering check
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
                    if val and not _MATRIC_RE.match(val):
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
