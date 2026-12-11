import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { deliveryVisual } from '../lib/delivery'
import { useTranslation } from 'react-i18next'
import { listCustomersWithOwed, type CustomerWithOwed, type Product, getAuthHeaders } from '../lib/api'
import { getTenantConfig } from '../lib/tenantConfig'
import { useAuth } from '../contexts/AuthContext'
import { AVAILABLE_FEATURES, type ModuleId } from '../lib/features'
import { ALL_DASHBOARD_CARDS, ALL_DASHBOARD_CARD_IDS } from '../lib/dashboardCards'
import { useLocale } from '../contexts/LocaleContext'
import { todayYMD, formatDate, formatMonthYear } from '../lib/time'
import OrderDetailModal from '../components/OrderDetailModal'
import { useRefreshTick } from '../lib/appRefresh'
import { useCurrency } from '../lib/useCurrency'
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  LabelList,
} from 'recharts'

// --- Chart label helpers ---


// Fixed-but-responsive height: shorter on phones, taller on desktop
const CHART_HEIGHT_CSS = 260



type RpsPoint = {
  month: string            // "YYYY-MM"
  revenue: number          // from revenue_amount in the view
  gross_profit: number     // NEW: from gross_profit in the view
  grossPct: number         // NEW: gross_profit / revenue
  operating_profit: number
  operatingPct: number     // operating_profit / revenue
  surplus: number
  surplusPct: number       // surplus / revenue
}

