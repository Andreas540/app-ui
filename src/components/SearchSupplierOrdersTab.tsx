// src/components/SearchSupplierOrdersTab.tsx
//
// The Supply Orders tab of the Search Orders card (SearchOrdersCard): search supply
// orders by text, date, amount, supplier, status and paid. Built like the customer
// order search (SearchCustomerOrdersCard); a row opens the supply order modal.
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useBranchStripe } from './BranchTag'
import { getAuthHeaders } from '../lib/api'
import { formatDate } from '../lib/time'
import { useCurrency } from '../lib/useCurrency'
import { SUPPLIER_STATUS_LOOK, SUPPLIER_STATUS_ORDER, type SupplierOrderStatus } from '../lib/supplierOrderStatus'
import { API_BASE } from '../lib/apiBase'
import { orderRef } from '../lib/orderRef'

const BASE = API_BASE

type Supplier = { id: string; name: string }

type Row = {
  /** Numbers it had in other branches before a move (db/115), e.g. ['SD12'] */
  previous_refs?: string[] | null
  id: string
  order_no: number | string
  order_date: string | null
  delivered: boolean
  in_customs: boolean
  received: boolean
  notes: string | null
  supplier_id: string | null
  supplier_name: string | null
  total: number | string
  paid_amount: number | string
  product_list: string
  /** From the lines' stage quantities, as on Supplier detail (server: utils/supplier-order-status.mjs). */
  derived_status: DerivedStatus
}

type DerivedStatus = SupplierOrderStatus
type Status = 'all' | DerivedStatus
type SortCol = 'date' | 'no' | 'supplier' | 'products' | 'total' | 'balance'

// Same symbols, colours and names as the order list on Supplier detail
const STATUS_LOOK = SUPPLIER_STATUS_LOOK
const STATUS_ORDER = SUPPLIER_STATUS_ORDER

interface Props {
  suppliers: Supplier[]
  /** Opens the supply order modal (owned by the card). */
  onOpenOrder: (orderId: string, supplierName: string) => void
  loadingOrderId: string | null
}

