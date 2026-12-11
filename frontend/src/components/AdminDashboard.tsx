import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import {
  Check,
  Download,
  Loader2,
  LogOut,
  Plus,
  Settings,
  Sliders,
  Star,
  Trash2,
} from 'lucide-react'
import {
  adminDeleteTemplate,
  adminGetSettings,
  adminLogout,
  adminTestAi,
  adminUpdatePassword,
  adminUpdateSettings,
  adminUpdateTemplate,
  adminUploadTemplate,
  fetchTemplateDetail,
  getTemplateDownloadUrl,
} from '../api'
import type {
  AISettingsPublic,
  AdminSession,
  TemplateDetail,
  TemplateSummary,
} from '../types'
import { RuleEditor } from './RuleEditor'

interface AdminDashboardProps {
  session: AdminSession
  templates: TemplateSummary[]
  onTemplatesChanged: () => Promise<void>
  onLoggedOut: () => void
  onPasswordChanged: () => void
}

export function AdminDashboard({
  session,
  templates,
  onTemplatesChanged,
  onLoggedOut,
  onPasswordChanged,
}: AdminDashboardProps) {
  const [adminTab, setAdminTab] = useState<'templates' | 'settings'>('templates')
  const [editingTpl, setEditingTpl] = useState<TemplateDetail | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [errMsg, setErrMsg] = useState<string | null>(null)
  const [okMsg, setOkMsg] = useState<string | null>(null)

  // Upload form
  const [upFile, setUpFile] = useState<File | null>(null)
  const [upName, setUpName] = useState('')
  const [upCategory, setUpCategory] = useState('HLP Internal')
  const [upDesc, setUpDesc] = useState('')
  const [upDefault, setUpDefault] = useState(false)
  const [uploading, setUploading] = useState(false)

  // AI settings
  const [aiSettings, setAiSettings] = useState<AISettingsPublic | null>(null)
  const [aiProvider, setAiProvider] = useState<'gemini' | 'openai_compatible' | 'disabled'>('gemini')
  const [aiModel, setAiModel] = useState('gemini-2.5-flash')
  const [aiBaseUrl, setAiBaseUrl] = useState('https://api.openai.com/v1')
  const [aiApiKey, setAiApiKey] = useState('')
  const [aiEnabled, setAiEnabled] = useState(true)
  const [savingSettings, setSavingSettings] = useState(false)
  const [testingAi, setTestingAi] = useState(false)
  const [aiTestResult, setAiTestResult] = useState<{ ok: boolean; message: string } | null>(null)

  // Password form
  const [curPw, setCurPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [savingPw, setSavingPw] = useState(false)

  useEffect(() => {
    adminGetSettings()
      .then((cfg) => {
        setAiSettings(cfg)
        setAiProvider(cfg.ai_provider)
        setAiModel(cfg.ai_model)
        setAiBaseUrl(cfg.ai_base_url)
        setAiEnabled(cfg.ai_enabled)
      })
      .catch(() => {})
  }, [])

  const handleUploadSample = async (e: FormEvent) => {
    e.preventDefault()
    if (!upFile) {
      setErrMsg('Select a .docx or .pdf sample file first.')
      return
    }
    setUploading(true)
    setErrMsg(null)
    setOkMsg(null)
    try {
      const created = await adminUploadTemplate({
        file: upFile,
        name: upName.trim() || upFile.name.replace(/\.[^.]+$/, ''),
        category: upCategory,
        description: upDesc,
        setDefault: upDefault,
      })
      setUpFile(null)
      setUpName('')
      setUpDesc('')
      setUpDefault(false)
      await onTemplatesChanged()
      setEditingTpl(created)
      setOkMsg(`Uploaded '${created.name}' and auto-extracted ${created.sample_summary.section_count} section rules.`)
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to upload sample.')
    } finally {
      setUploading(false)
    }
  }

  const handleOpenEditor = async (id: string) => {
    setBusyId(id)
    setErrMsg(null)
    try {
      const detail = await fetchTemplateDetail(id)
      setEditingTpl(detail)
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Could not load template rules.')
    } finally {
      setBusyId(null)
    }
  }

  const handleSetDefault = async (id: string) => {
    setBusyId(id)
    setErrMsg(null)
    try {
      await adminUpdateTemplate(id, { is_default: true })
      await onTemplatesChanged()
      setOkMsg('Default HLP sample updated.')
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Could not update default sample.')
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = async (tpl: TemplateSummary) => {
    setBusyId(tpl.id)
    setErrMsg(null)
    setOkMsg(null)
    try {
      await adminDeleteTemplate(tpl.id)
      await onTemplatesChanged()
      setOkMsg(`Removed '${tpl.name}'.`)
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Could not delete sample.')
    } finally {
      setBusyId(null)
    }
  }

  const handleSaveAiSettings = async (e: FormEvent, clearKey = false) => {
    e.preventDefault()
    setSavingSettings(true)
    setErrMsg(null)
    setOkMsg(null)
    setAiTestResult(null)
    try {
      const updated = await adminUpdateSettings({
        ai_enabled: aiEnabled && aiProvider !== 'disabled',
        ai_provider: aiProvider,
        ai_model: aiModel,
        ai_base_url: aiBaseUrl,
        ai_api_key: aiApiKey || undefined,
        clear_api_key: clearKey,
      })
      setAiSettings(updated)
      setAiApiKey('')
      setOkMsg('AI provider settings saved.')
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to save AI settings.')
    } finally {
      setSavingSettings(false)
    }
  }

  const handleTestAi = async () => {
    setTestingAi(true)
    setAiTestResult(null)
    try {
      const res = await adminTestAi()
      setAiTestResult(res)
    } catch (err) {
      setAiTestResult({ ok: false, message: err instanceof Error ? err.message : 'Test failed.' })
    } finally {
      setTestingAi(false)
    }
  }

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault()
    setSavingPw(true)
    setErrMsg(null)
    setOkMsg(null)
    try {
      await adminUpdatePassword(curPw, newPw)
      setCurPw('')
      setNewPw('')
      onPasswordChanged()
      setOkMsg('Admin password updated successfully.')
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Password update failed.')
    } finally {
      setSavingPw(false)
    }
  }

  if (editingTpl) {
    return (
      <RuleEditor
        template={editingTpl}
        onBack={() => setEditingTpl(null)}
        onSaved={async (updated) => {
          setEditingTpl(updated)
          await onTemplatesChanged()
        }}
      />
    )
  }

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.75rem',
          marginBottom: '1rem',
        }}
      >
        <div>
          <span className="hero-eyebrow">HLP Exco / Secretariat Administration</span>
          <h1 style={{ margin: 0, fontFamily: 'var(--font-serif)', fontSize: '1.65rem' }}>
            Sample Proposals &amp; Checking Rules
          </h1>
        </div>

        <button
          id="btn-admin-logout"
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={async () => {
            await adminLogout()
            onLoggedOut()
          }}
        >
          <LogOut size={15} /> Sign Out ({session.username})
        </button>
      </div>

      {session.is_default_password && (
        <div className="alert alert-warn" style={{ marginBottom: '1rem' }}>
          <span>
            You are still using the default setup password. We recommend setting a private HLP Exco
            password under <strong>AI &amp; Security Settings</strong>.
          </span>
        </div>
      )}

      {okMsg && (
        <div className="alert alert-ok" style={{ marginBottom: '1rem' }}>
          <Check size={16} /> <span>{okMsg}</span>
        </div>
      )}
      {errMsg && (
        <div className="alert alert-err" style={{ marginBottom: '1rem' }}>
          <span>{errMsg}</span>
        </div>
      )}

      <div className="admin-tabs">
        <button
          id="admin-tab-templates"
          type="button"
          className={`pill-btn ${adminTab === 'templates' ? 'active' : ''}`}
          onClick={() => setAdminTab('templates')}
        >
          Sample Proposal Library ({templates.length})
        </button>
        <button
          id="admin-tab-settings"
          type="button"
          className={`pill-btn ${adminTab === 'settings' ? 'active' : ''}`}
          onClick={() => setAdminTab('settings')}
        >
          <Settings size={13} style={{ verticalAlign: '-2px', marginRight: '0.25rem' }} />
          AI &amp; Security Settings
        </button>
      </div>

      {adminTab === 'templates' ? (
        <div className="admin-layout-grid">
          <section>
            {templates.map((tpl) => (
              <article key={tpl.id} className="tpl-admin-card">
                <div className="template-option-top">
                  <strong style={{ fontSize: '1rem' }}>{tpl.name}</strong>
                  <div className="badge-row">
                    <span className="tag tag-teal">{tpl.category}</span>
                    {tpl.is_default && <span className="tag tag-gold">Default Sample</span>}
                  </div>
                </div>
                <p style={{ margin: '0.35rem 0', fontSize: '0.86rem', color: 'var(--ink-muted)' }}>
                  {tpl.description}
                </p>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.77rem', color: 'var(--ink-soft)' }}>
                  {tpl.filename} · {tpl.sample_summary.page_size} · {tpl.sample_summary.body_font}{' '}
                  {tpl.sample_summary.body_font_size_pt}pt · {tpl.sample_summary.section_count} sections
                </div>

                <div className="tpl-admin-actions">
                  <button
                    id={`btn-edit-rules-${tpl.id}`}
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busyId === tpl.id}
                    onClick={() => handleOpenEditor(tpl.id)}
                  >
                    <Sliders size={14} /> Edit Rules
                  </button>
                  {!tpl.is_default && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busyId === tpl.id}
                      onClick={() => handleSetDefault(tpl.id)}
                    >
                      <Star size={14} /> Set Default
                    </button>
                  )}
                  <a
                    href={getTemplateDownloadUrl(tpl.id)}
                    className="btn btn-secondary btn-sm"
                    download
                  >
                    <Download size={14} /> Download
                  </a>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={templates.length <= 1 || busyId === tpl.id}
                    onClick={() => handleDelete(tpl)}
                  >
                    <Trash2 size={14} /> Delete
                  </button>
                </div>
              </article>
            ))}
          </section>

          <section className="panel-card">
            <div className="panel-header">
              <div>
                <div className="step-kicker">Add Reference Sample</div>
                <h2 className="panel-title">Upload New Official Sample</h2>
              </div>
              <Plus size={19} color="var(--teal-700)" />
            </div>

            <form className="form-grid" onSubmit={handleUploadSample}>
              <div className="field-group">
                <label className="field-label" htmlFor="admin-sample-file">
                  Sample File (.docx preferred, or .pdf)
                </label>
                <input
                  id="admin-sample-file"
                  type="file"
                  accept=".docx,.pdf"
                  className="input"
                  onChange={(e) => setUpFile(e.target.files?.[0] ?? null)}
                  required
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="admin-sample-name">
                  Display Title
                </label>
                <input
                  id="admin-sample-name"
                  className="input"
                  placeholder="e.g. HLP Collaboration Proposal 2026"
                  value={upName}
                  onChange={(e) => setUpName(e.target.value)}
                  required
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="admin-sample-cat">
                  Category
                </label>
                <input
                  id="admin-sample-cat"
                  className="input"
                  value={upCategory}
                  onChange={(e) => setUpCategory(e.target.value)}
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="admin-sample-desc">
                  Notes for Program Managers / Secretaries
                </label>
                <textarea
                  id="admin-sample-desc"
                  className="textarea"
                  rows={2}
                  placeholder="Briefly describe when committees should choose this sample."
                  value={upDesc}
                  onChange={(e) => setUpDesc(e.target.value)}
                />
              </div>

              <label style={{ fontSize: '0.86rem' }}>
                <input
                  type="checkbox"
                  checked={upDefault}
                  onChange={(e) => setUpDefault(e.target.checked)}
                />{' '}
                Make this the default sample on the checker homepage
              </label>

              <button
                id="btn-upload-sample"
                type="submit"
                className="btn btn-primary btn-full"
                disabled={uploading}
              >
                {uploading ? (
                  <>
                    <Loader2 size={16} className="spin" /> Parsing Sample &amp; Extracting Rules…
                  </>
                ) : (
                  'Upload Sample & Auto-Extract Rules'
                )}
              </button>
            </form>
          </section>
        </div>
      ) : (
        <div className="admin-layout-grid">
          <section className="panel-card">
            <h2 className="panel-title" style={{ marginBottom: '0.75rem' }}>
              AI Content Review Provider
            </h2>
            <p style={{ marginTop: 0, fontSize: '0.86rem', color: 'var(--ink-muted)' }}>
              Deterministic layout, section, signatory, placeholder, date, and RM math checks always
              work offline for free. Add a Gemini or OpenAI-compatible API key here to enable AI
              grammar, objective clarity, and IIUM/HLP alignment feedback.
            </p>

            <form className="form-grid" onSubmit={(e) => handleSaveAiSettings(e, false)}>
              <label style={{ fontSize: '0.88rem', fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={aiEnabled}
                  onChange={(e) => setAiEnabled(e.target.checked)}
                />{' '}
                Enable AI Content Review globally
              </label>

              <div className="field-row-2">
                <div className="field-group">
                  <label className="field-label" htmlFor="ai-provider-select">
                    Provider
                  </label>
                  <select
                    id="ai-provider-select"
                    className="select"
                    value={aiProvider}
                    onChange={(e) => {
                      const v = e.target.value as 'gemini' | 'openai_compatible' | 'disabled'
                      setAiProvider(v)
                      if (v === 'gemini' && aiModel === 'gpt-4o-mini') {
                        setAiModel('gemini-2.5-flash')
                      } else if (v === 'openai_compatible' && aiModel.startsWith('gemini')) {
                        setAiModel('gpt-4o-mini')
                      }
                    }}
                  >
                    <option value="gemini">Google Gemini API</option>
                    <option value="openai_compatible">OpenAI-Compatible API</option>
                    <option value="disabled">Disabled (Deterministic Only)</option>
                  </select>
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="ai-model-input">
                    Model Name
                  </label>
                  <input
                    id="ai-model-input"
                    className="input"
                    value={aiModel}
                    onChange={(e) => setAiModel(e.target.value)}
                  />
                </div>
              </div>

              {aiProvider === 'openai_compatible' && (
                <div className="field-group">
                  <label className="field-label" htmlFor="ai-base-url-input">
                    Base URL
                  </label>
                  <input
                    id="ai-base-url-input"
                    className="input"
                    value={aiBaseUrl}
                    onChange={(e) => setAiBaseUrl(e.target.value)}
                  />
                </div>
              )}

              <div className="field-group">
                <label className="field-label" htmlFor="ai-api-key-input">
                  API Key{' '}
                  {aiSettings?.has_api_key && (
                    <span className="tag tag-ok">
                      Configured ({aiSettings.masked_api_key} via {aiSettings.key_source})
                    </span>
                  )}
                </label>
                <input
                  id="ai-api-key-input"
                  type="password"
                  className="input"
                  placeholder={
                    aiSettings?.has_api_key
                      ? 'Leave blank to keep existing key, or paste new key'
                      : 'Paste Gemini or OpenAI API key'
                  }
                  value={aiApiKey}
                  onChange={(e) => setAiApiKey(e.target.value)}
                />
              </div>

              {aiTestResult && (
                <div className={`alert ${aiTestResult.ok ? 'alert-ok' : 'alert-err'}`}>
                  <span>{aiTestResult.message}</span>
                </div>
              )}

              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button
                  id="btn-save-ai-settings"
                  type="submit"
                  className="btn btn-primary"
                  disabled={savingSettings}
                >
                  {savingSettings ? 'Saving…' : 'Save AI Settings'}
                </button>
                <button
                  id="btn-test-ai"
                  type="button"
                  className="btn btn-secondary"
                  disabled={testingAi}
                  onClick={handleTestAi}
                >
                  {testingAi ? 'Testing…' : 'Test Connection'}
                </button>
                {aiSettings?.has_api_key && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={(e) => handleSaveAiSettings(e, true)}
                  >
                    Clear Stored Key
                  </button>
                )}
              </div>
            </form>
          </section>

          <section className="panel-card">
            <h2 className="panel-title" style={{ marginBottom: '0.75rem' }}>
              Change HLP Admin Password
            </h2>
            <form className="form-grid" onSubmit={handleChangePassword}>
              <div className="field-group">
                <label className="field-label" htmlFor="cur-pw-input">
                  Current Password
                </label>
                <input
                  id="cur-pw-input"
                  type="password"
                  className="input"
                  value={curPw}
                  onChange={(e) => setCurPw(e.target.value)}
                  required
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="new-pw-input">
                  New Password (min 6 characters)
                </label>
                <input
                  id="new-pw-input"
                  type="password"
                  className="input"
                  minLength={6}
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  required
                />
              </div>
              <button
                id="btn-change-password"
                type="submit"
                className="btn btn-secondary"
                disabled={savingPw}
              >
                {savingPw ? 'Updating…' : 'Update Admin Password'}
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}
