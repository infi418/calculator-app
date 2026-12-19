export type FeatureActions = {
  read: boolean
  write: boolean
  update: boolean
  delete: boolean
}

export type AuthUser = {
  id: string
  username: string
  email: string
  name: string
  picture: string
  roles: string[]
  features: Record<string, FeatureActions>
}

type AuthResponse = {
  access_token: string
  token_type: string
  expires_in: number
  user: AuthUser
}

const TOKEN_KEY = 'calculator_jwt'

export const FEATURES = {
  calculator: 'calculator',
  iam: 'iam',
} as const

export type FeatureAction = keyof FeatureActions

export function hasFeatureAction(
  user: AuthUser | null | undefined,
  featureKey: string,
  action: FeatureAction,
): boolean {
  return Boolean(user?.features?.[featureKey]?.[action])
}

export function canManageIam(user: AuthUser | null | undefined): boolean {
  return hasFeatureAction(user, FEATURES.iam, 'read')
}

export function getAccessToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setAccessToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token)
}

export function clearAccessToken(): void {
  localStorage.removeItem(TOKEN_KEY)
}

export async function apiFetch(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers)
  const token = getAccessToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  return fetch(input, { ...init, headers })
}

let currentUserRequest: Promise<AuthUser | null> | null = null

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  if (!getAccessToken()) return null
  if (!currentUserRequest) {
    currentUserRequest = (async () => {
      try {
        const res = await apiFetch('/api/auth/me')
        if (!res.ok) {
          if (res.status === 401) clearAccessToken()
          return null
        }
        const data = (await res.json()) as { user: AuthUser }
        return data.user
      } catch {
        return null
      } finally {
        currentUserRequest = null
      }
    })()
  }
  return currentUserRequest
}

async function readAuthError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { detail?: string }
    if (typeof data.detail === 'string' && data.detail) return data.detail
  } catch {
    /* fall through */
  }
  return `Request failed (status ${res.status}).`
}

export async function loginWithPassword(
  id: string,
  password: string,
): Promise<AuthUser> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, password }),
  })
  if (!res.ok) throw new Error(await readAuthError(res))
  const data = (await res.json()) as AuthResponse
  setAccessToken(data.access_token)
  return data.user
}

export async function registerWithPassword(
  id: string,
  password: string,
  name = '',
): Promise<AuthUser> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, password, name }),
  })
  if (!res.ok) throw new Error(await readAuthError(res))
  const data = (await res.json()) as AuthResponse
  // Do not auto-login; caller should send the user to sign-in.
  clearAccessToken()
  return data.user
}

export async function logout(): Promise<void> {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' })
  } finally {
    clearAccessToken()
  }
}
