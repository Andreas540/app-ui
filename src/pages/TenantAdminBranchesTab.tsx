import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { API_BASE } from '../lib/apiBase'
import { ALL_SKINS, SKIN_LABELS, skinSupportedModes } from '../lib/theme'
import { TimezoneOptions } from '../lib/timezones'

// Branch model step 3: the account's branches and who works in which.
// No access rows = every branch; account admins always span every branch.
// Adding a branch is not offered here yet: with two branches every save would have
// to name its branch, and the app does not send one until the later steps.

export interface Branch {
  id: string; name: string; overrides: string[]
  theme?: { skin: string; mode: 'dark' | 'light' } | null
  timezone?: string | null
  /** Order-number prefix (db/105), null = plain numbers */
  orderPrefix?: string | null
}

// Every skin + mode the app can show, as "skin:mode" select values.
const THEME_OPTIONS = ALL_SKINS.flatMap(skin => skinSupportedModes(skin).map(mode => ({
  value: `${skin}:${mode}`,
  label: `${SKIN_LABELS[skin]} (${mode})`,
})))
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
  // Branch ids whose name or theme was just saved, for the green "Saved" note.
  const [savedName, setSavedName] = useState<string | null>(null)
  const [savedTheme, setSavedTheme] = useState<string | null>(null)
  const [savedTz, setSavedTz] = useState<string | null>(null)
  const [savedPrefix, setSavedPrefix] = useState<string | null>(null)
  const [prefixDraft, setPrefixDraft] = useState<Record<string, string>>({})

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
      setSavedName(b.id)
    } catch (e) {
      alert(e instanceof Error && e.message === 'BRANCH_NAME_TAKEN' ? t('tenantAdmin.branches.nameTaken') : t('tenantAdmin.employees.saveFailed'))
    }
  }

  async function setTheme(b: Branch, value: string) {
    const [skin, mode] = value.split(':')
    const theme = value ? { skin, mode: mode as 'dark' | 'light' } : null
    try {
      await post({ action: 'setBranchTheme', branch_id: b.id, theme })
      setBranches(prev => prev.map(x => x.id === b.id ? { ...x, theme } : x))
      setSavedTheme(b.id)
    } catch {
      alert(t('tenantAdmin.employees.saveFailed'))
    }
  }

  async function setTimezone(b: Branch, value: string) {
    const timezone = value || null
    try {
      await post({ action: 'setBranchTimezone', branch_id: b.id, timezone })
      setBranches(prev => prev.map(x => x.id === b.id ? { ...x, timezone } : x))
      setSavedTz(b.id)
    } catch {
      alert(t('tenantAdmin.employees.saveFailed'))
    }
  }

  async function savePrefix(b: Branch) {
    const draft = (prefixDraft[b.id] ?? b.orderPrefix ?? '').trim().toUpperCase()
    if (draft === (b.orderPrefix ?? '')) return
    try {
      const res = await post({ action: 'setBranchOrderPrefix', branch_id: b.id, prefix: draft })
      setBranches(prev => prev.map(x => x.id === b.id ? { ...x, orderPrefix: res.orderPrefix ?? null } : x))
      setPrefixDraft(prev => { const n = { ...prev }; delete n[b.id]; return n })
      setSavedPrefix(b.id)
    } catch (e: any) {
      const msg = String(e?.message || '')
      alert(msg.includes('PREFIX_TAKEN') ? t('tenantAdmin.branches.prefixTaken')
        : msg.includes('PREFIX_INVALID') ? t('tenantAdmin.branches.prefixInvalid')
        : t('tenantAdmin.employees.saveFailed'))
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
                onChange={e => { setSavedName(null); setNames(prev => ({ ...prev, [b.id]: e.target.value })) }}
              />
              <button className={changed ? 'primary' : ''} disabled={!changed} onClick={() => rename(b)}>
                {t('save')}
              </button>
              {savedName === b.id && <span className="branch-saved">{t('saved')}</span>}
            </div>
          )
        })}
      </div>

      {/* A branch theme only matters once there is a second branch to differ from. */}
      {branches.length > 1 && (
        <>
          <h4 style={{ margin: '24px 0 6px' }}>{t('tenantAdmin.branches.themeTitle')}</h4>
          <p style={{ marginTop: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            {t('tenantAdmin.branches.themeDesc')}
          </p>
          <div className="branch-theme">
            {branches.map(b => (
              <label key={b.id} className="branch-theme__row">
                <span>{b.name}</span>
                <select
                  value={b.theme ? `${b.theme.skin}:${b.theme.mode}` : ''}
                  onChange={e => { setSavedTheme(null); setTheme(b, e.target.value) }}
                >
                  <option value="">{t('tenantAdmin.branches.sameAsWholeBusiness')}</option>
                  {THEME_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                {savedTheme === b.id && <span className="branch-saved">{t('saved')}</span>}
              </label>
            ))}
          </div>

          <h4 style={{ margin: '24px 0 6px' }}>{t('tenantAdmin.branches.timezoneTitle')}</h4>
          <p style={{ marginTop: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            {t('tenantAdmin.branches.timezoneDesc')}
          </p>
          <div className="branch-theme">
            {branches.map(b => (
              <label key={b.id} className="branch-theme__row">
                <span>{b.name}</span>
                <select
                  value={b.timezone ?? ''}
                  onChange={e => { setSavedTz(null); setTimezone(b, e.target.value) }}
                >
                  <option value="">{t('tenantAdmin.branches.sameAsWholeBusiness')}</option>
                  <TimezoneOptions />
                </select>
                {savedTz === b.id && <span className="branch-saved">{t('saved')}</span>}
              </label>
            ))}
          </div>

          <h4 style={{ margin: '24px 0 6px' }}>{t('tenantAdmin.branches.prefixTitle')}</h4>
          <p style={{ marginTop: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            {t('tenantAdmin.branches.prefixDesc')}
          </p>
          <div className="branch-theme">
            {branches.map(b => {
              const value = prefixDraft[b.id] ?? b.orderPrefix ?? ''
              const p = value.trim().toUpperCase()
              return (
                <label key={b.id} className="branch-prefix__row">
                  <span>{b.name}</span>
                  <input
                    className="branch-prefix__input"
                    value={value}
                    maxLength={3}
                    placeholder={t('tenantAdmin.branches.prefixNone')}
                    onChange={e => { setSavedPrefix(null); setPrefixDraft(prev => ({ ...prev, [b.id]: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })) }}
                    onBlur={() => savePrefix(b)}
                    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                  />
                  <span className="helper">{t('tenantAdmin.branches.prefixExample', { order: `${p}12`, supply: p ? `S${p}3` : '3' })}</span>
                  {savedPrefix === b.id && <span className="branch-saved">{t('saved')}</span>}
                </label>
              )
            })}
          </div>
        </>
      )}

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

      <div className="branch-save-row">
        <button
          className={changedUsers.length ? 'primary' : ''}
          onClick={saveAccess}
          disabled={saving || changedUsers.length === 0}
          style={{ height: 36, padding: '0 20px', fontSize: 14 }}
        >
          {saving ? t('saving') : t('save')}
        </button>
        {saved && changedUsers.length === 0 && <span className="branch-saved">{t('saved')}</span>}
      </div>
    </div>
  )
}