// --- RPS monthly fetch (for Gross Profic, Operating profit & Surplus slides) ---
async function fetchRpsMonthly(months = 3, basis?: 'payment'): Promise<RpsPoint[]> {
  const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
  const basisParam = basis === 'payment' ? '&basis=payment' : ''
  const res = await fetch(`${base}/api/rps/monthly?months=${months}${basisParam}`, {
  cache: 'no-store',
  headers: getAuthHeaders(),
})

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Failed to load RPS monthly (status ${res.status}) ${text?.slice(0,140)}`)
  }

  const { rows } = await res.json()
  const safe = Array.isArray(rows) ? rows : []

  return safe.map((r: any) => {
    const revenue = Number(r.revenue ?? 0)
    const gross_profit = Number(r.gross_profit ?? 0)
    const operating_profit = Number(r.operating_profit ?? 0)
    const surplus = Number(r.surplus ?? 0)
    const grossPct = revenue > 0 ? gross_profit / revenue : 0
    const operatingPct = revenue > 0 ? operating_profit / revenue : 0
    const surplusPct = revenue > 0 ? surplus / revenue : 0

    return {
      month: String(r.month ?? ''),
      revenue,
      gross_profit,
      grossPct,
      operating_profit,
      operatingPct,
      surplus,
      surplusPct
    }
  })
}

// --- Reusable chart slide (FIXED: no duplicate title) ---
type SlideSpec = {
  title: string
  data: any[]
  bar1Key: string      // revenue key
  bar2Key: string      // second bar (profit / op / surplus)
  lineKey: string      // percent key
  computePct?: (row: any) => number
}

type ChartSlideProps = Omit<SlideSpec, 'title'> & { showPct: boolean }

function ChartSlide({
  data,
  bar1Key,
  bar2Key,
  lineKey,
  computePct,
  showPct,
}: ChartSlideProps) {
  const { fmtCompact, fmtPct } = useCurrency()
  const enriched = useMemo(() => {
    if (!computePct) return data
    return (data || []).map((r: any) => ({
      ...r,
      [lineKey]: computePct(r)
    }))
  }, [data, computePct, lineKey])

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* pointerEvents: 'none' = no hover/click/focus interactions */}
      <div style={{ flex: 1, minHeight: 180, outline: 'none', pointerEvents: 'none' }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={enriched} margin={{ top: 12, right: 0, bottom: 6, left: 0 }}>
            {/* No grid/legend/tooltip */}
            <XAxis
              dataKey="month"
              tick={{ fontSize: 11 }}
              axisLine={{ stroke: 'var(--border)', strokeWidth: 1 }}
              tickLine={false}
              tickFormatter={(m) => {
                const [y, mm] = (m || '').split('-').map(Number)
                if (!y || !mm) return String(m || '')
                const d = new Date(y, mm - 1, 1)
                return formatMonthYear(d)
              }}
            />
            {/* Left axis = $, hidden ticks; add 10% headroom */}
            <YAxis
              yAxisId="left"
              tick={false}
              axisLine={false}
              width={0}
              domain={[0, (dataMax: number) => Math.ceil((dataMax || 0) * 1.35)]}
            />
            <YAxis
              yAxisId="right"
              orientation="right"
              tick={false}
              axisLine={false}
              width={0}
              domain={[0, 0.55]}
            />

            <Bar yAxisId="left" dataKey={bar1Key} fill="#f59e0b" isAnimationActive={false} barSize={33}>
              {!showPct && <LabelList dataKey={bar1Key} position="top" offset={8} formatter={(v: any) => fmtCompact(Number(v))} fill="#fff" style={{ fontSize: 11, fontWeight: 700 }} />}
            </Bar>
            <Bar yAxisId="left" dataKey={bar2Key} fill="#60a5fa" isAnimationActive={false} barSize={33}>
              {!showPct && <LabelList dataKey={bar2Key} position="top" offset={8} formatter={(v: any) => fmtCompact(Number(v))} fill="#fff" style={{ fontSize: 11, fontWeight: 700 }} />}
            </Bar>
            <Line yAxisId="right" type="monotone" dataKey={lineKey} stroke="#374151" strokeWidth={2} dot={false} activeDot={false} isAnimationActive={false}>
              {showPct && <LabelList dataKey={lineKey} position="bottom" offset={8} formatter={(v: any) => fmtPct(Number(v) * 100)} fill="#fff" style={{ fontSize: 11, fontWeight: 700 }} />}
            </Line>
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

// ── Dashboard card registry ────────────────────────────────────────────────────

const ALL_CARDS    = ALL_DASHBOARD_CARDS
const ALL_CARD_IDS = ALL_DASHBOARD_CARD_IDS

const LS_DASH_ORDER   = 'dashboard_order'
const LS_DASH_HIDDEN  = 'dashboard_hidden_v2' // hidden-list: only cards the user explicitly deselected
const LS_DASH_COLS    = 'dashboard_cols'
const LS_DASH_HEIGHTS = 'dashboard_heights'   // { cardId: 2 | 3 }; absent = normal height

// Layout is saved in this browser per user and tenant, so people sharing a browser
// each keep their own. The flat keys used before are copied over once, to whoever
// opens the Dashboard first, and then removed.
function dashKey(base: string): string {
  let userId = '', tenantId = ''
  try {
    const u = JSON.parse(localStorage.getItem('userData') || '{}')
    userId = u.id || ''
    tenantId = localStorage.getItem('activeTenantId') || u.tenantId || ''
  } catch { /* unscoped below */ }
  const key = `${base}:${userId}:${tenantId}`
  const legacy = localStorage.getItem(base)
  if (userId && legacy !== null) {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, legacy)
    localStorage.removeItem(base)
  }
  return key
}

export type CardHeight = 1 | 2 | 3

function loadDashHeights(): Record<string, CardHeight> {
  try {
    const raw = JSON.parse(localStorage.getItem(dashKey(LS_DASH_HEIGHTS)) || '{}')
    const out: Record<string, CardHeight> = {}
    for (const [id, h] of Object.entries(raw)) if (h === 2 || h === 3) out[id] = h
    return out
  } catch { return {} }
}

function loadDashOrder(): string[] {
  try {
    const s = localStorage.getItem(dashKey(LS_DASH_ORDER))
    if (s) {
      const saved: string[] = JSON.parse(s)
      const valid = saved.filter(id => ALL_CARDS.some(c => c.id === id))
      ALL_CARDS.forEach(c => { if (!valid.includes(c.id)) valid.push(c.id) })
      return valid
    }
  } catch {}
  return [...ALL_CARD_IDS]
}

// Returns the set of cards the user has NOT explicitly deselected.
// New cards added to ALL_CARDS are automatically visible until hidden.
function loadDashVisible(): string[] {
  try {
    const h = localStorage.getItem(dashKey(LS_DASH_HIDDEN))
    if (h) {
      const hidden: string[] = JSON.parse(h)
      return ALL_CARD_IDS.filter(id => !hidden.includes(id))
    }
  } catch {}
  return [...ALL_CARD_IDS]
}

export default function Dashboard() {
  const { t } = useTranslation()
  const { t: tr } = useTranslation('reports')
  const { fmtMoney, fmtIntMoney, fmtNumber } = useCurrency()
  const { user, hasFeature } = useAuth()
  const hasBkFeature = hasFeature('booking-dashboard')
  const { timezone, locale } = useLocale()
  const config = getTenantConfig(user?.tenantId)
  const showOwedToSuppliers  = config.ui.showOwedToSuppliers
  const showInfoIconsPages   = config.ui.showInfoIconsPages
  const rpsBasis = config.ui.revenueByPaymentDate ? 'payment' as const : undefined
  const [netBalanceInfoOpen, setNetBalanceInfoOpen] = useState(false)
  const [chartInfoOpen,     setChartInfoOpen]     = useState(false)
  const [pcInfoOpen,        setPcInfoOpen]        = useState(false)

  const [customers, setCustomers] = useState<CustomerWithOwed[]>([])
  const [owedToSuppliers, setOwedToSuppliers] = useState(0)
  const [partnerTotals, setPartnerTotals] = useState({ owed: 0, paid: 0, net: 0 })
  const [recentOrders, setRecentOrders] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [ordersLoading, setOrdersLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [ordersErr, setOrdersErr] = useState<string | null>(null)
  const [selectedOrder, setSelectedOrder] = useState(null)
  const [showOrderModal, setShowOrderModal] = useState(false)
  const [orderFilter, setOrderFilter] = useState<'Most recent' | 'Not delivered'>('Most recent')

  // JJ Boston's net (to exclude from partner totals)
  const [jjNet, setJjNet] = useState<number | null>(null)

  // Slide index for manual carousel
  const [slide, setSlide] = useState<0 | 1 | 2>(0)
  const touchStartX = useRef<number | null>(null)

  // RPS data for slides #2 and #3
  const [rpsMonthly, setRpsMonthly] = useState<RpsPoint[]>([])
  const [rpsLoading, setRpsLoading] = useState(true)
  const [rpsErr, setRpsErr] = useState<string | null>(null)

  const [showPct, setShowPct] = useState(false)

  // Price Checker card state
  const [pcProducts,    setPcProducts]    = useState<Product[]>([])
  const [pcCustomerId,  setPcCustomerId]  = useState('all')
  const [pcProductId,   setPcProductId]   = useState('')
  const [pcData,        setPcData]        = useState<{ price_last_time: number | null; last_sale_customer: string | null; last_sale_customer_id: string | null; average_price: number | null; order_count: number; customer_price: number | null } | null>(null)
  const [pcLoading,     setPcLoading]     = useState(false)

  // Booking card state
  type BkRow = { id: string; start_at: string; customer_name: string | null; service_name: string | null }
  const [bkSelectedDate, setBkSelectedDate] = useState('')
  const [bkDateList,     setBkDateList]     = useState<BkRow[]>([])
  const [bkDateLoading,  setBkDateLoading]  = useState(false)

  // Dashboard card customisation
  // availableCards = cards whose module the tenant has access to
  function hasModule(moduleId: ModuleId): boolean {
    return Object.values(AVAILABLE_FEATURES)
      .filter(f => f.module === moduleId)
      .some(f => hasFeature(f.id as any))
  }
  const availableCards   = ALL_CARDS.filter(c => !c.module || hasModule(c.module))
  const availableCardIds: string[] = availableCards.map(c => c.id)

  const [dashOrder,    setDashOrder]    = useState<string[]>(loadDashOrder)
  const [dashVisible,  setDashVisible]  = useState<string[]>(loadDashVisible)
  const [dashDropOpen, setDashDropOpen] = useState(false)
  const [dashCols,     setDashCols]     = useState<2|3>(() => localStorage.getItem(dashKey(LS_DASH_COLS)) === '2' ? 2 : 3)
  const [dashHeights,  setDashHeights]  = useState<Record<string, CardHeight>>(loadDashHeights)
  const dashBtnRef = useRef<HTMLButtonElement>(null)

  function saveDashCols(n: 2|3) { setDashCols(n); localStorage.setItem(dashKey(LS_DASH_COLS), String(n)) }

  // Clicking the active height again returns the card to normal height.
  function toggleCardHeight(id: string, h: 2 | 3) {
    setDashHeights(prev => {
      const next = { ...prev }
      if (next[id] === h) delete next[id]
      else next[id] = h
      localStorage.setItem(dashKey(LS_DASH_HEIGHTS), JSON.stringify(next))
      return next
    })
  }

  // Refresh button / back in view: the effects below re-run with the tick and skip
  // their Loading state (isRefresh), so the cards just update
  const { tick: refreshTick, isRefresh } = useRefreshTick()

  // Load customers data for totals
  useEffect(() => {
    const quiet = isRefresh('customers')
    ;(async () => {
      try {
        if (!quiet) setLoading(true)
        setErr(null)
        const res = await listCustomersWithOwed()
        setCustomers(res.customers)
        if ((res as any).partner_totals) {
          setPartnerTotals((res as any).partner_totals)
        }
      } catch (e: any) {
        setErr(e?.message || String(e))
      } finally {
        setLoading(false)
      }
    })()
  }, [refreshTick]) // eslint-disable-line react-hooks/exhaustive-deps

  // Load products for Price Checker card
  useEffect(() => {
    ;(async () => {
      try {
        const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
        const res = await fetch(`${base}/api/bootstrap`, { cache: 'no-store', headers: getAuthHeaders() })
        if (!res.ok) return
        const data = await res.json()
        setPcProducts(data.products || [])
      } catch { /* silent */ }
    })()
  }, [])

  // Fetch price data when both IDs selected
  useEffect(() => {
    if (!pcProductId) { setPcData(null); return }
    setPcLoading(true)
    ;(async () => {
      try {
        const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
        const res = await fetch(
          `${base}/api/price-checker?customer_id=${pcCustomerId}&product_id=${pcProductId}`,
          { cache: 'no-store', headers: getAuthHeaders() }
        )
        if (res.ok) setPcData(await res.json())
        else setPcData(null)
      } catch { setPcData(null) }
      finally { setPcLoading(false) }
    })()
  }, [pcCustomerId, pcProductId])

  // Booking card — initial load (today's bookings + current month counts)
  // Booking card — load today's bookings on mount
  useEffect(() => {
    if (!hasBkFeature) return
    const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
    const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: timezone })
    setBkSelectedDate(todayStr)
    fetch(`${base}/api/get-booking-dashboard`, { headers: getAuthHeaders() })
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (data?.today) setBkDateList(data.today) })
      .catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function stepBkDate(days: number) {
    if (!bkSelectedDate) return
    const d = new Date(bkSelectedDate + 'T00:00:00')
    d.setDate(d.getDate() + days)
    handleBkDateClick(d.toISOString().slice(0, 10))
  }

  async function handleBkDateClick(dateStr: string) {
    setBkSelectedDate(dateStr)
    setBkDateLoading(true)
    setBkDateList([])
    try {
      const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
      const res = await fetch(`${base}/api/get-booking-calendar-date?date=${dateStr}`, { headers: getAuthHeaders() })
      if (res.ok) {
        const json = await res.json()
        setBkDateList(json.bookings ?? [])
      }
    } catch { /* ignore */ }
    setBkDateLoading(false)
  }

  // Load JJ Boston partner net and exclude it from partner totals
  useEffect(() => {
    (async () => {
      try {
        const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
const bootRes = await fetch(`${base}/api/bootstrap`, { 
  cache: 'no-store',
  headers: getAuthHeaders(),
})
        if (!bootRes.ok) throw new Error('Failed to load partners')
        const boot = await bootRes.json()
        const partners: Array<{ id: string; name: string }> = boot.partners ?? []
        const jj = partners.find(p => (p.name || '').trim().toLowerCase() === 'jj boston')
        if (!jj) { setJjNet(0); return }
        const res = await fetch(`${base}/api/partner?id=${encodeURIComponent(jj.id)}`, { 
  cache: 'no-store',
  headers: getAuthHeaders(),
})
        if (!res.ok) throw new Error('Failed to load JJ Boston totals')
        const data = await res.json()
        const net = Number(data?.totals?.net_owed ?? 0)
        setJjNet(Number.isFinite(net) ? net : 0)
      } catch {
        setJjNet(0)
      }
    })()
  }, [refreshTick])

  // Load recent orders data
  useEffect(() => {
    const quiet = isRefresh('orders')
    ;(async () => {
      try {
        if (!quiet) setOrdersLoading(true)
        setOrdersErr(null)
        const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
        const filterParam = orderFilter === 'Not delivered' ? '?filter=not-delivered' : ''
        const res = await fetch(`${base}/api/recent-orders${filterParam}`, { 
  cache: 'no-store',
  headers: getAuthHeaders(),
})
        if (!res.ok) {
          const text = await res.text().catch(() => '')
          throw new Error(`Failed to load recent orders (status ${res.status}) ${text?.slice(0,140)}`)
        }
        const data = await res.json()
        setRecentOrders(data.orders)
      } catch (e: any) {
        setOrdersErr(e?.message || String(e))
      } finally {
        setOrdersLoading(false)
      }
    })()
  }, [orderFilter, refreshTick]) // eslint-disable-line react-hooks/exhaustive-deps

  // Initial RPS load (slides #2, #3)
  useEffect(() => {
    let stop = false
    const load = async () => {
      try {
        setRpsLoading(true); setRpsErr(null)
        const rows = await fetchRpsMonthly(3, rpsBasis)
        if (!stop) setRpsMonthly(rows)
      } catch (e: any) {
        if (!stop) setRpsErr(e?.message || String(e))
      } finally {
        if (!stop) setRpsLoading(false)
      }
    }
    load()
    return () => { stop = true }
  }, [])

  // Silent polling every 30s (skip when tab hidden)
  useEffect(() => {
    let stop = false
    const loadSilent = async () => {
      try {
        if (document.visibilityState !== 'visible') return
        const rpsRows = await fetchRpsMonthly(3, rpsBasis)
        if (!stop) setRpsMonthly(rpsRows)
      } catch {
        // swallow silent errors
      }
    }
    const id = setInterval(loadSilent, 30_000)
    const onVis = () => { if (document.visibilityState === 'visible') loadSilent() }
    window.addEventListener('visibilitychange', onVis)
    return () => { stop = true; clearInterval(id); window.removeEventListener('visibilitychange', onVis) }
  }, [])

  useEffect(() => {
    (async () => {
      try {
        const rpsRows = await fetchRpsMonthly(3, rpsBasis)
        setRpsMonthly(rpsRows)
      } catch {}
    })()
  }, [recentOrders.length, refreshTick]) // eslint-disable-line react-hooks/exhaustive-deps

  // Load total owed to suppliers
  useEffect(() => {
    if (!showOwedToSuppliers) return
    ;(async () => {
      try {
        const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
        const res = await fetch(`${base}/api/suppliers`, { cache: 'no-store', headers: getAuthHeaders() })
        if (!res.ok) return
        const data = await res.json()
        const total = (data.suppliers ?? []).reduce((sum: number, s: any) => sum + Number(s.owed_to_supplier || 0), 0)
        setOwedToSuppliers(total)
      } catch { /* swallow */ }
    })()
  }, [showOwedToSuppliers, refreshTick])

  // Total owed to me: sum positives only (treat negatives as 0)
  const totalOwedToMe = useMemo(
    () =>
      customers.reduce((sum, c) => {
        const n = Number(c.owed_to_me || 0)
        return sum + Math.max(0, n)
      }, 0),
    [customers]
  )

  // Owed to partners excluding JJ Boston
  const owedToPartnersExJJ = useMemo(() => {
    const net = Number(partnerTotals.net) || 0
    const jj = Number(jjNet) || 0
    const adjusted = net - jj
    return adjusted < 0 ? 0 : adjusted
  }, [partnerTotals.net, jjNet])

  // My $
  const myDollars = useMemo(
    () => Number(totalOwedToMe) - Number(owedToPartnersExJJ) - (showOwedToSuppliers ? Number(owedToSuppliers) : 0),
    [totalOwedToMe, owedToPartnersExJJ, owedToSuppliers, showOwedToSuppliers]
  )

  // The endpoint returns up to 31: the card shows 30, and a 31st means more exist.
  const ORDERS_SHOWN = 30
  const shownOrders = recentOrders.slice(0, ORDERS_SHOWN)
  const moreOrdersExist = recentOrders.length > ORDERS_SHOWN

  // Compact layout constants (same as CustomerDetail)
  const LINE_GAP = 4

  // Handle delivery toggle for orders
    const handleDeliveryToggle = async (orderId: string, newDeliveredStatus: boolean) => {
    try {
      const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
      const res = await fetch(`${base}/api/orders-delivery`, {
  method: 'PUT',
  headers: getAuthHeaders(),
  body: JSON.stringify({
    order_id: orderId,
    delivered: newDeliveredStatus,
    delivered_at: newDeliveredStatus ? todayYMD(timezone) : null,
  }),
})
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        throw new Error(`Failed to update delivery status (status ${res.status}) ${text?.slice(0,140)}`)
      }
      
      setRecentOrders(prev => 
        prev.map(order => {
          if (order.id !== orderId) return order
          const totalQty = Number(order.total_qty ?? order.qty ?? 0)
          const newDeliveredQty = newDeliveredStatus ? totalQty : 0
          const newStatus = newDeliveredStatus ? 'delivered' : 'not_delivered'
          return {
            ...order,
            delivered: newDeliveredStatus,
            delivered_quantity: newDeliveredQty,
            delivery_status: newStatus,
          }
        })
      )
    } catch (e: any) {
      alert(`Failed to update delivery status: ${e.message}`)
    }
  }

  const handleOrderClick = (order: any) => {
    setSelectedOrder(order)
    setShowOrderModal(true)
  }

  const ordersTitle =
    orderFilter === 'Not delivered'
      ? t('dashboard.notDeliveredOrders')
      : t('dashboard.mostRecentOrders')

  // --- Carousel interactions ---
  function next() { setSlide(s => { const n = (s === 2 ? 0 : (s + 1)) as 0|1|2; if (n === 2) setChartInfoOpen(false); return n }) }
  function prev() { setSlide(s => { const n = (s === 0 ? 2 : (s - 1)) as 0|1|2; if (n === 2) setChartInfoOpen(false); return n }) }

  const onTouchStart: React.TouchEventHandler<HTMLDivElement> = (e) => {
    touchStartX.current = e.touches[0]?.clientX ?? null
  }
  const onTouchEnd: React.TouchEventHandler<HTMLDivElement> = (e) => {
    const startX = touchStartX.current
    touchStartX.current = null
    if (startX == null) return
    const endX = e.changedTouches[0]?.clientX ?? startX
    const dx = endX - startX
    if (Math.abs(dx) > 40) {
      if (dx < 0) next() // swipe left shows next slide
      else prev()
    }
  }

  // Build slide specs
  const slide1: SlideSpec = {
    title: t('dashboard.revenueGrossProfit'),
    data: rpsMonthly,
    bar1Key: 'revenue',
    bar2Key: 'gross_profit',
    lineKey: 'grossPct',
  }

  const slide2: SlideSpec = {
    title: t('dashboard.revenueOperatingProfit'),
    data: rpsMonthly,
    bar1Key: 'revenue',
    bar2Key: 'operating_profit',
    lineKey: 'operatingPct',
  }

  const slide3: SlideSpec = {
    title: t('dashboard.revenueSurplus'),
    data: rpsMonthly,
    bar1Key: 'revenue',
    bar2Key: 'surplus',
    lineKey: 'surplusPct',
  }

  const slides = [slide1, slide2, slide3]

  function toggleDashCard(id: string) {
    setDashVisible(v => {
      const next = v.includes(id) ? v.filter(x => x !== id) : [...v, id]
      // Persist as a hidden set so new cards auto-appear
      const hidden = ALL_CARD_IDS.filter(cid => !next.includes(cid as string))
      localStorage.setItem(dashKey(LS_DASH_HIDDEN), JSON.stringify(hidden))
      return next
    })
  }

  function moveDashCard(id: string, dir: -1 | 1) {
    setDashOrder(prev => {
      const idx  = prev.indexOf(id)
      const next = [...prev]
      const swap = idx + dir
      if (swap < 0 || swap >= next.length) return prev
      ;[next[idx], next[swap]] = [next[swap], next[idx]]
      localStorage.setItem(dashKey(LS_DASH_ORDER), JSON.stringify(next))
      return next
    })
  }

  // Only show cards whose module the tenant has, and that the user hasn't deselected
  const orderedVisible = dashOrder.filter(id => dashVisible.includes(id) && availableCardIds.includes(id))

  const moveBtn = (disabled: boolean): React.CSSProperties => ({
    width: 24, height: 24, padding: 0, fontSize: 13, fontWeight: 700,
    color: 'var(--text-secondary)', opacity: disabled ? 0.25 : 1,
    background: 'var(--border)', border: '1px solid var(--border)', borderRadius: '50%',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    cursor: disabled ? 'default' : 'pointer',
  })

  // For cards with height buttons. Desktop: span 2 or 3 of the grid's fixed rows.
  // Mobile: the same heights as fixed pixel values (see .dash-sized in styles.css).
  const heightClass = (id: string) => ` dash-sized${dashHeights[id] ? ` dash-h${dashHeights[id]}` : ''}`
  const heightButtons = (id: string) => (
    <div style={{ display: 'flex', gap: 6 }}>
      {([2, 3] as const).map(h => (
        <button key={h} onClick={() => toggleCardHeight(id, h)}
          className={dashHeights[id] === h ? 'chip-toggle active' : 'chip-toggle'}>
          {t(`dashboard.heightX${h}`)}
        </button>
      ))}
    </div>
  )

  return (
    <div className="page-wide">
      {/* ── Header: title + card selector ── */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <h2 style={{ margin: 0 }}>{t('dashboard.title')}</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div className="desktop-only">
            <div style={{ display: 'flex', border: '1px solid var(--border)', borderRadius: 6, overflow: 'hidden' }}>
              {([2, 3] as const).map(n => (
                <button key={n} onClick={() => saveDashCols(n)}
                  style={{ height: 36, width: 36, fontSize: 13, border: 'none', borderRadius: 0, cursor: 'pointer',
                    background: dashCols === n ? 'var(--primary)' : 'transparent',
                    color: dashCols === n ? 'var(--brand-contrast)' : 'var(--text-secondary)' }}>
                  {n}
                </button>
              ))}
            </div>
          </div>
          <button
            ref={dashBtnRef}
            onClick={() => setDashDropOpen(o => !o)}
            style={{ height: 36, padding: '0 14px', fontSize: 13 }}
          >
            {t('dashboard.title')} ▾
          </button>
          {dashDropOpen && (() => {
            const rect  = dashBtnRef.current?.getBoundingClientRect()
            const right = rect ? Math.max(8, window.innerWidth - rect.right) : 16
            const top   = rect ? rect.bottom + 4 : 60
            return (
              <>
                <div style={{ position: 'fixed', inset: 0, zIndex: 99 }} onClick={() => setDashDropOpen(false)} />
                <div style={{
                  position: 'fixed', top, right, width: 180,
                  background: 'var(--card, #1e2130)',
                  border: '1px solid var(--border)', borderRadius: 8,
                  padding: '4px 0', zIndex: 100, boxShadow: '0 4px 16px rgba(0,0,0,0.4)',
                }}>
                  {availableCards.map(c => (
                    <label key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={dashVisible.includes(c.id)}
                        onChange={() => toggleDashCard(c.id)}
                        style={{ width: 14, height: 14, flexShrink: 0 }}
                      />
                      <span style={{ fontSize: 13 }}>{t(c.labelKey)}</span>
                    </label>
                  ))}
                </div>
              </>
            )
          })()}
        </div>
      </div>

      {/* ── Cards grid ── */}
      <div className={`grid${dashCols === 2 ? ' grid-cols-2' : ''}`}>
        {orderedVisible.map((cardId, idx) => {
          const isFirst = idx === 0
          const isLast  = idx === orderedVisible.length - 1
          const moveArrows = (
            <div style={{ display: 'flex', gap: 4 }}>
              <button onClick={() => moveDashCard(cardId, -1)} disabled={isFirst} style={moveBtn(isFirst)}>←</button>
              <button onClick={() => moveDashCard(cardId, 1)}  disabled={isLast}  style={moveBtn(isLast)}>→</button>
            </div>
          )

          if (cardId === 'financials') return (
            <div key="financials" className="card" style={{ position: 'relative' }}>
              {netBalanceInfoOpen && (
                <div style={{
                  position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
                  background: 'var(--card, var(--bg))',
                  border: '1px solid var(--border)', borderRadius: 14,
                  padding: '16px 20px', zIndex: 200,
                  display: 'flex', flexDirection: 'column', gap: 10,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{t('dashboard.netBalance')}</div>
                    <button
                      onClick={() => setNetBalanceInfoOpen(false)}
                      style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', fontSize: 18, cursor: 'pointer', lineHeight: 1, padding: 0 }}
                    >✕</button>
                  </div>
                  <div style={{ fontSize: 14, color: 'var(--text)', lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {(['p1', 'p2'] as const).map(k => (
                      <p key={k} style={{ margin: 0 }}>{t(`dashboard.netBalanceInfo_${k}`)}</p>
                    ))}
                  </div>
                </div>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', alignItems: 'center', paddingBottom: 8, marginBottom: 12, borderBottom: '1px solid var(--line)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <h3 style={{ margin: 0, fontSize: 16 }}>{t('dashboard.netBalance')}</h3>
                  {showInfoIconsPages && (
                    <button
                      onClick={() => setNetBalanceInfoOpen(o => !o)}
                      style={{
                        width: 20, height: 20, padding: 0, flexShrink: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        borderRadius: '50%', cursor: 'pointer',
                        background: 'var(--border, rgba(255,255,255,0.15))',
                        border: '1px solid var(--border)',
                        color: 'var(--text-secondary)', fontSize: 12, fontWeight: 700, lineHeight: 1,
                      }}
                    >i</button>
                  )}
                </div>
                {moveArrows}
              </div>
              {loading ? (
                <div className="helper">{t('loading')}</div>
              ) : err ? (
                <div style={{ color: 'var(--color-error)' }}>{t('error')} {err}</div>
              ) : (
                <div style={{ display: 'grid', gap: 12 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'center' }}>
                    <div>{t('dashboard.totalOwedToMe')}</div>
                    <div style={{ textAlign: 'right', fontSize: 18 }}>{fmtIntMoney(totalOwedToMe)}</div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'center' }}>
                    <div>{t('dashboard.owedToPartners')}</div>
                    <div style={{ textAlign: 'right', fontSize: 18 }}>{fmtIntMoney(owedToPartnersExJJ)}</div>
                  </div>
                  {showOwedToSuppliers && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'center' }}>
                      <div>{t('dashboard.owedToSuppliers')}</div>
                      <div style={{ textAlign: 'right', fontSize: 18 }}>{fmtIntMoney(owedToSuppliers)}</div>
                    </div>
                  )}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'center', marginTop: 4, paddingTop: 8, borderTop: '1px solid var(--line)' }}>
                    <div style={{ fontWeight: 600, color: 'var(--text)' }}>{t('dashboard.myDollars')}</div>
                    <div style={{ textAlign: 'right', fontWeight: 700, fontSize: 20, color: myDollars < 0 ? 'var(--danger)' : 'var(--primary)' }}>{fmtIntMoney(myDollars)}</div>
                  </div>
                </div>
              )}
            </div>
          )

          if (cardId === 'charts') return (
            <div key="charts" className="card"
              style={{ display: 'flex', flexDirection: 'column', position: 'relative' }}
              onTouchStart={onTouchStart}
              onTouchEnd={onTouchEnd}
            >
              {chartInfoOpen && (
                <div style={{
                  position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
                  background: 'var(--card, var(--bg))',
                  border: '1px solid var(--border)', borderRadius: 14,
                  padding: '16px 20px', zIndex: 200,
                  display: 'flex', flexDirection: 'column', gap: 10,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{slides[slide].title}</div>
                    <button
                      onClick={() => setChartInfoOpen(false)}
                      style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', fontSize: 18, cursor: 'pointer', lineHeight: 1, padding: 0 }}
                    >✕</button>
                  </div>
                  <div style={{ fontSize: 14, color: 'var(--text)', lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {slide === 0 && ['description_revenue','description_profit','description_note'].map(k => (
                      <p key={k} style={{ margin: 0 }}>{tr(`revenue_gross_profit.${k}`)}</p>
                    ))}
                    {slide === 1 && ['description_revenue','description_profit','description_note'].map(k => (
                      <p key={k} style={{ margin: 0 }}>{tr(`revenue_operating_profit.${k}`)}</p>
                    ))}
                    <p style={{ margin: 0, color: 'var(--text-secondary)' }}>{t('dashboard.chartSwitchHint')}</p>
                  </div>
                </div>
              )}
              <div style={{ display:'grid', gridTemplateColumns:'1fr auto', alignItems:'center', paddingBottom: 8, marginBottom: 6, borderBottom: '1px solid var(--line)', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <h3 style={{ margin: 0, fontSize: 16 }}>{slides[slide].title}</h3>
                  {showInfoIconsPages && slide !== 2 && (
                    <button
                      onClick={() => setChartInfoOpen(o => !o)}
                      style={{
                        width: 20, height: 20, padding: 0, flexShrink: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        borderRadius: '50%', cursor: 'pointer',
                        background: 'var(--border, rgba(255,255,255,0.15))',
                        border: '1px solid var(--border)',
                        color: 'var(--text-secondary)', fontSize: 12, fontWeight: 700, lineHeight: 1,
                      }}
                    >i</button>
                  )}
                </div>
                <div style={{ display:'flex', gap:6, alignItems:'center' }}>
                  {rpsLoading && <span className="helper">Loading…</span>}
                  {rpsErr && <span style={{ color: 'var(--color-error)' }}>{rpsErr}</span>}
                  <button onClick={() => setShowPct(v => !v)} className={showPct ? 'chip-toggle active' : 'chip-toggle'}>
                    {showPct ? t('dashboard.hidePct') : t('dashboard.showPct')}
                  </button>
                  {moveArrows}
                </div>
              </div>
              <div style={{ height: CHART_HEIGHT_CSS, position: 'relative', overflow: 'hidden' }}>
                <button onClick={prev} aria-label="Previous" style={{ position: 'absolute', left: 0, top: '50%', transform: 'translateY(-50%)', zIndex: 1, background: 'none', border: 'none', cursor: 'pointer', padding: '3px 6px', fontSize: 30, color: 'var(--text-secondary)', lineHeight: 1 }}>‹</button>
                <div style={{ display: 'flex', height: '100%', width: '300%', transform: `translateX(-${slide * 33.3333}%)`, transition: 'transform 220ms ease' }}>
                  <div style={{ width:'33.3333%', height: '100%', paddingLeft: 12, paddingRight: 12, overflow: 'hidden' }}><ChartSlide {...slides[0]} showPct={showPct} /></div>
                  <div style={{ width:'33.3333%', height: '100%', paddingLeft: 12, paddingRight: 12, overflow: 'hidden' }}><ChartSlide {...slides[1]} showPct={showPct} /></div>
                  <div style={{ width:'33.3333%', height: '100%', paddingLeft: 12, paddingRight: 12, overflow: 'hidden' }}><ChartSlide {...slides[2]} showPct={showPct} /></div>
                </div>
                <button onClick={next} aria-label="Next" style={{ position: 'absolute', right: 0, top: '50%', transform: 'translateY(-50%)', zIndex: 1, background: 'none', border: 'none', cursor: 'pointer', padding: '3px 6px', fontSize: 30, color: 'var(--text-secondary)', lineHeight: 1 }}>›</button>
              </div>
              <div style={{ display:'flex', justifyContent:'center', gap:6, marginTop:8 }}>
                {[0,1,2].map(i => (
                  <button key={i} onClick={() => { if (i === 2) setChartInfoOpen(false); setSlide(i as 0|1|2) }} aria-pressed={slide===i}
                    /* theme-contrast-exempt: a 6px dot, no text to make legible */
                    style={{ width: 6, height: 6, borderRadius: '50%', border: 'none', background: slide===i ? 'var(--primary)' : '#d1d5db', cursor: 'pointer', padding: 0 }}
                    title={`Go to slide ${i+1}`}
                  />
                ))}
              </div>
            </div>
          )

          if (cardId === 'orders') return (
            <div key="orders" className={`card${heightClass(cardId)}`} style={{ display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', alignItems: 'center', paddingBottom: 8, marginBottom: 12, borderBottom: '1px solid var(--line)' }}>
                <h3 style={{ margin: 0, fontSize: 16 }}>{t('dashboard.cardOrders')}</h3>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  {heightButtons(cardId)}
                  {moveArrows}
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8, marginBottom: 8 }}>
                <button className="primary"
                  onClick={() => setOrderFilter('Most recent')}
                  aria-pressed={orderFilter === 'Most recent'}
                  style={{ height: 'calc(var(--control-h) * 0.67)' }}>
                  {t('dashboard.mostRecent')}
                </button>
                <button className="primary"
                  onClick={() => setOrderFilter('Not delivered')}
                  aria-pressed={orderFilter === 'Not delivered'}
                  style={{ height: 'calc(var(--control-h) * 0.67)' }}>
                  {t('notDelivered')}
                </button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
              <div style={{ display:'grid', gridTemplateColumns:'2fr 1fr', gap: 8, alignItems:'center', marginTop: 12 }}>
                <h3 style={{ margin:0, fontSize: 16 }}>{ordersTitle}</h3>
              </div>
              {ordersLoading ? (
                <p className="helper">{t('dashboard.loadingOrders')}</p>
              ) : ordersErr ? (
                <p style={{ color: 'var(--color-error)' }}>{t('dashboard.errorLoadingOrders', { error: ordersErr })}</p>
              ) : recentOrders.length === 0 ? (
                <p className="helper">{t('dashboard.noOrdersFound')}</p>
              ) : (
                <div style={{ display:'grid', marginTop: 12 }}>
                  {shownOrders.map(o => {
                    const cols = `50px 18px minmax(24px, max-content) 1fr auto`
                    const items: Array<{ product_name: string | null; qty: number; unit_price: number }> =
                      Array.isArray(o.items) && o.items.length > 0 ? o.items : []
                    const itemLine = (item: { product_name: string | null; qty: number; unit_price: number }) =>
                      `${item.product_name ?? 'Service'} / ${fmtNumber(Number(item.qty))} / ${fmtMoney(item.unit_price ?? 0)}`
                    const hasNotes = o.notes && o.notes.trim()
                    const orderTotal = Number(o.total) || 0
                    const paidAmount = Number((o as any).paid_amount) || 0
                    const amountColor = paidAmount >= orderTotal && orderTotal > 0
                      ? 'var(--color-success)'
                      : paidAmount > 0
                        ? 'var(--color-warning)'
                        : undefined
                    const { symbol, color, label } = deliveryVisual(o, t)
                    const deliveryIcon = (
                      <div style={{ width: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', alignSelf: 'start' }}>
                        <button onClick={(e) => { e.stopPropagation(); handleDeliveryToggle(o.id, !o.delivered) }}
                          style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 0, fontSize: 14 }}
                          title={label}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 16, height: 16, fontSize: 14, lineHeight: 1, color }}>{symbol}</span>
                        </button>
                      </div>
                    )
                    return (
                      <div key={o.id} style={{ borderBottom: '1px solid var(--line)', paddingTop: 12, paddingBottom: 12 }}>
                        <div style={{ display: 'grid', gridTemplateColumns: cols, gap: LINE_GAP, rowGap: LINE_GAP }}>
                          <div className="helper">{formatDate(o.order_date)}</div>
                          {deliveryIcon}
                          <div className="helper" style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>#{o.order_no}</div>
                          <div className="helper" onClick={() => handleOrderClick(o)}
                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--panel)'}
                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                            style={{ cursor: 'pointer', lineHeight: '1.4' }}>
                            <div><strong>{o.customer_name}</strong></div>
                            {items.length > 0 && (
                              <div className="helper" style={{ opacity: 0.9, marginTop: 2 }}>{itemLine(items[0])}</div>
                            )}
                          </div>
                          <div className="helper" onClick={() => handleOrderClick(o)}
                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--panel)'}
                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                            style={{ textAlign: 'right', cursor: 'pointer', color: amountColor }}>
                            {fmtIntMoney(o.total)}
                          </div>
                          {items.slice(1).map((item, idx) => (
                            <React.Fragment key={idx}>
                              <div /><div /><div />
                              <div className="helper" onClick={() => handleOrderClick(o)}
                                onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--panel)'}
                                onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                                style={{ cursor: 'pointer', lineHeight: '1.4', paddingLeft: 4, opacity: 0.9 }}>
                                {itemLine(item)}
                              </div>
                              <div />
                            </React.Fragment>
                          ))}
                          {hasNotes && (
                            <React.Fragment>
                              <div /><div /><div />
                              <div className="helper" onClick={() => handleOrderClick(o)}
                                onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--panel)'}
                                onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                                style={{ cursor: 'pointer', lineHeight: '1.4' }}>
                                {o.notes}
                              </div>
                              <div />
                            </React.Fragment>
                          )}
                        </div>
                      </div>
                    )
                  })}
                  {moreOrdersExist && (
                    <div className="helper" style={{ fontSize: 12, paddingTop: 10 }}>
                      {t('dashboard.latest30')} —{' '}
                      <Link
                        to="/orders/new"
                        state={{ openOrderSearch: true, orderSearchDelivery: orderFilter === 'Not delivered' ? 'not_delivered' : 'all' }}
                        style={{ color: 'var(--primary)' }}
                      >
                        {t('dashboard.seeAllOrders')}
                      </Link>
                    </div>
                  )}
                </div>
              )}
              </div>
            </div>
          )

          if (cardId === 'price-checker') return (
            <div key="price-checker" className="card" style={{ position: 'relative' }}>
              {pcInfoOpen && (
                <div style={{
                  position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
                  background: 'var(--card, var(--bg))',
                  border: '1px solid var(--border)', borderRadius: 14,
                  padding: '16px 20px', zIndex: 200,
                  display: 'flex', flexDirection: 'column', gap: 10,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{t('dashboard.cardPriceChecker')}</div>
                    <button
                      onClick={() => setPcInfoOpen(false)}
                      style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', fontSize: 18, cursor: 'pointer', lineHeight: 1, padding: 0 }}
                    >✕</button>
                  </div>
                  <div style={{ fontSize: 14, color: 'var(--text)', lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {(['p1', 'p2'] as const).map(k => (
                      <p key={k} style={{ margin: 0 }}>{t(`dashboard.priceCheckerInfo_${k}`)}</p>
                    ))}
                  </div>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 8, marginBottom: 12, borderBottom: '1px solid var(--line)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <h3 style={{ margin: 0, fontSize: 16 }}>{t('dashboard.cardPriceChecker')}</h3>
                  {showInfoIconsPages && (
                    <button
                      onClick={() => setPcInfoOpen(o => !o)}
                      style={{
                        width: 20, height: 20, padding: 0, flexShrink: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        borderRadius: '50%', cursor: 'pointer',
                        background: 'var(--border, rgba(255,255,255,0.15))',
                        border: '1px solid var(--border)',
                        color: 'var(--text-secondary)', fontSize: 12, fontWeight: 700, lineHeight: 1,
                      }}
                    >i</button>
                  )}
                </div>
                {moveArrows}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div>
                  <label>{t('product')}</label>
                  <select value={pcProductId} onChange={e => setPcProductId(e.target.value)}>
                    <option value="">{t('priceChecker.selectProduct')}</option>
                    <optgroup label={t('priceChecker.productsGroup')}>
                      {pcProducts.filter(p => p.product_kind !== 'addon' && p.category !== 'service').map(p => <option key={p.id} value={p.id}>{p.variant ? `${p.name} · ${p.variant}` : p.name}</option>)}
                    </optgroup>
                    {pcProducts.some(p => p.product_kind === 'addon') && (
                      <optgroup label={t('priceChecker.addOnProductsGroup')}>
                        {pcProducts.filter(p => p.product_kind === 'addon').map(p => <option key={p.id} value={p.id}>{p.variant ? `${p.name} · ${p.variant}` : p.name}</option>)}
                      </optgroup>
                    )}
                  </select>
                </div>
                <div>
                  <label>{t('customer')}</label>
                  <select value={pcCustomerId} onChange={e => setPcCustomerId(e.target.value)}>
                    <option value="all">{t('priceChecker.allCustomers')}</option>
                    {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              </div>

              {pcProductId && (
                <div style={{ marginTop: 16 }}>
                  {pcLoading ? (
                    <span className="helper">{t('loading')}</span>
                  ) : pcData ? (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
                      <div>
                        <div className="helper" style={{ marginBottom: 4 }}>{t('priceChecker.customerPrice')}</div>
                        <div style={{ fontSize: 18, fontWeight: 700 }}>
                          {pcData.customer_price == null ? '—' : fmtMoney(pcData.customer_price)}
                        </div>
                      </div>
                      <div>
                        <div className="helper" style={{ marginBottom: 4 }}>{t('priceChecker.priceLastTime')}</div>
                        <div style={{ fontSize: 18, fontWeight: 700 }}>
                          {pcData.price_last_time == null ? '—' : fmtMoney(pcData.price_last_time)}
                        </div>
                        {pcCustomerId === 'all' && pcData.last_sale_customer && (
                          <div className="helper" style={{ marginTop: 4 }}>
                            {pcData.last_sale_customer_id
                              ? <Link to={`/customers/${pcData.last_sale_customer_id}`} style={{ color: 'var(--primary)', textDecoration: 'none' }}>{pcData.last_sale_customer}</Link>
                              : pcData.last_sale_customer}
                          </div>
                        )}
                      </div>
                      <div>
                        <div className="helper" style={{ marginBottom: 4 }}>{t('priceChecker.averagePrice')}</div>
                        <div style={{ fontSize: 18, fontWeight: 700 }}>
                          {pcData.average_price == null ? '—' : fmtMoney(pcData.average_price)}
                        </div>
                        <div className="helper" style={{ marginTop: 4 }}>
                          <Link
                            to={`/search?type=customer_orders&product_id=${pcProductId}${pcCustomerId !== 'all' ? `&customer_id=${pcCustomerId}` : ''}`}
                            style={{ color: 'var(--primary)', textDecoration: 'none' }}
                          >
                            {t('priceChecker.previousOrders', { count: pcData.order_count })}
                          </Link>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <span className="helper">{t('priceChecker.noPriceData')}</span>
                  )}
                </div>
              )}

              {!pcProductId && (
                <p className="helper" style={{ marginTop: 12, marginBottom: 0 }}>{t('priceChecker.selectProduct')}</p>
              )}
            </div>
          )

          if (cardId === 'bookings') {
            const bkTodayStr = new Date().toLocaleDateString('en-CA', { timeZone: timezone })
            const isToday = bkSelectedDate === bkTodayStr

            const emptyMsg = isToday
              ? t('bookingDashboard.nothingToday', 'No bookings scheduled today.')
              : bkSelectedDate
                ? `No bookings on ${new Date(bkSelectedDate + 'T12:00:00').toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' })}.`
                : ''

            return (
              <div key="bookings" className="card" style={{ position: 'relative' }}>
                {/* Header row */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {moveArrows}
                    <h3 style={{ margin: 0, fontSize: 16 }}>{t('dashboard.cardBookings')}</h3>
                  </div>
                  {hasFeature('new-booking') && (
                    <Link to="/bookings/new" style={{ fontSize: 13, color: 'var(--primary)', textDecoration: 'none' }}>
                      + New Booking
                    </Link>
                  )}
                </div>

                {/* Date picker */}
                <div style={{ marginBottom: 14 }}>
                  <label>{t('bookingDashboard.chooseDate', 'Choose date')}</label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                      className="icon-btn"
                      onClick={() => stepBkDate(-1)}
                      disabled={!bkSelectedDate}
                      aria-label="Previous day"
                      style={{ fontSize: 18 }}
                    >‹</button>
                    <input
                      type="date"
                      value={bkSelectedDate}
                      onChange={e => { if (e.target.value) handleBkDateClick(e.target.value) }}
                      style={{ flex: 1, minWidth: 0 }}
                    />
                    <button
                      className="icon-btn"
                      onClick={() => stepBkDate(1)}
                      disabled={!bkSelectedDate}
                      aria-label="Next day"
                      style={{ fontSize: 18 }}
                    >›</button>
                    {!bkDateLoading && bkSelectedDate && (
                      <span className="helper" style={{ whiteSpace: 'nowrap' }}>
                        {bkDateList.length} {t('bookingDashboard.bookings', 'bookings')}
                      </span>
                    )}
                  </div>
                </div>

                {/* Booking list */}
                {bkDateLoading ? (
                  <div className="helper">{t('loading')}</div>
                ) : bkSelectedDate && bkDateList.length === 0 ? (
                  <div className="helper">{emptyMsg}</div>
                ) : bkDateList.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
                    {bkDateList.map((bk, i) => {
                      const time = new Date(bk.start_at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone: timezone })
                      return (
                        <Link key={bk.id} to={`/bookings/${bk.id}`} style={{ textDecoration: 'none', color: 'inherit' }}>
                          <div style={{
                            display: 'grid', gridTemplateColumns: '1fr auto auto',
                            gap: '0 12px', alignItems: 'center',
                            padding: '7px 0',
                            borderTop: i === 0 ? '1px solid var(--border)' : undefined,
                            borderBottom: '1px solid var(--border)',
                          }}>
                            <span style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {bk.customer_name ?? '—'}
                            </span>
                            <span style={{ fontSize: 12, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                              {bk.service_name ?? '—'}
                            </span>
                            <span style={{ fontSize: 12, color: 'var(--muted)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                              {time}
                            </span>
                          </div>
                        </Link>
                      )
                    })}
                  </div>
                ) : null}
              </div>
            )
          }

          return null
        })}
      </div>

      <OrderDetailModal
        isOpen={showOrderModal}
        onClose={() => setShowOrderModal(false)}
        order={selectedOrder}
      />
    </div>
  )
}
















