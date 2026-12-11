import { useState } from 'react'
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  FileDown,
  MessageSquareText,
  Sparkles,
  X,
} from 'lucide-react'
import { downloadPdfReport, getTemplateDownloadUrl } from '../api'
import type { CheckResponse } from '../types'

interface ReadinessSummaryProps {
  report: CheckResponse
  onReset: () => void
}

export function ReadinessSummary({ report, onReset }: ReadinessSummaryProps) {
  const [copied, setCopied] = useState(false)
  const [showWaModal, setShowWaModal] = useState(false)
  const [downloadingPdf, setDownloadingPdf] = useState(false)

  const handleCopyWhatsApp = async () => {
    try {
      await navigator.clipboard.writeText(report.whatsapp_summary)
      setCopied(true)
      setTimeout(() => setCopied(false), 2600)
    } catch {
      setShowWaModal(true)
    }
  }

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true)
    try {
      await downloadPdfReport(report)
    } finally {
      setDownloadingPdf(false)
    }
  }

  return (
    <div>
      <div style={{ marginBottom: '0.9rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem' }}>
        <button id="btn-check-another" type="button" className="btn btn-secondary btn-sm" onClick={onReset}>
          <ArrowLeft size={15} />
          Check Another Proposal
        </button>
        <div style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}>
          Checked <strong>{report.draft_filename}</strong> against{' '}
          <strong>{report.template_name}</strong>
        </div>
      </div>

      <section className={`verdict-banner ${report.verdict}`} aria-label="Readiness Verdict">
        <div className="verdict-left">
          <div className={`score-dial ${report.verdict}`}>
            <span className="score-num">{report.overall_score}</span>
            <span className="score-denom">/ 100</span>
          </div>
          <div>
            <div className="badge-row" style={{ marginBottom: '0.25rem' }}>
              <span
                className={`tag ${
                  report.must_fix_count > 0 ? 'tag-err' : 'tag-ok'
                }`}
              >
                {report.must_fix_count} Must Fix
              </span>
              <span className="tag tag-warn">{report.warning_count} Warning</span>
              <span className="tag tag-ok">{report.passed_count} Passed</span>
            </div>
            <h1 className="verdict-title">{report.verdict_label}</h1>
            <p className="verdict-sub">{report.verdict_summary}</p>
          </div>
        </div>

        <div className="action-bar">
          <button
            id="btn-copy-whatsapp"
            type="button"
            className="btn btn-primary"
            onClick={handleCopyWhatsApp}
          >
            {copied ? <Check size={16} /> : <Copy size={16} />}
            {copied ? 'Copied WhatsApp List!' : 'Copy WhatsApp Fix List'}
          </button>
          <button
            id="btn-preview-whatsapp"
            type="button"
            className="btn btn-secondary"
            onClick={() => setShowWaModal(true)}
          >
            <MessageSquareText size={16} />
            Preview Message
          </button>
          <button
            id="btn-download-pdf"
            type="button"
            className="btn btn-secondary"
            disabled={downloadingPdf}
            onClick={handleDownloadPdf}
          >
            <FileDown size={16} />
            {downloadingPdf ? 'Generating…' : 'Download PDF Report'}
          </button>
          <a
            href={getTemplateDownloadUrl(report.template_id)}
            className="btn btn-ghost"
            download
          >
            <Download size={16} />
            Official Sample
          </a>
        </div>
      </section>

      <div className="category-grid">
        {report.category_scores.map((cat) => (
          <div key={cat.category} className="category-card">
            <div className="category-card-top">
              <span className="category-name">{cat.label}</span>
              <span
                className="category-score"
                style={{
                  color:
                    cat.status === 'pass'
                      ? 'var(--ok-fg)'
                      : cat.status === 'warning'
                        ? 'var(--warn-fg)'
                        : cat.status === 'fail'
                          ? 'var(--err-fg)'
                          : 'var(--ink-soft)',
                }}
              >
                {cat.status === 'skipped' ? 'Skipped' : `${cat.score}%`}
              </span>
            </div>
            <p className="category-desc">{cat.summary}</p>
          </div>
        ))}
      </div>

      {report.ai_review.status === 'completed' && report.ai_review.overall_assessment && (
        <div className="panel-card" style={{ marginBottom: '1.25rem', padding: '1rem 1.2rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
            <Sparkles size={16} color="var(--gold-600)" />
            <strong style={{ fontSize: '0.94rem' }}>AI Content &amp; Language Assessment</strong>
            {report.ai_review.detected_language && (
              <span className="tag tag-teal">{report.ai_review.detected_language}</span>
            )}
          </div>
          <p style={{ margin: '0 0 0.5rem', fontSize: '0.9rem' }}>
            {report.ai_review.overall_assessment}
          </p>
          {report.ai_review.strengths.length > 0 && (
            <div style={{ fontSize: '0.83rem', color: 'var(--ok-fg)' }}>
              <strong>Strengths:</strong> {report.ai_review.strengths.join(' · ')}
            </div>
          )}
        </div>
      )}

      {showWaModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="wa-modal-title">
          <div className="modal-box">
            <div className="modal-head">
              <strong id="wa-modal-title">WhatsApp Committee Fix Checklist</strong>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowWaModal(false)}
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <pre className="wa-pre">{report.whatsapp_summary}</pre>
              <div style={{ marginTop: '0.9rem', display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowWaModal(false)}>
                  Close
                </button>
                <button type="button" className="btn btn-primary" onClick={handleCopyWhatsApp}>
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                  {copied ? 'Copied!' : 'Copy to Clipboard'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
