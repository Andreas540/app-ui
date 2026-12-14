// Supply tracking (Supply chain menu; page title "Supply orders"): a list of supply
// orders with every product line shown, ordered vs delivered (received) quantity.
// Built on the supply order search (search-supplier-orders, items=1): same text,
// supplier, date and status filters, no amounts or paid filter. Status symbol and
// badge as on Supplier detail. View only: rows do not open the order.
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { useAppRefresh } from '../lib/appRefresh'
import { formatDate } from '../lib/time'
import { useCurrency } from '../lib/useCurrency'
import { SUPPLIER_STATUS_LOOK, SUPPLIER_STATUS_ORDER, supplierLineStatus, supplierStatusLook, type SupplierOrderStatus } from '../lib/supplierOrderStatus'
import SupplierStatusLegend from '../components/SupplierStatusLegend'

const BASE = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''

type Supplier = { id: string; name: string }

type Line = {
  id: string
  product_name: string | null
  variant: string | null
  variant_2: string | null
  qty: number
  qty_shipped: number
  qty_in_customs: number
  qty_received: number
}

type Order = {
  id: string
  order_no: number | string
  order_date: string | null
  supplier_name: string | null
  derived_status: SupplierOrderStatus
  delivery_date: string | null
  in_customs_date: string | null
  received_date: string | null
  est_delivery_date: string | null
  items: Line[]
}

type Status = 'all' | SupplierOrderStatus
type SortCol = 'date' | 'no' | 'supplier'
/** The sort dropdown on narrow screens: column_direction. */
const SORT_OPTIONS = ['date_desc', 'date_asc', 'no_desc', 'no_asc', 'supplier_asc', 'supplier_desc'] as const

/** Fully received: all of the line's quantity is in. */
const lineReceived = (l: Line) => Number(l.qty_received) >= Number(l.qty)

function lineLabel(l: Line) {
  return [l.product_name, l.variant, l.variant_2].filter(Boolean).join(' · ') || '—'
}

