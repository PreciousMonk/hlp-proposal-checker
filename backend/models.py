from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field


Severity = Literal["must_fix", "warning", "info"]
CategoryKey = Literal[
    "layout_typography",
    "structure_signatories",
    "sanity_checks",
    "ai_content",
]
VerdictKey = Literal["ready", "minor_revision", "major_revision"]


class MarginRule(BaseModel):
    top_in: float = 1.0
    bottom_in: float = 1.0
    left_in: float = 1.0
    right_in: float = 1.0
    tolerance_in: float = 0.2
    enabled: bool = True
    severity: Severity = "must_fix"


class LayoutRules(BaseModel):
    page_size: str = "A4"
    orientation: str = "portrait"
    margins: MarginRule = Field(default_factory=MarginRule)
    check_margin_consistency: bool = True
    body_font: str = "Times New Roman"
    body_font_aliases: list[str] = Field(default_factory=lambda: ["Times New Roman", "TimesNewRoman", "Times"])
    body_font_size_pt: float = 12.0
    body_font_size_tolerance_pt: float = 0.5
    check_table_fonts: bool = True
    table_min_font_size_pt: float = 10.0
    heading_must_be_bold: bool = True
    heading_must_be_uppercase: bool = True
    body_alignment: Optional[str] = None  # e.g., "both" (justified) or None if not enforced
    check_line_spacing: bool = True
    line_spacing: Optional[float] = None  # e.g., 1.0, 1.15, 1.5
    line_spacing_tolerance: float = 0.25
    cover_page_required: bool = True
    cover_fields_required: list[str] = Field(default_factory=list)
    cover_logos_min: int = 1
    page_numbers_required: bool = False
    header_footer_required: bool = False
    extraction_note: Optional[str] = None


class RequiredSectionRule(BaseModel):
    canonical_key: str
    display_title: str
    expected_number: Optional[str] = None
    required: bool = True
    severity: Severity = "must_fix"
    aliases: list[str] = Field(default_factory=list)


class RequiredTableRule(BaseModel):
    table_type: str  # details, tentative, committee, budget, approval
    label: str
    expected_columns: list[str] = Field(default_factory=list)
    required: bool = True
    severity: Severity = "must_fix"


class SignatoryRoleRule(BaseModel):
    role_label: str  # e.g., "Prepared by", "Checked by", "Approved by"
    aliases: list[str] = Field(default_factory=list)
    expected_person_hint: Optional[str] = None
    expected_title_hint: Optional[str] = None
    required: bool = True
    severity: Severity = "must_fix"


class StructureRules(BaseModel):
    required_sections: list[RequiredSectionRule] = Field(default_factory=list)
    check_section_order: bool = True
    check_section_numbering: bool = True
    required_tables: list[RequiredTableRule] = Field(default_factory=list)
    required_details_fields: list[str] = Field(default_factory=list)
    signatory_roles: list[SignatoryRoleRule] = Field(default_factory=list)
    check_signatory_order: bool = True
    check_signatory_titles: bool = True
    check_signatory_dates: bool = True
    require_committee_matric_numbers: bool = True
    require_madani_script: bool = False


class SanityRules(BaseModel):
    detect_placeholders: bool = True
    forbidden_template_phrases: list[str] = Field(default_factory=list)
    check_budget_math: bool = True
    check_budget_numbering: bool = True
    check_date_time_consistency: bool = True
    check_matric_format: bool = True
    check_cover_details_consistency: bool = True
    check_submission_lead_time: bool = True
    min_submission_lead_days: int = 21
    submission_lead_severity: Severity = "must_fix"
    check_budget_policy: bool = True
    require_budget_grand_total: bool = True
    max_refreshment_per_pax_rm: float = 10.0
    max_total_budget_rm: Optional[float] = 3000.0
    min_total_budget_rm: Optional[float] = None
    check_budget_deficit: bool = True


class AIRules(BaseModel):
    enabled: bool = True
    check_grammar_tone: bool = True
    check_objectives_clarity: bool = True
    check_iium_hlp_alignment: bool = True
    languages: list[str] = Field(default_factory=lambda: ["English", "Bahasa Melayu"])
    custom_instructions: str = ""


class VerdictThresholds(BaseModel):
    ready_min_score: int = 85
    minor_max_must_fix: int = 2


