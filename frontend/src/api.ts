import type {
  AdminSession,
  AISettingsPublic,
  CheckResponse,
  HealthInfo,
  RuleSet,
  TemplateDetail,
  TemplateSummary,
} from './types'

async function handleResponse<T>(res: Response): Promise<T> {
  const raw = await res.text()
  if (!res.ok) {
    let msg = `Request failed (${res.status})`
    if (raw) {
      try {
        const data = JSON.parse(raw)
        if (data?.detail) {
          msg = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail)
        } else {
          msg = raw
        }
      } catch {
        msg = raw
      }
    }
    throw new Error(msg)
  }
  return (raw ? JSON.parse(raw) : {}) as T
}

export async function fetchHealth(): Promise<HealthInfo> {
  const res = await fetch('/api/health', { credentials: 'include' })
  return handleResponse<HealthInfo>(res)
}

export async function fetchTemplates(): Promise<TemplateSummary[]> {
  const res = await fetch('/api/templates', { credentials: 'include' })
  return handleResponse<TemplateSummary[]>(res)
}

export async function fetchTemplateDetail(templateId: string): Promise<TemplateDetail> {
  const res = await fetch(`/api/templates/${encodeURIComponent(templateId)}`, {
    credentials: 'include',
  })
  return handleResponse<TemplateDetail>(res)
}

export function getTemplateDownloadUrl(templateId: string): string {
  return `/api/templates/${encodeURIComponent(templateId)}/download`
}

export async function checkProposal(
  file: File,
  templateId: string,
  runAi: boolean,
): Promise<CheckResponse> {
  const form = new FormData()
  form.append('file', file)
  form.append('template_id', templateId)
  form.append('run_ai', runAi ? 'true' : 'false')
  const res = await fetch('/api/check', {
    method: 'POST',
    body: form,
    credentials: 'include',
  })
  return handleResponse<CheckResponse>(res)
}

export async function downloadPdfReport(report: CheckResponse): Promise<void> {
  const res = await fetch('/api/check/report/pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
    credentials: 'include',
  })
  if (!res.ok) {
    throw new Error(`Failed to generate PDF report (${res.status})`)
  }
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  const stem = report.draft_filename.replace(/\.[^.]+$/, '')
  a.href = url
  a.download = `HLP_Check_Report_${stem}.pdf`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

// Admin API

export async function adminMe(): Promise<AdminSession> {
  const res = await fetch('/api/admin/me', { credentials: 'include' })
  return handleResponse<AdminSession>(res)
}

export async function adminLogin(username: string, password: string): Promise<AdminSession> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
    credentials: 'include',
  })
  return handleResponse<AdminSession>(res)
}

export async function adminLogout(): Promise<void> {
  await fetch('/api/admin/logout', { method: 'POST', credentials: 'include' })
}

export async function adminUploadTemplate(params: {
  file: File
  name: string
  category: string
  description: string
  setDefault: boolean
}): Promise<TemplateDetail> {
  const form = new FormData()
  form.append('file', params.file)
  form.append('name', params.name)
  form.append('category', params.category)
  form.append('description', params.description)
  form.append('set_default', params.setDefault ? 'true' : 'false')
  const res = await fetch('/api/admin/templates', {
    method: 'POST',
    body: form,
    credentials: 'include',
  })
  return handleResponse<TemplateDetail>(res)
}

export async function adminUpdateTemplate(
  templateId: string,
  patch: {
    name?: string
    category?: string
    description?: string
    is_default?: boolean
    rules?: RuleSet
  },
): Promise<TemplateDetail> {
  const res = await fetch(`/api/admin/templates/${encodeURIComponent(templateId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
    credentials: 'include',
  })
  return handleResponse<TemplateDetail>(res)
}

export async function adminReextractTemplate(templateId: string): Promise<TemplateDetail> {
  const res = await fetch(`/api/admin/templates/${encodeURIComponent(templateId)}/reextract`, {
    method: 'POST',
    credentials: 'include',
  })
  return handleResponse<TemplateDetail>(res)
}

export async function adminDeleteTemplate(templateId: string): Promise<void> {
  const res = await fetch(`/api/admin/templates/${encodeURIComponent(templateId)}`, {
    method: 'DELETE',
    credentials: 'include',
  })
  await handleResponse<{ deleted: boolean }>(res)
}

export async function adminGetSettings(): Promise<AISettingsPublic> {
  const res = await fetch('/api/admin/settings', { credentials: 'include' })
  return handleResponse<AISettingsPublic>(res)
}

export async function adminUpdateSettings(payload: {
  ai_enabled: boolean
  ai_provider: 'gemini' | 'openai_compatible' | 'disabled'
  ai_model: string
  ai_base_url: string
  ai_api_key?: string
  clear_api_key?: boolean
}): Promise<AISettingsPublic> {
  const res = await fetch('/api/admin/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    credentials: 'include',
  })
  return handleResponse<AISettingsPublic>(res)
}

export async function adminTestAi(): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/admin/settings/ai/test', {
    method: 'POST',
    credentials: 'include',
  })
  return handleResponse<{ ok: boolean; message: string }>(res)
}

export async function adminUpdatePassword(
  currentPassword: string,
  newPassword: string,
): Promise<{ updated: boolean; is_default_password: boolean }> {
  const res = await fetch('/api/admin/password', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    credentials: 'include',
  })
  return handleResponse<{ updated: boolean; is_default_password: boolean }>(res)
}
