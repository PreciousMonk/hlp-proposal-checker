import { useState } from 'react'
import { CheckCircle2, MapPin } from 'lucide-react'
import type { CategoryKey, CheckIssue, PassedCheck } from '../types'

interface IssueListProps {
  issues: CheckIssue[]
  passedChecks: PassedCheck[]
  selectedIssueId: string | null
  onSelectIssue: (issue: CheckIssue) => void
}

const CATEGORY_LABELS: Record<CategoryKey, string> = {
  layout_typography: 'Layout & Typography',
  structure_signatories: 'Structure & Signatories',
  sanity_checks: 'Sanity Checks',
  ai_content: 'AI Content',
}

export function IssueList({
  issues,
  passedChecks,
  selectedIssueId,
  onSelectIssue,
}: IssueListProps) {
  const [statusTab, setStatusTab] = useState<'all' | 'must_fix' | 'warning' | 'passed'>('all')
  const [categoryFilter, setCategoryFilter] = useState<'all' | CategoryKey>('all')

  const filteredIssues = issues.filter((iss) => {
    if (statusTab === 'must_fix' && iss.severity !== 'must_fix') return false
    if (statusTab === 'warning' && iss.severity !== 'warning') return false
    if (categoryFilter !== 'all' && iss.category !== categoryFilter) return false
    return true
  })

  const filteredPassed = passedChecks.filter(
    (p) => categoryFilter === 'all' || p.category === categoryFilter,
  )

  return (
    <section className="studio-pane" aria-label="Compliance Findings">
      <div className="pane-head">
        <h2>Compliance Findings &amp; Comparison</h2>
        <select
          id="issue-category-filter"
          className="select"
          style={{ width: 'auto', minWidth: '175px', padding: '0.34rem 0.6rem', fontSize: '0.82rem' }}
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as 'all' | CategoryKey)}
          aria-label="Filter by check category"
        >
          <option value="all">All Categories</option>
          <option value="layout_typography">Layout &amp; Typography</option>
          <option value="structure_signatories">Structure &amp; Signatories</option>
          <option value="sanity_checks">Practical Sanity Checks</option>
          <option value="ai_content">AI Content &amp; Language</option>
        </select>
      </div>

      <div className="filter-strip">
        <div className="pill-group" role="tablist" aria-label="Filter findings by severity">
          <button
            type="button"
            className={`pill-btn ${statusTab === 'all' ? 'active' : ''}`}
            onClick={() => setStatusTab('all')}
          >
            All Issues ({issues.length})
          </button>
          <button
            type="button"
            className={`pill-btn ${statusTab === 'must_fix' ? 'active' : ''}`}
            onClick={() => setStatusTab('must_fix')}
          >
            Must Fix ({issues.filter((i) => i.severity === 'must_fix').length})
          </button>
          <button
            type="button"
            className={`pill-btn ${statusTab === 'warning' ? 'active' : ''}`}
            onClick={() => setStatusTab('warning')}
          >
            Warnings ({issues.filter((i) => i.severity === 'warning').length})
          </button>
          <button
            type="button"
            className={`pill-btn ${statusTab === 'passed' ? 'active' : ''}`}
            onClick={() => setStatusTab('passed')}
          >
            Passed ({passedChecks.length})
          </button>
        </div>
      </div>

      <div className="issue-scroll">
        {statusTab === 'passed' ? (
          filteredPassed.length === 0 ? (
            <p style={{ color: 'var(--ink-muted)', margin: 0 }}>No passed items in this category.</p>
          ) : (
            filteredPassed.map((p) => (
              <div key={p.id} className="issue-card" style={{ borderLeft: '4px solid var(--ok-fg)' }}>
                <div className="issue-card-top">
                  <span className="tag tag-ok">
                    <CheckCircle2 size={12} /> Passed
                  </span>
                  <span className="tag">{CATEGORY_LABELS[p.category]}</span>
                </div>
                <h3 className="issue-title">{p.title}</h3>
                <p className="issue-msg" style={{ marginBottom: 0 }}>
                  {p.detail}
                </p>
              </div>
            ))
          )
        ) : filteredIssues.length === 0 ? (
          <div className="alert alert-ok">
            <CheckCircle2 size={18} />
            <span>
              No issues in this filter! Switch to <strong>Passed ({passedChecks.length})</strong> to
              review verified checks.
            </span>
          </div>
        ) : (
          filteredIssues.map((iss) => {
            const isSelected = selectedIssueId === iss.id
            return (
              <article
                key={iss.id}
                id={`issue-${iss.id}`}
                className={`issue-card sev-${iss.severity} ${iss.block_id ? 'clickable' : ''} ${
                  isSelected ? 'selected' : ''
                }`}
                onClick={() => onSelectIssue(iss)}
              >
                <div className="issue-card-top">
                  <div className="badge-row">
                    <span
                      className={`tag ${
                        iss.severity === 'must_fix'
                          ? 'tag-err'
                          : iss.severity === 'warning'
                            ? 'tag-warn'
                            : 'tag-teal'
                      }`}
                    >
                      {iss.severity === 'must_fix'
                        ? 'Must Fix'
                        : iss.severity === 'warning'
                          ? 'Warning'
                          : 'Info'}
                    </span>
                    <span className="tag">{CATEGORY_LABELS[iss.category]}</span>
                  </div>
                  <span
                    style={{
                      fontSize: '0.77rem',
                      color: 'var(--ink-muted)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.25rem',
                    }}
                  >
                    <MapPin size={12} />
                    {iss.location}
                  </span>
                </div>

                <h3 className="issue-title">{iss.title}</h3>
                <p className="issue-msg">{iss.message}</p>

                <div className="diff-grid">
                  <div className="diff-box expected">
                    <span className="diff-lbl">Sample expects</span>
                    {iss.expected}
                  </div>
                  <div className="diff-box found">
                    <span className="diff-lbl">Your draft has</span>
                    {iss.found}
                  </div>
                </div>

                <div className="fix-row">
                  <strong>Fix:</strong> {iss.fix_steps}
                  {iss.block_id && (
                    <span style={{ marginLeft: '0.45rem', fontSize: '0.76rem', color: 'var(--teal-700)', fontWeight: 600 }}>
                      · Highlighted in Preview
                    </span>
                  )}
                </div>
              </article>
            )
          })
        )}
      </div>
    </section>
  )
}
