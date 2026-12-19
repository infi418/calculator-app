import { useEffect, useState } from 'react'
import {
  apiFetch,
  FEATURES,
  hasFeatureAction,
  type AuthUser,
} from '../../../auth'

type HistoryPanelProps = {
  open: boolean
  onClose: () => void
  user: AuthUser | null
}

type HistoryItem = {
  id: string
  expression: string
  result: string
  created_at: string
  created_by?: string
  created_by_username?: string
  created_by_name?: string
  created_by_email?: string
}

function formatCreator(item: HistoryItem): string {
  const name = item.created_by_name?.trim()
  const email = item.created_by_email?.trim()
  const username = item.created_by_username?.trim()
  const id = item.created_by?.trim()
  if (name && email) return `${name} (${email})`
  if (name) return name
  if (email) return email
  if (username) return username
  if (id) return id
  return 'unknown'
}

// The database stores UTC as "YYYY-MM-DD HH:MM:SS"; show it in the viewer's local time
function formatTime(value: string): string {
  const date = new Date(value.replace(' ', 'T') + 'Z')
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function HistoryPanel({ open, onClose, user }: HistoryPanelProps) {
  const [items, setItems] = useState<HistoryItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [clearing, setClearing] = useState(false)
  const canRead = hasFeatureAction(user, FEATURES.calculator, 'read')
  const canClear = hasFeatureAction(user, FEATURES.calculator, 'delete')

  // Close the panel with the Escape key
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  // Load history only when the user has calculator.read
  useEffect(() => {
    if (!open) return
    let cancelled = false

    const load = async () => {
      if (!canRead) {
        setItems([])
        setError(
          user
            ? 'Your role cannot read calculator history.'
            : 'Sign in to view history.',
        )
        setLoading(false)
        return
      }

      setLoading(true)
      setError('')
      try {
        const res = await apiFetch('/api/calculations?limit=50')
        if (!res.ok) {
          if (!cancelled) {
            if (res.status === 401) {
              setError('Sign in to view history.')
            } else if (res.status === 403) {
              setError('Your role cannot read calculator history.')
            } else {
              setError(
                `The API returned an error (status ${res.status}). Check the Worker and schema.`,
              )
            }
          }
          return
        }
        const data: HistoryItem[] = await res.json()
        if (!cancelled) setItems(data)
      } catch {
        if (!cancelled) {
          setError('Could not reach the calculator API.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [open, canRead, user])

  const clearHistory = async () => {
    if (!canClear) return
    setClearing(true)
    setError('')
    try {
      const res = await apiFetch('/api/calculations', {
        method: 'DELETE',
      })
      if (!res.ok) {
        setError(
          res.status === 403
            ? 'Your role cannot clear history.'
            : `Could not clear history (status ${res.status}).`,
        )
        return
      }
      setItems([])
    } catch {
      setError('Could not reach the calculator API.')
    } finally {
      setClearing(false)
    }
  }

  return (
    <>
      <div
        className={`history-overlay${open ? ' open' : ''}`}
        onClick={onClose}
      />
      <aside
        className={`history-panel${open ? ' open' : ''}`}
        inert={!open}
        aria-label="Calculation history"
      >
        <div className="history-header">
          <h2>History</h2>
          <div className="history-header-actions">
            {canClear && (
              <button
                type="button"
                className="history-clear"
                disabled={clearing || items.length === 0}
                onClick={() => void clearHistory()}
              >
                {clearing ? 'Clearing…' : 'Clear all'}
              </button>
            )}
            <button
              type="button"
              className="history-close"
              aria-label="Close history"
              onClick={onClose}
            >
              &times;
            </button>
          </div>
        </div>

        {error && <p className="history-error">{error}</p>}
        {!error && loading && items.length === 0 && (
          <p className="history-empty">Loading...</p>
        )}
        {!error && !loading && items.length === 0 && (
          <p className="history-empty">No calculations yet.</p>
        )}

        {!error && (
          <ul className="history-list">
            {items.map((item) => (
              <li key={item.id}>
                <span className="history-expression">{item.expression}</span>
                <strong className="history-result">= {item.result}</strong>
                <span className="history-creator">by {formatCreator(item)}</span>
                <time className="history-time">{formatTime(item.created_at)}</time>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </>
  )
}

export default HistoryPanel
