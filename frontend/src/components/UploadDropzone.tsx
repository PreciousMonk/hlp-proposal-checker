import { useRef, useState } from 'react'
import type { ChangeEvent, DragEvent } from 'react'
import { AlertCircle, FileText, Loader2, Sparkles, UploadCloud, X } from 'lucide-react'

interface UploadDropzoneProps {
  selectedFile: File | null
  onFileChange: (file: File | null) => void
  runAi: boolean
  onToggleAi: (val: boolean) => void
  aiConfigured: boolean
  isChecking: boolean
  error: string | null
  disabled: boolean
  onRunCheck: () => void
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function UploadDropzone({
  selectedFile,
  onFileChange,
  runAi,
  onToggleAi,
  aiConfigured,
  isChecking,
  error,
  disabled,
  onRunCheck,
}: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return
    onFileChange(files[0])
  }

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    handleFiles(e.dataTransfer.files)
  }

  const onInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    handleFiles(e.target.files)
    e.target.value = ''
  }

  return (
    <section className="panel-card" aria-labelledby="step2-heading">
      <div className="panel-header">
        <div>
          <div className="step-kicker">Step 2 · Draft Upload</div>
          <h2 id="step2-heading" className="panel-title">
            Upload Proposal Draft
          </h2>
        </div>
        <span className="tag">.docx (best) or .pdf</span>
      </div>

      <div
        id="draft-dropzone"
        className={`dropzone ${dragging ? 'dragging' : ''}`}
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            inputRef.current?.click()
          }
        }}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <input
          id="draft-file-input"
          ref={inputRef}
          type="file"
          accept=".docx,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf"
          style={{ display: 'none' }}
          onChange={onInputChange}
        />
        <div className="dropzone-icon">
          <UploadCloud size={24} />
        </div>
        <h3>Drop your proposal draft here or click to browse</h3>
        <p>
          Upload <strong>.docx</strong> (exported from Word or Google Docs) for full font, margin,
          spacing, and table checks, or <strong>.pdf</strong> for final export verification.
        </p>
      </div>

      {selectedFile && (
        <div className="selected-file-bar">
          <div className="selected-file-meta">
            <FileText size={18} color="var(--teal-700)" />
            <div style={{ minWidth: 0 }}>
              <div className="selected-file-name">{selectedFile.name}</div>
              <div className="selected-file-size">{formatBytes(selectedFile.size)}</div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label="Remove selected file"
            onClick={() => onFileChange(null)}
          >
            <X size={15} />
          </button>
        </div>
      )}

      <label className="ai-toggle-box" htmlFor="toggle-ai-review">
        <input
          id="toggle-ai-review"
          type="checkbox"
          checked={runAi}
          onChange={(e) => onToggleAi(e.target.checked)}
        />
        <div>
          <div style={{ fontWeight: 600, fontSize: '0.88rem', display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
            <Sparkles size={14} color="var(--gold-600)" />
            Include AI Content &amp; Bilingual Language Review
            <span className={`tag ${aiConfigured ? 'tag-ok' : ''}`}>
              {aiConfigured ? 'AI Ready' : 'Offline Mode (No API Key)'}
            </span>
          </div>
          <div style={{ fontSize: '0.8rem', color: 'var(--ink-muted)', marginTop: '0.15rem' }}>
            Checks English / Bahasa Melayu grammar, objective clarity, and IIUM/HLP value alignment.
            Format, structure, signatory, and RM math checks always run locally.
          </div>
        </div>
      </label>

      {error && (
        <div className="alert alert-err" style={{ marginTop: '0.9rem' }}>
          <AlertCircle size={17} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>{error}</span>
        </div>
      )}

      <div style={{ marginTop: '1.1rem' }}>
        <button
          id="btn-run-check"
          type="button"
          className="btn btn-primary btn-full"
          disabled={!selectedFile || disabled || isChecking}
          onClick={onRunCheck}
        >
          {isChecking ? (
            <>
              <Loader2 size={18} className="spin" />
              Checking Proposal Against HLP Sample…
            </>
          ) : (
            'Check Proposal Format & Compliance'
          )}
        </button>
      </div>
    </section>
  )
}
