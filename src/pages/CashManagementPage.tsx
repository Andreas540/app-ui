import { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useBranchStripe } from '../components/BranchTag'
import { useAuth } from '../contexts/AuthContext'
import { useLocale } from '../contexts/LocaleContext'
import { getAuthHeaders } from '../lib/api'
import { useCurrency } from '../lib/useCurrency'
import { useAppRefresh } from '../lib/appRefresh'
import { API_BASE } from '../lib/apiBase'
import { BranchField, useBranchChoice } from '../components/BranchField'
import { branchErrorKey } from '../lib/branchView'

interface CashUser { id: string; name: string }
type TxType = 'cash_pickup' | 'salary' | 'expense' | 'remittance'
interface CashTx {
  id: string
  user_id: string
  transaction_date: string
  transaction_type: TxType
  amount: number
  comment: string | null
  /** From the change log (db/82). Null for entries made before it existed. */
  created_by: string | null
  /** The tenant user a SuperAdmin was impersonating when they made the change. */
  created_as: string | null
  created_logged_at: string | null
  updated_by: string | null
  updated_as: string | null
  updated_at: string | null
}
/** An entry as the change log stores it. */
interface TxSnapshot {
  user_id: string
  transaction_date: string
  transaction_type: TxType
  amount: number
  comment: string | null
}
interface LogRow {
  id: string
  transaction_id: string
  action: 'create' | 'update' | 'delete'
  changed_at: string
  changed_by: string | null
  acting_as: string | null
  before: TxSnapshot | null
  after: TxSnapshot | null
}

const H = 36

function isOutflow(type: string) { return type === 'salary' || type === 'expense' }

/** Weeks offered in From / To: this week and 12 back, the same reach as Cash Overview. */
const WEEKS_BACK = Array.from({ length: 13 }, (_, i) => i)

