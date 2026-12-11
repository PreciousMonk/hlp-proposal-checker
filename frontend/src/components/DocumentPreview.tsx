import { useEffect, useRef } from 'react'
import { AlertTriangle } from 'lucide-react'
import type { CheckIssue, PreviewBlock } from '../types'

interface DocumentPreviewProps {
  blocks: PreviewBlock[]
  issues: CheckIssue[]
  focusedBlockId: string | null
  onSelectBlockIssue: (issue: CheckIssue) => void
  metadata: {
    page_size?: string
    dominant_font?: string | null
    dominant_size_pt?: number | null
    page_count_est?: number
  }
}

export function DocumentPreview({
  blocks,
  issues,
  focusedBlockId,
  onSelectBlockIssue,
  metadata,
}: DocumentPreviewProps) {
  const blockRefs = useRef<Record<string, HTMLDivElement | null>>({})

  useEffect(() => {
    if (focusedBlockId && blockRefs.current[focusedBlockId]) {
      blockRefs.current[focusedBlockId]?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      })
    }
  }, [focusedBlockId])

  const issueById = new Map<string, CheckIssue>()
  for (const iss of issues) {
    issueById.set(iss.id, iss)
  }

  return (
    <section className="studio-pane" aria-label="Side-by-Side Document Preview">
      <div className="pane-head">
        <h2>Document Preview &amp; Inline Highlights</h2>
        <span className="tag">
          {metadata.page_size || 'A4'} · {metadata.dominant_font || 'Unknown'}{' '}
          {metadata.dominant_size_pt ? `${metadata.dominant_size_pt}pt` : ''}
        </span>
      </div>

      <div className="preview-scroll">
        <div className="paper-sheet">
          {blocks.length === 0 ? (
            <p style={{ color: 'var(--ink-muted)', margin: 0 }}>No preview blocks extracted.</p>
          ) : (
            blocks.map((blk) => {
              const sevClass = blk.highest_severity ? `has-${blk.highest_severity}` : ''
              const isFocused = focusedBlockId === blk.block_id
              const linkedIssues = blk.issue_ids
                .map((id) => issueById.get(id))
                .filter((x): x is CheckIssue => Boolean(x))

              return (
                <div
                  key={blk.block_id}
                  id={`preview-${blk.block_id}`}
                  ref={(el) => {
                    blockRefs.current[blk.block_id] = el
                  }}
                  className={`preview-block ${sevClass} ${isFocused ? 'focused' : ''} ${
                    blk.kind === 'cover_field' ? 'preview-cover' : ''
                  }`}
                >
                  {(blk.kind === 'heading' ||
                    blk.kind === 'table' ||
                    linkedIssues.length > 0 ||
                    blk.image_count > 0) && (
                    <div className="preview-block-meta">
                      <span>
                        p.{blk.page_hint} · {blk.kind === 'table' ? `table (${blk.table_type})` : blk.kind}
                        {blk.font_family ? ` · ${blk.font_family}` : ''}
                        {blk.font_size_pt ? ` ${blk.font_size_pt}pt` : ''}
                        {blk.image_count > 0 ? ` · ${blk.image_count} image(s)` : ''}
                      </span>
                      {linkedIssues.length > 0 && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '0.1rem 0.4rem', fontSize: '0.72rem', color: 'var(--err-fg)' }}
                          onClick={() => onSelectBlockIssue(linkedIssues[0])}
                        >
                          <AlertTriangle size={12} />
                          {linkedIssues.length} issue{linkedIssues.length > 1 ? 's' : ''}
                        </button>
                      )}
                    </div>
                  )}

                  {blk.kind === 'table' && blk.rows ? (
                    <div className="preview-table-wrap">
                      <table className="preview-table">
                        <tbody>
                          {blk.rows.slice(0, 18).map((row, rIdx) => (
                            <tr key={rIdx}>
                              {row.map((cell, cIdx) =>
                                rIdx === 0 ? (
                                  <th key={cIdx}>{cell || '—'}</th>
                                ) : (
                                  <td key={cIdx}>{cell}</td>
                                ),
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {blk.rows.length > 18 && (
                        <div style={{ fontSize: '0.74rem', color: 'var(--ink-soft)', marginTop: '0.25rem' }}>
                          …and {blk.rows.length - 18} more table row(s)
                        </div>
                      )}
                    </div>
                  ) : (
                    <div
                      className={blk.kind === 'heading' ? 'preview-heading' : undefined}
                      style={{
                        fontWeight: blk.is_bold || blk.kind === 'heading' ? 700 : 400,
                        fontSize: blk.kind === 'heading' ? '0.96rem' : '0.86rem',
                        whiteSpace: 'pre-wrap',
                      }}
                    >
                      {blk.text}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      </div>
    </section>
  )
}
