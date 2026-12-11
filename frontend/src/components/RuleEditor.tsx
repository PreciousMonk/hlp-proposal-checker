import { useState } from 'react'
import { ArrowLeft, Check, Loader2, RotateCcw, Save } from 'lucide-react'
import { adminReextractTemplate, adminUpdateTemplate } from '../api'
import type { RuleSet, Severity, TemplateDetail } from '../types'

interface RuleEditorProps {
  template: TemplateDetail
  onBack: () => void
  onSaved: (updated: TemplateDetail) => void
}

type EditorTab = 'layout' | 'structure' | 'sanity' | 'ai'

export function RuleEditor({ template, onBack, onSaved }: RuleEditorProps) {
  const [name, setName] = useState(template.name)
  const [category, setCategory] = useState(template.category)
  const [description, setDescription] = useState(template.description)
  const [rules, setRules] = useState<RuleSet>(template.rules)
  const [tab, setTab] = useState<EditorTab>('layout')
  const [saving, setSaving] = useState(false)
  const [reextracting, setReextracting] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    setMessage(null)
    try {
      const updated = await adminUpdateTemplate(template.id, {
        name,
        category,
        description,
        rules,
      })
      setRules(updated.rules)
      onSaved(updated)
      setMessage('Rules and template details saved successfully.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save rules.')
    } finally {
      setSaving(false)
    }
  }

  const handleReextract = async () => {
    setReextracting(true)
    setError(null)
    setMessage(null)
    try {
      const updated = await adminReextractTemplate(template.id)
      setRules(updated.rules)
      onSaved(updated)
      setMessage('Rules refreshed from the original sample file.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Re-extraction failed.')
    } finally {
      setReextracting(false)
    }
  }

  const lr = rules.layout_rules
  const sr = rules.structure_rules
  const san = rules.sanity_rules
  const ai = rules.ai_rules

  return (
    <div className="panel-card">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          flexWrap: 'wrap',
          marginBottom: '1rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
          <button id="btn-back-templates" type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
            <ArrowLeft size={15} /> Back to Samples
          </button>
          <h2 className="panel-title">Rule Editor · {template.filename}</h2>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            id="btn-reextract-rules"
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={reextracting}
            onClick={handleReextract}
          >
            {reextracting ? <Loader2 size={14} className="spin" /> : <RotateCcw size={14} />}
            Reset from Sample
          </button>
          <button
            id="btn-save-rules"
            type="button"
            className="btn btn-primary btn-sm"
            disabled={saving}
            onClick={handleSave}
          >
            {saving ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
            Save Rules
          </button>
        </div>
      </div>

      {message && (
        <div className="alert alert-ok" style={{ marginBottom: '0.9rem' }}>
          <Check size={16} /> <span>{message}</span>
        </div>
      )}
      {error && (
        <div className="alert alert-err" style={{ marginBottom: '0.9rem' }}>
          <span>{error}</span>
        </div>
      )}

      {lr.extraction_note && (
        <div className="alert alert-warn" style={{ marginBottom: '0.9rem' }}>
          <span>{lr.extraction_note}</span>
        </div>
      )}

      <div className="field-row-2" style={{ marginBottom: '1rem' }}>
        <div className="field-group">
          <label className="field-label" htmlFor="rule-tpl-name">
            Template Name
          </label>
          <input
            id="rule-tpl-name"
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="rule-tpl-cat">
            Category
          </label>
          <input
            id="rule-tpl-cat"
            className="input"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          />
        </div>
      </div>

      <div className="field-group" style={{ marginBottom: '1rem' }}>
        <label className="field-label" htmlFor="rule-tpl-desc">
          Description shown to Committees
        </label>
        <input
          id="rule-tpl-desc"
          className="input"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>

      <div className="admin-tabs">
        <button
          type="button"
          className={`pill-btn ${tab === 'layout' ? 'active' : ''}`}
          onClick={() => setTab('layout')}
        >
          1. Layout &amp; Typography
        </button>
        <button
          type="button"
          className={`pill-btn ${tab === 'structure' ? 'active' : ''}`}
          onClick={() => setTab('structure')}
        >
          2. Sections &amp; Signatories
        </button>
        <button
          type="button"
          className={`pill-btn ${tab === 'sanity' ? 'active' : ''}`}
          onClick={() => setTab('sanity')}
        >
          3. Practical Sanity Checks
        </button>
        <button
          type="button"
          className={`pill-btn ${tab === 'ai' ? 'active' : ''}`}
          onClick={() => setTab('ai')}
        >
          4. AI Rules &amp; Verdict
        </button>
      </div>

      {tab === 'layout' && (
        <div className="form-grid">
          <div className="field-row-4">
            <div className="field-group">
              <label className="field-label">Paper Size</label>
              <select
                className="select"
                value={lr.page_size}
                onChange={(e) =>
                  setRules({ ...rules, layout_rules: { ...lr, page_size: e.target.value } })
                }
              >
                <option value="A4">A4 (210 × 297 mm)</option>
                <option value="Letter">US Letter</option>
              </select>
            </div>
            <div className="field-group">
              <label className="field-label">Body Font</label>
              <input
                className="input"
                value={lr.body_font}
                onChange={(e) =>
                  setRules({ ...rules, layout_rules: { ...lr, body_font: e.target.value } })
                }
              />
            </div>
            <div className="field-group">
              <label className="field-label">Font Size (pt)</label>
              <input
                type="number"
                step="0.5"
                className="input"
                value={lr.body_font_size_pt}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    layout_rules: { ...lr, body_font_size_pt: Number(e.target.value) || 12 },
                  })
                }
              />
            </div>
            <div className="field-group">
              <label className="field-label">Min Cover Logos</label>
              <input
                type="number"
                min={0}
                className="input"
                value={lr.cover_logos_min}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    layout_rules: { ...lr, cover_logos_min: Number(e.target.value) || 0 },
                  })
                }
              />
            </div>
          </div>

          <div className="field-row-4">
            <div className="field-group">
              <label className="field-label">Top Margin (in)</label>
              <input
                type="number"
                step="0.05"
                className="input"
                value={lr.margins.top_in}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    layout_rules: {
                      ...lr,
                      margins: { ...lr.margins, top_in: Number(e.target.value) || 0 },
                    },
                  })
                }
              />
            </div>
            <div className="field-group">
              <label className="field-label">Bottom Margin (in)</label>
              <input
                type="number"
                step="0.05"
                className="input"
                value={lr.margins.bottom_in}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    layout_rules: {
                      ...lr,
                      margins: { ...lr.margins, bottom_in: Number(e.target.value) || 0 },
                    },
                  })
                }
              />
            </div>
            <div className="field-group">
              <label className="field-label">Left Margin (in)</label>
              <input
                type="number"
                step="0.05"
                className="input"
                value={lr.margins.left_in}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    layout_rules: {
                      ...lr,
                      margins: { ...lr.margins, left_in: Number(e.target.value) || 0 },
                    },
                  })
                }
              />
            </div>
            <div className="field-group">
              <label className="field-label">Right Margin (in)</label>
              <input
                type="number"
                step="0.05"
                className="input"
                value={lr.margins.right_in}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    layout_rules: {
                      ...lr,
                      margins: { ...lr.margins, right_in: Number(e.target.value) || 0 },
                    },
                  })
                }
              />
            </div>
          </div>

          <div className="field-row-2">
            <div className="field-group">
              <label className="field-label">Margin Severity</label>
              <select
                className="select"
                value={lr.margins.severity}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    layout_rules: {
                      ...lr,
                      margins: { ...lr.margins, severity: e.target.value as Severity },
                    },
                  })
                }
              >
                <option value="must_fix">Must Fix</option>
                <option value="warning">Warning</option>
              </select>
            </div>
            <div className="field-group">
              <label className="field-label">Margin Tolerance (± inches)</label>
              <input
                type="number"
                step="0.05"
                className="input"
                value={lr.margins.tolerance_in}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    layout_rules: {
                      ...lr,
                      margins: { ...lr.margins, tolerance_in: Number(e.target.value) || 0.2 },
                    },
                  })
                }
              />
            </div>
          </div>

          <div style={{ display: 'flex', gap: '1.2rem', flexWrap: 'wrap' }}>
            <label>
              <input
                type="checkbox"
                checked={lr.cover_page_required}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    layout_rules: { ...lr, cover_page_required: e.target.checked },
                  })
                }
              />{' '}
              Require Cover Page
            </label>
            <label>
              <input
                type="checkbox"
                checked={lr.heading_must_be_bold}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    layout_rules: { ...lr, heading_must_be_bold: e.target.checked },
                  })
                }
              />{' '}
              Headings Must Be Bold
            </label>
            <label>
              <input
                type="checkbox"
                checked={lr.heading_must_be_uppercase}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    layout_rules: { ...lr, heading_must_be_uppercase: e.target.checked },
                  })
                }
              />{' '}
              Headings Must Be UPPERCASE
            </label>
            <label>
              <input
                type="checkbox"
                checked={lr.body_alignment === 'both'}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    layout_rules: { ...lr, body_alignment: e.target.checked ? 'both' : null },
                  })
                }
              />{' '}
              Enforce Justified Body Text
            </label>
            <label>
              <input
                type="checkbox"
                checked={lr.page_numbers_required}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    layout_rules: { ...lr, page_numbers_required: e.target.checked },
                  })
                }
              />{' '}
              Require Page Numbers
            </label>
          </div>
        </div>
      )}

      {tab === 'structure' && (
        <div className="form-grid">
          <div style={{ display: 'flex', gap: '1.2rem', flexWrap: 'wrap' }}>
            <label>
              <input
                type="checkbox"
                checked={sr.check_section_order}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    structure_rules: { ...sr, check_section_order: e.target.checked },
                  })
                }
              />{' '}
              Check Section Order
            </label>
            <label>
              <input
                type="checkbox"
                checked={sr.check_section_numbering}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    structure_rules: { ...sr, check_section_numbering: e.target.checked },
                  })
                }
              />{' '}
              Warn on Section Numbering Gaps
            </label>
            <label>
              <input
                type="checkbox"
                checked={sr.require_madani_script}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    structure_rules: { ...sr, require_madani_script: e.target.checked },
                  })
                }
              />{' '}
              Require MADANI S.C.R.I.P.T Alignment
            </label>
          </div>

          <div>
            <strong style={{ fontSize: '0.88rem' }}>Required Sections ({sr.required_sections.length})</strong>
            {sr.required_sections.map((sec, idx) => (
              <div key={`${sec.canonical_key}-${idx}`} className="rule-row">
                <input
                  className="input"
                  value={sec.display_title}
                  onChange={(e) => {
                    const next = [...sr.required_sections]
                    next[idx] = { ...sec, display_title: e.target.value }
                    setRules({ ...rules, structure_rules: { ...sr, required_sections: next } })
                  }}
                />
                <span className="tag">#{sec.expected_number || '—'}</span>
                <select
                  className="select"
                  value={sec.severity}
                  onChange={(e) => {
                    const next = [...sr.required_sections]
                    next[idx] = { ...sec, severity: e.target.value as Severity }
                    setRules({ ...rules, structure_rules: { ...sr, required_sections: next } })
                  }}
                >
                  <option value="must_fix">Must Fix</option>
                  <option value="warning">Warning</option>
                </select>
                <label style={{ fontSize: '0.82rem' }}>
                  <input
                    type="checkbox"
                    checked={sec.required}
                    onChange={(e) => {
                      const next = [...sr.required_sections]
                      next[idx] = { ...sec, required: e.target.checked }
                      setRules({ ...rules, structure_rules: { ...sr, required_sections: next } })
                    }}
                  />{' '}
                  Required
                </label>
              </div>
            ))}
          </div>

          <div>
            <strong style={{ fontSize: '0.88rem' }}>
              Approval Signatory Chain ({sr.signatory_roles.length})
            </strong>
            {sr.signatory_roles.map((sig, idx) => (
              <div key={`${sig.role_label}-${idx}`} className="rule-row">
                <input
                  className="input"
                  value={sig.role_label}
                  onChange={(e) => {
                    const next = [...sr.signatory_roles]
                    next[idx] = { ...sig, role_label: e.target.value }
                    setRules({ ...rules, structure_rules: { ...sr, signatory_roles: next } })
                  }}
                />
                <input
                  className="input"
                  placeholder="Optional expected name"
                  value={sig.expected_person_hint || ''}
                  onChange={(e) => {
                    const next = [...sr.signatory_roles]
                    next[idx] = { ...sig, expected_person_hint: e.target.value || null }
                    setRules({ ...rules, structure_rules: { ...sr, signatory_roles: next } })
                  }}
                />
                <select
                  className="select"
                  value={sig.severity}
                  onChange={(e) => {
                    const next = [...sr.signatory_roles]
                    next[idx] = { ...sig, severity: e.target.value as Severity }
                    setRules({ ...rules, structure_rules: { ...sr, signatory_roles: next } })
                  }}
                >
                  <option value="must_fix">Must Fix</option>
                  <option value="warning">Warning</option>
                </select>
                <label style={{ fontSize: '0.82rem' }}>
                  <input
                    type="checkbox"
                    checked={sig.required}
                    onChange={(e) => {
                      const next = [...sr.signatory_roles]
                      next[idx] = { ...sig, required: e.target.checked }
                      setRules({ ...rules, structure_rules: { ...sr, signatory_roles: next } })
                    }}
                  />{' '}
                  Required
                </label>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'sanity' && (
        <div className="form-grid">
          <div style={{ display: 'flex', gap: '1.2rem', flexWrap: 'wrap' }}>
            <label>
              <input
                type="checkbox"
                checked={san.detect_placeholders}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    sanity_rules: { ...san, detect_placeholders: e.target.checked },
                  })
                }
              />{' '}
              Detect Unedited Blanks &amp; Placeholders
            </label>
            <label>
              <input
                type="checkbox"
                checked={san.check_budget_math}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    sanity_rules: { ...san, check_budget_math: e.target.checked },
                  })
                }
              />{' '}
              Verify RM Budget Arithmetic
            </label>
            <label>
              <input
                type="checkbox"
                checked={san.check_budget_numbering}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    sanity_rules: { ...san, check_budget_numbering: e.target.checked },
                  })
                }
              />{' '}
              Verify Sequential Budget Numbering
            </label>
            <label>
              <input
                type="checkbox"
                checked={san.check_date_time_consistency}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    sanity_rules: { ...san, check_date_time_consistency: e.target.checked },
                  })
                }
              />{' '}
              Check Date / Weekday / Time Consistency
            </label>
            <label>
              <input
                type="checkbox"
                checked={san.check_matric_format}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    sanity_rules: { ...san, check_matric_format: e.target.checked },
                  })
                }
              />{' '}
              Check 7-Digit IIUM Matric Format
            </label>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="forbidden-phrases-box">
              Leftover Template Instruction Phrases to Flag (one per line)
            </label>
            <textarea
              id="forbidden-phrases-box"
              className="textarea"
              rows={6}
              value={san.forbidden_template_phrases.join('\n')}
              onChange={(e) =>
                setRules({
                  ...rules,
                  sanity_rules: {
                    ...san,
                    forbidden_template_phrases: e.target.value
                      .split('\n')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  },
                })
              }
            />
          </div>
        </div>
      )}

      {tab === 'ai' && (
        <div className="form-grid">
          <div style={{ display: 'flex', gap: '1.2rem', flexWrap: 'wrap' }}>
            <label>
              <input
                type="checkbox"
                checked={ai.enabled}
                onChange={(e) =>
                  setRules({ ...rules, ai_rules: { ...ai, enabled: e.target.checked } })
                }
              />{' '}
              Enable AI Content Review for This Template
            </label>
            <label>
              <input
                type="checkbox"
                checked={ai.check_grammar_tone}
                onChange={(e) =>
                  setRules({ ...rules, ai_rules: { ...ai, check_grammar_tone: e.target.checked } })
                }
              />{' '}
              Grammar &amp; Formal Tone
            </label>
            <label>
              <input
                type="checkbox"
                checked={ai.check_objectives_clarity}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    ai_rules: { ...ai, check_objectives_clarity: e.target.checked },
                  })
                }
              />{' '}
              Objective Clarity
            </label>
            <label>
              <input
                type="checkbox"
                checked={ai.check_iium_hlp_alignment}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    ai_rules: { ...ai, check_iium_hlp_alignment: e.target.checked },
                  })
                }
              />{' '}
              HLP / IIUM Value Alignment
            </label>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="ai-custom-instructions">
              Custom HLP Admin Review Guidance (Optional)
            </label>
            <textarea
              id="ai-custom-instructions"
              className="textarea"
              rows={3}
              placeholder="e.g., Check that tasmi' or community outreach outcomes are clearly stated."
              value={ai.custom_instructions}
              onChange={(e) =>
                setRules({ ...rules, ai_rules: { ...ai, custom_instructions: e.target.value } })
              }
            />
          </div>

          <div className="field-row-2">
            <div className="field-group">
              <label className="field-label">Minimum Score for &quot;Ready&quot;</label>
              <input
                type="number"
                min={50}
                max={100}
                className="input"
                value={rules.verdict_thresholds.ready_min_score}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    verdict_thresholds: {
                      ...rules.verdict_thresholds,
                      ready_min_score: Number(e.target.value) || 85,
                    },
                  })
                }
              />
            </div>
            <div className="field-group">
              <label className="field-label">Max Must-Fix for &quot;Minor Revisions&quot;</label>
              <input
                type="number"
                min={1}
                max={10}
                className="input"
                value={rules.verdict_thresholds.minor_max_must_fix}
                onChange={(e) =>
                  setRules({
                    ...rules,
                    verdict_thresholds: {
                      ...rules.verdict_thresholds,
                      minor_max_must_fix: Number(e.target.value) || 2,
                    },
                  })
                }
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
