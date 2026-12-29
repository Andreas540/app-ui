// src/components/CustomerTimeReportModal.tsx
// Customer page > Time report: the work logged for this customer on the Work log tab
// of the external employee page (db/125) — who did what, when, how long, billable
// or not, at what rate. A record of work done; not time entries or salary.
//
// Bill hours (db/128): billable tasks not yet billed become an order of a service
// product (hours x rate), one order per project, which Create invoice then invoices.
// The tasks are marked billed with it and no longer change on the employee page;
// deleting the order makes them billable again. "Show tasks on the invoice": one line
// per task with its date and description, else one line per rate (descriptions stay
// internal, here).

import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import Modal from './Modal'
import { DateInput } from './DateInput'
import { fetchBootstrap, getAuthHeaders, type Product } from '../lib/api'
import { API_BASE } from '../lib/apiBase'
import { useCurrency } from '../lib/useCurrency'
import { formatDate, todayYMD } from '../lib/time'
import { useLocale } from '../contexts/LocaleContext'
import { useCustomerPos, type CustomerPo } from './CustomerPoField'

type Entry = {
  id: string; work_date: string; employee_name: string | null; description: string | null
  project_id: string | null; project_name: string | null; project_code: string | null
  minutes: number; running: boolean; billable: boolean; rate: number | null
  order_id: string | null; order_ref: string | null
}
type Period = 'month' | 'lastMonth' | 'year' | 'all' | 'custom'