/** Monday–Sunday of the week `weeksBack` weeks before this one (0 = this week). */
function weekBounds(weeksBack: number, tz: string) {
  const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: tz })
  const [y, m, d] = todayStr.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  const dow = dt.getDay() // 0=Sun
  const delta = dow === 0 ? -6 : 1 - dow
  const mon = new Date(y, m - 1, d + delta - 7 * weeksBack)
  const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6)
  const fmt = (x: Date) =>
    `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
  return { start: fmt(mon), end: fmt(sun) }
}

function datesInRange(start: string, end: string): string[] {
  const out: string[] = []
  const [sy, sm, sd] = start.split('-').map(Number)
  const [ey, em, ed] = end.split('-').map(Number)
  const cur = new Date(sy, sm - 1, sd)
  const endD = new Date(ey, em - 1, ed)
  while (cur <= endD) {
    out.push(`${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`)
    cur.setDate(cur.getDate() + 1)
  }
  return out
}

function apiBase() { return API_BASE }

export default function CashManagementPage() {
  const stripe = useBranchStripe()
  const { t } = useTranslation()
  const { user } = useAuth()
  // A SuperAdmin impersonating a tenant user sees the page as that user: their
  // role decides the dropdown, and their entries are the ones shown. Same rule as
  // the menu and route guards (App.tsx effectiveRole).
  const effectiveRole = user?.impersonatingUser?.role ?? user?.role
  const effectiveUserId = user?.impersonatingUser?.id ?? user?.id
  const isAdmin = effectiveRole === 'tenant_admin' || effectiveRole === 'super_admin'
  // Tenant Admin → Cash "Edit & delete": from the server, for the user behind the page.
  const [canEditOwn, setCanEditOwn] = useState(true)
  // Admins change any entry; others only their own, and only when allowed. The
  // server checks the same, so this only hides buttons that would be refused.
  const canChange = (tx: CashTx) => isAdmin || (canEditOwn && tx.user_id === effectiveUserId)
  const { locale, timezone } = useLocale()
  const { fmtMoney } = useCurrency()

  // The weeks shown, in weeks back from this week (0 = this week). Either order;
  // the range runs from the older to the newer.
  const [fromBack, setFromBack] = useState(0)
  const [toBack,   setToBack]   = useState(0)
  const olderBack = Math.max(fromBack, toBack)
  const newerBack = Math.min(fromBack, toBack)
  const period = olderBack === 0 ? 'thisWeek' : olderBack === 1 && newerBack === 1 ? 'lastWeek' : null
  function setPeriod(p: 'thisWeek' | 'lastWeek') {
    const n = p === 'thisWeek' ? 0 : 1
    setFromBack(n); setToBack(n)
  }
  // Tenant Admin → Cash "Earlier weeks": from the server, for the user behind the page.
  // Without it only the This week / Last week buttons show.
  const [canViewEarlier, setCanViewEarlier] = useState(false)
  const [expandedWeeks, setExpandedWeeks] = useState(new Set<string>())
  const [users, setUsers]     = useState<CashUser[]>([])
  const [selUser, setSelUser] = useState('')
  const [txs, setTxs]                       = useState<CashTx[]>([])
  const [ingoing, setIngoing]               = useState(0)
  const [remittancesBefore, setRemittancesBefore] = useState(0)
  const [loading, setLoading]               = useState(true)

  const [formDate,    setFormDate]    = useState('')
  const [formType,    setFormType]    = useState('cash_pickup')
  const [formAmount,  setFormAmount]  = useState('')
  const [formComment, setFormComment] = useState('')
  const [saving,      setSaving]      = useState(false)

  const [history, setHistory]         = useState<LogRow[]>([])
  const [historyOpen, setHistoryOpen] = useState(false)

  // The entry being edited, and the edit fields. One at a time.
  const [editId,      setEditId]      = useState<string | null>(null)
  const [editDate,    setEditDate]    = useState('')
  const [editType,    setEditType]    = useState<TxType>('cash_pickup')
  const [editAmount,  setEditAmount]  = useState('')
  const [editComment, setEditComment] = useState('')

  // Seed selected user from auth on first load
  // Re-seeded when the impersonated user changes, so switching user in the tenant
  // switcher does not leave the previous person's entries on screen.
  useEffect(() => {
    if (effectiveUserId) setSelUser(effectiveUserId)
  }, [effectiveUserId]) // eslint-disable-line

  const rangeStart = weekBounds(olderBack, timezone).start
  const rangeEnd   = weekBounds(newerBack, timezone).end
  // Entries can only be made for this week and last week.
  const entryStart = weekBounds(1, timezone).start
  const entryEnd   = weekBounds(0, timezone).end
  const entryAll   = datesInRange(entryStart, entryEnd)
  // The add form offers every one of those days, whatever Entries shows.

  // Default date: today
  useEffect(() => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: timezone })
    setFormDate(entryAll.includes(today) ? today : entryAll[entryAll.length - 1])
  }, [timezone]) // eslint-disable-line

  // Only the latest request may fill the page: a slower response for the user
  // shown before (e.g. while the impersonated user is still being confirmed)
  // must not land on top of the current one.
  const loadSeq = useRef(0)

  const load = useCallback(async (userId: string, quiet = false) => {
    if (!userId) return
    const start = rangeStart, end = rangeEnd
    const seq = ++loadSeq.current
    if (!quiet) setLoading(true)
    try {
      const res = await fetch(
        `${apiBase()}/.netlify/functions/cash-transactions` +
        `?user_id=${encodeURIComponent(userId)}&from=${start}&to=${end}`,
        { headers: getAuthHeaders() }
      )
      const data = await res.json()
      if (seq !== loadSeq.current) return
      if (res.ok) {
        const userList: CashUser[] = data.users ?? []
        setUsers(userList)
        setCanEditOwn(data.can_edit_own !== false)
        setCanViewEarlier(data.can_view_earlier === true)
        setTxs(data.transactions ?? [])
        setIngoing(Number(data.ingoing_balance) || 0)
        setRemittancesBefore(Number(data.remittances_before) || 0)
        setHistory(data.history ?? [])
        // Admin viewing a user not in the eligible list → snap to first eligible user
        if (isAdmin && userList.length > 0 && !userList.find(u => u.id === userId)) {
          setSelUser(userList[0].id)
        }
      }
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }, [rangeStart, rangeEnd]) // selUser intentionally excluded — passed as explicit parameter

  useEffect(() => { load(selUser) }, [selUser, rangeStart, rangeEnd]) // eslint-disable-line
  // The right was taken away (or the impersonated user lacks it): back to this week.
  useEffect(() => {
    if (!loading && !canViewEarlier && olderBack > 1) setPeriod('thisWeek')
  }, [loading, canViewEarlier, olderBack]) // eslint-disable-line
  // Refresh button / back in view: reload quietly
  useAppRefresh(() => load(selUser, true))

  // The weeks in the range, newest first. More than one week shows as
  // collapsible weeks, as on Cash Overview.
  const weeks = WEEKS_BACK.filter(n => n >= newerBack && n <= olderBack).map(n => weekBounds(n, timezone))
  const multiWeek = weeks.length > 1
  function toggleWeek(start: string) {
    setExpandedWeeks(prev => { const n = new Set(prev); n.has(start) ? n.delete(start) : n.add(start); return n })
  }
  function weekLabel(n: number) {
    if (n === 0) return t('cashManagement.thisWeek')
    if (n === 1) return t('cashManagement.lastWeek')
    const w = weekBounds(n, timezone)
    return `${shortDate(w.start)} – ${shortDate(w.end)}`
  }

  const moneyIn          = txs.reduce((s, tx) => s + (tx.amount > 0 && tx.transaction_type !== 'remittance' ? tx.amount : 0), 0)
  const moneyOut         = txs.reduce((s, tx) => s + (tx.amount < 0 ? Math.abs(tx.amount) : 0), 0)
  const outgoing         = ingoing + moneyIn - moneyOut
  const remittancePeriod = txs.reduce((s, tx) => s + (tx.transaction_type === 'remittance' ? tx.amount : 0), 0)
  const netPeriod        = moneyIn - moneyOut
  const ingoingSurplus   = ingoing - remittancesBefore
  const owedToEmployer   = ingoingSurplus + netPeriod - remittancePeriod

  // Branch field on a new entry: empty and required with several branches in view
  const branch = useBranchChoice()

  /** Alerts the server's reason and returns false when a write was refused. */
  async function checkWrite(res: Response): Promise<boolean> {
    if (res.ok) return true
    const d = await res.json().catch(() => ({}))
    const key = branchErrorKey(d.error)
    alert(key ? t(key) : (d.error || t('cashManagement.saveFailed')))
    return false
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault()
    const raw = parseFloat(formAmount)
    if (!raw || raw <= 0) return
    if (branch.missing) { alert(t('branchView.required')); return }
    setSaving(true)
    try {
      const res = await fetch(`${apiBase()}/.netlify/functions/cash-transactions`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({
          branch_id:        branch.branchId ?? undefined,
          user_id:          selUser,
          transaction_date: formDate,
          transaction_type: formType,
          amount:           isOutflow(formType) ? -raw : raw,
          comment:          formComment.trim() || null,
        }),
      })
      if (!(await checkWrite(res))) return
      setFormAmount('')
      setFormComment('')
      await load(selUser)
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id: string) {
    if (!confirm(t('cashManagement.deleteConfirm'))) return
    const res = await fetch(`${apiBase()}/.netlify/functions/cash-transactions`, {
      method: 'DELETE',
      headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
    })
    if (!(await checkWrite(res))) return
    if (editId === id) setEditId(null)
    await load(selUser)
  }

  function startEdit(tx: CashTx) {
    if (editId === tx.id) { setEditId(null); return }
    setEditId(tx.id)
    setEditDate(tx.transaction_date.slice(0, 10))
    setEditType(tx.transaction_type)
    setEditAmount(String(Math.abs(tx.amount)))
    setEditComment(tx.comment ?? '')
  }

  async function handleEditSave(e: React.FormEvent) {
    e.preventDefault()
    const raw = parseFloat(editAmount)
    if (!editId || !raw || raw <= 0) return
    setSaving(true)
    try {
      const res = await fetch(`${apiBase()}/.netlify/functions/cash-transactions`, {
        method: 'PUT',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({
          id:               editId,
          transaction_date: editDate,
          transaction_type: editType,
          amount:           isOutflow(editType) ? -raw : raw,
          comment:          editComment.trim() || null,
        }),
      })
      if (!(await checkWrite(res))) return
      setEditId(null)
      await load(selUser)
    } finally {
      setSaving(false)
    }
  }

  /** "Anna", or "SuperAdmin (as Anna)" for a SuperAdmin impersonating Anna. */
  function person(name: string | null, as: string | null) {
    const n = name || '—'
    return as ? t('cashManagement.actingAs', { name: n, as }) : n
  }

  /** A logged time in the tenant's timezone: "12/4 14:05". */
  function when(ts: string) {
    return new Date(ts).toLocaleString(locale, {
      timeZone: timezone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
    })
  }

  /** An amount as the list shows it: remittances plain, others signed. */
  function signed(type: TxType, amount: number) {
    if (type === 'remittance') return fmtMoney(amount)
    return amount >= 0 ? `+${fmtMoney(amount)}` : `−${fmtMoney(Math.abs(amount))}`
  }

  /** One logged entry: "Expenses −$50 · Mon 12/1 · comment". */
  function describe(x: TxSnapshot) {
    return [
      t(`cashManagement.${x.transaction_type}`),
      signed(x.transaction_type, x.amount),
      `${dayName(x.transaction_date)} ${shortDate(x.transaction_date)}`,
      x.comment,
    ].filter(Boolean).join(' · ')
  }

  /** What an edit changed, field by field: "$100 → $120 · Comment: a → b". */
  function describeChange(b: TxSnapshot, a: TxSnapshot) {
    const parts: string[] = []
    if (b.transaction_type !== a.transaction_type) {
      parts.push(`${t(`cashManagement.${b.transaction_type}`)} → ${t(`cashManagement.${a.transaction_type}`)}`)
    }
    if (b.amount !== a.amount) parts.push(`${signed(b.transaction_type, b.amount)} → ${signed(a.transaction_type, a.amount)}`)
    if (b.transaction_date !== a.transaction_date) {
      parts.push(`${shortDate(b.transaction_date)} → ${shortDate(a.transaction_date)}`)
    }
    if ((b.comment ?? '') !== (a.comment ?? '')) {
      parts.push(`${t('cashManagement.comment')}: ${b.comment || '—'} → ${a.comment || '—'}`)
    }
    return `${t(`cashManagement.${a.transaction_type}`)} · ${parts.join(' · ')}`
  }

  function dayName(ds: string) {
    const [y, m, d] = ds.split('-').map(Number)
    return new Date(y, m - 1, d).toLocaleDateString(locale, { weekday: 'long' })
  }
  function shortDate(ds: string) {
    const [y, m, d] = ds.split('-').map(Number)
    return new Date(y, m - 1, d).toLocaleDateString(locale, { month: 'numeric', day: 'numeric' })
  }

  /** One day of the list: its total, then its entries with edit / delete. */
  function renderDay(ds: string, idx: number) {
    const dayTxs = txs.filter(tx => tx.transaction_date.slice(0, 10) === ds)
    const net    = dayTxs.reduce((s, tx) => tx.transaction_type === 'remittance' ? s : s + tx.amount, 0)
    return (
      <div key={ds}>
        {idx > 0 && (
          <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '6px 0' }} />
        )}
        {/* Date summary row */}
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          padding: '6px 0',
        }}>
          <div>
            <span style={{ fontWeight: 600 }}>{dayName(ds)}</span>
            <span style={{ color: 'var(--muted)', marginLeft: 8, fontSize: 13 }}>{shortDate(ds)}</span>
          </div>
          <span style={{ fontWeight: 700, color: net >= 0 ? '#10b981' : '#ef4444' }}>
            {net >= 0 ? `+${fmtMoney(net)}` : `−${fmtMoney(Math.abs(net))}`}
          </span>
        </div>
        {/* Individual lines */}
        {dayTxs.map(tx => (
          <div key={tx.id}>
          <div
            {...stripe((tx as any).branch_id, undefined, {
              display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start',
              padding: '4px 10px 4px 12px', fontSize: 14,
            })}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ color: 'var(--muted)' }}>
                {t(`cashManagement.${tx.transaction_type}`)}
              </div>
              {tx.comment && (
                <div style={{ color: 'var(--muted)', fontSize: 12, wordBreak: 'break-word' }}>
                  {tx.comment}
                </div>
              )}
              {(isAdmin || canEditOwn) && (tx.created_by || tx.updated_by) && (
                <div className="cash-line__trail">
                  {tx.created_by && t('cashManagement.addedBy', { name: person(tx.created_by, tx.created_as), when: when(tx.created_logged_at!) })}
                  {tx.created_by && tx.updated_by && ' · '}
                  {tx.updated_by && t('cashManagement.editedBy', { name: person(tx.updated_by, tx.updated_as), when: when(tx.updated_at!) })}
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 }}>
              {tx.transaction_type === 'remittance' ? (
                <span style={{ color: '#3b82f6' }}>{fmtMoney(tx.amount)}</span>
              ) : (
                <span style={{ color: tx.amount >= 0 ? '#10b981' : '#ef4444' }}>
                  {tx.amount >= 0 ? `+${fmtMoney(tx.amount)}` : `−${fmtMoney(Math.abs(tx.amount))}`}
                </span>
              )}
              {canChange(tx) && <>
                <button
                  type="button"
                  className="helper link-btn"
                  onClick={() => startEdit(tx)}
                >
                  {t('edit')}
                </button>
                <button
                  onClick={() => handleDelete(tx.id)}
                  title={t('delete')}
                  style={{
                    background: 'none', border: 'none', cursor: 'pointer',
                    color: 'var(--muted)', fontSize: 18, lineHeight: 1, padding: '0 2px',
                  }}
                >×</button>
              </>}
            </div>
          </div>
          {editId === tx.id && (
            <form onSubmit={handleEditSave} className="cash-edit">
              <div className="cash-edit__row">
                <select value={editDate} onChange={e => setEditDate(e.target.value)} required>
                  {(entryAll.includes(editDate) ? entryAll : [editDate, ...entryAll]).map(d2 => (
                    <option key={d2} value={d2}>{dayName(d2)} {shortDate(d2)}</option>
                  ))}
                </select>
                <select value={editType} onChange={e => setEditType(e.target.value as TxType)}>
                  <option value="cash_pickup">{t('cashManagement.cash_pickup')}</option>
                  <option value="salary">{t('cashManagement.salary')}</option>
                  <option value="expense">{t('cashManagement.expense')}</option>
                  <option value="remittance">{t('cashManagement.remittance')}</option>
                </select>
              </div>
              <div className="cash-edit__row">
                <input
                  type="number" step="0.01" min="0.01" required
                  placeholder={t('cashManagement.amount')}
                  value={editAmount}
                  onChange={e => setEditAmount(e.target.value)}
                />
                <input
                  type="text"
                  placeholder={t('cashManagement.commentOptional')}
                  value={editComment}
                  onChange={e => setEditComment(e.target.value)}
                />
              </div>
              <div className="cash-edit__row">
                <button type="submit" className="primary" disabled={saving}>{saving ? t('saving') : t('save')}</button>
                <button type="button" onClick={() => setEditId(null)}>{t('cancel')}</button>
              </div>
            </form>
          )}
          </div>
        ))}
      </div>
    )
  }

  const canRegister = isAdmin || (!loading && !!users.find(u => u.id === selUser))

  const summaryRows: [string, number, string | undefined][] = [
    ['ingoingBalance', ingoing,  undefined],
    ['moneyIn',        moneyIn,  '#10b981'],
    ['moneyOut',       moneyOut, '#ef4444'],
    ['outgoingBalance',outgoing, undefined],
  ]

  return (
    <div className="card page-narrow">
      <h2 style={{ marginBottom: 16 }}>{t('cashManagement.title')}</h2>

      {/* No-access guard for non-admin users not in the eligible list */}
      {!loading && !isAdmin && !users.find(u => u.id === selUser) && (
        <div style={{
          padding: '12px 14px', borderRadius: 8, background: 'var(--line)',
          border: '1px solid var(--border)', color: 'var(--muted)', fontSize: 14, marginBottom: 16,
        }}>
          {t('cashManagement.noAccess')}
        </div>
      )}

      {/* Registered by */}
      {(isAdmin || (!loading && users.find(u => u.id === selUser))) && (
      <div style={{ marginBottom: 12 }}>
        <label style={{ display: 'block', fontSize: 12, color: 'var(--muted)', marginBottom: 4 }}>
          {t('cashManagement.registeredBy')}
        </label>
        {isAdmin ? (
          <select
            value={selUser}
            onChange={e => setSelUser(e.target.value)}
            style={{ width: '100%', height: H, padding: '0 10px' }}
          >
            {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        ) : (
          <div style={{
            height: H, display: 'flex', alignItems: 'center',
            padding: '0 10px', border: '1px solid var(--border)',
            borderRadius: 4, background: 'var(--line)',
            color: 'var(--muted)', fontSize: 14,
          }}>
            {users.find(u => u.id === selUser)?.name ?? user?.impersonatingUser?.name ?? user?.name ?? ''}
          </div>
        )}
      </div>
      )}

      {canRegister && <>

      {/* New entry: any day of this week or last week, whatever Entries shows below */}
      <h3 className="cash-section">{t('cashManagement.newEntrySection')}</h3>
      <form onSubmit={handleAdd} style={{ marginBottom: 24 }}>
        {branch.shown && <div style={{ marginTop: -12, marginBottom: 8 }}><BranchField choice={branch} /></div>}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
          <select
            value={formDate}
            onChange={e => setFormDate(e.target.value)}
            style={{ padding: '0 10px', height: H }}
            required
          >
            {entryAll.map(ds => {
              const [y, m, d] = ds.split('-').map(Number)
              const dt = new Date(y, m - 1, d)
              const dayLabel  = dt.toLocaleDateString(locale, { weekday: 'long' })
              const shortDate = dt.toLocaleDateString(locale, { month: 'numeric', day: 'numeric' })
              return <option key={ds} value={ds}>{dayLabel} {shortDate}</option>
            })}
          </select>
          <select
            value={formType}
            onChange={e => setFormType(e.target.value)}
            style={{ padding: '0 10px', height: H }}
          >
            <option value="cash_pickup">{t('cashManagement.cash_pickup')}</option>
            <option value="salary">{t('cashManagement.salary')}</option>
            <option value="expense">{t('cashManagement.expense')}</option>
            <option value="remittance">{t('cashManagement.remittance')}</option>
          </select>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            {isOutflow(formType) && (
              <span style={{
                position: 'absolute', left: 10, pointerEvents: 'none',
                color: 'var(--muted)', fontSize: 15, zIndex: 1,
              }}>−</span>
            )}
            <input
              type="number"
              step="0.01"
              min="0.01"
              placeholder={t('cashManagement.amount')}
              value={formAmount}
              onChange={e => setFormAmount(e.target.value)}
              required
              style={{
                width: '100%', height: H,
                paddingLeft: isOutflow(formType) ? 26 : undefined,
                boxSizing: 'border-box',
              }}
            />
          </div>
          <input
            type="text"
            placeholder={t('cashManagement.commentOptional')}
            value={formComment}
            onChange={e => setFormComment(e.target.value)}
            style={{ height: H }}
          />
        </div>
        <button
          type="submit"
          className="primary"
          disabled={saving}
          style={{ width: '100%', height: H }}
        >
          {saving ? t('saving') : t('cashManagement.add')}
        </button>
      </form>

      <h3 className="cash-section">{t('cashManagement.historySection')}</h3>

      {/* Week filter. From / To only for those ticked under Tenant Admin → Cash
          "Earlier weeks"; the buttons set both. */}
      <div className="seg-bar seg-bar--fill" style={{ marginBottom: canViewEarlier ? 8 : 16 }}>
        {(['thisWeek', 'lastWeek'] as const).map(p => (
          <button
            key={p}
            onClick={() => setPeriod(p)}
            type="button"
            className={`seg${period === p ? ' active' : ''}`}
          >
            {t(`cashManagement.${p}`)}
          </button>
        ))}
      </div>
      {canViewEarlier && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 16 }}>
          {(['from', 'to'] as const).map(key => (
            <div key={key} style={{ minWidth: 0 }}>
              <label style={{ display: 'block', fontSize: 11, color: 'var(--muted)', marginBottom: 2 }}>
                {t(`cashOverview.${key}`)}
              </label>
              <select
                value={key === 'from' ? fromBack : toBack}
                onChange={e => (key === 'from' ? setFromBack : setToBack)(Number(e.target.value))}
                style={{ width: '100%', height: H, padding: '0 8px' }}
              >
                {WEEKS_BACK.map(n => <option key={n} value={n}>{weekLabel(n)}</option>)}
              </select>
            </div>
          ))}
        </div>
      )}

      {/* Summary */}
      <div style={{
        background: 'var(--line)', borderRadius: 8,
        padding: 12, marginBottom: 20,
      }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
          {t('cashManagement.sectionCashFlow')}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          {summaryRows.map(([key, val, color]) => (
            <div key={key}>
              <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 2 }}>
                {t(`cashManagement.${key}`)}
              </div>
              <div style={{ fontWeight: 700, color }}>
                {key === 'moneyIn'  && `+${fmtMoney(val)}`}
                {key === 'moneyOut' && `−${fmtMoney(val)}`}
                {key !== 'moneyIn' && key !== 'moneyOut' && fmtMoney(val)}
              </div>
            </div>
          ))}
        </div>

        {/* Remittance section */}
        <div style={{ borderTop: '1px solid var(--border)', marginTop: 10, paddingTop: 10 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            {t('cashManagement.sectionRemittance')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 2 }}>{t('cashManagement.ingoingSurplus')}</div>
              <div style={{ fontWeight: 700 }}>{fmtMoney(ingoingSurplus)}</div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 2 }}>{t('cashManagement.collectedSpent')}</div>
              <div style={{ fontWeight: 700, color: netPeriod > 0 ? '#10b981' : netPeriod < 0 ? '#ef4444' : undefined }}>
                {netPeriod > 0 ? `+${fmtMoney(netPeriod)}` : netPeriod < 0 ? `−${fmtMoney(Math.abs(netPeriod))}` : fmtMoney(0)}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 2 }}>{t('cashManagement.remitted')}</div>
              <div style={{ fontWeight: 700, color: '#3b82f6' }}>−{fmtMoney(remittancePeriod)}</div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 2 }}>{t('cashManagement.owedToEmployer')}</div>
              <div style={{ fontWeight: 700 }}>{fmtMoney(owedToEmployer)}</div>
            </div>
          </div>
        </div>
      </div>


      {/* Transactions by date */}
      {loading ? (
        <div style={{ textAlign: 'center', color: 'var(--muted)', padding: 24 }}>{t('loading')}</div>
      ) : (
        <div>
          {multiWeek ? weeks.map((week, wi) => {
            const weekTxs = txs.filter(tx => tx.transaction_date.slice(0, 10) >= week.start && tx.transaction_date.slice(0, 10) <= week.end)
            const weekNet = weekTxs.reduce((s, tx) => tx.transaction_type === 'remittance' ? s : s + tx.amount, 0)
            const open    = expandedWeeks.has(week.start)
            return (
              <div key={week.start}>
                {wi > 0 && <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '6px 0' }} />}
                <div
                  onClick={() => toggleWeek(week.start)}
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', cursor: 'pointer' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 'var(--expand-icon-size)', color: 'var(--muted)', userSelect: 'none' }}>{open ? '▼' : '▶'}</span>
                    <span style={{ fontWeight: 700, fontSize: 15 }}>{weekLabel(newerBack + wi)}</span>
                  </div>
                  <span style={{ fontWeight: 700, color: weekNet >= 0 ? '#10b981' : '#ef4444' }}>
                    {weekNet >= 0 ? `+${fmtMoney(weekNet)}` : `−${fmtMoney(Math.abs(weekNet))}`}
                  </span>
                </div>
                {open && (
                  <div style={{ paddingLeft: 20 }}>
                    {datesInRange(week.start, week.end).reverse().map((ds, idx) => renderDay(ds, idx))}
                  </div>
                )}
              </div>
            )
          }) : datesInRange(rangeStart, rangeEnd).reverse().map((ds, idx) => renderDay(ds, idx))}
        </div>
      )}

      {/* Every addition, edit and deletion of entries dated this week, newest first.
          Only for those who may edit; the server sends no history to anyone else. */}
      {!loading && (isAdmin || canEditOwn) && (
        <div className="expand-block">
          <div className="expand-block__toggle" onClick={() => setHistoryOpen(v => !v)}>
            <span className="expand-block__icon">{historyOpen ? '▼' : '▶'}</span>
            {t('cashManagement.history')} ({history.length})
          </div>
          {historyOpen && (
            <div className="expand-block__body">
              {history.length === 0 ? (
                <div className="helper">{t('cashManagement.historyEmpty')}</div>
              ) : (
                <div className="cash-history">
                  {history.map(h => (
                    <div key={h.id} className="cash-history__row">
                      <div>
                        <span className={`cash-history__action cash-history__action--${h.action}`}>
                          {t(`cashManagement.action_${h.action}`)}
                        </span>
                        {' '}
                        {h.action === 'update' && h.before && h.after
                          ? describeChange(h.before, h.after)
                          : describe((h.after ?? h.before)!)}
                      </div>
                      <div className="cash-line__trail">
                        {t('cashManagement.changedBy', { name: person(h.changed_by, h.acting_as), when: when(h.changed_at) })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      </>}
    </div>
  )
}