class RuleSet(BaseModel):
    layout_rules: LayoutRules = Field(default_factory=LayoutRules)
    structure_rules: StructureRules = Field(default_factory=StructureRules)
    sanity_rules: SanityRules = Field(default_factory=SanityRules)
    ai_rules: AIRules = Field(default_factory=AIRules)
    verdict_thresholds: VerdictThresholds = Field(default_factory=VerdictThresholds)


class CheckIssue(BaseModel):
    id: str
    category: CategoryKey
    severity: Severity
    code: str
    title: str
    message: str
    expected: str
    found: str
    location: str
    fix_steps: str
    block_id: Optional[str] = None
    suggestion: Optional[str] = None


class PassedCheck(BaseModel):
    id: str
    category: CategoryKey
    title: str
    detail: str
    location: Optional[str] = None
    block_id: Optional[str] = None


class CategoryScore(BaseModel):
    category: CategoryKey
    label: str
    score: int
    status: Literal["pass", "warning", "fail", "skipped"]
    must_fix_count: int
    warning_count: int
    passed_count: int
    summary: str


class PreviewBlock(BaseModel):
    block_id: str
    kind: Literal["cover_field", "heading", "paragraph", "table", "page_break"]
    page_hint: int
    text: str
    style_name: Optional[str] = None
    font_family: Optional[str] = None
    font_size_pt: Optional[float] = None
    is_bold: bool = False
    alignment: Optional[str] = None
    image_count: int = 0
    table_type: Optional[str] = None
    rows: Optional[list[list[str]]] = None
    issue_ids: list[str] = Field(default_factory=list)
    highest_severity: Optional[Severity] = None


class AIReviewSummary(BaseModel):
    status: Literal["completed", "skipped_no_key", "skipped_disabled", "error"]
    provider: Optional[str] = None
    model: Optional[str] = None
    detected_language: Optional[str] = None
    overall_assessment: Optional[str] = None
    strengths: list[str] = Field(default_factory=list)
    priority_improvements: list[str] = Field(default_factory=list)
    error_message: Optional[str] = None


class CheckResponse(BaseModel):
    template_id: str
    template_name: str
    draft_filename: str
    draft_file_type: Literal["docx", "pdf"]
    checked_at: str
    overall_score: int
    verdict: VerdictKey
    verdict_label: str
    verdict_summary: str
    must_fix_count: int
    warning_count: int
    info_count: int
    passed_count: int
    category_scores: list[CategoryScore]
    issues: list[CheckIssue]
    passed_checks: list[PassedCheck]
    preview_blocks: list[PreviewBlock]
    ai_review: AIReviewSummary
    whatsapp_summary: str
    metadata: dict = Field(default_factory=dict)


class SampleSummary(BaseModel):
    page_size: str
    margins_in: dict[str, float]
    body_font: str
    body_font_size_pt: float
    cover_logos_count: int
    section_count: int
    section_titles: list[str]
    tables_detected: list[str]
    signatory_roles: list[str]
    page_count_est: int
    margins_estimated: bool = False


class TemplateSummary(BaseModel):
    id: str
    name: str
    category: str
    description: str
    filename: str
    file_type: Literal["docx", "pdf"]
    is_default: bool
    created_at: str
    updated_at: str
    sample_summary: SampleSummary


class TemplateDetail(TemplateSummary):
    rules: RuleSet


class TemplateUpdateRequest(BaseModel):
    name: Optional[str] = None
    category: Optional[str] = None
    description: Optional[str] = None
    is_default: Optional[bool] = None
    rules: Optional[RuleSet] = None


class AISettingsPublic(BaseModel):
    ai_enabled: bool
    ai_provider: Literal["gemini", "openai_compatible", "disabled"]
    ai_model: str
    ai_base_url: str
    has_api_key: bool
    masked_api_key: str
    key_source: Literal["admin_settings", "environment", "none"]


class AISettingsUpdate(BaseModel):
    ai_enabled: bool = True
    ai_provider: Literal["gemini", "openai_compatible", "disabled"] = "gemini"
    ai_model: str = "gemini-2.5-flash"
    ai_base_url: str = "https://api.openai.com/v1"
    ai_api_key: Optional[str] = None  # None or empty preserves existing unless clear_api_key=True
    clear_api_key: bool = False


class AdminLoginRequest(BaseModel):
    username: str
    password: str


class AdminPasswordUpdate(BaseModel):
    current_password: str
    new_password: str
