import { useState } from 'react'
import type { FormEvent } from 'react'
import { AlertCircle, KeyRound, Loader2 } from 'lucide-react'
import { adminLogin } from '../api'
import type { AdminSession } from '../types'

interface AdminLoginProps {
  onSuccess: (session: AdminSession) => void
}

export function AdminLogin({ onSuccess }: AdminLoginProps) {
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)
    try {
      const session = await adminLogin(username, password)
      onSuccess(session)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="admin-login-wrap">
      <div className="panel-card">
        <div className="panel-header">
          <div>
            <div className="step-kicker">Protected Area</div>
            <h1 className="panel-title">HLP Admin Sign In</h1>
          </div>
          <KeyRound size={20} color="var(--teal-700)" aria-hidden="true" />
        </div>

        <p style={{ marginTop: 0, fontSize: '0.88rem', color: 'var(--ink-muted)' }}>
          Sign in to upload official HLP sample proposals, adjust formatting &amp; structure rules,
          and configure optional AI review settings.
        </p>

        <form className="form-grid" onSubmit={handleSubmit}>
          <div className="field-group">
            <label className="field-label" htmlFor="admin-username-input">
              Username
            </label>
            <input
              id="admin-username-input"
              type="text"
              className="input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoComplete="username"
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="admin-password-input">
              Password
            </label>
            <input
              id="admin-password-input"
              type="password"
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              placeholder="Enter HLP Admin password"
            />
          </div>

          {error && (
            <div className="alert alert-err">
              <AlertCircle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>{error}</span>
            </div>
          )}

          <button
            id="btn-admin-login"
            type="submit"
            className="btn btn-primary btn-full"
            disabled={loading}
          >
            {loading ? (
              <>
                <Loader2 size={16} className="spin" /> Signing In…
              </>
            ) : (
              'Sign In to HLP Admin'
            )}
          </button>
        </form>

        <div
          style={{
            marginTop: '1rem',
            paddingTop: '0.75rem',
            borderTop: '1px solid var(--border)',
            fontSize: '0.78rem',
            color: 'var(--ink-soft)',
          }}
        >
          Initial setup credentials default to <code>admin</code> / <code>hlp-admin-2026</code>{' '}
          (change anytime inside Admin Settings or via environment variables).
        </div>
      </div>
    </div>
  )
}