const fmtHours = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`
/** Hours as an order quantity (2 decimals, as order lines hold) */
const qtyOf = (min: number) => Math.round((min / 60) * 100) / 100
/** Ready to bill: billable, not billed, clock stopped, some time and a rate */
const billableNow = (e: Entry) => e.billable && !e.order_id && !e.running && e.minutes > 0 && (e.rate ?? 0) > 0

export default function CustomerTimeReportModal({ isOpen, onClose, customerId, customerName, customerBranchId, onBilled }: {
  isOpen: boolean; onClose: () => void; customerId: string; customerName: string
  /** The customer's branch: the new order's */
  customerBranchId?: string | null
  /** An order was created from tasks (the customer page shows it at once) */
  onBilled?: () => void
}) {
  const { t } = useTranslation()
  const { fmtMoney } = useCurrency()
  const { timezone } = useLocale()
  const today = todayYMD(timezone)
  const [period, setPeriod] = useState<Period>('month')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [billing, setBilling] = useState(false)
  const [created, setCreated] = useState<string[]>([])

  // The period's first and last day, in the account's time zone (today's date).
  const range = useMemo((): { from: string | null; to: string | null } => {
    const [y, m] = today.split('-').map(Number)
    const first = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, '0')}-01`
    const last = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10)
    if (period === 'month') return { from: first(y, m), to: last(y, m) }
    if (period === 'lastMonth') { const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1; return { from: first(py, pm), to: last(py, pm) } }
    if (period === 'year') return { from: `${y}-01-01`, to: `${y}-12-31` }
    if (period === 'custom') return { from: from || null, to: to || null }
    return { from: null, to: null }
  }, [period, from, to, today])

  useEffect(() => {
    if (!isOpen) return
    let alive = true
    setFailed(false)
    const p = new URLSearchParams({ customer_id: customerId })
    if (range.from) p.set('from', range.from)
    if (range.to) p.set('to', range.to)
    fetch(`${API_BASE}/api/work-logs?${p}`, { headers: getAuthHeaders(), cache: 'no-store' })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(d => { if (alive) setEntries(d.entries ?? []) })
      .catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [isOpen, customerId, range.from, range.to, reload])

  const total = (entries ?? []).reduce((s, e) => s + e.minutes, 0)
  const billable = (entries ?? []).filter(e => e.billable)
  const billableMin = billable.reduce((s, e) => s + e.minutes, 0)
  const billableAmount = billable.reduce((s, e) => s + (e.rate != null ? (e.minutes / 60) * e.rate : 0), 0)
  const toBill = (entries ?? []).filter(billableNow)

  const periods: Period[] = ['month', 'lastMonth', 'year', 'all', 'custom']
  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`${t('timeReport.title')} — ${customerName}`}>
      <div className="seg-bar" style={{ flexWrap: 'wrap', marginBottom: 12 }}>
        {periods.map(p => (
          <button key={p} type="button" className={`seg${period === p ? ' active' : ''}`} onClick={() => setPeriod(p)}>
            {t(`timeReport.period_${p}`)}
          </button>
        ))}
      </div>
      {period === 'custom' && (
        <div className="row row-2col-mobile" style={{ marginBottom: 12 }}>
          <div><label>{t('timeReport.from')}</label><DateInput value={from} onChange={setFrom} /></div>
          <div><label>{t('timeReport.to')}</label><DateInput value={to} onChange={setTo} /></div>
        </div>
      )}

      {created.length > 0 && (
        <div className="time-report__created">
          {t('timeReport.billCreated', { orders: created.join(', ') })}{' '}
          <Link to={`/invoices/create?customer_id=${customerId}`} onClick={onClose}>{t('timeReport.toInvoice')}</Link>
        </div>
      )}

      {failed ? <p style={{ color: 'var(--color-error)' }}>{t('timeReport.loadFailed')}</p>
        : entries === null ? <p className="helper">{t('loading')}</p>
        : entries.length === 0 ? <p className="helper">{t('timeReport.none')}</p>
        : (<>
          <div className="time-report__totals">
            <span>{t('timeReport.total')}: <b>{fmtHours(total)}</b></span>
            <span>{t('timeReport.billable')}: <b>{fmtHours(billableMin)}</b>{billableAmount > 0 && <> · <b>{fmtMoney(billableAmount)}</b></>}</span>
          </div>

          {toBill.length > 0 && !billing && (
            <button type="button" className="primary" style={{ marginBottom: 12 }} onClick={() => setBilling(true)}>
              {t('timeReport.billHours')}
            </button>
          )}
          {billing && toBill.length > 0 && (
            <BillPanel
              tasks={toBill}
              customerId={customerId}
              customerBranchId={customerBranchId ?? null}
              today={today}
              onCancel={() => setBilling(false)}
              onCreated={ref => { setCreated(c => [...c, ref]); setReload(n => n + 1); onBilled?.() }}
              onStale={() => setReload(n => n + 1)}
            />
          )}

          <div style={{ overflowX: 'auto' }}>
            <table className="time-report__table">
              <thead>
                <tr>
                  <th>{t('timeReport.date')}</th>
                  <th>{t('timeReport.employee')}</th>
                  <th>{t('timeReport.description')}</th>
                  <th className="num">{t('timeReport.hours')}</th>
                  <th className="num">{t('timeReport.rate')}</th>
                  <th className="num">{t('timeReport.amount')}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map(e => (
                  <tr key={e.id} className={e.billable ? '' : 'time-report__nonbillable'}>
                    <td>{formatDate(e.work_date)}</td>
                    <td>{e.employee_name ?? '—'}</td>
                    <td>
                      {e.project_name && <span className="time-report__project">{e.project_code ? `${e.project_code} · ` : ''}{e.project_name}</span>}
                      {e.description || '—'}
                      {!e.billable && <span className="helper"> · {t('timeReport.notBillable')}</span>}
                      {e.running && <span className="helper"> · {t('timeReport.running')}</span>}
                      {e.order_id && <span className="helper"> · {t('timeReport.billedOn', { order: e.order_ref ?? '' })}</span>}
                    </td>
                    <td className="num">{fmtHours(e.minutes)}</td>
                    <td className="num">{e.rate != null ? fmtMoney(e.rate) : '—'}</td>
                    <td className="num">{e.billable && e.rate != null ? fmtMoney((e.minutes / 60) * e.rate) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {billable.some(e => !e.order_id && !billableNow(e)) && (
            <p className="helper" style={{ marginTop: 8 }}>{t('timeReport.cannotBill')}</p>
          )}
        </>)}
    </Modal>
  )
}

/** The tasks to bill, one group per project (a PO for a project only takes its orders). */
function BillPanel({ tasks, customerId, customerBranchId, today, onCancel, onCreated, onStale }: {
  tasks: Entry[]; customerId: string; customerBranchId: string | null; today: string
  onCancel: () => void; onCreated: (orderRef: string) => void; onStale: () => void
}) {
  const { t } = useTranslation()
  const [services, setServices] = useState<Product[] | null>(null)
  const pos = useCustomerPos(customerId)
  useEffect(() => {
    fetchBootstrap().then(({ products }) => setServices(products.filter(p => p.category === 'service')))
      .catch(() => setServices([]))
  }, [])

  const groups = useMemo(() => {
    const m = new Map<string, Entry[]>()
    for (const e of tasks) { const k = e.project_id ?? ''; m.set(k, [...(m.get(k) ?? []), e]) }
    return [...m.entries()]
  }, [tasks])

  // Open POs a group's order can go against: without a project, or for that project
  const posFor = (projectId: string) => pos.filter(p => (!p.project_id || p.project_id === projectId)
    && (p.remaining_amount == null || p.remaining_amount > 0) && (!p.exp_date || p.exp_date >= today))

  if (services === null) return <p className="helper">{t('loading')}</p>
  return (
    <div className="time-report__bill">
      {services.length === 0 ? <p className="helper">{t('timeReport.noService')} <Link to="/products/new?type=service">{t('timeReport.newService')}</Link></p>
        : groups.map(([projectId, list]) => (
          // Keyed by the tasks too, so a group starts fresh after an order is made
          <BillGroup key={`${projectId}:${list.map(e => e.id).join(',')}`} tasks={list} projectId={projectId || null}
            services={services} pos={posFor(projectId)}
            customerId={customerId} customerBranchId={customerBranchId} today={today} onCreated={onCreated} onStale={onStale} />
        ))}
      <button type="button" onClick={onCancel}>{t('cancel')}</button>
    </div>
  )
}

function BillGroup({ tasks, projectId, services, pos, customerId, customerBranchId, today, onCreated, onStale }: {
  tasks: Entry[]; projectId: string | null; services: Product[]; pos: CustomerPo[]
  customerId: string; customerBranchId: string | null; today: string
  onCreated: (orderRef: string) => void
  /** The tasks changed meanwhile: load them again */
  onStale: () => void
}) {
  const { t } = useTranslation()
  const { fmtMoney } = useCurrency()
  const [picked, setPicked] = useState<Set<string>>(() => new Set(tasks.map(e => e.id)))
  const [serviceId, setServiceId] = useState(services.length === 1 ? services[0].id : '')
  const [poId, setPoId] = useState('')
  const [showTasks, setShowTasks] = useState(true)
  const [saving, setSaving] = useState(false)
  const chosen = tasks.filter(e => picked.has(e.id))
  const amount = chosen.reduce((s, e) => s + qtyOf(e.minutes) * (e.rate ?? 0), 0)
  const head = tasks[0]

  async function create() {
    if (!serviceId) { alert(t('timeReport.chooseService')); return }
    if (chosen.length === 0) return
    // One line per task (date and description), or one per rate with no text
    const items = showTasks
      ? chosen.map(e => ({
          product_id: serviceId, qty: qtyOf(e.minutes), unit_price: e.rate,
          line_text: [formatDate(e.work_date), e.description].filter(Boolean).join(' — '),
          purchase_order_id: poId || null,
        }))
      : [...chosen.reduce((m, e) => m.set(e.rate!, (m.get(e.rate!) ?? 0) + e.minutes), new Map<number, number>())]
          .map(([rate, min]) => ({ product_id: serviceId, qty: qtyOf(min), unit_price: rate, purchase_order_id: poId || null }))
    setSaving(true)
    try {
      const res = await fetch(`${API_BASE}/api/orders`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({
          branch_id: customerBranchId ?? undefined,
          customer_id: customerId,
          date: today,
          // The work is done: delivered on the last task's day
          delivered: true,
          delivered_at: chosen.map(e => e.work_date).sort().at(-1),
          discount: 0,
          project_id: projectId ?? undefined,
          items,
          work_log_ids: chosen.map(e => e.id),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 409 && data.error === 'WORK_LOG_NOT_BILLABLE') { onStale(); throw new Error(t('timeReport.notBillableNow')) }
      if (!res.ok) throw new Error(data.error || String(res.status))
      onCreated(data.order_ref ?? String(data.order_no ?? ''))
    } catch (e: any) {
      alert(e?.message || t('timeReport.billFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="time-report__group">
      <div className="time-report__project">
        {projectId ? `${head.project_code ? `${head.project_code} · ` : ''}${head.project_name}` : t('projects.none')}
      </div>
      {tasks.map(e => (
        <label key={e.id} className="time-report__task">
          <input type="checkbox" checked={picked.has(e.id)}
            onChange={() => setPicked(s => { const n = new Set(s); n.has(e.id) ? n.delete(e.id) : n.add(e.id); return n })} />
          <span className="time-report__task-text">{formatDate(e.work_date)} · {e.description || '—'}</span>
          <span className="num">{fmtHours(e.minutes)} × {fmtMoney(e.rate ?? 0)}</span>
        </label>
      ))}
      <div className="row row-2col-mobile" style={{ marginTop: 8 }}>
        <div>
          <label>{t('timeReport.service')}</label>
          <select value={serviceId} onChange={e => setServiceId(e.target.value)}>
            <option value="">{t('timeReport.chooseService')}</option>
            {services.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        {pos.length > 0 && (
          <div>
            <label>{t('purchaseOrders.lineLabel')}</label>
            <select value={poId} onChange={e => setPoId(e.target.value)}>
              <option value="">{t('purchaseOrders.none')}</option>
              {pos.map(p => <option key={p.id} value={p.id}>{p.po_number}</option>)}
            </select>
          </div>
        )}
      </div>
      <label className="time-report__task" style={{ marginTop: 8 }}>
        <input type="checkbox" checked={showTasks} onChange={e => setShowTasks(e.target.checked)} />
        <span>{t('timeReport.showTasks')}</span>
      </label>
      <div className="time-report__group-foot">
        <b>{fmtMoney(amount)}</b>
        <button type="button" className="primary" disabled={saving || chosen.length === 0} onClick={create}>
          {saving ? t('saving') : t('timeReport.createOrder')}
        </button>
      </div>
    </div>
  )
}
