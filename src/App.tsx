import { useEffect, useState } from 'react'
import './App.css'
import {
  canManageIam,
  fetchCurrentUser,
  type AuthUser,
} from './auth'
import LoginPopup from './components/LoginPopup'
import SideMenu from './components/SideMenu'
import SignUpPage from './components/Ui/auth/SignUpPage'
import Calculator from './components/Ui/calculator/Calculator'
import RbacAdmin from './components/Ui/rbac/RbacAdmin'

type Page = 'home' | 'calculator' | 'rbac'
type AuthScreen = 'login' | 'signup'

function App() {
  const [menuOpen, setMenuOpen] = useState(false)
  const [page, setPage] = useState<Page>('home')
  const [user, setUser] = useState<AuthUser | null>(null)
  const [authChecking, setAuthChecking] = useState(true)
  const [authScreen, setAuthScreen] = useState<AuthScreen>('login')
  const [loginError, setLoginError] = useState('')
  const [loginNotice, setLoginNotice] = useState('')

  // On first load, restore JWT session or show the ID/password gate
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const next = await fetchCurrentUser()
      if (!cancelled) {
        setUser(next)
        setAuthChecking(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  // If the signed-in user loses IAM access, leave the IAM page
  useEffect(() => {
    if (page === 'rbac' && user && !canManageIam(user)) {
      setPage('home')
    }
  }, [page, user])

  const goHome = () => {
    setMenuOpen(false)
    setPage('home')
  }

  const handleAuthSuccess = (nextUser: AuthUser) => {
    setUser(nextUser)
    setPage('home')
    setAuthScreen('login')
    setLoginError('')
    setLoginNotice('')
  }

  const goToLogin = (notice = '') => {
    setAuthScreen('login')
    setLoginError('')
    setLoginNotice(notice)
  }

  const handleLogout = () => {
    setUser(null)
    setPage('home')
    setAuthScreen('login')
    setMenuOpen(false)
    setLoginError('')
    setLoginNotice('')
  }

  const canManageUsers = canManageIam(user)

  return (
    <>
      {!authChecking && user && (
        <header className="topbar">
          {page !== 'home' && (
            <button type="button" className="home-back" onClick={goHome}>
              &larr; Home
            </button>
          )}
          <button
            type="button"
            className="hamburger"
            aria-label="Open menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          >
            <span />
            <span />
            <span />
          </button>
        </header>
      )}

      <section id="center">
        {authChecking ? (
          <p className="auth-checking">Checking sign-in…</p>
        ) : user ? (
          page === 'home' ? (
            <div className="home">
              <h1 className="home-title">Welcome</h1>
              <p className="home-subtitle">Pick an app to open</p>

              <div className="app-grid">
                <button
                  type="button"
                  className="app-icon"
                  onClick={() => setPage('calculator')}
                >
                  <span className="app-icon-art">
                    <svg
                      viewBox="0 0 24 24"
                      width="48"
                      height="48"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <rect x="4" y="2.5" width="16" height="19" rx="3" />
                      <rect x="7" y="5.5" width="10" height="4" rx="1" />
                      <path
                        d="M8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01M16 17h.01"
                        strokeWidth="2.4"
                      />
                    </svg>
                  </span>
                  <span className="app-icon-label">Calculator</span>
                </button>

                {canManageUsers && (
                  <button
                    type="button"
                    className="app-icon"
                    onClick={() => setPage('rbac')}
                  >
                    <span className="app-icon-art app-icon-art-admin">
                      <svg
                        viewBox="0 0 24 24"
                        width="48"
                        height="48"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M12 3l8 4v5c0 5-3.5 8.5-8 9-4.5-.5-8-4-8-9V7l8-4z" />
                        <path d="M9.5 12.5l1.8 1.8 3.7-3.8" />
                      </svg>
                    </span>
                    <span className="app-icon-label">IAM</span>
                  </button>
                )}
              </div>
            </div>
          ) : page === 'calculator' ? (
            <Calculator user={user} />
          ) : canManageUsers ? (
            <RbacAdmin user={user} onUserChange={setUser} />
          ) : (
            <p className="auth-checking">You do not have access to IAM.</p>
          )
        ) : authScreen === 'signup' ? (
          <SignUpPage
            onRegistered={() =>
              goToLogin('Account created. Sign in with your ID and password.')
            }
            onGoToLogin={() => goToLogin()}
          />
        ) : (
          <div className="home home-locked">
            <h1 className="home-title">Calculator</h1>
            <p className="home-subtitle">Sign in to continue</p>
            <button
              type="button"
              className="signup-page-btn"
              onClick={() => {
                setAuthScreen('signup')
                setLoginError('')
                setLoginNotice('')
              }}
            >
              Create an account
            </button>
          </div>
        )}
      </section>

      <LoginPopup
        open={!authChecking && !user && authScreen === 'login'}
        required
        onSuccess={handleAuthSuccess}
        onGoToSignup={() => {
          setAuthScreen('signup')
          setLoginError('')
          setLoginNotice('')
        }}
        error={loginError}
        notice={loginNotice}
        onError={(message) => {
          setLoginError(message)
          if (message) setLoginNotice('')
        }}
      />

      {user && (
        <SideMenu
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          user={user}
          onLogout={handleLogout}
          onOpenIam={() => setPage('rbac')}
        />
      )}
    </>
  )
}

export default App
