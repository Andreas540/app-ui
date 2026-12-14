import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { API_BASE } from '../lib/apiBase'

// Branch model step 3: the account's branches and who works in which.
// No access rows = every branch; account admins always span every branch.
// Adding a branch is not offered here yet: with two branches every save would have
// to name its branch, and the app does not send one until the later steps.

export interface Branch { id: string; name: string; overrides: string[] }
type Role = '' | 'member' | 'admin'
interface AccessUser { id: string; name: string; is_admin: boolean; branches: { branch_id: string; role: 'member' | 'admin' }[] }

function apiBase() { return API_BASE }

async function post(body: object) {
  const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin`, {
    method: 'POST',
    headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || String(res.status))
  return data
}

/** The account's branches. Shared with the tabs that offer per-branch settings. */
export async function fetchBranches(): Promise<Branch[]> {
  const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin?action=getBranches`, { headers: getAuthHeaders() })
  if (!res.ok) return []
  const data = await res.json().catch(() => ({}))
  return Array.isArray(data.branches) ? data.branches : []
}

export default function TenantAdminBranchesTab() {
  const { t } = useTranslation()
  const [branches, setBranches] = useState<Branch[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [users, setUsers] = useState<AccessUser[]>([])
  // user id -> branch id -> role, as edited
  const [access, setAccess] = useState<Record<string, Record<string, Role>>>({})
  const [loaded, setLoaded] = useState<Record<string, Record<string, Role>>>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  async function load() {
    try {
      const [list, accessRes] = await Promise.all([
        fetchBranches(),
        fetch(`${apiBase()}/.netlify/functions/tenant-admin?action=getBranchAccess`, { headers: getAuthHeaders() })
          .then(r => r.json()).catch(() => ({})),
      ])
      setBranches(list)
      setNames(Object.fromEntries(list.map(b => [b.id, b.name])))
      const us: AccessUser[] = Array.isArray(accessRes.users) ? accessRes.users : []
      setUsers(us)
      const map = Object.fromEntries(us.map(u => [u.id, Object.fromEntries(u.branches.map(b => [b.branch_id, b.role as Role]))]))
      setAccess(map)
      setLoaded(map)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  async function rename(b: Branch) {
    const name = (names[b.id] ?? '').trim()
    if (!name || name === b.name) return
    try {
      await post({ action: 'renameBranch', branch_id: b.id, name })
      setBranches(prev => prev.map(x => x.id === b.id ? { ...x, name } : x))
    } catch (e) {
      alert(e instanceof Error && e.message === 'BRANCH_NAME_TAKEN' ? t('tenantAdmin.branches.nameTaken') : t('tenantAdmin.employees.saveFailed'))
    }
  }

  function setRole(userId: string, branchId: string, role: Role) {
    setSaved(false)
    setAccess(prev => ({ ...prev, [userId]: { ...prev[userId], [branchId]: role } }))
  }

  const sameAccess = (a: Record<string, Role> = {}, b: Record<string, Role> = {}) =>
    branches.every(br => (a[br.id] || '') === (b[br.id] || ''))
  const changedUsers = users.filter(u => !u.is_admin && !sameAccess(access[u.id], loaded[u.id]))

  async function saveAccess() {
    setSaving(true)
    try {
      for (const u of changedUsers) {
        const rows = branches
          .filter(b => access[u.id]?.[b.id])
          .map(b => ({ branch_id: b.id, role: access[u.id][b.id] }))
        await post({ action: 'setUserBranches', user_id: u.id, branches: rows })
      }
      setLoaded(access)
      setSaved(true)
    } catch {
      alert(t('tenantAdmin.employees.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <div style={{ color: 'var(--muted)', fontSize: 14 }}>{t('loading')}</div>

  const cols = { gridTemplateColumns: `minmax(0, 1fr) repeat(${branches.length}, 120px)` }

  return (
    <div>
      <p style={{ marginTop: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
        {t('tenantAdmin.branches.desc')}
      </p>

      <div className="branch-list">
        {branches.map(b => {
          const changed = (names[b.id] ?? '').trim() !== b.name && (names[b.id] ?? '').trim() !== ''
          return (
            <div key={b.id} className="branch-list__row">
              <input
                value={names[b.id] ?? ''}
                maxLength={100}
                aria-label={t('tenantAdmin.branches.name')}
                onChange={e => setNames(prev => ({ ...prev, [b.id]: e.target.value }))}
              />
              <button className={changed ? 'primary' : ''} disabled={!changed} onClick={() => rename(b)}>
                {t('save')}
              </button>
            </div>
          )
        })}
      </div>

      <h4 style={{ margin: '24px 0 6px' }}>{t('tenantAdmin.branches.accessTitle')}</h4>
      <p style={{ marginTop: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
        {t('tenantAdmin.branches.accessDesc')}
      </p>

      <div className="branch-access">
        <div className="branch-access__head" style={cols}>
          <span />
          {branches.map(b => <span key={b.id}>{b.name}</span>)}
        </div>
        {users.map(u => (
          <div key={u.id} className="branch-access__row" style={cols}>
            <span>{u.name}</span>
            {branches.map(b => u.is_admin ? (
              <span key={b.id} className="helper" title={t('tenantAdmin.branches.adminAllBranches')}>
                {t('tenantAdmin.branches.roleAccountAdmin')}
              </span>
            ) : (
              <select
                key={b.id}
                aria-label={`${u.name}: ${b.name}`}
                value={access[u.id]?.[b.id] || ''}
                onChange={e => setRole(u.id, b.id, e.target.value as Role)}
              >
                <option value="">{t('tenantAdmin.branches.roleNone')}</option>
                <option value="member">{t('tenantAdmin.branches.roleMember')}</option>
                <option value="admin">{t('tenantAdmin.branches.roleAdmin')}</option>
              </select>
            ))}
          </div>
        ))}
      </div>

      <button
        className={changedUsers.length ? 'primary' : ''}
        onClick={saveAccess}
        disabled={saving || changedUsers.length === 0}
        style={{ height: 36, padding: '0 20px', fontSize: 14 }}
      >
        {saved && changedUsers.length === 0 ? t('saved') : saving ? t('saving') : t('save')}
      </button>
    </div>
  )
}
