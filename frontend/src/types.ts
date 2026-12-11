export type Severity = 'must_fix' | 'warning' | 'info'
export type CategoryKey =
  | 'layout_typography'
  | 'structure_signatories'
  | 'sanity_checks'
  | 'ai_content'
export type VerdictKey = 'ready' | 'minor_revision' | 'major_revision'

export interface MarginRule {
  top_in: number
  bottom_in: number
  left_in: number
  right_in: number
  tolerance_in: number
  enabled: boolean
  severity: Severity
}

export interface LayoutRules {
  page_size: string
  orientation: string
  margins: MarginRule
  check_margin_consistency: boolean
  body_font: string
  body_font_aliases: string[]
  body_font_size_pt: number
  body_font_size_tolerance_pt: number
  heading_must_be_bold: boolean
  heading_must_be_uppercase: boolean
  body_alignment: string | null
  line_spacing: number | null
  cover_page_required: boolean
  cover_fields_required: string[]
  cover_logos_min: number
  page_numbers_required: boolean
  header_footer_required: boolean
  extraction_note: string | null
}

export interface RequiredSectionRule {
  canonical_key: string
  display_title: string
  expected_number: string | null
  required: boolean
  severity: Severity
  aliases: string[]
}

export interface RequiredTableRule {
  table_type: string
  label: string
  expected_columns: string[]
  required: boolean
  severity: Severity
}

export interface SignatoryRoleRule {
  role_label: string
  aliases: string[]
  expected_person_hint: string | null
  expected_title_hint: string | null
  required: boolean
  severity: Severity
}

export interface StructureRules {
  required_sections: RequiredSectionRule[]
  check_section_order: boolean
  check_section_numbering: boolean
  required_tables: RequiredTableRule[]
  required_details_fields: string[]
  signatory_roles: SignatoryRoleRule[]
  require_committee_matric_numbers: boolean
  require_madani_script: boolean
}

export interface SanityRules {
  detect_placeholders: boolean
  forbidden_template_phrases: string[]
  check_budget_math: boolean
  check_budget_numbering: boolean
  check_date_time_consistency: boolean
  check_matric_format: boolean
}

export interface AIRules {
  enabled: boolean
  check_grammar_tone: boolean
  check_objectives_clarity: boolean
  check_iium_hlp_alignment: boolean
  languages: string[]
  custom_instructions: string
}

export interface VerdictThresholds {
  ready_min_score: number
  minor_max_must_fix: number
}

export interface RuleSet {
  layout_rules: LayoutRules
  structure_rules: StructureRules
  sanity_rules: SanityRules
  ai_rules: AIRules
  verdict_thresholds: VerdictThresholds
}

export interface SampleSummary {
  page_size: string
  margins_in: Record<string, number>
  body_font: string
  body_font_size_pt: number
  cover_logos_count: number
  section_count: number
  section_titles: string[]
  tables_detected: string[]
  signatory_roles: string[]
  page_count_est: number
  margins_estimated: boolean
}

export interface TemplateSummary {
  id: string
  name: string
  category: string
  description: string
  filename: string
  file_type: 'docx' | 'pdf'
  is_default: boolean
  created_at: string
  updated_at: string
  sample_summary: SampleSummary
}

export interface TemplateDetail extends TemplateSummary {
  rules: RuleSet
}

export interface CheckIssue {
  id: string
  category: CategoryKey
  severity: Severity
  code: string
  title: string
  message: string
  expected: string
  found: string
  location: string
  fix_steps: string
  block_id: string | null
  suggestion: string | null
}

export interface PassedCheck {
  id: string
  category: CategoryKey
  title: string
  detail: string
  location: string | null
  block_id: string | null
}

export interface CategoryScore {
  category: CategoryKey
  label: string
  score: number
  status: 'pass' | 'warning' | 'fail' | 'skipped'
  must_fix_count: number
  warning_count: number
  passed_count: number
  summary: string
}

export interface PreviewBlock {
  block_id: string
  kind: 'cover_field' | 'heading' | 'paragraph' | 'table' | 'page_break'
  page_hint: number
  text: string
  style_name: string | null
  font_family: string | null
  font_size_pt: number | null
  is_bold: boolean
  alignment: string | null
  image_count: number
  table_type: string | null
  rows: string[][] | null
  issue_ids: string[]
  highest_severity: Severity | null
}

export interface AIReviewSummary {
  status: 'completed' | 'skipped_no_key' | 'skipped_disabled' | 'error'
  provider: string | null
  model: string | null
  detected_language: string | null
  overall_assessment: string | null
  strengths: string[]
  priority_improvements: string[]
  error_message: string | null
}

export interface CheckResponse {
  template_id: string
  template_name: string
  draft_filename: string
  draft_file_type: 'docx' | 'pdf'
  checked_at: string
  overall_score: number
  verdict: VerdictKey
  verdict_label: string
  verdict_summary: string
  must_fix_count: number
  warning_count: number
  info_count: number
  passed_count: number
  category_scores: CategoryScore[]
  issues: CheckIssue[]
  passed_checks: PassedCheck[]
  preview_blocks: PreviewBlock[]
  ai_review: AIReviewSummary
  whatsapp_summary: string
  metadata: {
    page_size?: string
    margins_in?: Record<string, number>
    margins_estimated?: boolean
    dominant_font?: string | null
    dominant_size_pt?: number | null
    page_count_est?: number
    sections_found?: number
    tables_found?: number
  }
}

export interface HealthInfo {
  status: string
  templates_count: number
  ai_configured: boolean
  ai_provider: string
  ai_model: string
}

export interface AdminSession {
  authenticated: boolean
  username: string | null
  is_default_password: boolean
  token?: string
}

export interface AISettingsPublic {
  ai_enabled: boolean
  ai_provider: 'gemini' | 'openai_compatible' | 'disabled'
  ai_model: string
  ai_base_url: string
  has_api_key: boolean
  masked_api_key: string
  key_source: 'admin_settings' | 'environment' | 'none'
}
