import { useCallback, useEffect, useState } from 'react'
import {
  apiFetch,
  fetchCurrentUser,
  type AuthUser,
  type FeatureAction,
} from '../../../auth'
import './RbacAdmin.css'

type ManagedUser = {
  id: string
  username: string
  email: string
  name: string
  roles: string[]
}

type FeatureCell = boolean | 'N/A'

type RoleFeatureRow = {
  key: string
  name: string
  description: string
  read: FeatureCell
  write: FeatureCell
  update: FeatureCell
  delete: FeatureCell
}

type ManagedRole = {
  id?: string
  slug: string
  description: string
  features: RoleFeatureRow[]
}

type RbacAdminProps = {
  user: AuthUser
  onUserChange: (user: AuthUser) => void
}

type IamTab = 'users' | 'roles'

const CRUD_ACTIONS: FeatureAction[] = ['read', 'write', 'update', 'delete']

function RbacAdmin({ user, onUserChange }: RbacAdminProps) {
  const [tab, setTab] = useState<IamTab>('users')
  const [users, setUsers] = useState<ManagedUser[]>([])
  const [roles, setRoles] = useState<ManagedRole[]>([])
  const [roleSlugs, setRoleSlugs] = useState<string[]>(['guest', 'admin'])
  const [loading, setLoading] = useState(true)
  const [savingKey, setSavingKey] = useState<string | null>(null)
  const [error, setError] = useState('')

  const loadUsers = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await apiFetch('/api/admin/users')
      if (res.status === 401) {
        setError('Sign in required.')
        setUsers([])
        return
      }
      if (res.status === 403) {
        setError('Missing iam.read — IAM feature access required.')
        setUsers([])
        return
      }
      if (!res.ok) {
        setError(`Could not load users (status ${res.status}).`)
        setUsers([])
        return
      }
      setUsers((await res.json()) as ManagedUser[])
    } catch {
      setError('Could not reach the calculator API.')
      setUsers([])
    } finally {
      setLoading(false)
    }
  }, [])

  const loadRoles = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await apiFetch('/api/admin/roles')
      if (res.status === 401) {
        setError('Sign in required.')
        setRoles([])
        return
      }
      if (res.status === 403) {
        setError('Missing iam.read — IAM feature access required.')
        setRoles([])
        return
      }
      if (!res.ok) {
        setError(`Could not load roles (status ${res.status}).`)
        setRoles([])
        return
      }
      const data = (await res.json()) as { roles: ManagedRole[] }
      setRoles(data.roles)
      setRoleSlugs(data.roles.map((role) => role.slug))
    } catch {
      setError('Could not reach the calculator API.')
      setRoles([])
    } finally {
      setLoading(false)
    }
  }, [])

  const loadRoleOptions = useCallback(async () => {
    try {
      const res = await apiFetch('/api/admin/roles')
      if (!res.ok) return
      const data = (await res.json()) as { roles: ManagedRole[] }
      setRoleSlugs(data.roles.map((role) => role.slug))
    } catch {
      /* keep previous options */
    }
  }, [])

  const refreshTab = useCallback(() => {
    if (tab === 'users') return loadUsers()
    return loadRoles()
  }, [tab, loadUsers, loadRoles])

  useEffect(() => {
    void refreshTab()
  }, [refreshTab])

  useEffect(() => {
    if (tab === 'users') void loadRoleOptions()
  }, [tab, loadRoleOptions])

  const assignRole = async (target: ManagedUser, roleSlug: string) => {
    const currentRole = target.roles[0] ?? 'guest'
    if (currentRole === roleSlug) return

    if (
      target.id === user.id &&
      currentRole === 'admin' &&
      roleSlug !== 'admin' &&
      !window.confirm(
        'You are demoting yourself from admin. You will lose access to this page. Continue?',
      )
    ) {
      return
    }

    setSavingKey(`user:${target.id}`)
    setError('')
    try {
      const res = await apiFetch(
        `/api/admin/users/${encodeURIComponent(target.id)}/role`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role_slug: roleSlug }),
        },
      )
      if (!res.ok) {
        setError(
          res.status === 403
            ? 'Missing iam.update — cannot change roles.'
            : `Could not update role (status ${res.status}).`,
        )
        return
      }

      setUsers((prev) =>
        prev.map((u) =>
          u.id === target.id ? { ...u, roles: [roleSlug] } : u,
        ),
      )

      if (target.id === user.id) {
        const refreshed = await fetchCurrentUser()
        if (refreshed) onUserChange(refreshed)
      }
    } catch {
      setError('Could not reach the calculator API.')
    } finally {
      setSavingKey(null)
    }
  }

  const deleteUser = async (target: ManagedUser) => {
    if (target.id === user.id) {
      setError('You cannot delete your own account.')
      return
    }
    const label = target.name || target.username || target.email
    if (
      !window.confirm(
        `Remove ${label}?\n\nTheir UUID stays in users_history; calculator rows move to calculations_history.`,
      )
    ) {
      return
    }

    setSavingKey(`delete:${target.id}`)
    setError('')
    try {
      const res = await apiFetch(
        `/api/admin/users/${encodeURIComponent(target.id)}`,
        { method: 'DELETE' },
      )
      if (!res.ok) {
        let detail =
          res.status === 403
            ? 'Missing iam.delete — cannot remove users.'
            : `Could not delete user (status ${res.status}).`
        try {
          const body = (await res.json()) as { detail?: string }
          if (body.detail) detail = body.detail
        } catch {
          /* keep default */
        }
        setError(detail)
        return
      }
      setUsers((prev) => prev.filter((u) => u.id !== target.id))
    } catch {
      setError('Could not reach the calculator API.')
    } finally {
      setSavingKey(null)
    }
  }

  const toggleFeatureAction = async (
    role: ManagedRole,
    feature: RoleFeatureRow,
    action: FeatureAction,
  ) => {
    const current = feature[action]
    if (current === 'N/A' || typeof current !== 'boolean') return

    const nextEnabled = !current
    const key = `${role.slug}:${feature.key}:${action}`

    if (
      !nextEnabled &&
      feature.key === 'iam' &&
      (action === 'read' || action === 'update') &&
      user.roles.includes(role.slug) &&
      !window.confirm(
        `You are turning off iam.${action} on your own role (${role.slug}). You may lose IAM access. Continue?`,
      )
    ) {
      return
    }

    setSavingKey(key)
    setError('')
    try {
      const res = await apiFetch(
        `/api/admin/roles/${encodeURIComponent(role.slug)}/features`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            feature_key: feature.key,
            action,
            enabled: nextEnabled,
          }),
        },
      )
      if (!res.ok) {
        let detail = `Could not update feature access (status ${res.status}).`
        try {
          const body = (await res.json()) as { detail?: string }
          if (body.detail) detail = body.detail
        } catch {
          /* keep default */
        }
        setError(detail)
        return
      }

      setRoles((prev) =>
        prev.map((r) =>
          r.slug !== role.slug
            ? r
            : {
                ...r,
                features: r.features.map((f) =>
                  f.key !== feature.key
                    ? f
                    : { ...f, [action]: nextEnabled },
                ),
              },
        ),
      )

      if (user.roles.includes(role.slug)) {
        const refreshed = await fetchCurrentUser()
        if (refreshed) onUserChange(refreshed)
      }
    } catch {
      setError('Could not reach the calculator API.')
    } finally {
      setSavingKey(null)
    }
  }

  return (
    <div className="rbac">
      <div className="rbac-header">
        <h1>IAM</h1>
      </div>

      <div className="rbac-tabs" role="tablist" aria-label="IAM sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'users'}
          className={`rbac-tab${tab === 'users' ? ' active' : ''}`}
          onClick={() => setTab('users')}
        >
          Users
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'roles'}
          className={`rbac-tab${tab === 'roles' ? ' active' : ''}`}
          onClick={() => setTab('roles')}
        >
          Roles
        </button>
      </div>

      {error && <p className="rbac-error">{error}</p>}
      {loading && (
        <p className="rbac-loading">
          {tab === 'users' ? 'Loading users…' : 'Loading roles…'}
        </p>
      )}

      {!loading && tab === 'users' && (
        <>
          {users.length === 0 && !error && (
            <p className="rbac-empty">
              No users yet. Someone must sign up or sign in first.
            </p>
          )}

          {users.length > 0 && (
            <div className="rbac-table-wrap">
              <table className="rbac-table">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Role</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((row) => {
                    const role = row.roles[0] ?? roleSlugs[0] ?? 'guest'
                    const isYou = row.id === user.id
                    const busy =
                      savingKey === `user:${row.id}` ||
                      savingKey === `delete:${row.id}`
                    return (
                      <tr key={row.id}>
                        <td>
                          <div className="rbac-user">
                            <strong>
                              {row.name || row.username || 'Unnamed'}
                              {isYou && <span className="rbac-you">you</span>}
                            </strong>
                            <span>{row.email}</span>
                            <span className="rbac-uuid">{row.id}</span>
                          </div>
                        </td>
                        <td>
                          <select
                            className="rbac-role-select"
                            value={role}
                            disabled={busy}
                            aria-label={`Role for ${row.email}`}
                            onChange={(e) =>
                              void assignRole(row, e.target.value)
                            }
                          >
                            {roleSlugs.map((slug) => (
                              <option key={slug} value={slug}>
                                {slug}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="rbac-delete-btn"
                            disabled={busy || isYou}
                            title={
                              isYou
                                ? 'You cannot delete your own account'
                                : 'Remove user'
                            }
                            onClick={() => void deleteUser(row)}
                          >
                            {savingKey === `delete:${row.id}`
                              ? 'Removing…'
                              : 'Delete'}
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {!loading && tab === 'roles' && (
        <>
          {roles.length === 0 && !error && (
            <p className="rbac-empty">No roles found in the database.</p>
          )}

          <div className="rbac-roles">
            {roles.map((role) => (
              <section key={role.slug} className="rbac-role-card">
                <header className="rbac-role-card-header">
                  <strong>{role.slug}</strong>
                  <span>{role.description}</span>
                  {role.id && <span className="rbac-uuid">{role.id}</span>}
                </header>

                <div className="rbac-perm-table-wrap">
                  <table className="rbac-table rbac-perm-table">
                    <thead>
                      <tr>
                        <th>Feature</th>
                        <th>Read</th>
                        <th>Write</th>
                        <th>Update</th>
                        <th>Delete</th>
                      </tr>
                    </thead>
                    <tbody>
                      {role.features.map((feature) => (
                        <tr key={feature.key}>
                          <td>
                            <div className="rbac-perm">
                              <strong>{feature.name}</strong>
                              <span>
                                {feature.key} — {feature.description}
                              </span>
                            </div>
                          </td>
                          {CRUD_ACTIONS.map((action) => {
                            const value = feature[action]
                            const key = `${role.slug}:${feature.key}:${action}`
                            if (value === 'N/A') {
                              return (
                                <td key={action} className="rbac-na">
                                  N/A
                                </td>
                              )
                            }
                            return (
                              <td key={action}>
                                <button
                                  type="button"
                                  className={`rbac-switch${value ? ' on' : ''}`}
                                  role="switch"
                                  aria-checked={value}
                                  aria-label={`${feature.name} ${action} for ${role.slug}`}
                                  disabled={savingKey === key}
                                  onClick={() =>
                                    void toggleFeatureAction(
                                      role,
                                      feature,
                                      action,
                                    )
                                  }
                                >
                                  <span className="rbac-switch-knob" />
                                </button>
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

export default RbacAdmin
