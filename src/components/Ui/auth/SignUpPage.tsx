import { useState, type FormEvent } from 'react'
import { registerWithPassword } from '../../../auth'
import './SignUpPage.css'

type SignUpPageProps = {
  onRegistered: () => void
  onGoToLogin: () => void
}

function SignUpPage({ onRegistered, onGoToLogin }: SignUpPageProps) {
  const [userId, setUserId] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')

    if (password.length < 6) {
      setError('Password must be at least 6 characters.')
      return
    }
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }

    setSubmitting(true)
    try {
      await registerWithPassword(userId.trim(), password, name.trim())
      onRegistered()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create account.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="signup-page">
      <div className="signup-card">
        <h1>Create an account</h1>
        <p className="signup-copy">
          Choose an ID and password. After signup you will sign in with those
          credentials.
        </p>

        <form
          className="login-form signup-form"
          onSubmit={(e) => void handleSubmit(e)}
        >
          <label>
            ID
            <input
              type="text"
              placeholder="e.g. anubhab"
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              autoComplete="username"
              required
            />
          </label>

          <label>
            Name (optional)
            <input
              type="text"
              placeholder="Display name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
            />
          </label>

          <label>
            Password
            <input
              type="password"
              placeholder="At least 6 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              minLength={6}
              required
            />
          </label>

          <label>
            Confirm password
            <input
              type="password"
              placeholder="Re-enter password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              minLength={6}
              required
            />
          </label>

          {error && <p className="signup-error">{error}</p>}

          <button type="submit" className="login-btn" disabled={submitting}>
            {submitting ? 'Creating account…' : 'Sign up'}
          </button>
        </form>

        <p className="signup-footer">
          Already have an account?{' '}
          <button type="button" className="signup-text-btn" onClick={onGoToLogin}>
            Sign in
          </button>
        </p>
      </div>
    </div>
  )
}

export default SignUpPage
