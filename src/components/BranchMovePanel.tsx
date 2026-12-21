// src/components/BranchMovePanel.tsx
// The move tool for a customer or an employee, shown in Tenant Admin → Branch moves
// (branch model, db/112 and db/114, netlify/functions/branch-move.mjs): to which
// branch, when (the whole history, from now, or from a date), and for a customer
// whether the stock of the moved orders goes too. An employee's recorded hours and
// pay never change (db/113). A preview from the server shows what
// moves and what stays before anything is changed; a date after today is
// scheduled and applied on that date. Moves are reversible: moving back restores
// the order numbers.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { API_BASE } from '../lib/apiBase'
import { getViewableBranches } from '../lib/branchView'
import { useCurrency } from '../lib/useCurrency'
import { DateInput } from './DateInput'

type When = 'all' | 'now' | 'date'

interface EmployeeCounts {
  from_branch: string | null
  employee_moves: boolean
  time_entries: number; hours: number; salary: number; breaks: number; salary_rows: number
}
interface EmployeeStaying { time_entries: number; hours: number; salary: number; salary_rows: number }

interface Counts {
  from_branch: string | null
  customer_moves: boolean
  orders: number; orders_revenue: number
  orders_staying: number; orders_staying_revenue: number
  order_payments: number
  bookings: number; returns: number
  payments_on_account: number; payments_on_account_amount: number
  invoices: number; stock_rows: number
}

interface Staying {
  orders: number; orders_revenue: number; bookings: number; returns: number
  payments_on_account: number; payments_on_account_amount: number; invoices: number; stock_rows: number
}

interface Move {
  id: string; mode: 'all' | 'none' | 'date'; from_date: string | null; status: string
  from_branch_name: string | null; to_branch_name: string | null
  created_by_name: string | null; created_at: string; error: string | null
}

