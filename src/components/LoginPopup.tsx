import { useEffect, useState, type FormEvent } from 'react'
import { loginWithPassword, type AuthUser } from '../auth'

export type { AuthUser }

type LoginPopupProps = {
  open: boolean
  required?: boolean
  onClose?: () => void
  onSuccess: (user: AuthUser) => void
  onGoToSignup: () => void
  error: string
  notice?: string
  onError: (message: string) => void
}

function LoginPopup({
  open,
  required = false,
  onClose,
  onSuccess,
  onGoToSignup,
  error,
  notice = '',
  onError,
}: LoginPopupProps) {
  const [userId, setUserId] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open || required) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, required, onClose])

  useEffect(() => {
    if (!open) return
    setUserId('')
    setPassword('')
    setShowPassword(false)
    onError('')
  }, [open, onError])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    onError('')
    setSubmitting(true)
    try {
      const user = await loginWithPassword(userId.trim(), password)
      onSuccess(user)
      onClose?.()
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Login failed.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <div
        className={`login-popup-overlay${open ? ' open' : ''}${required ? ' required' : ''}`}
        onClick={required ? undefined : onClose}
      />
      <div
        className={`login-popup${open ? ' open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-popup-title"
        inert={!open}
      >
        {!required && (
          <button
            type="button"
            className="login-popup-close"
            aria-label="Close login"
            onClick={onClose}
          >
            &times;
          </button>
        )}

        <h2 id="login-popup-title">Sign in to continue</h2>
        <p className="login-popup-copy">
          Enter your ID and password to get a JWT for the calculator apps.
        </p>

        <form
          className="login-form gate-login-form"
          onSubmit={(e) => void handleSubmit(e)}
        >
          <label>
            ID
            <input
              type="text"
              placeholder="e.g. admin"
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              autoComplete="username"
              required
            />
          </label>

          <label>
            Password
            <div className="password-field">
              <input
                type={showPassword ? 'text' : 'password'}
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="password-toggle-btn"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((v) => !v)}
              >
                {showPassword ? (
                  <svg
                    className="password-eye-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                ) : (
                  <svg
                    className="password-eye-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                    <circle cx="12" cy="12" r="3" />
                    <path d="M4 4l16 16" />
                  </svg>
                )}
              </button>
            </div>
          </label>

          {notice && !error && (
            <p className="login-popup-notice">{notice}</p>
          )}
          {error && <p className="login-popup-error">{error}</p>}

          <button type="submit" className="login-btn" disabled={submitting}>
            {submitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <button
          type="button"
          className="password-login-link"
          onClick={() => {
            onError('')
            onGoToSignup()
          }}
        >
          Need an account? Sign up
        </button>
      </div>
    </>
  )
}

export default LoginPopup
