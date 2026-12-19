import { useEffect } from 'react'
import {
  canManageIam,
  logout,
  type AuthUser,
} from '../auth'

type SideMenuProps = {
  open: boolean
  onClose: () => void
  user: AuthUser
  onLogout: () => void
  onOpenIam: () => void
}

function SideMenu({
  open,
  onClose,
  user,
  onLogout,
  onOpenIam,
}: SideMenuProps) {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const handleLogout = async () => {
    await logout()
    onLogout()
  }

  const roleLabel = user.roles?.[0] ?? 'guest'
  const canOpenIam = canManageIam(user)

  return (
    <>
      <div
        className={`menu-overlay${open ? ' open' : ''}`}
        onClick={onClose}
      />
      <aside
        className={`side-menu${open ? ' open' : ''}`}
        inert={!open}
        aria-label="Side menu"
      >
        <div className="side-menu-top">
          <span className="side-menu-title">Menu</span>
          <button
            type="button"
            className="menu-close"
            aria-label="Close menu"
            onClick={onClose}
          >
            &times;
          </button>
        </div>

        <div className="menu-view">
          <div className="profile-btn profile-btn-static">
            <span className="avatar" aria-hidden="true">
              {user.picture ? (
                <img src={user.picture} alt="" width={48} height={48} />
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  width="26"
                  height="26"
                  fill="currentColor"
                >
                  <path d="M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm0 2c-4.42 0-8 2.24-8 5v1a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-1c0-2.76-3.58-5-8-5Z" />
                </svg>
              )}
            </span>
            <span className="profile-text">
              <strong>{user.name || user.id}</strong>
              <span>{user.email || user.id}</span>
              <span className={`role-badge role-${roleLabel}`}>
                {roleLabel}
              </span>
            </span>
          </div>

          {canOpenIam ? (
            <button
              type="button"
              className="menu-link-btn"
              onClick={() => {
                onOpenIam()
                onClose()
              }}
            >
              <span className="menu-link-icon" aria-hidden="true">
                <svg
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 3l8 4v5c0 5-3.5 8.5-8 9-4.5-.5-8-4-8-9V7l8-4z" />
                  <path d="M9.5 12.5l1.8 1.8 3.7-3.8" />
                </svg>
              </span>
              <span className="menu-link-text">
                <strong>IAM</strong>
                <span>Manage roles and access</span>
              </span>
              <span className="chevron" aria-hidden="true">
                &rsaquo;
              </span>
            </button>
          ) : (
            <div className="menu-link-btn menu-link-disabled" aria-disabled="true">
              <span className="menu-link-icon" aria-hidden="true">
                <svg
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 3l8 4v5c0 5-3.5 8.5-8 9-4.5-.5-8-4-8-9V7l8-4z" />
                  <path d="M9.5 12.5l1.8 1.8 3.7-3.8" />
                </svg>
              </span>
              <span className="menu-link-text">
                <strong>IAM</strong>
                <span>IAM feature access required</span>
              </span>
            </div>
          )}

          <button
            type="button"
            className="logout-btn"
            onClick={() => void handleLogout()}
          >
            Log out
          </button>
        </div>
      </aside>
    </>
  )
}

export default SideMenu
