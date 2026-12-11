import { Download, FileCheck2 } from 'lucide-react'
import { getTemplateDownloadUrl } from '../api'
import type { TemplateSummary } from '../types'

interface TemplateSelectorProps {
  templates: TemplateSummary[]
  selectedId: string
  onSelect: (id: string) => void
  loading: boolean
}

export function TemplateSelector({
  templates,
  selectedId,
  onSelect,
  loading,
}: TemplateSelectorProps) {
  const selected = templates.find((t) => t.id === selectedId) ?? templates[0]

  return (
    <section className="panel-card" aria-labelledby="step1-heading">
      <div className="panel-header">
        <div>
          <div className="step-kicker">Step 1 · Reference Sample</div>
          <h2 id="step1-heading" className="panel-title">
            Choose HLP Reference Sample
          </h2>
        </div>
        <FileCheck2 size={20} color="var(--teal-700)" aria-hidden="true" />
      </div>

      {loading ? (
        <p style={{ color: 'var(--ink-muted)', margin: 0 }}>Loading official HLP samples…</p>
      ) : templates.length === 0 ? (
        <div className="alert alert-warn">
          No sample proposal has been published yet. Ask an HLP Admin to upload one under HLP Admin.
        </div>
      ) : (
        <>
          <div className="template-list" role="radiogroup" aria-label="Official Sample Proposals">
            {templates.map((tpl) => {
              const isSelected = tpl.id === selected?.id
              return (
                <button
                  key={tpl.id}
                  id={`tpl-option-${tpl.id}`}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  className={`template-option ${isSelected ? 'selected' : ''}`}
                  onClick={() => onSelect(tpl.id)}
                >
                  <div className="template-option-top">
                    <span className="template-option-name">{tpl.name}</span>
                    <span className="badge-row">
                      <span className="tag tag-teal">{tpl.category}</span>
                      {tpl.is_default && <span className="tag tag-gold">Default</span>}
                    </span>
                  </div>
                  <p className="template-option-desc">{tpl.description}</p>
                </button>
              )
            })}
          </div>

          {selected && (
            <div className="spec-strip">
              <div className="spec-strip-grid">
                <div>
                  <div className="spec-item-label">Page &amp; Font</div>
                  <div className="spec-item-val">
                    {selected.sample_summary.page_size} · {selected.sample_summary.body_font}{' '}
                    {selected.sample_summary.body_font_size_pt}pt
                  </div>
                </div>
                <div>
                  <div className="spec-item-label">Margins (T / B / L / R)</div>
                  <div className="spec-item-val">
                    {selected.sample_summary.margins_in.top ?? 1}&quot; /{' '}
                    {selected.sample_summary.margins_in.bottom ?? 1}&quot; /{' '}
                    {selected.sample_summary.margins_in.left ?? 1}&quot; /{' '}
                    {selected.sample_summary.margins_in.right ?? 1}&quot;
                  </div>
                </div>
                <div>
                  <div className="spec-item-label">Sections &amp; Logos</div>
                  <div className="spec-item-val">
                    {selected.sample_summary.section_count} sections ·{' '}
                    {selected.sample_summary.cover_logos_count} cover logo(s)
                  </div>
                </div>
                <div>
                  <div className="spec-item-label">Approval Chain</div>
                  <div className="spec-item-val">
                    {selected.sample_summary.signatory_roles.length > 0
                      ? selected.sample_summary.signatory_roles.join(' → ')
                      : 'Approval block'}
                  </div>
                </div>
              </div>

              <div className="spec-actions">
                <span style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
                  Need the blank/official file to edit?
                </span>
                <a
                  id="btn-download-sample"
                  href={getTemplateDownloadUrl(selected.id)}
                  className="btn btn-secondary btn-sm"
                  download
                >
                  <Download size={14} />
                  Download Sample ({selected.file_type.toUpperCase()})
                </a>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
