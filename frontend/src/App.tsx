import { useCallback, useEffect, useState } from 'react'
import { adminMe, checkProposal, fetchHealth, fetchTemplates } from './api'
import { AdminDashboard } from './components/AdminDashboard'
import { AdminLogin } from './components/AdminLogin'
import { DocumentPreview } from './components/DocumentPreview'
import { Header } from './components/Header'
import { IssueList } from './components/IssueList'
import { ReadinessSummary } from './components/ReadinessSummary'
import { TemplateSelector } from './components/TemplateSelector'
import { UploadDropzone } from './components/UploadDropzone'
import type {
  AdminSession,
  CheckIssue,
  CheckResponse,
  HealthInfo,
  TemplateSummary,
} from './types'

export function App() {
  const [activeView, setActiveView] = useState<'checker' | 'admin'>('checker')
  const [templates, setTemplates] = useState<TemplateSummary[]>([])
  const [loadingTemplates, setLoadingTemplates] = useState(true)
  const [selectedTemplateId, setSelectedTemplateId] = useState('')
  const [health, setHealth] = useState<HealthInfo | null>(null)

  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [runAi, setRunAi] = useState(true)
  const [isChecking, setIsChecking] = useState(false)
  const [checkError, setCheckError] = useState<string | null>(null)
  const [report, setReport] = useState<CheckResponse | null>(null)

  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null)
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null)
  const [mobilePane, setMobilePane] = useState<'issues' | 'preview'>('issues')

  const [adminSession, setAdminSession] = useState<AdminSession>({
    authenticated: false,
    username: null,
    is_default_password: false,
  })

  const loadInitialData = useCallback(async () => {
    setLoadingTemplates(true)
    try {
      const [tpls, h, me] = await Promise.all([
        fetchTemplates(),
        fetchHealth().catch(() => null),
        adminMe().catch(() => ({
          authenticated: false,
          username: null,
          is_default_password: false,
        })),
      ])
      setTemplates(tpls)
      setHealth(h)
      setAdminSession(me)
      if (tpls.length > 0) {
        setSelectedTemplateId((prev) => {
          if (prev && tpls.some((t) => t.id === prev)) return prev
          const def = tpls.find((t) => t.is_default) ?? tpls[0]
          return def.id
        })
      }
    } finally {
      setLoadingTemplates(false)
    }
  }, [])

  useEffect(() => {
    void loadInitialData()
  }, [loadInitialData])

  const handleRunCheck = async () => {
    if (!selectedFile || !selectedTemplateId) return
    setIsChecking(true)
    setCheckError(null)
    try {
      const res = await checkProposal(selectedFile, selectedTemplateId, runAi)
      setReport(res)
      const firstLinked = res.issues.find((i) => i.block_id)
      setSelectedIssueId(firstLinked?.id ?? res.issues[0]?.id ?? null)
      setFocusedBlockId(firstLinked?.block_id ?? null)
      setMobilePane('issues')
    } catch (err) {
      setCheckError(err instanceof Error ? err.message : 'Proposal check failed.')
    } finally {
      setIsChecking(false)
    }
  }

  const handleSelectIssue = (iss: CheckIssue) => {
    setSelectedIssueId(iss.id)
    if (iss.block_id) {
      setFocusedBlockId(iss.block_id)
    }
  }

  const handleSelectBlockIssue = (iss: CheckIssue) => {
    setSelectedIssueId(iss.id)
    if (iss.block_id) {
      setFocusedBlockId(iss.block_id)
    }
    setMobilePane('issues')
  }

  return (
    <div className="app-shell">
      <Header
        activeView={activeView}
        onSelectView={setActiveView}
        adminUsername={adminSession.authenticated ? adminSession.username : null}
      />

      <main className="main-container">
        {activeView === 'checker' ? (
          report ? (
            <div>
              <ReadinessSummary
                report={report}
                onReset={() => {
                  setReport(null)
                  setCheckError(null)
                }}
              />

              <div className="mobile-pane-switch">
                <button
                  type="button"
                  className={`pill-btn ${mobilePane === 'issues' ? 'active' : ''}`}
                  onClick={() => setMobilePane('issues')}
                >
                  Issues ({report.issues.length})
                </button>
                <button
                  type="button"
                  className={`pill-btn ${mobilePane === 'preview' ? 'active' : ''}`}
                  onClick={() => setMobilePane('preview')}
                >
                  Document Preview
                </button>
              </div>

              <div className="studio-split">
                <div className={mobilePane === 'preview' ? 'mobile-hidden' : ''}>
                  <IssueList
                    issues={report.issues}
                    passedChecks={report.passed_checks}
                    selectedIssueId={selectedIssueId}
                    onSelectIssue={handleSelectIssue}
                  />
                </div>
                <div className={mobilePane === 'issues' ? 'mobile-hidden' : ''}>
                  <DocumentPreview
                    blocks={report.preview_blocks}
                    issues={report.issues}
                    focusedBlockId={focusedBlockId}
                    onSelectBlockIssue={handleSelectBlockIssue}
                    metadata={report.metadata}
                  />
                </div>
              </div>
            </div>
          ) : (
            <div>
              <section className="hero-intro">
                <span className="hero-eyebrow">
                  Credited Co-Curricular Centre · International Islamic University Malaysia
                </span>
                <h1>Verify Your HLP Proposal Against the Official Sample</h1>
                <p>
                  For Programme Managers and Secretaries of the{' '}
                  <strong>Huffaz Leadership Program (HLP)</strong>. Check page layout, typography,
                  required sections, committee &amp; tentative tables, RM budget arithmetic, and
                  approval signatories before submitting to HLP Exco or CCC.
                </p>
              </section>

              <div className="checker-setup-grid">
                <TemplateSelector
                  templates={templates}
                  selectedId={selectedTemplateId}
                  onSelect={setSelectedTemplateId}
                  loading={loadingTemplates}
                />
                <UploadDropzone
                  selectedFile={selectedFile}
                  onFileChange={setSelectedFile}
                  runAi={runAi}
                  onToggleAi={setRunAi}
                  aiConfigured={Boolean(health?.ai_configured)}
                  isChecking={isChecking}
                  error={checkError}
                  disabled={!selectedTemplateId || templates.length === 0}
                  onRunCheck={handleRunCheck}
                />
              </div>
            </div>
          )
        ) : adminSession.authenticated ? (
          <AdminDashboard
            session={adminSession}
            templates={templates}
            onTemplatesChanged={async () => {
              const tpls = await fetchTemplates()
              setTemplates(tpls)
              const h = await fetchHealth().catch(() => null)
              setHealth(h)
            }}
            onLoggedOut={() =>
              setAdminSession({
                authenticated: false,
                username: null,
                is_default_password: false,
              })
            }
            onPasswordChanged={() =>
              setAdminSession((prev) => ({ ...prev, is_default_password: false }))
            }
          />
        ) : (
          <AdminLogin onSuccess={(sess) => setAdminSession(sess)} />
        )}
      </main>

      <footer className="site-footer">
        HLP Proposal Checker · Huffaz Leadership Program, Credited Co-Curricular Centre (CCC), IIUM
      </footer>
    </div>
  )
}

export default App
