import { useState, useEffect, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { API_BASE } from '../lib/apiBase'
import { ALL_SKINS, SKIN_LABELS, skinSupportedModes } from '../lib/theme'
import { branchColor, branchPalette } from '../lib/branchColors'
import { TimezoneOptions } from '../lib/timezones'
import { useAuth } from '../contexts/AuthContext'

// Branch model: the account's branches and which users have access to which.
// No access rows = every branch; account admins always span every branch.
// Account admins and SuperAdmins rename branches, set their theme, timezone and
// prefix, and choose who has which branch. Only a SuperAdmin (not impersonating)
// creates branches (name + order-number prefix; existing branches without a prefix
// get one at the same time) and deletes one while it has no records.

export interface Branch {
  id: string; name: string; overrides: string[]
  theme?: { skin: string; mode: 'dark' | 'light' } | null
  timezone?: string | null
  /** Order-number prefix (db/105), null = plain numbers */
  orderPrefix?: string | null
  /** Own colour for its records' stripes (db/121), null = its theme's */
  color?: string | null
  /** Ending for new employee codes (db/122), null = none */
  employeeSuffix?: string | null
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
  if (!res.ok) throw Object.assign(new Error(data.error || String(res.status)), { tables: data.tables })
  return data
}

/** The account's branches. Shared with the tabs that offer per-branch settings. */
export async function fetchBranches(): Promise<Branch[]> {
  return (await fetchBranchList()).branches
}

/**
 * The branches shown, and whether the account has several. A branch admin may see
 * one branch of an account that has several: their branch then has its own values,
 * so every read and save names it (the account's values are not theirs to change).
 */
export async function fetchBranchList(): Promise<{ branches: Branch[]; several: boolean }> {
  const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin?action=getBranches`, { headers: getAuthHeaders() })
  if (!res.ok) return { branches: [], several: false }
  const data = await res.json().catch(() => ({}))
  const branches: Branch[] = Array.isArray(data.branches) ? data.branches : []
  return { branches, several: data.several ?? branches.length > 1 }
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
  const [savedColor, setSavedColor] = useState<string | null>(null)
  const [savedSuffix, setSavedSuffix] = useState<string | null>(null)
  const [suffixDraft, setSuffixDraft] = useState<Record<string, string>>({})
  const [prefixDraft, setPrefixDraft] = useState<Record<string, string>>({})
  const { verifyAuth, isSuperAdmin, user } = useAuth()
  // Adding and deleting: a SuperAdmin as themselves, as the server checks.
  const canAddRemove = isSuperAdmin && !user?.impersonatingUser
  // New branch form
  const [newOpen, setNewOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newPrefix, setNewPrefix] = useState('')
  const [existingPrefixes, setExistingPrefixes] = useState<Record<string, string>>({})
  const [creating, setCreating] = useState(false)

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
      // Branch admin is not offered (Andreas, 2026-12-22): a leftover 'admin' row
      // shows, and saves, as member.
      const map = Object.fromEntries(us.map(u => [u.id, Object.fromEntries(u.branches.map(b => [b.branch_id, 'member' as Role]))]))
      setAccess(map)
      setLoaded(map)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const cleanPrefix = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3)
  const withoutPrefix = branches.filter(b => !b.orderPrefix)
  const canCreate = newName.trim() !== '' && newPrefix !== ''
    && withoutPrefix.every(b => (existingPrefixes[b.id] ?? '') !== '')

  async function createBranch() {
    setCreating(true)
    try {
      await post({ action: 'createBranch', name: newName.trim(), prefix: newPrefix, existing_prefixes: existingPrefixes })
      setNewName(''); setNewPrefix(''); setExistingPrefixes({}); setNewOpen(false)
      await load()
      // The selector and everyone's branch list come from login/verify.
      await verifyAuth()
      alert(t('tenantAdmin.branches.created'))
    } catch (e: any) {
      const m = String(e?.message || '')
      alert(m === 'BRANCH_NAME_TAKEN' ? t('tenantAdmin.branches.nameTaken')
        : m === 'PREFIX_TAKEN' ? t('tenantAdmin.branches.prefixTaken')
        : m === 'PREFIX_INVALID' ? t('tenantAdmin.branches.prefixInvalid')
        : m === 'PREFIXES_REQUIRED' ? t('tenantAdmin.branches.prefixesRequired')
        : t('tenantAdmin.employees.saveFailed'))
    } finally {
      setCreating(false)
    }
  }

  // What a branch still holds, in plain words, from the tables the server names.
  function recordKinds(tables: string[]): string {
    const kinds: Array<[string, RegExp]> = [
      ['supply', /^(orders_suppliers|order_items_suppliers|order_supplier_|purchase_orders|supplier_payments)/],
      ['orders', /^(orders|order_|returns|invoices)/],
      ['customers', /^(customers|customer_|tenant_customer|tenant_hidden_customers)/],
      ['payments', /^(payments|payment_)/],
      ['bookings', /^(bookings|booking_)/],
      ['employees', /^(employees|employee_|time_entr|salary_)/],
      ['stock', /^(warehouse_|inventory_|labor_production|unit_coverage|production_shortages)/],
      ['money', /^(costs|cash_|partner_|tenant_partner|tenant_hidden_partners)/],
    ]
    const found = new Set<string>()
    for (const tb of tables) {
      const k = kinds.find(([, re]) => re.test(tb))
      found.add(k ? k[0] : 'other')
    }
    return [...found].map(k => t(`tenantAdmin.branches.kind.${k}`)).join(', ')
  }

  async function deleteBranch(b: Branch) {
    const fail = (e: any) => {
      const m = String(e?.message || '')
      alert(m === 'BRANCH_HAS_RECORDS' ? t('tenantAdmin.branches.deleteHasRecords', { name: b.name, kinds: recordKinds(e.tables || []) })
        : m === 'LAST_BRANCH' ? t('tenantAdmin.branches.lastBranch')
        : t('tenantAdmin.employees.saveFailed'))
    }
    // Ask the server first, so the question matches what is on the branch.
    try {
      await post({ action: 'deleteBranch', branch_id: b.id, check_only: true })
    } catch (e) { fail(e); return }
    if (!confirm(t('tenantAdmin.branches.deleteConfirm', { name: b.name }))) return
    try {
      await post({ action: 'deleteBranch', branch_id: b.id })
      await load()
      await verifyAuth()
    } catch (e) { fail(e) }
  }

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

  async function saveColor(b: Branch, color: string | null) {
    try {
      await post({ action: 'setBranchColor', branch_id: b.id, color })
      setBranches(prev => prev.map(x => x.id === b.id ? { ...x, color } : x))
      setSavedColor(b.id)
      verifyAuth()
    } catch {
      alert(t('tenantAdmin.employees.saveFailed'))
    }
  }

  async function setTheme(b: Branch, value: string) {
    const [skin, mode] = value.split(':')
    const theme = value ? { skin, mode: mode as 'dark' | 'light' } : null
    try {
      await post({ action: 'setBranchTheme', branch_id: b.id, theme })
      setBranches(prev => prev.map(x => x.id === b.id ? { ...x, theme } : x))
      setSavedTheme(b.id)
      // The branch colours follow the theme: refresh them for the stripes and picker.
      verifyAuth()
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

  async function saveEmployeeSuffix(b: Branch) {
    const draft = (suffixDraft[b.id] ?? b.employeeSuffix ?? '').trim().toUpperCase()
    if (draft === (b.employeeSuffix ?? '')) return
    try {
      const res = await post({ action: 'setBranchEmployeeSuffix', branch_id: b.id, suffix: draft })
      setBranches(prev => prev.map(x => x.id === b.id ? { ...x, employeeSuffix: res.employeeSuffix ?? null } : x))
      setSuffixDraft(prev => { const n = { ...prev }; delete n[b.id]; return n })
      setSavedSuffix(b.id)
      // The Employees form reads the ending from the session's branch list.
      verifyAuth()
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
              {canAddRemove && branches.length > 1 && (
                <button className="branch-list__delete" onClick={() => deleteBranch(b)}>
                  {t('tenantAdmin.branches.delete')}
                </button>
              )}
            </div>
          )
        })}
      </div>

      {canAddRemove && <div className="branch-new">
        <button type="button" className="branch-new__toggle" onClick={() => setNewOpen(o => !o)}>
          <span aria-hidden="true">{newOpen ? '▼' : '▶'}</span> {t('tenantAdmin.branches.newTitle')}
        </button>
        {newOpen && (
          <div className="branch-new__form">
            <p className="helper" style={{ margin: 0 }}>{t('tenantAdmin.branches.newDesc')}</p>
            <label>
              <span>{t('tenantAdmin.branches.name')}</span>
              <input value={newName} maxLength={100} onChange={e => setNewName(e.target.value)} />
            </label>
            <label>
              <span>{t('tenantAdmin.branches.newPrefix')}</span>
              <input
                className="branch-prefix__input"
                value={newPrefix}
                maxLength={3}
                onChange={e => setNewPrefix(cleanPrefix(e.target.value))}
              />
            </label>
            {withoutPrefix.map(b => (
              <label key={b.id}>
                <span>{t('tenantAdmin.branches.existingPrefix', { name: b.name })}</span>
                <input
                  className="branch-prefix__input"
                  value={existingPrefixes[b.id] ?? ''}
                  maxLength={3}
                  onChange={e => setExistingPrefixes(prev => ({ ...prev, [b.id]: cleanPrefix(e.target.value) }))}
                />
              </label>
            ))}
            {withoutPrefix.length > 0 && (
              <p className="helper" style={{ margin: 0 }}>{t('tenantAdmin.branches.existingPrefixHelp')}</p>
            )}
            <div>
              <button className="primary" disabled={!canCreate || creating} onClick={createBranch}>
                {creating ? t('saving') : t('tenantAdmin.branches.create')}
              </button>
            </div>
          </div>
        )}
      </div>}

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

          <h4 style={{ margin: '24px 0 6px' }}>{t('tenantAdmin.branches.colorTitle')}</h4>
          <p style={{ marginTop: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            {t('tenantAdmin.branches.colorDesc')}
          </p>
          <div className="branch-theme">
            {branches.map(b => {
              // Only this branch's theme colours; the first is the default.
              const palette = branchPalette(b)
              const own = palette.some(c => c.hex === b.color) ? b.color! : ''
              return (
                <label key={b.id} className="branch-color__row">
                  <span>{b.name}</span>
                  <span className="branch-dot branch-color__swatch" style={{ ['--branch-color' as string]: branchColor(b) } as CSSProperties} />
                  <select value={own} onChange={e => { setSavedColor(null); saveColor(b, e.target.value || null) }}>
                    <option value="">{t('tenantAdmin.branches.colorFromTheme', { name: t(`tenantAdmin.branches.colors.${palette[0].key}`) })}</option>
                    {palette.slice(1).map(c => <option key={c.key} value={c.hex}>{t(`tenantAdmin.branches.colors.${c.key}`)}</option>)}
                  </select>
                  {savedColor === b.id && <span className="branch-saved">{t('saved')}</span>}
                </label>
              )
            })}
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

          <h4 style={{ margin: '24px 0 6px' }}>{t('tenantAdmin.branches.empSuffixTitle')}</h4>
          <p style={{ marginTop: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            {t('tenantAdmin.branches.empSuffixDesc')}
          </p>
          <div className="branch-theme">
            {branches.map(b => {
              const value = suffixDraft[b.id] ?? b.employeeSuffix ?? ''
              const sfx = value.trim().toUpperCase()
              return (
                <label key={b.id} className="branch-prefix__row">
                  <span>{b.name}</span>
                  <input
                    className="branch-prefix__input"
                    value={value}
                    maxLength={5}
                    placeholder={t('tenantAdmin.branches.prefixNone')}
                    onChange={e => { setSavedSuffix(null); setSuffixDraft(prev => ({ ...prev, [b.id]: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })) }}
                    onBlur={() => saveEmployeeSuffix(b)}
                    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                  />
                  <span className="helper">{t('tenantAdmin.branches.empSuffixExample', { code: sfx ? `EMP012-${sfx}` : 'EMP012' })}</span>
                  {savedSuffix === b.id && <span className="branch-saved">{t('saved')}</span>}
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

      {/* One branch: every user has it, so there is nothing to choose. */}
      {branches.length < 2 ? (
        <p className="helper" style={{ margin: 0 }}>{t('tenantAdmin.branches.accessSingle')}</p>
      ) : (<>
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
            ) : (() => {
              // No branch chosen at all = sees every branch; once any is chosen, blank = no access.
              const anyChosen = branches.some(x => access[u.id]?.[x.id])
              return (
              <select
                key={b.id}
                aria-label={`${u.name}: ${b.name}`}
                value={access[u.id]?.[b.id] || ''}
                onChange={e => setRole(u.id, b.id, e.target.value as Role)}
              >
                <option value="">{t(anyChosen ? 'tenantAdmin.branches.roleNoAccess' : 'tenantAdmin.branches.roleAll')}</option>
                <option value="member">{t('tenantAdmin.branches.roleMember')}</option>
                {/* Not offered (2026-12-22); shown greyed out as a reminder it can return. */}
                <option value="admin" disabled>{t('tenantAdmin.branches.roleAdmin')}</option>
              </select>
              )
            })())}
          </div>
        ))}
      </div>
      {/* Pages per branch live elsewhere (db/111): say where. */}
      <p className="helper" style={{ margin: '8px 0 0' }}>{t('tenantAdmin.branches.accessPagesHint')}</p>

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
      </>)}
    </div>
  )
}
