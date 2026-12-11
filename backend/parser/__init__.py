from backend.parser.schema import (
    PageMetrics,
    ParsedBlock,
    ParsedDocument,
    ParsedHeading,
    ParsedTable,
    canonicalize_heading_title,
)
from backend.parser.docx_parser import parse_docx
from backend.parser.pdf_parser import parse_pdf


def parse_proposal_file(file_path: str, filename: str | None = None) -> ParsedDocument:
    lower = (filename or file_path).lower()
    if lower.endswith(".docx"):
        return parse_docx(file_path, filename=filename)
    if lower.endswith(".pdf"):
        return parse_pdf(file_path, filename=filename)
    raise ValueError(f"Unsupported file format for '{filename or file_path}'. Please upload a .docx or .pdf file.")


__all__ = [
    "PageMetrics",
    "ParsedBlock",
    "ParsedDocument",
    "ParsedHeading",
    "ParsedTable",
    "canonicalize_heading_title",
    "parse_docx",
    "parse_pdf",
    "parse_proposal_file",
]
