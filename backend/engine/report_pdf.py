from __future__ import annotations

import io
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from backend.models import CheckResponse

_IIUM_EMERALD = colors.HexColor("#076966")
_IIUM_DARK = colors.HexColor("#162A2C")
_GOLD = colors.HexColor("#B8892E")
_SOFT_BG = colors.HexColor("#F5F3EE")
_BORDER = colors.HexColor("#D8D3C8")
_RED_BG = colors.HexColor("#FDF2F2")
_RED_FG = colors.HexColor("#9B1C1C")
_AMBER_BG = colors.HexColor("#FFFBEB")
_AMBER_FG = colors.HexColor("#92400E")
_GREEN_BG = colors.HexColor("#ECFDF5")
_GREEN_FG = colors.HexColor("#065F46")


def generate_compliance_pdf(report: CheckResponse) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title=f"HLP Proposal Check Report - {report.draft_filename}",
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "HLPTitle",
        parent=styles["Heading1"],
        fontName="Helvetica-Bold",
        fontSize=16,
        textColor=_IIUM_EMERALD,
        spaceAfter=4,
    )
    subtitle_style = ParagraphStyle(
        "HLPSub",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9.5,
        textColor=colors.HexColor("#4B5563"),
        spaceAfter=10,
    )
    h2_style = ParagraphStyle(
        "HLPH2",
        parent=styles["Heading2"],
        fontName="Helvetica-Bold",
        fontSize=12,
        textColor=_IIUM_DARK,
        spaceBefore=10,
        spaceAfter=6,
    )
    body_style = ParagraphStyle(
        "HLPBody",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9.5,
        leading=13,
        textColor=_IIUM_DARK,
    )
    small_style = ParagraphStyle(
        "HLPSmall",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=8.5,
        leading=11.5,
        textColor=colors.HexColor("#374151"),
    )

    story = [
        Paragraph("HUFFAZ LEADERSHIP PROGRAM (HLP) · CCC IIUM", subtitle_style),
        Paragraph("Proposal Format &amp; Compliance Report", title_style),
        Paragraph(
            f"<b>Draft Checked:</b> {escape(report.draft_filename)} ({report.draft_file_type.upper()}) &nbsp;|&nbsp; "
            f"<b>Reference Sample:</b> {escape(report.template_name)} &nbsp;|&nbsp; "
            f"<b>Checked:</b> {escape(report.checked_at[:19].replace('T', ' '))} UTC",
            small_style,
        ),
        Spacer(1, 8),
    ]

    # Verdict box
    v_bg = _GREEN_BG if report.verdict == "ready" else (_AMBER_BG if report.verdict == "minor_revision" else _RED_BG)
    v_fg = _GREEN_FG if report.verdict == "ready" else (_AMBER_FG if report.verdict == "minor_revision" else _RED_FG)
    verdict_tbl = Table(
        [
            [
                Paragraph(
                    f"<font color='{v_fg.hexval()}'><b>{escape(report.verdict_label)}</b></font><br/>"
                    f"<font size='9'>{escape(report.verdict_summary)}</font>",
                    body_style,
                ),
                Paragraph(
                    f"<b><font size='18' color='{_IIUM_EMERALD.hexval()}'>{report.overall_score}/100</font></b><br/>"
                    f"<font size='8'>{report.must_fix_count} Must Fix · {report.warning_count} Warning · {report.passed_count} Passed</font>",
                    body_style,
                ),
            ]
        ],
        colWidths=[122 * mm, 52 * mm],
    )
    verdict_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), v_bg),
                ("BOX", (0, 0), (-1, -1), 0.75, _BORDER),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 8),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
                ("LEFTPADDING", (0, 0), (-1, -1), 10),
                ("RIGHTPADDING", (0, 0), (-1, -1), 10),
            ]
        )
    )
    story.extend([verdict_tbl, Spacer(1, 10)])

    # Category Score Table
    cat_rows = [["Category", "Score", "Status", "Notes"]]
    for c in report.category_scores:
        cat_rows.append(
            [
                Paragraph(escape(c.label), small_style),
                Paragraph(f"<b>{'—' if c.status == 'skipped' else f'{c.score}%'}</b>", small_style),
                Paragraph(escape(c.status.upper()), small_style),
                Paragraph(escape(c.summary), small_style),
            ]
        )
    cat_tbl = Table(cat_rows, colWidths=[48 * mm, 18 * mm, 24 * mm, 84 * mm])
    cat_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), _IIUM_EMERALD),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, 0), 9),
                ("GRID", (0, 0), (-1, -1), 0.5, _BORDER),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, _SOFT_BG]),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.extend([Paragraph("Category Breakdown", h2_style), cat_tbl, Spacer(1, 8)])

    # Issues
    for sev_key, heading in [("must_fix", "Must Fix Before Submission"), ("warning", "Warnings & Recommendations")]:
        items = [i for i in report.issues if i.severity == sev_key]
        if not items:
            continue
        story.append(Paragraph(f"{heading} ({len(items)})", h2_style))
        for idx, iss in enumerate(items, start=1):
            box_bg = _RED_BG if sev_key == "must_fix" else _AMBER_BG
            card = Table(
                [
                    [
                        Paragraph(
                            f"<b>{idx}. {escape(iss.title)}</b> &nbsp; "
                            f"<font color='#6B7280'>[{escape(iss.location)}]</font><br/>"
                            f"{escape(iss.message)}<br/>"
                            f"<b>Sample expects:</b> {escape(iss.expected)}<br/>"
                            f"<b>Your draft has:</b> {escape(iss.found)}<br/>"
                            f"<b>How to fix:</b> {escape(iss.fix_steps)}",
                            small_style,
                        )
                    ]
                ],
                colWidths=[174 * mm],
            )
            card.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, -1), box_bg),
                        ("BOX", (0, 0), (-1, -1), 0.5, _BORDER),
                        ("TOPPADDING", (0, 0), (-1, -1), 6),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                        ("LEFTPADDING", (0, 0), (-1, -1), 8),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                    ]
                )
            )
            story.extend([card, Spacer(1, 5)])

    # AI Content Review
    if report.ai_review.status == "completed" and report.ai_review.overall_assessment:
        story.append(Paragraph("AI Content &amp; Language Review", h2_style))
        story.append(Paragraph(escape(report.ai_review.overall_assessment), body_style))
        if report.ai_review.strengths:
            story.append(Spacer(1, 4))
            story.append(Paragraph("<b>Strengths:</b> " + escape(" • ".join(report.ai_review.strengths)), small_style))
        if report.ai_review.priority_improvements:
            story.append(Spacer(1, 3))
            story.append(
                Paragraph("<b>Priority Improvements:</b> " + escape(" • ".join(report.ai_review.priority_improvements)), small_style)
            )

    # Passed Checks
    if report.passed_checks:
        story.append(Paragraph(f"Passed Checks ({len(report.passed_checks)})", h2_style))
        for p in report.passed_checks:
            story.append(Paragraph(f"• <b>{escape(p.title)}</b> — {escape(p.detail)}", small_style))
            story.append(Spacer(1, 2))

    doc.build(story)
    return buf.getvalue()
