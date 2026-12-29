import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import SearchCustomerPosCard from './SearchCustomerPosCard'
import { useBranchStripe } from './BranchTag'
import { getAuthHeaders } from '../lib/api'
import { deliveryVisual } from '../lib/delivery'
import { formatDate } from '../lib/time'
import { useCurrency } from '../lib/useCurrency'
import OrderDetailModal from './OrderDetailModal'
import { API_BASE } from '../lib/apiBase'
import { orderRef } from '../lib/orderRef'

const BASE = API_BASE

type OrderRow = {
  /** Numbers it had in other branches before a move (db/112), e.g. ['M115'] */
  previous_refs?: string[] | null
  id: string
  order_no: number
  order_date: string | null
  delivered: boolean
  delivered_quantity: number | string | null
  delivery_status: string | null
  notes: string | null
  customer_id: string | null
  customer_name: string | null
  total: number
  paid_amount: number
  product_list: string
}

interface Props {
  defaultOpen?: boolean
  hideHeader?: boolean
  initialProductId?: string
  initialCustomerId?: string
  /** Preselects the delivery filter, e.g. from the Dashboard Orders card's link. */
  initialDelivery?: DeliveryFilter
  /** Scroll the card into view on mount — used when a link opens it. */
  scrollIntoView?: boolean
  /** The tab shown first: the orders unless asked otherwise (as Supply Orders). */
  initialTab?: 'orders' | 'pos'
}

export type DeliveryFilter = 'all' | 'delivered' | 'not_delivered'