export default function SearchSupplierOrdersTab({ suppliers, onOpenOrder, loadingOrderId }: Props) {
  const stripe = useBranchStripe()
  const { t } = useTranslation()
  const { fmtMoney } = useCurrency()

  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const fetchedRef = useRef(false)

  const [q, setQ] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [minAmount, setMinAmount] = useState('')
  const [maxAmount, setMaxAmount] = useState('')
  const [supplierId, setSupplierId] = useState('')
  // Applied by the server, so they cover every order and not just the last 50.
  const [status, setStatus] = useState<Status>('all')
  const [paidFilter, setPaidFilter] = useState<'all' | 'paid' | 'unpaid'>('all')
  const [scanProductId, setScanProductId] = useState('')

  const [sortCol, setSortCol] = useState<SortCol>('date')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')

  function buildUrl(o: { status?: Status; supplierId?: string; productId?: string; q?: string; blank?: boolean } = {}) {
    const p = new URLSearchParams()
    if (!o.blank) {
      const st = o.status ?? status
      if (st !== 'all') p.set('status', st)
      const qq = o.q ?? q
      const pid = o.productId ?? scanProductId
      // A scanned product searches by the product itself, not its name
      if (pid) p.set('product_id', pid)
      else if (qq.trim()) p.set('q', qq.trim())
      if (fromDate)  p.set('from_date', fromDate)
      if (toDate)    p.set('to_date', toDate)
      if (minAmount) p.set('min_amount', minAmount)
      if (maxAmount) p.set('max_amount', maxAmount)
      const sid = o.supplierId ?? supplierId
      if (sid) p.set('supplier_id', sid)
    }
    return `${BASE}/api/search-supplier-orders${p.toString() ? '?' + p : ''}`
  }

  function load(url: string) {
    setLoading(true)
    setErr(null)
    fetch(url, { cache: 'no-store', headers: getAuthHeaders() })
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(d => setRows(d?.orders ?? []))
      .catch(() => setErr(t('orderSearch.loadFailed')))
      .finally(() => setLoading(false))
  }

  // The latest 50 when the tab first shows
  useEffect(() => {
    if (fetchedRef.current) return
    fetchedRef.current = true
    load(buildUrl())
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Barcode scanned into this tab's search field
  useEffect(() => {
    const handler = (e: Event) => {
      const { component, productId, productName, barcode } = (e as CustomEvent).detail
      if (component !== 'supplier-orders') return
      setScanProductId(productId ?? '')
      setQ(productName ?? barcode)
      load(buildUrl({ productId: productId ?? '', q: productName ?? barcode }))
    }
    window.addEventListener('barcode-search-scan', handler)
    return () => window.removeEventListener('barcode-search-scan', handler)
  }) // re-bound each render so it sees the current filters

  function changeStatus(s: Status) { setStatus(s); load(buildUrl({ status: s })) }
  function changeSupplier(id: string) { setSupplierId(id); load(buildUrl({ supplierId: id })) }

  function clear() {
    setQ(''); setFromDate(''); setToDate(''); setMinAmount(''); setMaxAmount('')
    setSupplierId(''); setStatus('all'); setPaidFilter('all'); setScanProductId('')
    setSortCol('date'); setSortDir('desc')
    load(buildUrl({ blank: true }))
  }

  const balance = (r: Row) => Number(r.total) - Number(r.paid_amount)

  function toggleSort(col: SortCol) {
    if (sortCol === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortCol(col); setSortDir(col === 'date' || col === 'total' || col === 'balance' ? 'desc' : 'asc') }
  }
  function colHeader(col: SortCol, label: string, align: 'left' | 'right' = 'left') {
    const active = sortCol === col
    return (
      <th
        style={{ ...th, textAlign: align, cursor: 'pointer', userSelect: 'none', color: active ? 'var(--primary)' : undefined }}
        onClick={() => toggleSort(col)}
      >
        {label}{active ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
      </th>
    )
  }

  const sorted = [...rows].sort((a, b) => {
    let v = 0
    if (sortCol === 'date')          v = (a.order_date ?? '').localeCompare(b.order_date ?? '')
    else if (sortCol === 'no')       v = Number(a.order_no) - Number(b.order_no)
    else if (sortCol === 'supplier') v = (a.supplier_name ?? '').localeCompare(b.supplier_name ?? '')
    else if (sortCol === 'products') v = a.product_list.localeCompare(b.product_list)
    else if (sortCol === 'total')    v = Number(a.total) - Number(b.total)
    else                             v = balance(a) - balance(b)
    return sortDir === 'asc' ? v : -v
  })
  const displayed = paidFilter === 'all' ? sorted
    : sorted.filter(r => paidFilter === 'paid' ? balance(r) <= 0.009 : balance(r) > 0.009)

  const noFilters = !q && !fromDate && !toDate && !minAmount && !maxAmount && !supplierId && status === 'all' && !scanProductId

  return (
    <div>
      {/* Search fields */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
        <div style={{ gridColumn: '1 / -1', minWidth: 0 }}>
          <input
            type="text"
            placeholder={t('supplierOrderSearch.placeholder')}
            value={q}
            onChange={e => { setQ(e.target.value); setScanProductId('') }}
            onKeyDown={e => { if (e.key === 'Enter') load(buildUrl()) }}
            data-barcode-search="supplier-orders"
            style={{ width: '100%' }}
          />
        </div>
        <div style={{ minWidth: 0 }}>
          <select value={supplierId} onChange={e => changeSupplier(e.target.value)} style={{ width: '100%' }}>
            <option value="">{t('supplierOrderSearch.allSuppliers')}</option>
            {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div style={{ minWidth: 0 }}>
          <select
            aria-label={t('supplierOrderSearch.status')}
            value={status}
            onChange={e => changeStatus(e.target.value as Status)}
            style={{ width: '100%' }}
          >
            <option value="all">{t('supplierOrderSearch.allStatuses')}</option>
            {STATUS_ORDER.map(s => <option key={s} value={s}>{t(STATUS_LOOK[s].key)}</option>)}
          </select>
        </div>
        <div style={{ minWidth: 0 }}>
          <label style={label}>{t('orderSearch.dateFrom')}</label>
          <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} style={{ width: '100%' }} />
        </div>
        <div style={{ minWidth: 0 }}>
          <label style={label}>{t('orderSearch.dateTo')}</label>
          <input type="date" value={toDate} onChange={e => setToDate(e.target.value)} style={{ width: '100%' }} />
        </div>
        <div style={{ minWidth: 0 }}>
          <label style={label}>{t('orderSearch.amountFrom')}</label>
          <input type="number" min="0" placeholder="0" value={minAmount} onChange={e => setMinAmount(e.target.value)} style={{ width: '100%' }} />
        </div>
        <div style={{ minWidth: 0 }}>
          <label style={label}>{t('orderSearch.amountTo')}</label>
          <input type="number" min="0" placeholder={t('orderSearch.any')} value={maxAmount} onChange={e => setMaxAmount(e.target.value)} style={{ width: '100%' }} />
        </div>
      </div>

      {/* Paid filter, then actions */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
        <div className="seg-bar">
          {(['all', 'paid', 'unpaid'] as const).map(f => (
            <button
              key={f}
              type="button"
              onClick={() => setPaidFilter(f)}
              className={paidFilter === f ? 'seg active' : 'seg'}
            >
              {t(`orderSearch.paid_${f}`)}
            </button>
          ))}
        </div>
        <button type="button" className="primary" onClick={() => load(buildUrl())}>{t('orderSearch.search')}</button>
        <button type="button" onClick={clear}>{t('orderSearch.clear')}</button>
      </div>

      {/* Results */}
      {loading && <div style={{ color: 'var(--muted)', fontSize: 14 }}>{t('loading')}</div>}
      {err && <div style={{ color: 'var(--color-error)', fontSize: 14 }}>{err}</div>}

      {!loading && !err && displayed.length === 0 && (
        <div style={{ opacity: 0.7, fontSize: 14 }}>{t('orderSearch.noOrders')}</div>
      )}

      {!loading && !err && displayed.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr>
                <th style={{ ...th, width: 18 }} aria-label={t('supplierOrderSearch.status')} />
                {colHeader('date', t('orderSearch.colDate'))}
                {colHeader('no', t('orderSearch.colOrderNo'))}
                {colHeader('supplier', t('supplierOrderSearch.colSupplier'))}
                {colHeader('products', t('orderSearch.colProducts'))}
                {colHeader('total', t('orderSearch.colTotal'), 'right')}
                {colHeader('balance', t('orderSearch.colBalance'), 'right')}
              </tr>
            </thead>
            <tbody>
              {displayed.map(r => {
                const look = STATUS_LOOK[r.derived_status] ?? STATUS_LOOK.pending
                return (
                  <tr
                    key={r.id}
                    onClick={() => onOpenOrder(r.id, r.supplier_name ?? '')}
                    {...stripe((r as any).branch_id, undefined, { cursor: loadingOrderId === r.id ? 'wait' : 'pointer' })}
                  >
                    <td style={{ ...td, color: look.color, fontSize: 14, textAlign: 'center' }} title={t(look.key)}>{look.icon}</td>
                    <td style={td}>{r.order_date ? formatDate(r.order_date) : '—'}</td>
                    <td style={td}>
                      {orderRef(r)}
                      {r.previous_refs?.length ? <div className="order-was">{t('branchView.wasRef', { refs: r.previous_refs.join(', ') })}</div> : null}
                    </td>
                    <td style={td}>{r.supplier_name ?? '—'}</td>
                    <td style={{ ...td, color: 'var(--text-secondary)', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.product_list || '—'}</td>
                    <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(Number(r.total))}</td>
                    <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: balance(r) > 0.009 ? 'var(--color-error)' : 'var(--color-success)' }}>
                      {fmtMoney(balance(r))}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {noFilters && rows.length === 50 && (
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>{t('orderSearch.showingLast50')}</div>
          )}
        </div>
      )}
    </div>
  )
}

const label: React.CSSProperties = { fontSize: 12, color: 'var(--text-secondary)', display: 'block', marginBottom: 3 }

const th: React.CSSProperties = {
  fontSize: 12,
  color: 'var(--text-secondary)',
  fontWeight: 600,
  padding: '4px 8px 4px 0',
  borderBottom: '1px solid var(--border)',
  textAlign: 'left',
  whiteSpace: 'nowrap',
}

const td: React.CSSProperties = {
  padding: '6px 8px 6px 0',
  borderBottom: '1px solid var(--border)',
  verticalAlign: 'middle',
}