async function call(method: 'GET' | 'POST', body?: object, query = '') {
  const res = await fetch(`${API_BASE}/.netlify/functions/branch-move${query}`, {
    method,
    headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || String(res.status))
  return data
}

export default function BranchMovePanel({ entity, id, name, currentBranchId, onClose, onMoved }: {
  entity: 'customer' | 'employee' | 'supplier'
  id: string
  name: string
  currentBranchId: string | null
  onClose: () => void
  onMoved: () => void
}) {
  const { t } = useTranslation()
  const { fmtMoney } = useCurrency()
  const branches = getViewableBranches()
  const others = branches.filter(b => b.id !== currentBranchId)
  const nameOf = (id: string | null) => branches.find(b => b.id === id)?.name ?? '—'

  const [to, setTo] = useState(others.length === 1 ? others[0].id : '')
  const [when, setWhen] = useState<When>('all')
  const [fromDate, setFromDate] = useState('')
  const [stock, setStock] = useState(false)
  const [preview, setPreview] = useState<{ counts: any; staying: any; scheduled: boolean } | null>(null)
  const [previewErr, setPreviewErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [moves, setMoves] = useState<Move[]>([])

  const isEmp = entity === 'employee'
  const isSup = entity === 'supplier'
  const ready = !!to && (when !== 'date' || !!fromDate)

  async function loadMoves() {
    try { setMoves((await call('GET', undefined, `?entity=${entity}&id=${id}`)).moves || []) } catch { /* history is optional */ }
  }
  useEffect(() => { loadMoves() }, [id])

  // The preview follows every choice, so what is shown is what will happen.
  useEffect(() => {
    setPreview(null); setPreviewErr(null)
    if (!ready) return
    let stale = false
    call('POST', { action: 'preview', entity, id, to_branch: to, from_branch: isSup ? currentBranchId : undefined, when, from_date: fromDate || undefined, include_stock: stock })
      .then(d => { if (!stale) setPreview({ counts: d.counts, staying: d.staying, scheduled: d.scheduled }) })
      .catch(e => { if (!stale) setPreviewErr(e.message) })
    return () => { stale = true }
  }, [to, when, fromDate, stock, ready])

  async function confirm() {
    setBusy(true)
    try {
      const d = await call('POST', { action: 'apply', entity, id, to_branch: to, from_branch: isSup ? currentBranchId : undefined, when, from_date: fromDate || undefined, include_stock: stock })
      alert(d.scheduled ? t('branchMove.scheduledDone', { date: fromDate }) : t('branchMove.done'))
      onMoved()
    } catch (e: any) {
      alert(t('branchMove.failed', { reason: e?.message || '' }))
    } finally {
      setBusy(false)
    }
  }

  async function cancelMove(m: Move) {
    try { await call('POST', { action: 'cancel', move_id: m.id }); await loadMoves() } catch (e: any) { alert(e?.message) }
  }

  const c: Counts | undefined = entity === 'customer' ? preview?.counts : undefined
  const st: Staying | undefined = entity === 'customer' ? preview?.staying : undefined
  const sc: any = isSup ? preview?.counts : undefined
  const ss: any = isSup ? preview?.staying : undefined
  const ec: EmployeeCounts | undefined = isEmp ? preview?.counts : undefined
  const es: EmployeeStaying | undefined = isEmp ? preview?.staying : undefined
  const hrs = (n: number) => (Math.round(Number(n) * 100) / 100).toString()
  const fromName = nameOf(preview?.counts?.from_branch ?? currentBranchId)
  const toName = nameOf(to)

  return (
    <div className="branch-move">
        <h3 style={{ marginTop: 0 }}>{t(isSup ? 'branchMove.supTitle' : 'branchMove.title', { name })}</h3>
        <p className="helper" style={{ marginTop: 0 }}>
          {t(isSup ? 'branchMove.supFrom' : 'branchMove.currently', { branch: nameOf(currentBranchId) })}
        </p>

        <label className="branch-move__field">
          <span>{t('branchMove.to')}</span>
          <select value={to} onChange={e => setTo(e.target.value)}>
            {others.length > 1 && <option value="">{t('branchView.choose')}</option>}
            {others.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>

        <div className="branch-move__field">
          <span>{t('branchMove.when')}</span>
          <div className="seg-bar seg-bar--fill">
            {(isSup ? ['all', 'date'] as const : ['all', 'now', 'date'] as const).map(w => (
              <button key={w} type="button" className={when === w ? 'seg active' : 'seg'} onClick={() => setWhen(w)}>
                {t(`branchMove.when_${w}`)}
              </button>
            ))}
          </div>
          <span className="helper">{t(isEmp ? `branchMove.emp_when_${when}_help` : isSup ? `branchMove.sup_when_${when}_help` : `branchMove.when_${when}_help`)}</span>
          {when === 'date' && <DateInput value={fromDate} onChange={setFromDate} />}
        </div>

        {!isEmp && when !== 'now' && (
          <label className="branch-move__check">
            <input type="checkbox" checked={stock} onChange={e => setStock(e.target.checked)} />
            <span>{t(isSup ? 'branchMove.supStock' : 'branchMove.stock')}</span>
          </label>
        )}
        {!isEmp && when !== 'now' && !stock && <p className="helper" style={{ margin: 0 }}>{t(isSup ? 'branchMove.supStockStays' : 'branchMove.stockStays', { branch: fromName })}</p>}

        {previewErr && <p className="branch-move__error">{previewErr}</p>}
        {c && (
          <div className="branch-move__preview">
            <div className="branch-move__col">
              <strong>{t('branchMove.moves', { branch: toName })}</strong>
              <ul>
                {c.customer_moves && <li>{t('branchMove.p_customer')}</li>}
                {c.orders > 0 && <li>{t('branchMove.p_orders', { count: c.orders, amount: fmtMoney(Number(c.orders_revenue)) })}</li>}
                {c.bookings > 0 && <li>{t('branchMove.p_bookings', { count: c.bookings })}</li>}
                {c.returns > 0 && <li>{t('branchMove.p_returns', { count: c.returns })}</li>}
                {c.payments_on_account > 0 && <li>{t('branchMove.p_payments', { count: c.payments_on_account, amount: fmtMoney(Number(c.payments_on_account_amount)) })}</li>}
                {c.invoices > 0 && <li>{t('branchMove.p_invoices', { count: c.invoices })}</li>}
                {stock && c.stock_rows > 0 && <li>{t('branchMove.p_stock', { count: c.stock_rows })}</li>}
                {!c.customer_moves && c.orders === 0 && c.bookings === 0 && c.payments_on_account === 0 && c.returns === 0 && c.invoices === 0 && (
                  <li>{t('branchMove.p_nothing')}</li>
                )}
              </ul>
            </div>
            <div className="branch-move__col">
              <strong>{t('branchMove.stays', { branch: fromName })}</strong>
              <ul>
                {st && st.orders > 0 && <li>{t('branchMove.p_orders', { count: st.orders, amount: fmtMoney(Number(st.orders_revenue)) })}</li>}
                {st && st.bookings > 0 && <li>{t('branchMove.p_bookings', { count: st.bookings })}</li>}
                {st && st.returns > 0 && <li>{t('branchMove.p_returns', { count: st.returns })}</li>}
                {st && st.payments_on_account > 0 && <li>{t('branchMove.p_payments', { count: st.payments_on_account, amount: fmtMoney(Number(st.payments_on_account_amount)) })}</li>}
                {st && st.invoices > 0 && <li>{t('branchMove.p_invoices', { count: st.invoices })}</li>}
                {st && st.stock_rows > 0 && <li>{t('branchMove.p_stock', { count: st.stock_rows })}</li>}
                {(!st || (st.orders + st.bookings + st.returns + st.payments_on_account + st.invoices + st.stock_rows) === 0) && (
                  <li>{t('branchMove.p_nothingStays')}</li>
                )}
              </ul>
            </div>
          </div>
        )}
        {sc && (
          <div className="branch-move__preview">
            <div className="branch-move__col">
              <strong>{t('branchMove.moves', { branch: toName })}</strong>
              <ul>
                {sc.supply_orders > 0 && <li>{t('branchMove.p_supplyOrders', { count: sc.supply_orders, amount: fmtMoney(Number(sc.supply_orders_amount)) })}</li>}
                {sc.payments > 0 && <li>{t('branchMove.p_supPayments', { count: sc.payments, amount: fmtMoney(Number(sc.payments_amount)) })}</li>}
                {sc.purchase_orders > 0 && <li>{t('branchMove.p_purchaseOrders', { count: sc.purchase_orders })}</li>}
                {stock && sc.stock_rows > 0 && <li>{t('branchMove.p_received', { count: sc.stock_rows })}</li>}
                {sc.supply_orders + sc.payments + sc.purchase_orders === 0 && <li>{t('branchMove.p_nothing')}</li>}
              </ul>
            </div>
            <div className="branch-move__col">
              <strong>{t('branchMove.stays', { branch: fromName })}</strong>
              <ul>
                {ss?.supply_orders > 0 && <li>{t('branchMove.p_supplyOrders', { count: ss.supply_orders, amount: fmtMoney(Number(ss.supply_orders_amount)) })}</li>}
                {ss?.payments > 0 && <li>{t('branchMove.p_supPayments', { count: ss.payments, amount: fmtMoney(Number(ss.payments_amount)) })}</li>}
                {ss?.purchase_orders > 0 && <li>{t('branchMove.p_purchaseOrders', { count: ss.purchase_orders })}</li>}
                {ss?.stock_rows > 0 && <li>{t('branchMove.p_received', { count: ss.stock_rows })}</li>}
                {(!ss || ss.supply_orders + ss.payments + ss.purchase_orders + ss.stock_rows === 0) && <li>{t('branchMove.p_nothingStays')}</li>}
              </ul>
            </div>
          </div>
        )}
        {ec && (
          <div className="branch-move__preview">
            <div className="branch-move__col">
              <strong>{t('branchMove.moves', { branch: toName })}</strong>
              <ul>
                {ec.employee_moves && <li>{t('branchMove.p_employee')}</li>}
                {ec.time_entries > 0 && <li>{t('branchMove.p_shifts', { count: ec.time_entries, hours: hrs(ec.hours), amount: fmtMoney(Number(ec.salary)) })}</li>}
                {ec.salary_rows > 0 && <li>{t('branchMove.p_salaryRows', { count: ec.salary_rows })}</li>}
                {!ec.employee_moves && ec.time_entries === 0 && ec.salary_rows === 0 && <li>{t('branchMove.p_nothing')}</li>}
              </ul>
            </div>
            <div className="branch-move__col">
              <strong>{t('branchMove.stays', { branch: fromName })}</strong>
              <ul>
                {es && es.time_entries > 0 && <li>{t('branchMove.p_shifts', { count: es.time_entries, hours: hrs(es.hours), amount: fmtMoney(Number(es.salary)) })}</li>}
                {es && es.salary_rows > 0 && <li>{t('branchMove.p_salaryRows', { count: es.salary_rows })}</li>}
                {(!es || es.time_entries + es.salary_rows === 0) && <li>{t('branchMove.p_nothingStays')}</li>}
              </ul>
            </div>
          </div>
        )}
        {preview && <p className="helper" style={{ margin: 0 }}>
          {preview.scheduled ? t('branchMove.scheduledNote', { date: fromDate }) + ' ' : ''}
          {isEmp ? t('branchMove.empReversible') : isSup ? t('branchMove.supReversible') : t('branchMove.reversible')}
        </p>}

        <div className="branch-move__actions">
          <button className="primary" disabled={!preview || busy} onClick={confirm}>
            {busy ? t('saving') : preview?.scheduled ? t('branchMove.schedule') : t('branchMove.confirm')}
          </button>
          <button onClick={onClose}>{t('cancel')}</button>
        </div>

        {moves.length > 0 && (
          <div className="branch-move__history">
            <strong>{t('branchMove.history')}</strong>
            <ul>
              {moves.map(m => (
                <li key={m.id}>
                  {t('branchMove.historyLine', {
                    date: m.created_at.slice(0, 10), from: m.from_branch_name ?? '—', to: m.to_branch_name ?? '—',
                    when: m.mode === 'date' ? m.from_date : t(`branchMove.mode_${m.mode}`), by: m.created_by_name ?? '—',
                  })}
                  {' '}<span className="helper">{t(`branchMove.status_${m.status}`)}</span>
                  {m.status === 'scheduled' && <button className="branch-move__cancel" onClick={() => cancelMove(m)}>{t('branchMove.cancelScheduled')}</button>}
                  {m.error && <div className="branch-move__error">{m.error}</div>}
                </li>
              ))}
            </ul>
          </div>
        )}
    </div>
  )
}