export default function SearchCustomerOrdersCard({ defaultOpen = false, hideHeader = false, initialProductId, initialCustomerId, initialDelivery, scrollIntoView = false, initialTab = 'orders' }: Props) {
  const stripe = useBranchStripe()
  const { t } = useTranslation()
  const { fmtMoney } = useCurrency()

  const [open, setOpen] = useState(defaultOpen || hideHeader || !!initialProductId || !!initialCustomerId || !!initialDelivery)
  // Customer Orders | Purchase Orders (the customers' POs, db/124), as Supply Orders has
  const [tab, setTab] = useState<'orders' | 'pos'>(initialTab)
  const fetchedRef = useRef(false)
  const cardRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (scrollIntoView) cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const filterProductId  = initialProductId  ?? ''
  const filterCustomerId = initialCustomerId ?? ''

  const [orders, setOrders] = useState<OrderRow[]>([])
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  type SortCol = 'date' | 'no' | 'customer' | 'products' | 'total' | 'balance'
  const [sortCol, setSortCol] = useState<SortCol>('date')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')

  // Search state
  const [q, setQ] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [minAmount, setMinAmount] = useState('')
  const [maxAmount, setMaxAmount] = useState('')
  const [paidFilter, setPaidFilter] = useState<'all' | 'paid' | 'unpaid'>('all')
  // Applied by the server, so it covers every order and not just the last 50 loaded.
  const [deliveryFilter, setDeliveryFilter] = useState<DeliveryFilter>(initialDelivery ?? 'all')
  const [scanProductId, setScanProductId] = useState('')

  // Modal state
  const [selectedOrder, setSelectedOrder] = useState<any | null>(null)
  const [modalCustomerName, setModalCustomerName] = useState('')
  const [modalCustomerId, setModalCustomerId] = useState<string | undefined>(undefined)
  const [modalLoadingId, setModalLoadingId] = useState<string | null>(null)

  function buildUrl(scanOverride?: string, deliveryOverride?: DeliveryFilter) {
    const p = new URLSearchParams()
    const delivery = deliveryOverride ?? deliveryFilter
    if (delivery !== 'all') p.set('delivery', delivery)
    if (q)           p.set('q',          q)
    if (fromDate)    p.set('from_date',  fromDate)
    if (toDate)      p.set('to_date',    toDate)
    if (minAmount)   p.set('min_amount', minAmount)
    if (maxAmount)   p.set('max_amount', maxAmount)
    const pid = (scanOverride !== undefined ? scanOverride : scanProductId) || filterProductId
    if (pid)         p.set('product_id', pid)
    if (filterCustomerId) p.set('customer_id', filterCustomerId)
    return `${BASE}/api/search-orders?${p}`
  }

  function fetchOrders(url: string) {
    setLoading(true)
    setErr(null)
    fetch(url, { cache: 'no-store', headers: getAuthHeaders() })
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(d => setOrders(d?.orders ?? []))
      .catch(() => setErr(t('orderSearch.loadFailed')))
      .finally(() => setLoading(false))
  }

  // Load last 50 once on first open
  useEffect(() => {
    if (!open || fetchedRef.current) return
    fetchedRef.current = true
    fetchOrders(buildUrl())
  }, [open])

  function handleSearch() {
    fetchOrders(buildUrl())
  }

  function changeDelivery(f: DeliveryFilter) {
    setDeliveryFilter(f)
    fetchOrders(buildUrl(undefined, f))
  }

  function handleClear() {
    setQ(''); setFromDate(''); setToDate(''); setMinAmount(''); setMaxAmount(''); setPaidFilter('all'); setDeliveryFilter('all')
    setSortCol('date'); setSortDir('desc')
    setScanProductId('')
    const url = new URLSearchParams()
    if (filterCustomerId) url.set('customer_id', filterCustomerId)
    if (filterProductId)  url.set('product_id',  filterProductId)
    fetchOrders(`${BASE}/api/search-orders${url.toString() ? '?' + url : ''}`)
  }

  useEffect(() => {
    const handler = (e: Event) => {
      const { component, productId, productName, barcode } = (e as CustomEvent).detail
      if (component !== 'customer-orders') return
      setScanProductId(productId ?? '')
      setQ(productName ?? barcode)
      setOpen(true)
      const p = new URLSearchParams()
      if (productId)       p.set('product_id',  productId)
      if (filterCustomerId) p.set('customer_id', filterCustomerId)
      fetchOrders(`${BASE}/api/search-orders?${p}`)
    }
    window.addEventListener('barcode-search-scan', handler)
    return () => window.removeEventListener('barcode-search-scan', handler)
  }, [filterCustomerId])

  async function openOrderModal(row: OrderRow) {
    setModalLoadingId(row.id)
    try {
      const res = await fetch(`${BASE}/api/order?id=${row.id}`, { headers: getAuthHeaders() })
      if (!res.ok) throw new Error()
      const data = await res.json()
      setSelectedOrder(data.order ?? data)
      setModalCustomerName(row.customer_name ?? '')
      setModalCustomerId(row.customer_id ?? undefined)
    } catch {
      alert(t('orderSearch.orderLoadFailed'))
    } finally {
      setModalLoadingId(null)
    }
  }

  const balance = (o: OrderRow) => Number(o.total) - Number(o.paid_amount)

  return (
    <div ref={cardRef} className="card page-normal" style={{ marginTop: 12, scrollMarginTop: 12 }}>
      {!hideHeader && (
        <div
          onClick={() => setOpen(v => !v)}
          style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', userSelect: 'none' }}
        >
          <span style={{ fontSize: 'var(--expand-icon-size)', color: 'var(--muted)' }}>{open ? '▼' : '▶'}</span>
          <h3 style={{ margin: 0 }}>{t('orderSearch.title')}</h3>
        </div>
      )}

      {open && (
        <div style={{ marginTop: 14 }}>
          <div className="seg-bar" style={{ marginBottom: 14 }}>
            <button type="button" className={`seg${tab === 'orders' ? ' active' : ''}`} onClick={() => setTab('orders')}>{t('orderSearch.tabOrders')}</button>
            <button type="button" className={`seg${tab === 'pos' ? ' active' : ''}`} onClick={() => setTab('pos')}>{t('tenantCustom.supplierDetailPurchaseOrders')}</button>
          </div>
          {tab === 'pos' ? <SearchCustomerPosCard /> : (<>
          {/* Search fields */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
            <div style={{ gridColumn: '1 / -1' }}>
              <input
                type="text"
                placeholder={t('orderSearch.placeholder')}
                value={q}
                onChange={e => { setQ(e.target.value); setScanProductId('') }}
                data-barcode-search="customer-orders"
                style={{ width: '100%' }}
              />
            </div>
            <div>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'block', marginBottom: 3 }}>{t('orderSearch.dateFrom')}</label>
              <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} style={{ width: '100%' }} />
            </div>
            <div>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'block', marginBottom: 3 }}>{t('orderSearch.dateTo')}</label>
              <input type="date" value={toDate} onChange={e => setToDate(e.target.value)} style={{ width: '100%' }} />
            </div>
            <div>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'block', marginBottom: 3 }}>{t('orderSearch.amountFrom')}</label>
              <input type="number" min="0" placeholder="0" value={minAmount} onChange={e => setMinAmount(e.target.value)} style={{ width: '100%' }} />
            </div>
            <div>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'block', marginBottom: 3 }}>{t('orderSearch.amountTo')}</label>
              <input type="number" min="0" placeholder={t('orderSearch.any')} value={maxAmount} onChange={e => setMaxAmount(e.target.value)} style={{ width: '100%' }} />
            </div>
          </div>

          {/* Paid + delivery filters, then action buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
            <div className="seg-bar">
              {(['all', 'paid', 'unpaid'] as const).map(f => (
                <button
                  key={f}
                  onClick={() => setPaidFilter(f)}
                  className={paidFilter === f ? 'seg active' : 'seg'}
                >
                  {t(`orderSearch.paid_${f}`)}
                </button>
              ))}
            </div>
            <div className="seg-bar">
              {(['all', 'delivered', 'not_delivered'] as const).map(f => (
                <button
                  key={f}
                  onClick={() => changeDelivery(f)}
                  className={deliveryFilter === f ? 'seg active' : 'seg'}
                >
                  {t(`orderSearch.delivery_${f}`)}
                </button>
              ))}
            </div>
            <button className="primary" onClick={handleSearch}>{t('orderSearch.search')}</button>
            <button onClick={handleClear}>{t('orderSearch.clear')}</button>
          </div>

          {/* Results */}
          {loading && <div style={{ color: 'var(--muted)', fontSize: 14 }}>{t('loading')}</div>}
          {err && <div style={{ color: 'var(--color-error)', fontSize: 14 }}>{err}</div>}

          {!loading && !err && orders.length === 0 && (
            <div style={{ opacity: 0.7, fontSize: 14 }}>{t('orderSearch.noOrders')}</div>
          )}

          {!loading && !err && orders.length > 0 && (() => {
            function toggleSort(col: SortCol) {
              if (sortCol === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
              else { setSortCol(col); setSortDir('asc') }
            }
            function colHeader(col: SortCol, label: string, align: 'left' | 'right' = 'left') {
              const active = sortCol === col
              const arrow = active ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''
              return (
                <th
                  style={{ ...th, textAlign: align, cursor: 'pointer', userSelect: 'none', color: active ? 'var(--primary)' : undefined }}
                  onClick={() => toggleSort(col)}
                >
                  {label}{arrow}
                </th>
              )
            }
            const sorted = [...orders].sort((a, b) => {
              let v = 0
              if (sortCol === 'date')     v = (a.order_date ?? '').localeCompare(b.order_date ?? '')
              else if (sortCol === 'no')  v = a.order_no - b.order_no
              else if (sortCol === 'customer') v = (a.customer_name ?? '').localeCompare(b.customer_name ?? '')
              else if (sortCol === 'products') v = a.product_list.localeCompare(b.product_list)
              else if (sortCol === 'total')   v = Number(a.total) - Number(b.total)
              else if (sortCol === 'balance') v = balance(a) - balance(b)
              return sortDir === 'asc' ? v : -v
            })
            const displayed = paidFilter === 'all' ? sorted
              : sorted.filter(o => paidFilter === 'paid' ? balance(o) <= 0.009 : balance(o) > 0.009)
            return (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr>
                      <th style={{ ...th, width: 18 }} aria-label={t('orderSearch.delivery')} />
                      {colHeader('date', t('orderSearch.colDate'))}
                      {colHeader('no', t('orderSearch.colOrderNo'))}
                      {colHeader('customer', t('orderSearch.colCustomer'))}
                      {colHeader('products', t('orderSearch.colProducts'))}
                      {colHeader('total', t('orderSearch.colTotal'), 'right')}
                      {colHeader('balance', t('orderSearch.colBalance'), 'right')}
                    </tr>
                  </thead>
                  <tbody>
                    {displayed.map(o => {
                      const dv = deliveryVisual(o, t)
                      return (
                      <tr
                        key={o.id}
                        onClick={() => openOrderModal(o)}
                        {...stripe((o as any).branch_id, undefined, { cursor: modalLoadingId === o.id ? 'wait' : 'pointer' })}
                      >
                        <td style={{ ...td, color: dv.color, fontSize: 14, textAlign: 'center' }} title={dv.label}>{dv.symbol}</td>
                        <td style={td}>{o.order_date ? formatDate(o.order_date) : '—'}</td>
                        <td style={td}>
                          {orderRef(o)}
                          {o.previous_refs?.length ? (
                            <div className="order-was">{t('branchView.wasRef', { refs: o.previous_refs.join(', ') })}</div>
                          ) : null}
                        </td>
                        <td style={td}>{o.customer_name ?? '—'}</td>
                        <td style={{ ...td, color: 'var(--text-secondary)', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.product_list || '—'}</td>
                        <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(o.total)}</td>
                        <td style={{ ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: balance(o) > 0.009 ? 'var(--color-error)' : 'var(--color-success)' }}>
                          {fmtMoney(balance(o))}
                        </td>
                      </tr>
                      )
                    })}
                  </tbody>
                </table>
                {!q && !fromDate && !toDate && !minAmount && !maxAmount && !filterProductId && !filterCustomerId && deliveryFilter === 'all' && orders.length === 50 && (
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>{t('orderSearch.showingLast50')}</div>
                )}
              </div>
            )
          })()}
          </>)}
        </div>
      )}

      {selectedOrder && (
        <OrderDetailModal
          isOpen
          onClose={() => setSelectedOrder(null)}
          order={selectedOrder}
          customerName={modalCustomerName}
          customerId={modalCustomerId}
        />
      )}
    </div>
  )
}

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