export default function SupplyTracking() {
  const { t } = useTranslation()
  const { fmtNumber } = useCurrency()

  const [orders, setOrders] = useState<Order[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)

  const [q, setQ] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [supplierId, setSupplierId] = useState('')
  const [status, setStatus] = useState<Status>('all')
  const [scanProductId, setScanProductId] = useState('')
  const [excludeReceived, setExcludeReceived] = useState(false)

  const [sortCol, setSortCol] = useState<SortCol>('date')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')


  function buildUrl(o: { status?: Status; supplierId?: string; productId?: string; q?: string; blank?: boolean } = {}) {
    const p = new URLSearchParams({ items: '1' })
    if (!o.blank) {
      const st = o.status ?? status
      if (st !== 'all') p.set('status', st)
      const qq = o.q ?? q
      const pid = o.productId ?? scanProductId
      // A scanned product searches by the product itself, not its name
      if (pid) p.set('product_id', pid)
      else if (qq.trim()) p.set('q', qq.trim())
      if (fromDate) p.set('from_date', fromDate)
      if (toDate)   p.set('to_date', toDate)
      const sid = o.supplierId ?? supplierId
      if (sid) p.set('supplier_id', sid)
    }
    return `${BASE}/api/search-supplier-orders?${p}`
  }

  function load(url: string, quiet = false) {
    if (!quiet) setLoading(true)
    setErr(null)
    return fetch(url, { cache: 'no-store', headers: getAuthHeaders() })
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(d => setOrders(d?.orders ?? []))
      .catch(() => setErr(t('orderSearch.loadFailed')))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load(buildUrl())
    fetch(`${BASE}/api/suppliers`, { cache: 'no-store', headers: getAuthHeaders() })
      .then(r => r.ok ? r.json() : null)
      .then(d => d?.suppliers && setSuppliers(d.suppliers.map((s: any) => ({ id: s.id, name: s.name }))))
      .catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Refresh button / back in view: reload quietly with the current filters
  useAppRefresh(() => load(buildUrl(), true))

  // Barcode scanned into the search field
  useEffect(() => {
    const handler = (e: Event) => {
      const { component, productId, productName, barcode } = (e as CustomEvent).detail
      if (component !== 'supply-tracking') return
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
    setQ(''); setFromDate(''); setToDate(''); setSupplierId(''); setStatus('all'); setScanProductId('')
    setSortCol('date'); setSortDir('desc')
    load(buildUrl({ blank: true }))
  }

  function toggleSort(col: SortCol) {
    if (sortCol === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortCol(col); setSortDir(col === 'date' ? 'desc' : 'asc') }
  }
  function colHeader(col: SortCol, label: string) {
    const active = sortCol === col
    return (
      <th className="supply-track__th supply-track__th--sort supply-track__wide" data-active={active || undefined} onClick={() => toggleSort(col)}>
        {label}{active ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
      </th>
    )
  }

  /** Status badge as on Supplier detail: the stage, with its date when there is one. */
  function badge(o: Order) {
    const ds = o.derived_status
    const text =
      ds === 'received'   ? `${t('suppliers.receivedLabel')}${o.received_date ? ` ${formatDate(o.received_date)}` : ''}` :
      ds === 'in_customs' ? `${t('suppliers.inCustomsLabel')}${o.in_customs_date ? ` ${formatDate(o.in_customs_date)}` : ''}` :
      ds === 'shipped'    ? `${t('shipped')}${o.delivery_date ? `: ${formatDate(o.delivery_date)}` : ''}` :
      ds === 'partial' || ds === 'mixed' ? t(SUPPLIER_STATUS_LOOK[ds].key) :
      null
    if (text) return <span className="supply-badge" style={{ backgroundColor: supplierStatusLook(ds).color }}>{text}</span>
    if (o.est_delivery_date) {
      return <span className="helper supply-badge--plain">{t('suppliers.estDelivery')} {formatDate(o.est_delivery_date)}</span>
    }
    return <span className="helper supply-badge--plain">{t('suppliers.stagePending')}</span>
  }

  // "Exclude received products" hides fully received lines; an order with none left goes too
  const shown = orders
    .map(o => ({ ...o, items: excludeReceived ? o.items.filter(l => !lineReceived(l)) : o.items }))
    .filter(o => !excludeReceived || o.items.length > 0)
    .sort((a, b) => {
      let v = 0
      if (sortCol === 'date')    v = (a.order_date ?? '').localeCompare(b.order_date ?? '')
      else if (sortCol === 'no') v = Number(a.order_no) - Number(b.order_no)
      else                       v = (a.supplier_name ?? '').localeCompare(b.supplier_name ?? '')
      return sortDir === 'asc' ? v : -v
    })

  const noFilters = !q && !fromDate && !toDate && !supplierId && status === 'all' && !scanProductId

  return (
    <div className="card page-normal">
      <h3 style={{ margin: '0 0 14px' }}>{t('supplyTracking.title')}</h3>

      {/* Search fields */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
        <div style={{ gridColumn: '1 / -1', minWidth: 0 }}>
          <input
            type="text"
            placeholder={t('supplierOrderSearch.placeholder')}
            value={q}
            onChange={e => { setQ(e.target.value); setScanProductId('') }}
            onKeyDown={e => { if (e.key === 'Enter') load(buildUrl()) }}
            data-barcode-search="supply-tracking"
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
            {SUPPLIER_STATUS_ORDER.map(s => <option key={s} value={s}>{t(SUPPLIER_STATUS_LOOK[s].key)}</option>)}
          </select>
        </div>
        <div style={{ minWidth: 0 }}>
          <label className="supply-track__label">{t('orderSearch.dateFrom')}</label>
          <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} style={{ width: '100%' }} />
        </div>
        <div style={{ minWidth: 0 }}>
          <label className="supply-track__label">{t('orderSearch.dateTo')}</label>
          <input type="date" value={toDate} onChange={e => setToDate(e.target.value)} style={{ width: '100%' }} />
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
        <button type="button" className="primary" onClick={() => load(buildUrl())}>{t('orderSearch.search')}</button>
        <button type="button" onClick={clear}>{t('orderSearch.clear')}</button>
        {/* Narrow screens have no sortable column headers: sort here instead */}
        <select
          className="supply-track__narrow-only"
          aria-label={t('supplyTracking.sortBy')}
          value={`${sortCol}_${sortDir}`}
          onChange={e => {
            const [c, d] = e.target.value.split('_') as [SortCol, 'asc' | 'desc']
            setSortCol(c); setSortDir(d)
          }}
          style={{ width: 'auto', minWidth: 0, flex: '1 1 0' }}
        >
          {SORT_OPTIONS.map(v => <option key={v} value={v}>{t(`supplyTracking.sort_${v}`)}</option>)}
        </select>
      </div>

      <label className="check-row" style={{ marginBottom: 14 }}>
        <input type="checkbox" checked={excludeReceived} onChange={e => setExcludeReceived(e.target.checked)} />
        <span>{t('supplyTracking.excludeReceived')}</span>
      </label>

      <SupplierStatusLegend />

      {/* Results */}
      {loading && <div style={{ color: 'var(--muted)', fontSize: 14 }}>{t('loading')}</div>}
      {err && <div style={{ color: 'var(--color-error)', fontSize: 14 }}>{err}</div>}
      {!loading && !err && shown.length === 0 && (
        <div style={{ opacity: 0.7, fontSize: 14 }}>{t('orderSearch.noOrders')}</div>
      )}

      {!loading && !err && shown.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="supply-track">
            <thead>
              <tr>
                <th className="supply-track__th" style={{ width: 18 }} aria-label={t('supplierOrderSearch.status')} />
                {colHeader('date', t('orderSearch.colDate'))}
                {colHeader('no', t('orderSearch.colOrderNo'))}
                {colHeader('supplier', t('supplierOrderSearch.colSupplier'))}
                <th className="supply-track__th supply-track__wide">{t('supplierOrderSearch.status')}</th>
                <th className="supply-track__th supply-track__narrow">{t('supplyTracking.order')}</th>
                <th className="supply-track__th supply-track__num">
                  <span className="supply-track__wide">{t('supplyTracking.orderedQty')}</span>
                  <span className="supply-track__narrow">{t('supplyTracking.orderedShort')}</span>
                </th>
                <th className="supply-track__th supply-track__num">
                  <span className="supply-track__wide">{t('supplyTracking.deliveredQty')}</span>
                  <span className="supply-track__narrow">{t('supplyTracking.deliveredShort')}</span>
                </th>
              </tr>
            </thead>
            {shown.map(o => {
              const look = supplierStatusLook(o.derived_status)
              const ordered   = o.items.reduce((s, l) => s + Number(l.qty), 0)
              const delivered = o.items.reduce((s, l) => s + Number(l.qty_received), 0)
              return (
                <tbody key={o.id} className="supply-track__order">
                  <tr className="supply-track__head">
                    <td style={{ color: look.color, textAlign: 'center' }} title={t(look.key)}>{look.icon}</td>
                    <td className="supply-track__wide">{o.order_date ? formatDate(o.order_date) : '—'}</td>
                    <td className="supply-track__wide">{o.order_no}</td>
                    <td className="supply-track__wide">{o.supplier_name ?? '—'}</td>
                    <td className="supply-track__wide">{badge(o)}</td>
                    {/* Narrow screens: the same, stacked in one column */}
                    <td className="supply-track__narrow supply-track__stack">
                      <div>{o.supplier_name ?? '—'}</div>
                      <div className="supply-track__meta">
                        <span>#{o.order_no}{o.order_date ? ` · ${formatDate(o.order_date)}` : ''}</span>
                        {badge(o)}
                      </div>
                    </td>
                    <td className="supply-track__num">{fmtNumber(ordered)}</td>
                    <td className="supply-track__num">{fmtNumber(delivered)}</td>
                  </tr>
                  {o.items.map(l => {
                    // The line's own stage, with the symbols of Supplier detail's lines
                    const ls = supplierLineStatus(l)
                    const ll = supplierStatusLook(ls)
                    return (
                    <tr key={l.id} className="supply-track__line">
                      <td className="supply-track__icon" style={{ color: ll.color }} title={t(ll.key)}>
                        {ls === 'pending' ? <span className="supply-line-dot" /> : ll.icon}
                      </td>
                      <td colSpan={4} className="supply-track__wide">{lineLabel(l)}</td>
                      <td className="supply-track__narrow supply-track__line-label">{lineLabel(l)}</td>
                      <td className="supply-track__num">{fmtNumber(Number(l.qty))}</td>
                      <td className="supply-track__num" data-done={lineReceived(l) || undefined}>{fmtNumber(Number(l.qty_received))}</td>
                    </tr>
                    )
                  })}
                </tbody>
              )
            })}
          </table>
          {noFilters && orders.length === 50 && (
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>{t('orderSearch.showingLast50')}</div>
          )}
        </div>
      )}
    </div>
  )
}
