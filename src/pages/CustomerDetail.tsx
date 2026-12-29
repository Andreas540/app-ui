// src/pages/CustomerDetail.tsx
import { useEffect, useRef, useState } from 'react'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { Trans, useTranslation } from 'react-i18next'
import { fetchCustomerDetail, fetchBootstrap, type CustomerDetail, type CardToken, getAuthHeaders, listProducts, type ProductWithCost, tPaymentType, saveUserListOrder, resetUserListOrder } from '../lib/api'
import DragSortList from '../components/DragSortList'
import { formatDate, todayYMD } from '../lib/time'
import { useLocale } from '../contexts/LocaleContext'
import { DateInput } from '../components/DateInput'
import OrderDetailModal from '../components/OrderDetailModal'
import PurchaseOrderModal from '../components/PurchaseOrderModal'
import CustomerTimeReportModal from '../components/CustomerTimeReportModal'
import CustomerProjectsModal from '../components/CustomerProjectsModal'
import PaymentDetailModal from '../components/PaymentDetailModal'
import CustomerLogModal from '../components/CustomerLogModal'
import { useAuth } from '../contexts/AuthContext'
import { getTenantConfig, getEmployeePageDefaults } from '../lib/tenantConfig'
import { COUNTRIES } from '../lib/countries'
import { useCurrency } from '../lib/useCurrency'
import PrintDialog from '../components/PrintDialog'
import { isMobileScreen, type PrintPreview } from '../lib/docPdf'
import DocPreview from '../components/DocPreview'
import type { PrintOptions, PrintSettings } from '../lib/printManager'
import { monthStartYMD, monthEndYMD, addMonthsYMD } from '../lib/time'
import { useAppRefresh } from '../lib/appRefresh'
import { API_BASE } from '../lib/apiBase'
import { useBranchStripe } from '../components/BranchTag'
import { getSelectedBranchIds } from '../lib/branchView'
import { orderRef } from '../lib/orderRef'

type Platform = 'ios' | 'android' | 'mac' | 'windows' | 'other'

function getPlatform(): Platform {
  const ua = navigator.userAgent
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios'
  if (/Android/i.test(ua)) return 'android'
  if (/Macintosh|MacIntel/i.test(ua)) return 'mac'
  if (/Windows/i.test(ua)) return 'windows'
  return 'other'
}

function PlatformShareIcon({ platform }: { platform: Platform }) {
  const p = { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  if (platform === 'android') return (
    // Three connected circles — standard Android share
    <svg {...p}>
      <circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" />
      <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" /><line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
    </svg>
  )
  if (platform === 'windows') return (
    // Send/forward arrow — Windows share style
    <svg {...p}>
      <line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" />
    </svg>
  )
  // iOS / macOS / other: box with upward arrow — Apple share icon
  return (
    <svg {...p}>
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
      <polyline points="16 6 12 2 8 6" /><line x1="12" y1="2" x2="12" y2="15" />
    </svg>
  )
}

export default function CustomerDetailPage() {
  // Purchase orders from this customer (db/124)
  const [showPoModal, setShowPoModal] = useState(false)
  // Work logged for this customer (db/125)
  const [showTimeReport, setShowTimeReport] = useState(false)
  const [showProjects, setShowProjects] = useState(false)
  const stripe = useBranchStripe()
  const { t, i18n } = useTranslation()
  const { t: ti } = useTranslation('info')
  const { hasFeature, user } = useAuth()
  const tenantConfig = getTenantConfig(user?.tenantId)
  const tenantUi = tenantConfig.ui
  const directLabel = tenantConfig.labels.directLabel
  const compactOrderRows          = tenantUi.compactCustomerOrderRows
  const excludePartnerShareRows   = tenantUi.excludePartnerShareOrderRows
  const showOrderNumber = tenantUi.showOrderNumberInList
  const platform = getPlatform()
  const cfgShowNewOrder      = tenantUi.customerDetailShowNewOrder
  const cfgShowNewPayment    = tenantUi.customerDetailShowNewPayment
  const cfgShowNewInvoice    = tenantUi.customerDetailShowNewInvoice
  const cfgShowNewBooking    = tenantUi.customerDetailShowNewBooking && hasFeature('new-booking')
  const cfgShowShareBooking  = tenantUi.customerDetailShowShareBooking && hasFeature('new-booking')
  const cfgShowShareOrder      = tenantUi.customerDetailShowShareOrder
  const cfgShowConversation    = tenantUi.customerDetailShowConversation
  const cfgShowLog             = tenantUi.customerDetailShowLog
  const cfgShowPurchaseOrders  = tenantUi.customerDetailShowPurchaseOrders !== false
  const cfgShowProjects        = tenantUi.customerDetailShowProjects !== false
  // Only while the account has the Work log page on (Tenant Admin > Employees > Other)
  const cfgShowTimeReport      = tenantUi.customerDetailShowTimeReport !== false && getEmployeePageDefaults(user?.tenantId).workLog
  // --- Hooks (fixed, stable order) ---
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const [data, setData] = useState<CustomerDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [showAllOrders, setShowAllOrders] = useState(false)
  // Orders: Date (newest first, as always) or Custom = this user's own dragged
  // order for this customer (db/89). null = not picked: Custom when they have one.
  const [orderSortPick, setOrderSortPick] = useState<'date' | 'custom' | null>(null)
  const [orderSortMsg, setOrderSortMsg] = useState('')
  useEffect(() => { setOrderSortPick(null); setOrderSortMsg('') }, [id])
  // Refresh button / back in view: reload quietly, keeping what is open on the page
  useAppRefresh(() => id ? fetchCustomerDetail(id).then(setData).catch(() => {}) : undefined)
  const [showAllPayments, setShowAllPayments] = useState(false)
  const [printOptions, setPrintOptions] = useState<PrintOptions | null>(null)
  const [showInfo, setShowInfo] = useState(false)
  const [showPageInfo, setShowPageInfo] = useState(false)
  const [showOrdersInfo, setShowOrdersInfo] = useState(false)
  const [showPaymentsInfo, setShowPaymentsInfo] = useState(false)
  const [paymentMenuOrderId, setPaymentMenuOrderId] = useState<string | null>(null)
  const [generatingPaymentLink, setGeneratingPaymentLink] = useState(false)
  const [paymentLinkUrl, setPaymentLinkUrl] = useState<string | null>(null)
  const [paymentLinkCopied, setPaymentLinkCopied] = useState(false)
  const [selectedOrder, setSelectedOrder] = useState(null)
  const [selectedPayment, setSelectedPayment] = useState(null)
  const [showOrderModal, setShowOrderModal] = useState(false)
  const returnVoidedRef = useRef(false)
  const [showPaymentModal, setShowPaymentModal] = useState(false)
  const [deliveryOrder, setDeliveryOrder] = useState<any | null>(null)
  const [savingDelivery, setSavingDelivery] = useState(false)
  const [orderModalRefreshKey, setOrderModalRefreshKey] = useState(0)
  const [showShareOrder,        setShowShareOrder]        = useState(false)
  const [generatingOrderLink,   setGeneratingOrderLink]   = useState(false)
  const [orderLink,             setOrderLink]             = useState<string | null>(null)
  const [orderLinkCopied,       setOrderLinkCopied]       = useState(false)
  const [productsNeedingPrice,  setProductsNeedingPrice]  = useState<ProductWithCost[]>([])
  const [showShareBooking,      setShowShareBooking]      = useState(false)
  const [generatingBookingLink, setGeneratingBookingLink] = useState(false)
  const [bookingLink,           setBookingLink]           = useState<string | null>(null)
  const [bookingLinkCopied,     setBookingLinkCopied]     = useState(false)
  const [bookingLinkError,      setBookingLinkError]      = useState<string | null>(null)
  const [showLogModal,          setShowLogModal]          = useState(false)
  const [ampHasTerminal,        setAmpHasTerminal]        = useState(false)
  // terminal charge: per-order state so multiple orders don't collide
  type TerminalState = 'idle' | 'initiating' | 'waiting' | 'approved' | 'declined' | 'timeout'
  const [terminalOrderId,   setTerminalOrderId]   = useState<string | null>(null)
  const [terminalState,     setTerminalState]     = useState<TerminalState>('idle')
  const [terminalMsg,       setTerminalMsg]       = useState('')
  const terminalReceiptId = useRef<string | null>(null)
  const terminalPollRef   = useRef<ReturnType<typeof setInterval> | null>(null)
  const terminalTimeout   = useRef<ReturnType<typeof setTimeout> | null>(null)
  type CofState = 'idle' | 'charging' | 'approved' | 'declined'
  const [cofOrderId, setCofOrderId] = useState<string | null>(null)
  const [cofState,   setCofState]   = useState<CofState>('idle')
  const [cofMsg,     setCofMsg]     = useState('')

  function stopTerminalPolling() {
    if (terminalPollRef.current) { clearInterval(terminalPollRef.current); terminalPollRef.current = null }
    if (terminalTimeout.current) { clearTimeout(terminalTimeout.current);  terminalTimeout.current = null }
  }

  async function chargeTerminal(orderId: string) {
    if (terminalState !== 'idle') return
    const base = API_BASE
    try {
      setTerminalOrderId(orderId)
      setTerminalState('initiating')
      setTerminalMsg('')
      const initRes = await fetch(`${base}/api/amp-terminal-initiate`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ order_id: orderId }),
      })
      const initData = await initRes.json()
      if (!initRes.ok) throw new Error(initData.error || 'Failed to reach terminal')
      terminalReceiptId.current = initData.receipt_id
      setTerminalState('waiting')

      terminalTimeout.current = setTimeout(() => {
        stopTerminalPolling()
        setTerminalState('timeout')
      }, 60_000)

      terminalPollRef.current = setInterval(async () => {
        try {
          const pollRes = await fetch(`${base}/api/amp-terminal-poll`, {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ receipt_id: terminalReceiptId.current, order_id: orderId }),
          })
          const pollData = await pollRes.json()
          if (pollData.status === 'pending') return
          stopTerminalPolling()
          if (pollData.status === 'approved') {
            setTerminalState('approved')
            setTerminalMsg(`${t('orders.terminalApproved')} · ${pollData.card_type || ''} ···${pollData.last_four || ''}`)
            fetchCustomerDetail(id!).then(setData).catch(() => {})
          } else {
            setTerminalState('declined')
            setTerminalMsg(pollData.message || t('orders.terminalDeclined'))
          }
        } catch { /* network hiccup — keep polling */ }
      }, 3_000)
    } catch (e: any) {
      stopTerminalPolling()
      setTerminalState('idle')
      setTerminalOrderId(null)
      alert(e?.message || t('orders.terminalError'))
    }
  }

  function dismissTerminal() {
    stopTerminalPolling()
    setTerminalState('idle')
    setTerminalOrderId(null)
    setTerminalMsg('')
  }

  async function chargeCardOnFile(orderId: string, token: CardToken) {
    if (cofState !== 'idle') return
    const base = API_BASE
    try {
      setCofOrderId(orderId)
      setCofState('charging')
      setCofMsg('')
      const res = await fetch(`${base}/api/amp-card-on-file`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ order_id: orderId, token_id: token.id }),
      })
      const result = await res.json()
      if (!res.ok) throw new Error(result.error || t('orders.cofError'))
      if (result.status === 'approved') {
        setCofState('approved')
        setCofMsg(`${t('orders.terminalApproved')} · ${result.card_type || ''} ···${result.last_four || ''}`)
        fetchCustomerDetail(id!).then(setData).catch(() => {})
      } else {
        setCofState('declined')
        setCofMsg(result.message || t('orders.terminalDeclined'))
      }
    } catch (e: any) {
      setCofState('idle')
      setCofOrderId(null)
      alert(e?.message || t('orders.cofError'))
    }
  }

  useEffect(() => {
    (async () => {
      try {
        if (!id) { setErr('Missing id'); setLoading(false); return }
        setLoading(true); setErr(null)
        const [d, boot] = await Promise.all([fetchCustomerDetail(id), fetchBootstrap()])
        setData(d)
        setAmpHasTerminal(boot.ampHasTerminal ?? false)
      } catch (e: any) {
        setErr(e?.message || String(e))
      } finally {
        setLoading(false)
      }
    })()
  }, [id])

  useEffect(() => {
    const handler = () => { if (id) fetchCustomerDetail(id).then(setData).catch(() => {}) }
    window.addEventListener('qs-sale-completed', handler)
    return () => window.removeEventListener('qs-sale-completed', handler)
  }, [id])

  useEffect(() => {
    if (!showShareOrder) return
    listProducts().then(({ products }) => {
      setProductsNeedingPrice(products.filter(p => (p.category ?? 'product') === 'product' && p.price_amount == null))
    }).catch(() => {})
  }, [showShareOrder])

  // --- Helpers (no hooks here) ---
  async function generateOrderLink() {
    if (!id) return
    setGeneratingOrderLink(true)
    try {
      const base = API_BASE
      const res = await fetch(`${base}/api/customer-link`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ customer_id: id, type: 'order', lang: i18n.language }),
      })
      const j = await res.json()
      if (j.url) setOrderLink(j.url)
    } catch { /* non-critical */ }
    finally { setGeneratingOrderLink(false) }
  }

  function copyOrderLink() {
    if (!orderLink) return
    navigator.clipboard.writeText(orderLink).then(() => {
      setOrderLinkCopied(true)
      setTimeout(() => setOrderLinkCopied(false), 2000)
    })
  }

  async function generateBookingLink() {
    if (!id) return
    setGeneratingBookingLink(true)
    setBookingLinkError(null)
    try {
      const base = API_BASE
      const res = await fetch(`${base}/api/customer-link`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ customer_id: id, type: 'booking' }),
      })
      const j = await res.json()
      if (j.url) setBookingLink(j.url)
      else setBookingLinkError(j.error || t('customers.bookingLinkError'))
    } catch { setBookingLinkError(t('customers.bookingLinkError')) }
    finally { setGeneratingBookingLink(false) }
  }

  async function generatePaymentLink(orderId: string) {
    setGeneratingPaymentLink(true)
    setPaymentLinkUrl(null)
    try {
      const base = API_BASE
      const res = await fetch(`${base}/api/create-order-payment-link`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ order_id: orderId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to generate link')
      setPaymentLinkUrl(data.checkout_url)
    } catch (e: any) {
      alert(e?.message || 'Failed to generate payment link')
    } finally {
      setGeneratingPaymentLink(false)
    }
  }

  function copyPaymentLink() {
    if (!paymentLinkUrl) return
    navigator.clipboard.writeText(paymentLinkUrl).then(() => {
      setPaymentLinkCopied(true)
      setTimeout(() => setPaymentLinkCopied(false), 2000)
    })
  }

  function copyBookingLink() {
    if (!bookingLink) return
    navigator.clipboard.writeText(bookingLink).then(() => {
      setBookingLinkCopied(true)
      setTimeout(() => setBookingLinkCopied(false), 2000)
    })
  }

  const { fmtMoney, fmtIntMoney, fmtNumber } = useCurrency()
  const { timezone: printTimezone } = useLocale()
  const [printPreview, setPrintPreview] = useState<PrintPreview | null>(null)
  function phoneHref(p?: string) {
    const s = (p || '').replace(/[^\d+]/g, '')
    return s ? `tel:${s}` : undefined
  }

  function formatPhoneDisplay(p?: string): string {
  if (!p) return '—'
  const digits = p.trim().replace(/\D/g, '')
  if (!digits) return p

  // 2-digit country codes (subset of most common)
  const CC2 = new Set([
    '20','27','30','31','32','33','34','36','39','40','41','43','44','45',
    '46','47','48','49','51','52','53','54','55','56','57','58','60','61',
    '62','63','64','65','66','81','82','84','86','90','91','92','93','94',
    '95','98'
  ])

  const ccLen = digits.startsWith('1') ? 1 : CC2.has(digits.slice(0, 2)) ? 2 : 1
  const cc   = digits.slice(0, ccLen)
  const rest = digits.slice(ccLen)
  const parts = [rest.slice(0, 3), rest.slice(3, 6), rest.slice(6)].filter(Boolean)
  return `+${cc} ${parts.join(' ')}`
}

  const handleOrderClick = (order: any) => {
    setSelectedOrder(order)
    setShowOrderModal(true)
  }

  const handlePaymentClick = (payment: any) => {
    setSelectedPayment(payment)
    setShowPaymentModal(true)
  }

    const handleDeliveryIconClick = (order: any) => {
    setDeliveryOrder(order)
  }

  const handleDeliverySave = async (
    orderId: string,
    lines: { order_item_id: string; delivered_qty: number }[],
    deliveredAt?: string,
  ) => {
  try {
    setSavingDelivery(true)
    const base = API_BASE
    const res = await fetch(`${base}/api/orders-delivery`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify({
        order_id: orderId,
        lines,
        delivered_at: deliveredAt || null,
      }),
    })
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        throw new Error(`Failed to update delivery status (status ${res.status}) ${text?.slice(0,140)}`)
      }

      const updated = await res.json()

      setData(prev => {
        if (!prev) return prev
        return {
          ...prev,
          orders: prev.orders.map(order => {
            if (order.id !== orderId) return order
            const lineMap = Object.fromEntries(lines.map(l => [l.order_item_id, l.delivered_qty]))
            const updatedItems = (order.items ?? []).map((item: any) =>
              lineMap[item.id] !== undefined ? { ...item, delivered_qty: lineMap[item.id] } : item
            )
            return {
              ...order,
              items: updatedItems,
              delivered: updated.delivered,
              delivered_quantity: updated.delivered_quantity,
              delivered_at: updated.delivered_at,
              delivery_status: updated.delivery_status,
            }
          })
        }
      })

      setDeliveryOrder(null)
      setOrderModalRefreshKey(k => k + 1)
    } catch (e: any) {
      console.error('Failed to update delivery status:', e)
      alert(`Failed to update delivery status: ${e.message}`)
    } finally {
      setSavingDelivery(false)
    }
  }

  if (loading) return <div className="card page-normal"><p>{t('loading')}</p></div>
  // Not visible in the branches in view (neither theirs nor ordered from them)
  if (err && err.includes('status 404') && getSelectedBranchIds()) {
    return <div className="card page-normal"><p className="helper">{t('branchView.customerNotInView')}</p></div>
  }
  if (err) return <div className="card page-normal"><p style={{color:'var(--color-error)'}}>{t('error')} {err}</p></div>
  if (!data) return null

  const { customer, totals, orders, payments, hasPaymentProvider, tokens: customerTokens = [] } = data
  const addrLine1 = [customer.address1, customer.address2].filter(Boolean).join(', ')
  const addrLine2 = [customer.city, customer.state, customer.postal_code].filter(Boolean).join(' ')
  const isPartnerCustomer = customer.customer_type === 'Partner'

  // Order sorting. Date = the server's order (newest first). Custom = orders this
  // user has not placed yet first (newest first, so new orders show on top), then
  // their own order.
  const orderSort: 'date' | 'custom' = orderSortPick ?? (data.hasUserOrder ? 'custom' : 'date')
  const sortedOrders = orderSort === 'custom'
    ? [
        ...orders.filter(o => o.user_sort_order == null),
        ...orders.filter(o => o.user_sort_order != null)
          .sort((a, b) => (a.user_sort_order as number) - (b.user_sort_order as number)),
      ]
    : orders

  // Show 5 by default
  const shownOrders   = showAllOrders   ? sortedOrders : sortedOrders.slice(0, 5)

  // Dragging works with 5 or all shown. With 5, the hidden orders keep their place
  // after them; the whole list is saved, so every order is then placed.
  async function onReorderOrders(shownIds: string[]) {
    if (!data || !id) return
    const shownSet = new Set(shownIds)
    const ids = [...shownIds, ...sortedOrders.map(o => o.id).filter(oid => !shownSet.has(oid))]
    const pos = new Map(ids.map((oid, i) => [oid, i + 1]))
    const prev = data
    setData({ ...data, hasUserOrder: true, orders: data.orders.map(o => ({ ...o, user_sort_order: pos.get(o.id) ?? null })) })
    setOrderSortMsg('')
    try {
      await saveUserListOrder('customer_orders', ids, { customerId: id })
    } catch {
      setData(prev)
      setOrderSortMsg(t('sorting.saveFailed'))
    }
  }

  async function onResetOrderSort() {
    if (!data || !id) return
    try {
      await resetUserListOrder('customer_orders', { customerId: id })
      setData({ ...data, hasUserOrder: false, orders: data.orders.map(o => ({ ...o, user_sort_order: null })) })
      setOrderSortPick('date')
      setOrderSortMsg('')
    } catch {
      setOrderSortMsg(t('sorting.saveFailed'))
    }
  }
  const shownPayments = showAllPayments ? payments : payments.slice(0, 5)

  // Compute total paid per order from payments list
  const paidByOrderId: Record<string, number> = {}
  for (const p of payments) {
    const oid = (p as any).order_id
    if (oid) {
      paidByOrderId[oid] = (paidByOrderId[oid] || 0) + Number((p as any).amount)
    }
  }

  // Breakdown of owed amount by delivery status.
  // Step 1: split each order's gross amount by delivery ratio.
  // Step 2: apply total payments at aggregate level (delivered first).
  // This avoids per-order payment allocation which breaks when payments lack order_id.
  let deliveredGrossTotal = 0
  let notDeliveredGrossTotal = 0
  for (const o of orders) {
    const status = (o as any).delivery_status || ((o as any).delivered ? 'delivered' : 'not_delivered')
    const orderTotal = Number((o as any).total) || 0
    const deliveredRatio = status === 'delivered' ? 1
      : status === 'not_delivered' ? 0
      : Math.min(1, Math.max(0, (Number((o as any).delivered_quantity) || 0) / (Number((o as any).total_qty) || 1)))
    deliveredGrossTotal += orderTotal * deliveredRatio
    notDeliveredGrossTotal += orderTotal * (1 - deliveredRatio)
  }
  const totalPayments = Number((totals as any).total_payments) || 0
  const deliveredPaid = Math.min(totalPayments, deliveredGrossTotal)
  const notDeliveredPaid = totalPayments - deliveredPaid
  const deliveredReturnCredits = Number((totals as any).delivered_return_credits) || 0
  const notDeliveredReturnCredits = Number((totals as any).not_delivered_return_credits) || 0
  const deliveredOrdersTotal = Math.max(0, deliveredGrossTotal - deliveredPaid - deliveredReturnCredits)
  const notDeliveredOrdersTotal = Math.max(0, notDeliveredGrossTotal - notDeliveredPaid - notDeliveredReturnCredits)
  const availableStoreCredit = Number((totals as any).available_store_credit) || 0

  function openPrintDialog() {
    setPrintOptions({
      sections: [
        // Orders only by default; the other two are a tick away.
        { id: 'owed',     title: t('customerPrint.owedByCustomer'), selected: false },
        { id: 'orders',   title: t('customerPrint.orders'),         selected: true },
        { id: 'payments', title: t('customerPrint.payments'),       selected: false },
      ],
    })
  }

  /**
   * Builds the printout from the loaded data (every order and every payment) and
   * opens it in a new window, the same way Partner Detail prints.
   */
  function printCustomer(settings: PrintSettings, selectedIds: string[]) {
    const esc = (v: unknown) => String(v ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    const num = (v: unknown) => Number(v) || 0
    const fmtQty = (n: number) => fmtNumber(Math.round(n * 10000) / 10000)

    // Period, as YYYY-MM-DD strings in the tenant's timezone. order_date and
    // payment_date are DATE columns, so plain string comparison is exact.
    const today = todayYMD(printTimezone)
    let from = '', to = ''
    if (settings.customFrom || settings.customTo) { from = settings.customFrom ?? ''; to = settings.customTo ?? '' }
    else if (settings.currentMonth)    { from = monthStartYMD(today) }
    else if (settings.thisYear)        { from = `${today.slice(0, 4)}-01-01` }
    else if (settings.lastThreeMonths) { from = addMonthsYMD(today, -3) }
    else if (settings.lastMonth)       { from = monthStartYMD(addMonthsYMD(monthStartYMD(today), -1)); to = monthEndYMD(from) }
    const inPeriod = (d: string) => {
      const ymd = String(d ?? '').slice(0, 10)
      return (!from || ymd >= from) && (!to || ymd <= to)
    }
    const periodLabel = settings.customFrom || settings.customTo
      ? `${settings.customFrom ? formatDate(settings.customFrom) : ''}–${settings.customTo ? formatDate(settings.customTo) : ''}`
      : settings.currentMonth ? t('customerPrint.periodCurrentMonth')
      : settings.thisYear ? t('printDialog.thisYear')
      : settings.lastMonth ? t('printDialog.lastMonth')
      : settings.lastThreeMonths ? t('printDialog.lastThreeMonths')
      : t('printDialog.allTime')

    const newestFirst = settings.sortOrder !== 'asc'
    const byDate = (a: string, b: string) => newestFirst ? b.localeCompare(a) : a.localeCompare(b)

    // Order status, the same rule as everywhere else: delivered / partial /
    // not_delivered from the database. Pending = not fully delivered.
    const statusOf = (o: any): string =>
      o.delivery_status || (o.delivered ? 'delivered' : 'not_delivered')
    const sel = settings.orderSelection ?? 'all'
    const printOrders = (orders as any[])
      .filter(o => inPeriod(o.order_date))
      .filter(o => sel === 'all' || (sel === 'delivered' ? statusOf(o) === 'delivered' : statusOf(o) !== 'delivered'))
      .sort((a, b) => byDate(String(a.order_date), String(b.order_date)) ||
        (newestFirst ? num(b.order_no) - num(a.order_no) : num(a.order_no) - num(b.order_no)))

    // Per-line delivered quantity, always consistent with the order's status.
    // Lines on orders delivered before per-line tracking (db/39) store 0, so a
    // delivered order counts every line as delivered and a not-delivered order
    // none; a partial order uses the stored lines, or, if those are empty, spreads
    // the order-level quantity over its lines as orders-delivery.mjs does.
    const lineDelivered = (o: any, items: any[]): number[] => {
      const status = statusOf(o)
      if (status === 'delivered') return items.map(i => num(i.qty))
      if (status !== 'partial') return items.map(() => 0)
      const stored = items.map(i => Math.min(num(i.delivered_qty), num(i.qty)))
      if (stored.some(q => q > 0)) return stored
      let remaining = num(o.delivered_quantity)
      return items.map(i => { const share = Math.min(num(i.qty), Math.max(0, remaining)); remaining -= share; return share })
    }

    let ordersTotal = 0, qtyTotal = 0, deliveredTotal = 0, notDeliveredTotal = 0
    const orderRows = printOrders.map(o => {
      const items: any[] = Array.isArray(o.items) && o.items.length > 0 ? o.items : []
      if (items.length === 0) {
        return `<tr><td>${esc(formatDate(o.order_date))}</td><td>—</td><td class="num"></td><td class="num"></td><td class="num"></td><td class="num"></td><td class="num">${esc(fmtMoney(0))}</td></tr>`
      }
      const delivered = lineDelivered(o, items)
      return items.map((it, idx) => {
        const qty = num(it.qty)
        const amount = qty * num(it.unit_price)
        const notDelivered = Math.max(0, qty - delivered[idx])
        ordersTotal += amount
        qtyTotal += qty
        deliveredTotal += delivered[idx]
        notDeliveredTotal += notDelivered
        const cls = idx === items.length - 1 ? '' : ' class="cont"'
        return `<tr${cls}>
          <td>${idx === 0 ? esc(formatDate(o.order_date)) : ''}</td>
          <td>${esc(it.product_name ?? t('customerPrint.service'))}</td>
          <td class="num">${esc(fmtMoney(num(it.unit_price)))}</td>
          <td class="num">${esc(fmtQty(qty))}</td>
          <td class="num">${esc(fmtQty(delivered[idx]))}</td>
          <td class="num">${esc(fmtQty(notDelivered))}</td>
          <td class="num">${esc(fmtMoney(amount))}</td>
        </tr>`
      }).join('')
    }).join('')

    // Payments: the same signs as on the page — a payment reduces what is owed,
    // so it shows negative; a negative amount shows without a minus.
    const printPayments = (payments as any[])
      .filter(p => inPeriod(p.payment_date))
      .sort((a, b) => byDate(String(a.payment_date), String(b.payment_date)))
    const paymentsTotal = printPayments.reduce((s, p) => s - num(p.amount), 0)
    const paymentRows = printPayments.map(p => `<tr>
        <td>${esc(formatDate(p.payment_date))}</td>
        <td>${esc(tPaymentType(p.payment_type, t))}</td>
        <td>${esc(p.notes)}</td>
        <td class="num">${esc(fmtMoney(-num(p.amount)))}</td>
      </tr>`).join('')

    const showBreakdown = tenantConfig.ui.customerDetailOwedBreakdown && !tenantConfig.ui.multipleOrderRows
    const owedBlock = selectedIds.includes('owed') ? `
      <h2>${esc(t('customerPrint.owedByCustomer'))}</h2>
      <table><tbody>
        <tr class="strong"><td>${esc(t('customerDetail.totalOwedByCustomer'))}</td><td class="num">${esc(fmtMoney(num((totals as any).owed_to_me)))}</td></tr>
        ${showBreakdown ? `
          <tr class="sub"><td>${esc(t('customerDetail.thereofDelivered'))}</td><td class="num">${esc(fmtMoney(deliveredOrdersTotal))}</td></tr>
          <tr class="sub"><td>${esc(t('customerDetail.thereofNotDelivered'))}</td><td class="num">${esc(fmtMoney(notDeliveredOrdersTotal))}</td></tr>` : ''}
        ${availableStoreCredit > 0 ? `<tr class="sub"><td>${esc(t('customerPrint.storeCredit'))}</td><td class="num">${esc(fmtMoney(availableStoreCredit))}</td></tr>` : ''}
      </tbody></table>` : ''

    const selLabel = sel === 'pending' ? ` · ${t('printDialog.pendingOrders')}` : sel === 'delivered' ? ` · ${t('printDialog.deliveredOrders')}` : ''
    const ordersBlock = selectedIds.includes('orders') ? `
      <h2>${esc(t('customerPrint.orders') + selLabel)}</h2>
      <table>
        <thead><tr>
          <th>${esc(t('customerPrint.colDate'))}</th>
          <th>${esc(t('customerPrint.colProduct'))}</th>
          <th class="num">${esc(t('customerPrint.colPrice'))}</th>
          <th class="num">${esc(t('customerPrint.colQuantity'))}</th>
          <th class="num">${esc(t('customerPrint.colDelivered'))}</th>
          <th class="num">${esc(t('customerPrint.colNotDelivered'))}</th>
          <th class="num">${esc(t('customerPrint.colAmount'))}</th>
        </tr></thead>
        <tbody>
          ${orderRows || `<tr><td colspan="7" class="empty">${esc(t('customerPrint.noOrders'))}</td></tr>`}
        </tbody>
        ${orderRows ? `<tfoot><tr class="total-row"><td colspan="3">${esc(t('customerPrint.total'))}</td><td class="num">${esc(fmtQty(qtyTotal))}</td><td class="num">${esc(fmtQty(deliveredTotal))}</td><td class="num">${esc(fmtQty(notDeliveredTotal))}</td><td class="num">${esc(fmtMoney(ordersTotal))}</td></tr></tfoot>` : ''}
      </table>` : ''

    const paymentsBlock = selectedIds.includes('payments') ? `
      <h2>${esc(t('customerPrint.payments'))}</h2>
      <table>
        <thead><tr>
          <th>${esc(t('customerPrint.colDate'))}</th>
          <th>${esc(t('customerPrint.colType'))}</th>
          <th>${esc(t('customerPrint.colNotes'))}</th>
          <th class="num">${esc(t('customerPrint.colAmount'))}</th>
        </tr></thead>
        <tbody>
          ${paymentRows || `<tr><td colspan="4" class="empty">${esc(t('customerPrint.noPayments'))}</td></tr>`}
        </tbody>
        ${paymentRows ? `<tfoot><tr class="total-row"><td colspan="3">${esc(t('customerPrint.total'))}</td><td class="num">${esc(fmtMoney(paymentsTotal))}</td></tr></tfoot>` : ''}
      </table>` : ''

    const generated = new Date().toLocaleString(i18n.language, { timeZone: printTimezone })
    const html = `<!DOCTYPE html>
<html lang="${esc(i18n.language)}">
<head>
  <title>${esc(customer.name)}</title>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif; padding: 20px; color: #000; background: #fff; }
    .controls { display: flex; gap: 12px; margin-bottom: 20px; }
    .btn { padding: 10px 20px; border: 1px solid #ddd; border-radius: 6px; background: #f5f5f5; cursor: pointer; font-size: 14px; font-weight: 500; }
    .btn-primary { background: #2f6df6; color: white; border-color: #2f6df6; }
    h1 { font-size: 24px; margin-bottom: 4px; }
    h2 { font-size: 16px; font-weight: 600; margin: 24px 0 12px; }
    .subtitle { font-size: 14px; color: #666; margin-bottom: 8px; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; padding: 8px 6px; border-bottom: 2px solid #000; font-weight: 600; font-size: 13px; }
    td { padding: 8px 6px; border-bottom: 1px solid #ddd; font-size: 13px; vertical-align: top; }
    tr.cont td { border-bottom: none; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    tr.strong td { font-weight: 600; font-size: 15px; }
    tr.sub td { color: #555; }
    .empty { color: #888; }
    .total-row td { border-top: 2px solid #000; border-bottom: 2px solid #000; font-weight: 600; padding-top: 12px; padding-bottom: 12px; }
    @media (max-width: 600px) {
      body { padding: 10px; }
      th, td { padding: 6px 2px; font-size: 10.5px; }
      /* Headers may wrap ("Not delivered" on two lines) so the table fits a
         phone; the figures below stay on one line. */
      th.num { white-space: normal; }
      h1 { font-size: 20px; }
      h2 { font-size: 14px; }
    }
    @media print {
      body { padding: 0; }
      .controls { display: none; }
      thead { display: table-header-group; }
      tr { break-inside: avoid; }
    }
    @page { size: A4; margin: 12mm; }
  </style>
</head>
<body>
  <div class="controls">
    <button class="btn btn-primary" onclick="window.print()">${esc(t('customerPrint.print'))}</button>
    <button class="btn" onclick="window.close()">${esc(t('customerPrint.close'))}</button>
  </div>
  <h1>${esc(customer.name)}</h1>
  <div class="subtitle">${esc(t('customerPrint.generated', { date: generated }))} · ${esc(periodLabel)}</div>
  ${owedBlock}
  ${ordersBlock}
  ${paymentsBlock}
</body>
</html>`

    if (isMobileScreen()) {
      setPrintPreview({ html, title: customer.name, filename: `${customer.name} ${today}` })
      return
    }

    const printWindow = window.open('', '_blank')
    if (!printWindow) { alert(t('customerPrint.allowPopups')); return }
    const blob = new Blob([html], { type: 'text/html' })
    const url = URL.createObjectURL(blob)
    printWindow.location.href = url
    printWindow.onload = () => {
      URL.revokeObjectURL(url)
      printWindow.focus()
      const isDesktop = printWindow.matchMedia && !printWindow.matchMedia('(max-width: 768px)').matches
      if (isDesktop) printWindow.print()
    }
  }

  // Compact layout constants
  const DATE_COL = 55 // px (smaller; pulls middle text left)
  const LINE_GAP = 4  // tighter than default

  return (
    <div className="card page-normal" style={{paddingBottom: 12}}>
      {/* Header row: Name + Edit link */}
      <div style={{ display:'flex', alignItems:'center', gap:8, minWidth: 0 }}>
        <h3 style={{ margin:0, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
          {customer.name}
        </h3>
        <Link
          to={`/customers/${customer.id}/edit`}
          className="helper"
          style={{ whiteSpace:'nowrap', textDecoration:'none', color:'var(--accent)' }}
        >
          {t('edit')}
        </Link>
        <button
          onClick={openPrintDialog}
          className="helper"
          style={{ background:'none', border:'none', padding:0, cursor:'pointer', fontSize:14, lineHeight:1 }}
          title={t('printDialog.printToPdf')}
          aria-label={t('printDialog.printToPdf')}
        >
          🖨️
        </button>
        <div style={{ flex: 1 }} />
        <button
          onClick={() => navigate('/admin', { state: { openTab: 'ui-settings', uiSection: 'customer-detail' } })}
          title={t('customizeSection', 'Customize')}
          style={{
            background: 'none', border: 'none', padding: 4, cursor: 'pointer', flexShrink: 0,
            color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center',
            borderRadius: 6,
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="4" y1="6" x2="20" y2="6" />
            <circle cx="8" cy="6" r="2" fill="var(--bg)" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <circle cx="14" cy="12" r="2" fill="var(--bg)" />
            <line x1="4" y1="18" x2="20" y2="18" />
            <circle cx="9" cy="18" r="2" fill="var(--bg)" />
          </svg>
        </button>
        {tenantUi.showInfoIconsPages && (
          <button
            onClick={() => setShowPageInfo(v => !v)}
            style={{
              width: 20, height: 20, padding: 0, flexShrink: 0,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              borderRadius: '50%', cursor: 'pointer',
              background: 'var(--border, rgba(0,0,0,0.08))',
              border: '1px solid var(--border)',
              color: 'var(--text-secondary)', fontSize: 12, fontWeight: 700, lineHeight: 1,
            }}
          >i</button>
        )}
      </div>

      {showPageInfo && (
        <div style={{
          marginTop: 12, marginBottom: 4,
          background: 'var(--card, #fff)',
          border: '1px solid var(--border)', borderRadius: 8,
          padding: '16px 20px',
          display: 'flex', flexDirection: 'column', gap: 10,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>{ti('customerDetail.title')}</div>
            <button
              onClick={() => setShowPageInfo(false)}
              style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', fontSize: 18, cursor: 'pointer', lineHeight: 1, padding: 0 }}
            >✕</button>
          </div>
          <div style={{ fontSize: 14, color: 'var(--text)', lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {(['p1','p2','p3','p4','p5'] as const).map(k => (
              <p key={k} style={{ margin: 0 }}>{ti(`customerDetail.${k}`)}</p>
            ))}
          </div>
        </div>
      )}

      {showOrdersInfo && (
        <div style={{
          marginTop: 12, marginBottom: 4,
          background: 'var(--card, #fff)',
          border: '1px solid var(--border)', borderRadius: 8,
          padding: '16px 20px',
          display: 'flex', flexDirection: 'column', gap: 10,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>{ti('customerDetailOrders.title')}</div>
            <button
              onClick={() => setShowOrdersInfo(false)}
              style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', fontSize: 18, cursor: 'pointer', lineHeight: 1, padding: 0 }}
            >✕</button>
          </div>
          <div style={{ fontSize: 14, color: 'var(--text)', lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {(['p1','p2','p3','p4','p5','p6'] as const).map(k => (
              k === 'p2' ? (
                <p key={k} style={{ margin: 0 }}>
                  <Trans
                    i18nKey="customerDetailOrders.p2"
                    ns="info"
                    components={{
                      adminLink: <Link to="/admin" state={{ openTab: 'ui-settings' }} style={{ color: 'var(--accent)' }} onClick={() => setShowOrdersInfo(false)} />,
                    }}
                  />
                </p>
              ) : k === 'p3' ? (
                <p key={k} style={{ margin: 0 }}>
                  <Trans
                    i18nKey="customerDetailOrders.p3"
                    ns="info"
                    components={{
                      amber: <span style={{ color: '#f59e0b' }} />,
                      green: <span style={{ color: '#10b981' }} />,
                    }}
                  />
                </p>
              ) : (
                <p key={k} style={{ margin: 0 }}>{ti(`customerDetailOrders.${k}`)}</p>
              )
            ))}
          </div>
        </div>
      )}

      {showPaymentsInfo && (
        <div style={{
          marginTop: 12, marginBottom: 4,
          background: 'var(--card, #fff)',
          border: '1px solid var(--border)', borderRadius: 8,
          padding: '16px 20px',
          display: 'flex', flexDirection: 'column', gap: 10,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>{ti('customerDetailPayments.title')}</div>
            <button
              onClick={() => setShowPaymentsInfo(false)}
              style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', fontSize: 18, cursor: 'pointer', lineHeight: 1, padding: 0 }}
            >✕</button>
          </div>
          <div style={{ fontSize: 14, color: 'var(--text)', lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {(['p1','p2','p3'] as const).map(k => (
              <p key={k} style={{ margin: 0 }}>{ti(`customerDetailPayments.${k}`)}</p>
            ))}
          </div>
        </div>
      )}

      {paymentLinkUrl && (
        <div style={{ marginTop: 12, padding: '12px 14px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13 }}>
          <p style={{ margin: '0 0 8px', fontWeight: 500 }}>{t('customers.linkReady')}</p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input readOnly value={paymentLinkUrl}
              style={{ flex: 1, minWidth: 0, height: 36, fontSize: 12, padding: '0 8px' }}
              onFocus={e => e.target.select()} />
            <button type="button" onClick={copyPaymentLink}
              style={{ height: 36, padding: '0 14px', fontSize: 13, flexShrink: 0 }}>
              {paymentLinkCopied ? t('customers.copied') : t('customers.copyLink')}
            </button>
            <button type="button" onClick={() => setPaymentLinkUrl(null)}
              style={{ height: 36, padding: '0 14px', fontSize: 13, flexShrink: 0 }}>
              {t('close')}
            </button>
          </div>
        </div>
      )}

      {cofState !== 'idle' && (
        <div style={{
          marginTop: 12, padding: '12px 14px', borderRadius: 8, fontSize: 13,
          border: `1px solid ${cofState === 'approved' ? 'var(--color-success, #10b981)' : cofState === 'declined' ? 'var(--color-error)' : 'var(--line)'}`,
          display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
        }}>
          {cofState === 'charging' && <span style={{ color: 'var(--text-secondary)' }}>{t('orders.cofCharging')}</span>}
          {cofState === 'approved' && <span style={{ color: 'var(--color-success, #10b981)', fontWeight: 600 }}>✓ {cofMsg}</span>}
          {cofState === 'declined' && <span style={{ color: 'var(--color-error)', fontWeight: 600 }}>{t('orders.terminalDeclined')}: {cofMsg}</span>}
          <button onClick={() => { setCofState('idle'); setCofOrderId(null); setCofMsg('') }}
            style={{ height: 30, padding: '0 12px', fontSize: 12, marginLeft: 'auto' }}>
            {cofState === 'charging' ? t('cancel') : t('close')}
          </button>
        </div>
      )}

      {terminalState !== 'idle' && (
        <div style={{
          marginTop: 12, padding: '12px 14px', borderRadius: 8, fontSize: 13,
          border: `1px solid ${terminalState === 'approved' ? 'var(--color-success, #10b981)' : terminalState === 'declined' || terminalState === 'timeout' ? 'var(--color-error)' : 'var(--line)'}`,
          display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
        }}>
          {(terminalState === 'initiating' || terminalState === 'waiting') && (
            <span style={{ color: 'var(--text-secondary)' }}>
              {terminalState === 'initiating' ? t('orders.terminalConnecting') : t('orders.terminalWaiting')}
            </span>
          )}
          {terminalState === 'approved' && (
            <span style={{ color: 'var(--color-success, #10b981)', fontWeight: 600 }}>✓ {terminalMsg}</span>
          )}
          {terminalState === 'declined' && (
            <span style={{ color: 'var(--color-error)', fontWeight: 600 }}>{t('orders.terminalDeclined')}: {terminalMsg}</span>
          )}
          {terminalState === 'timeout' && (
            <span style={{ color: 'var(--color-error)' }}>{t('orders.terminalTimeout')}</span>
          )}
          <button onClick={dismissTerminal} style={{ height: 30, padding: '0 12px', fontSize: 12, marginLeft: 'auto' }}>
            {terminalState === 'waiting' || terminalState === 'initiating' ? t('cancel') : t('close')}
          </button>
        </div>
      )}

      {/* Unified action row — wraps to 3 per row on mobile (3×100px + 2×8px gap = 316px) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        {/* Default buttons — alphabetical: Message, New Invoice, New Order, New Payment */}
        {cfgShowConversation && (
          <Link to={`/customers/${customer.id}/conversation`} style={{ textDecoration: 'none' }}>
            <button className="primary" style={{ width: 100, height: 28, fontSize: 12, padding: '0 10px', borderRadius: 6, whiteSpace: 'nowrap' }}>
              {t('conversation.button')}
            </button>
          </Link>
        )}
        {cfgShowNewInvoice && (
          <Link
            to={`/invoices/create?customer_id=${customer.id}`}
            style={{ textDecoration: 'none' }}
          >
            <button className="primary" style={{ width: 100, height: 28, fontSize: 12, padding: '0 10px', borderRadius: 6, whiteSpace: 'nowrap' }}>
              {t('newInvoice')}
            </button>
          </Link>
        )}
        {cfgShowNewOrder && (
          <Link
            to={`/orders/new?customer_id=${customer.id}&customer_name=${encodeURIComponent(customer.name)}&return_to=customer&return_id=${customer.id}`}
            style={{ textDecoration: 'none' }}
          >
            <button className="primary" style={{ width: 100, height: 28, fontSize: 12, padding: '0 10px', borderRadius: 6, whiteSpace: 'nowrap' }}>
              {t('newOrder')}
            </button>
          </Link>
        )}
        {cfgShowNewPayment && (
          <Link
            to={`/payments?customer_id=${customer.id}&customer_name=${encodeURIComponent(customer.name)}&return_to=customer&return_id=${customer.id}`}
            style={{ textDecoration: 'none' }}
          >
            <button className="primary" style={{ width: 100, height: 28, fontSize: 12, padding: '0 10px', borderRadius: 6, whiteSpace: 'nowrap' }}>
              {t('newPayment')}
            </button>
          </Link>
        )}
        {cfgShowProjects && (
          <button
            type="button"
            className="primary"
            onClick={() => setShowProjects(true)}
            style={{ height: 28, fontSize: 12, padding: '0 10px', borderRadius: 6, whiteSpace: 'nowrap' }}
          >
            {t('projects.title')}
          </button>
        )}
        {cfgShowPurchaseOrders && (
          <button
            type="button"
            className="primary"
            onClick={() => setShowPoModal(true)}
            style={{ height: 28, fontSize: 12, padding: '0 10px', borderRadius: 6, whiteSpace: 'nowrap' }}
          >
            {t('tenantCustom.supplierDetailPurchaseOrders')}
          </button>
        )}
        {cfgShowTimeReport && (
          <button
            type="button"
            className="primary"
            onClick={() => setShowTimeReport(true)}
            style={{ height: 28, fontSize: 12, padding: '0 10px', borderRadius: 6, whiteSpace: 'nowrap' }}
          >
            {t('timeReport.title')}
          </button>
        )}
        {/* Non-default buttons — Log, New Booking, then share buttons together (alphabetical) */}
        {cfgShowLog && (
          <button
            type="button"
            className="primary"
            onClick={() => setShowLogModal(true)}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 100, height: 28, fontSize: 12, padding: '0 10px', borderRadius: 6, whiteSpace: 'nowrap' }}
          >
            {t('customerLog.button')}
          </button>
        )}
        {cfgShowNewBooking && (
          <Link
            to={`/bookings/new?customer_id=${customer.id}&customer_name=${encodeURIComponent(customer.name)}`}
            style={{ textDecoration: 'none' }}
          >
            <button className="primary" style={{ width: 100, height: 28, fontSize: 12, padding: '0 10px', borderRadius: 6, whiteSpace: 'nowrap' }}>
              {t('newBooking.title', 'New Booking')}
            </button>
          </Link>
        )}
        {cfgShowShareBooking && (
          <button
            type="button"
            onClick={() => {
              if (!showShareBooking) {
                setShowShareBooking(true)
                if (!bookingLink) generateBookingLink()
              } else {
                setShowShareBooking(false)
              }
            }}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: 100, height: 28, fontSize: 12, padding: '0 10px', borderRadius: 6, whiteSpace: 'nowrap' }}
          >
            <PlatformShareIcon platform={platform} />
            {t('customers.shareBookingShort')}
          </button>
        )}
        {cfgShowShareOrder && (
          <button
            type="button"
            onClick={() => {
              if (!showShareOrder) {
                setShowShareOrder(true)
                if (!orderLink) generateOrderLink()
              } else {
                setShowShareOrder(false)
              }
            }}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: 100, height: 28, fontSize: 12, padding: '0 10px', borderRadius: 6, whiteSpace: 'nowrap' }}
          >
            <PlatformShareIcon platform={platform} />
            {t('customers.shareOrderShort')}
          </button>
        )}
      </div>

      {/* Share booking expand panel */}
      {cfgShowShareBooking && showShareBooking && (
        <div style={{ marginTop: 10, padding: '12px 14px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13 }}>
          <p style={{ margin: '0 0 10px', color: 'var(--text-muted)' }}>{t('customers.shareBookingLine1')}</p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
            <input
              readOnly
              value={bookingLink ?? ''}
              placeholder={generatingBookingLink ? t('customers.generating') : ''}
              style={{ flex: 1, minWidth: 0, height: 36, fontSize: 12, padding: '0 8px' }}
              onFocus={e => e.target.select()}
            />
            <button type="button" onClick={copyBookingLink} disabled={!bookingLink} style={{ height: 36, padding: '0 14px', fontSize: 13, flexShrink: 0 }}>
              {bookingLinkCopied ? t('customers.copied') : t('customers.copyLink')}
            </button>
          </div>
          {bookingLinkError && (
            <p style={{ margin: '0 0 8px', color: 'var(--color-error)', fontSize: 12 }}>{bookingLinkError}</p>
          )}
          <p style={{ margin: '0 0 8px', color: 'var(--text-muted)' }}>{t('customers.shareBookingLine2')}</p>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
            {t('customers.shareBookingCustomizeText')}{' '}
            <button
              type="button"
              onClick={() => navigate('/admin', { state: { openBookingTab: true, openBookingSubTab: 'customer-booking', customerId: customer.id } })}
              style={{ background: 'none', border: 'none', padding: 0, color: 'var(--accent)', textDecoration: 'underline', cursor: 'pointer', fontSize: 13 }}
            >
              {t('customers.shareOrderCustomizeLink')}
            </button>
          </p>
        </div>
      )}

      {/* Share order expand panel */}
      {cfgShowShareOrder && showShareOrder && (
        <div style={{ marginTop: 10, padding: '12px 14px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13 }}>
          <p style={{ margin: '0 0 10px', color: 'var(--text-muted)' }}>{t('customers.shareOrderLine1')}</p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
            <input
              readOnly
              value={orderLink ?? ''}
              placeholder={generatingOrderLink ? t('customers.generating') : ''}
              style={{ flex: 1, minWidth: 0, height: 36, fontSize: 12, padding: '0 8px' }}
              onFocus={e => e.target.select()}
            />
            <button type="button" onClick={copyOrderLink} disabled={!orderLink} style={{ height: 36, padding: '0 14px', fontSize: 13, flexShrink: 0 }}>
              {orderLinkCopied ? t('customers.copied') : t('customers.copyLink')}
            </button>
          </div>
          {productsNeedingPrice.length > 0 && (
            <div style={{ marginBottom: 10, padding: '8px 10px', background: 'var(--color-warning-bg)', borderRadius: 6, fontSize: 12 }}>
              <p style={{ margin: '0 0 6px', color: 'var(--text-secondary)' }}>{t('customers.shareOrderMissingPrices')}</p>
              <ul style={{ margin: 0, paddingLeft: 16 }}>
                {productsNeedingPrice.map(p => (
                  <li key={p.id}>
                    <Link to={`/products/edit?type=product&id=${p.id}`} style={{ color: 'var(--accent)' }}>{p.name}</Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p style={{ margin: '0 0 8px', color: 'var(--text-muted)' }}>{t('customers.shareOrderLine2')}</p>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
            {t('customers.shareOrderCustomizeText')}{' '}
            <button
              type="button"
              onClick={() => navigate('/admin', { state: { openTab: 'order-page', openOrderSubTab: 'customer-order', customerId: customer.id } })}
              style={{ background: 'none', border: 'none', padding: 0, color: 'var(--accent)', textDecoration: 'underline', cursor: 'pointer', fontSize: 13 }}
            >
              {t('customers.shareOrderCustomizeLink')}
            </button>
          </p>
        </div>
      )}

      {/* Collapsible info */}
      <div style={{ marginTop: 12 }}>
        {!showInfo ? (
            <button
              className="helper"
              onClick={() => setShowInfo(true)}
              style={{ background:'transparent', border:'none', padding:0, cursor:'pointer' }}
            >
              {t('showInfo')}
            </button>
          ) : (
            <div>
              <button
                className="helper"
                onClick={() => setShowInfo(false)}
                style={{ background:'transparent', border:'none', padding:0, cursor:'pointer' }}
              >
                {t('hideInfo')}
              </button>

              <div style={{ marginTop: 10 }}>
                <div className="helper">{t('customerDetail.type')}</div>
                <div>{customer.customer_type === 'Partner' ? 'Partner' : directLabel}</div>
              </div>

              <div style={{ marginTop: 12 }}>
                <div className="helper">{t('customerDetail.shippingCost')}</div>
                <div>{fmtMoney((customer as any).shipping_cost ?? 0)}</div>
              </div>

              {/* ✨ NEW: Company name */}
              <div style={{ marginTop: 12 }}>
                <div className="helper">{t('contact.title')}</div>
                <div>{customer.company_name || '—'}</div>
              </div>
              {/* ✨ END NEW */}

              <div style={{ marginTop: 12 }}>
                <div className="helper">{t('phone')}</div>
                <div>{customer.phone ? <a href={phoneHref(customer.phone)}>{formatPhoneDisplay(customer.phone)}</a> : '—'}</div>
              </div>

              <div style={{ marginTop: 12 }}>
                <div className="helper">{t('email')}</div>
                <div>{customer.email ? <a href={`mailto:${customer.email}`}>{customer.email}</a> : '—'}</div>
              </div>

              <div style={{ marginTop: 12 }}>
                <div className="helper">{t('address')}</div>
                <div>
                  {addrLine1 || addrLine2 || customer.country ? (
                    <>
                      {addrLine1 && <div>{addrLine1}</div>}
                      {addrLine2 && <div>{addrLine2}</div>}
                      {customer.country && <div>{COUNTRIES.find(c => c.code === customer.country)?.name ?? customer.country}</div>}
                    </>
                  ) : '—'}
                </div>
              </div>
            </div>
          )}
      </div>

      {/* Total owed by customer */}
      <div style={{ borderTop: '1px solid var(--separator)', margin: '16px 0' }} />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '4px 8px', alignItems: 'center' }}>
        <div style={{ fontWeight: 600, color: 'var(--text)' }}>{t('customerDetail.totalOwedByCustomer')}</div>
        <div style={{ textAlign: 'right', fontWeight: 700, fontSize: 18 }}>{fmtMoney((totals as any).owed_to_me)}</div>
        {tenantConfig.ui.customerDetailOwedBreakdown && !tenantConfig.ui.multipleOrderRows && (<>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{t('customerDetail.thereofDelivered')}</div>
          <div style={{ textAlign: 'right', fontSize: 13, color: 'var(--text-secondary)' }}>{fmtMoney(deliveredOrdersTotal)}</div>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{t('customerDetail.thereofNotDelivered')}</div>
          <div style={{ textAlign: 'right', fontSize: 13, color: 'var(--text-secondary)' }}>{fmtMoney(notDeliveredOrdersTotal)}</div>
        </>)}
        {availableStoreCredit > 0 && (<>
          <div style={{ fontSize: 13, color: 'var(--color-success, #10b981)', fontWeight: 500 }}>Store credit available</div>
          <div style={{ textAlign: 'right', fontSize: 13, color: 'var(--color-success, #10b981)', fontWeight: 600 }}>{fmtMoney(availableStoreCredit)}</div>
        </>)}
      </div>
      <div style={{ borderTop: '1px solid var(--separator)', margin: '16px 0' }} />

      {/* Recent orders */}
      <div style={{ marginTop: 20 }}>
        <div style={{display:'flex', justifyContent:'space-between', alignItems:'center'}}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <h4 style={{margin:0}}>{t('customerDetail.recentOrders')}</h4>
            {tenantUi.showInfoIconsPages && (
              <button
                onClick={() => setShowOrdersInfo(v => !v)}
                style={{
                  width: 20, height: 20, padding: 0, flexShrink: 0,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  borderRadius: '50%', cursor: 'pointer',
                  background: 'var(--border, rgba(0,0,0,0.08))',
                  border: '1px solid var(--border)',
                  color: 'var(--text-secondary)', fontSize: 12, fontWeight: 700, lineHeight: 1,
                }}
              >i</button>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {orders.length > 5 && (
              <button
                className="helper"
                onClick={() => setShowAllOrders(v => !v)}
                style={{ background:'transparent', border:'none', padding:0, cursor:'pointer' }}
              >
                {showAllOrders ? t('showLess') : t('showAllOrders')}
              </button>
            )}
            {orders.length > 1 && (
              <select aria-label={t('sortBy')} value={orderSort}
                onChange={e => { setOrderSortPick(e.target.value as 'date' | 'custom'); setOrderSortMsg('') }}
                style={{ height: 'calc(var(--control-h) * 0.67)', borderRadius: 8, padding: '0 10px' }}>
                <option value="date">{t('sorting.date')}</option>
                <option value="custom">{t('sorting.custom')}</option>
              </select>
            )}
          </div>
        </div>

        {/* The how-to only when the user picks Custom (when it is the default on
            arrival, no sorting text). Reset whenever Custom shows the user's own
            order; it goes back to Date, which is then this customer's default. */}
        {orderSort === 'custom' && (orderSortPick === 'custom' || data.hasUserOrder) && (
          <div className="drag-hint">
            {orderSortPick === 'custom' && t('sorting.dragHint')}
            {orderSortPick === 'custom' && data.hasUserOrder && ' · '}
            {data.hasUserOrder && <button type="button" onClick={onResetOrderSort}>{t('sorting.resetOwn')}</button>}
          </div>
        )}
        {orderSortMsg && <div className="drag-hint" style={{ color: 'var(--color-error)' }}>{orderSortMsg}</div>}

        {orders.length === 0 ? <p className="helper">{t('noOrdersYet')}</p> : (
          <DragSortList items={shownOrders} enabled={orderSort === 'custom'} onReorder={onReorderOrders} renderItem={(o) => {

              const items: Array<{ product_name: string | null; qty: number; unit_price: number }> =
                Array.isArray((o as any).items) && (o as any).items.length > 0
                  ? (o as any).items
                  : []

              const itemLine = (item: { product_name: string | null; qty: number; unit_price: number }) => {
                if (compactOrderRows) {
                  return `${item.product_name ?? 'Service'} / ${fmtNumber(item.qty)}`
                }
                const suffix = !excludePartnerShareRows && isPartnerCustomer && (o as any).partner_amount != null && items.indexOf(item) === 0
                  ? ` / ${fmtIntMoney((o as any).partner_amount)}`
                  : ''
                return `${item.product_name ?? 'Service'} / ${fmtNumber(item.qty)} / ${fmtMoney(item.unit_price ?? 0)}${suffix}`
              }

              const hasNotes = (o as any).notes && (o as any).notes.trim()
              const orderTotal = Number((o as any).total) || 0
              const paid = paidByOrderId[o.id] || 0
              const orderColor = paid >= orderTotal && orderTotal > 0
                ? '#10b981'
                : paid > 0 && paid < orderTotal
                  ? '#f59e0b'
                  : undefined

              const deliveryIcon = (() => {
                const status = (o as any).delivery_status || ((o as any).delivered ? 'delivered' : 'not_delivered')
                const deliveredQty = (o as any).delivered_quantity ?? 0
                const totalQty = (o as any).total_qty ?? 0
                let symbol = '○', color = '#d1d5db', title = t('notDelivered')
                if (status === 'delivered') { symbol = '✓'; color = '#10b981'; title = t('customerDetail.deliveredInFull') }
                else if (status === 'partial') { symbol = '◐'; color = '#f59e0b'; title = t('customerDetail.partiallyDelivered', { delivered: deliveredQty, total: totalQty }) }
                return (
                  <div style={{ width: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', alignSelf: 'start' }}>
                    <button onClick={(e) => { e.stopPropagation(); handleDeliveryIconClick(o) }}
                      style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 0 }} title={title}>
                      {status === 'not_delivered'
          ? <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 16, height: 16 }}>
              <span style={{ display: 'inline-block', width: 13, height: 13, borderRadius: '50%', border: `1.5px solid ${color}` }} />
            </span>
          : <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 16, height: 16, fontSize: 16, lineHeight: 1, color }}>{symbol}</span>
        }
                    </button>
                  </div>
                )
              })()

              const itemDeliveryIcon = (item: { qty: number; delivered_qty?: number | null }) => {
                const dqty = Number(item.delivered_qty ?? 0)
                const total = Number(item.qty) || 0
                let symbol = '', color = '#d1d5db'
                if (dqty >= total && total > 0) { symbol = '✓'; color = '#10b981' }
                else if (dqty > 0) { symbol = '◐'; color = '#f59e0b' }
                const inner = symbol
                  ? <span style={{ fontSize: 11, lineHeight: 1, color }}>{symbol}</span>
                  : <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', border: `1.5px solid ${color}` }} />
                return (
                  <div style={{ width: 18, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <button onClick={(e) => { e.stopPropagation(); handleDeliveryIconClick(o) }}
                      style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 0 }}>
                      {inner}
                    </button>
                  </div>
                )
              }

              return (
                <div key={o.id} onClick={() => handleOrderClick(o)} {...stripe((o as any).branch_id, undefined, { borderBottom: '1px solid var(--line)', paddingTop: 12, paddingBottom: 12, cursor: 'pointer' })}>
                  {/* Header row: date | icon | order# (or first item when order# hidden) | total */}
                  <div style={{ display: 'grid', gridTemplateColumns: `${DATE_COL}px 20px 1fr auto`, columnGap: 8, alignItems: 'center' }}>
                    <div className="helper">{formatDate((o as any).order_date)}</div>
                    {deliveryIcon}
                    {showOrderNumber
                      ? <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                          <span className="helper" style={{ whiteSpace: 'nowrap' }}>#{orderRef((o as any))}</span>
                          {(o as any).return_count > 0 && (() => {
                            const totalQtyReturned = Number((o as any).total_qty_returned) || 0
                            const totalQty = Number((o as any).total_qty) || 1
                            const fullyReturned = totalQtyReturned >= totalQty
                            return <span style={{ fontSize: 11, color: fullyReturned ? 'var(--color-error, #ef4444)' : '#f59e0b', whiteSpace: 'nowrap' }}>↩</span>
                          })()}
                        </div>
                      : <div className="helper" onClick={() => handleOrderClick(o)}
                          onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--panel)'}
                          onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                          style={{ cursor: 'pointer', lineHeight: '1.4' }}>
                          {items.length > 0 ? itemLine(items[0]) : t('customerDetail.orderLines', { count: 0 })}
                          {(o as any).return_count > 0 && (() => {
                            const totalQtyReturned = Number((o as any).total_qty_returned) || 0
                            const totalQty = Number((o as any).total_qty) || 1
                            const fullyReturned = totalQtyReturned >= totalQty
                            return <span style={{ fontSize: 10, color: fullyReturned ? 'var(--color-error, #ef4444)' : '#f59e0b', marginLeft: 4 }}>↩</span>
                          })()}
                        </div>
                    }
                    <div className="helper"
                      onClick={orderTotal > paid && orderTotal > 0 ? (e) => {
                        e.stopPropagation()
                        if (!hasPaymentProvider) {
                          const balance = orderTotal - paid
                          navigate(`/payments?customer_id=${customer.id}&customer_name=${encodeURIComponent(customer.name)}&order_id=${o.id}&amount=${balance}&return_to=customer&return_id=${customer.id}`)
                        } else {
                          setPaymentMenuOrderId(prev => prev === o.id ? null : o.id)
                        }
                      } : undefined}
                      onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--panel)'}
                      onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                      style={{ textAlign: 'right', cursor: orderTotal > paid && orderTotal > 0 ? 'pointer' : 'default', color: orderColor, position: 'relative' }}>
                      {fmtMoney(orderTotal)}
                      {paymentMenuOrderId === o.id && (
                        <>
                          <div
                            style={{ position: 'fixed', inset: 0, zIndex: 49 }}
                            onClick={(e) => { e.stopPropagation(); setPaymentMenuOrderId(null) }}
                          />
                          <div style={{
                            position: 'absolute', right: 0, top: '100%', marginTop: 4, zIndex: 50,
                            background: 'var(--card, #1e2130)',
                            border: '1px solid var(--border)', borderRadius: 8,
                            boxShadow: '0 4px 16px rgba(0,0,0,0.3)',
                            minWidth: 190, padding: '4px 0',
                            textAlign: 'left',
                          }}>
                            {[
                              { label: t('customers.registerPayment'), action: () => {
                                setPaymentMenuOrderId(null)
                                const balance = Math.max(0, orderTotal - paid)
                                const amount = balance > 0 ? balance : orderTotal
                                navigate(`/payments?customer_id=${customer.id}&customer_name=${encodeURIComponent(customer.name)}&order_id=${o.id}&amount=${amount}&return_to=customer&return_id=${customer.id}`)
                              }, show: true },
                              { label: generatingPaymentLink ? t('customers.generating') : t('customers.createPaymentLink'), action: () => {
                                setPaymentMenuOrderId(null)
                                generatePaymentLink(o.id)
                              }, show: true },
                              ...(ampHasTerminal && orderTotal > paid ? [{
                                label: terminalState !== 'idle' && terminalOrderId === o.id
                                  ? t('orders.terminalWaiting')
                                  : t('orders.chargeTerminal'),
                                action: () => {
                                  setPaymentMenuOrderId(null)
                                  chargeTerminal(o.id)
                                },
                                show: true,
                              }] : []),
                              ...(customerTokens.length > 0 && orderTotal > paid ? [{
                                label: cofState !== 'idle' && cofOrderId === o.id
                                  ? t('orders.cofCharging')
                                  : `${t('orders.chargeCardOnFile')} · ${customerTokens[0].card_type || ''} ···${customerTokens[0].last_four || ''}`,
                                action: () => {
                                  setPaymentMenuOrderId(null)
                                  chargeCardOnFile(o.id, customerTokens[0])
                                },
                                show: true,
                              }] : []),
                            ].filter(item => item.show).map(item => (
                              <button
                                key={item.label}
                                onClick={(e) => { e.stopPropagation(); item.action() }}
                                disabled={generatingPaymentLink || (terminalState !== 'idle' && terminalOrderId === o.id)}
                                style={{
                                  display: 'block', width: '100%',
                                  padding: '9px 14px', background: 'transparent',
                                  border: 'none', textAlign: 'left',
                                  cursor: 'pointer', fontSize: 13,
                                  color: 'var(--text)', whiteSpace: 'nowrap',
                                }}
                                onMouseEnter={(e) => e.currentTarget.style.background = 'var(--panel)'}
                                onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                              >
                                {item.label}
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Item rows: all items when order# shown; items[1:] when first item is on header row */}
                  {(showOrderNumber ? (items.length > 0 ? items : [null]) : items.slice(1)).map((item, idx) => (
                    <div key={idx} style={{ display: 'grid', gridTemplateColumns: `${DATE_COL}px 20px 1fr auto`, columnGap: 8, marginTop: LINE_GAP }}>
                      <div />{item ? itemDeliveryIcon(item) : <div />}
                      <div className="helper" onClick={() => handleOrderClick(o)}
                        onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--panel)'}
                        onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                        style={{ cursor: 'pointer', lineHeight: '1.4' }}>
                        {item ? itemLine(item) : t('customerDetail.orderLines', { count: 0 })}
                        {item && Number((item as any).qty_returned) > 0 && (() => {
                          const fullyReturned = Number((item as any).qty_returned) >= Number((item as any).qty)
                          return <span style={{ fontSize: 10, color: fullyReturned ? 'var(--color-error, #ef4444)' : '#f59e0b', marginLeft: 4 }}>↩</span>
                        })()}
                      </div>
                      <div />
                    </div>
                  ))}

                  {/* Notes row */}
                  {hasNotes && !compactOrderRows && (
                    <div style={{ display: 'grid', gridTemplateColumns: `${DATE_COL}px 20px 1fr auto`, columnGap: 8, marginTop: LINE_GAP }}>
                      <div /><div />
                      <div className="helper" onClick={() => handleOrderClick(o)}
                        onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--panel)'}
                        onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                        style={{ cursor: 'pointer', lineHeight: '1.4' }}>
                        {(o as any).notes}
                      </div>
                      <div />
                    </div>
                  )}
                </div>
              )
            }} />
        )}
      </div>

      {/* Recent payments */}
      <div style={{ marginTop: 20 }}>
        <div style={{display:'flex', justifyContent:'space-between', alignItems:'center'}}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <h4 style={{margin:0}}>{t('customerDetail.recentPayments')}</h4>
            {tenantUi.showInfoIconsPages && (
              <button
                onClick={() => setShowPaymentsInfo(v => !v)}
                style={{
                  width: 20, height: 20, padding: 0, flexShrink: 0,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  borderRadius: '50%', cursor: 'pointer',
                  background: 'var(--border, rgba(0,0,0,0.08))',
                  border: '1px solid var(--border)',
                  color: 'var(--text-secondary)', fontSize: 12, fontWeight: 700, lineHeight: 1,
                }}
              >i</button>
            )}
          </div>
          {payments.length > 5 && (
            <button
              className="helper"
              onClick={() => setShowAllPayments(v => !v)}
              style={{ background:'transparent', border:'none', padding:0, cursor:'pointer' }}
            >
              {showAllPayments ? t('showLess') : t('showAllPayments')}
            </button>
          )}
        </div>

        {payments.length === 0 ? <p className="helper">{t('noPaymentsYet')}</p> : (
          <div style={{display:'grid'}}>
            {shownPayments.map(p => {
              const hasNotes = (p as any).notes && (p as any).notes.trim()
              const amt = Number((p as any).amount) || 0
              // Display rule:
              //  - positive amounts => "-xx.xx" (reduce what’s owed)
              //  - negative amounts => "xx.xx"  (do NOT show a minus)
              const amountDisplay = amt < 0
                ? fmtMoney(Math.abs(amt))
                : fmtMoney(-Math.abs(amt))

              return (
                <div
                  key={p.id}
                  {...stripe((p as any).branch_id, undefined, {
                    borderBottom:'1px solid var(--line)',
                    paddingTop: '12px',
                    paddingBottom: '12px'
                  })}
                >
                  <div
                    style={{
                      display:'grid',
                      gridTemplateColumns: showOrderNumber
                        ? `${DATE_COL}px 20px minmax(24px, max-content) 1fr auto`
                        : `${DATE_COL}px 20px 1fr auto`,
                      columnGap: 8,
                      rowGap: LINE_GAP,
                    }}
                  >
                    {/* DATE */}
                    <div className="helper">{formatDate((p as any).payment_date)}</div>

                    {/* EMPTY COLUMN for alignment with orders delivery icon column */}
                    <div></div>

                    {/* ORDER # — own column when showOrderNumber, inline otherwise */}
                    {showOrderNumber && (
                      <div className="helper" style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                        {(p as any).order_no ? `#${orderRef((p as any))}` : ''}
                      </div>
                    )}

                    {/* TYPE */}
                    <div
                      className="helper"
                      onClick={() => handlePaymentClick(p)}
                      onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--panel)'}
                      onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                      style={{ cursor: 'pointer', lineHeight: '1.4' }}
                    >
                      {tPaymentType((p as any).payment_type, t)}{!showOrderNumber && (p as any).order_no ? ` · #${orderRef((p as any))}` : ''}
                    </div>

                    {/* AMOUNT with conditional sign, 2 decimals */}
                    <div 
                      className="helper" 
                      onClick={() => handlePaymentClick(p)}
                      onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--panel)'}
                      onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                      style={{textAlign:'right', cursor: 'pointer'}}
                    >
                      {amountDisplay}
                    </div>
                  </div>

                  {/* NOTES ROW */}
                  {hasNotes && (
                    <div
                      style={{
                        display:'grid',
                        gridTemplateColumns: showOrderNumber
                          ? `${DATE_COL}px 20px minmax(24px, max-content) 1fr auto`
                          : `${DATE_COL}px 20px 1fr auto`,
                        columnGap: 8,
                        rowGap: LINE_GAP,
                        marginTop: 4
                      }}
                    >
                      <div></div><div></div>{showOrderNumber && <div></div>}
                      <div
                        className="helper"
                        onClick={() => handlePaymentClick(p)}
                        onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--panel)'}
                        onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                        style={{ cursor: 'pointer', lineHeight: '1.4' }}
                      >
                        {(p as any).notes}
                      </div>
                      <div></div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {data?.customer && showProjects && (
        <CustomerProjectsModal
          isOpen
          onClose={() => setShowProjects(false)}
          customerId={data.customer.id}
          customerName={data.customer.name}
        />
      )}
      {data?.customer && showTimeReport && (
        <CustomerTimeReportModal
          isOpen
          onClose={() => setShowTimeReport(false)}
          customerId={data.customer.id}
          customerName={data.customer.name}
          customerBranchId={(data.customer as any).branch_id ?? null}
          onBilled={() => { if (id) fetchCustomerDetail(id).then(setData).catch(() => {}) }}
        />
      )}
      {data?.customer && (
        <PurchaseOrderModal
          isOpen={showPoModal}
          onClose={() => setShowPoModal(false)}
          customerId={data.customer.id}
          customerName={data.customer.name}
          onSaved={() => {}}
        />
      )}

            <OrderDetailModal
        isOpen={showOrderModal}
        onClose={() => {
          setShowOrderModal(false)
          if (returnVoidedRef.current) {
            returnVoidedRef.current = false
            fetchCustomerDetail(id!).then(setData).catch(() => {})
          }
        }}
        order={selectedOrder}
        customerName={data?.customer?.name}
        customerId={id}
        refreshKey={orderModalRefreshKey}
        onReturnVoided={(voidedItems) => {
          returnVoidedRef.current = true
          const voidedOrderId = (selectedOrder as any)?.id
          if (!voidedOrderId) return
          setData(prev => {
            if (!prev) return prev
            return {
              ...prev,
              orders: prev.orders.map((o: any) => {
                if (o.id !== voidedOrderId) return o
                const updatedItems = (o.items || []).map((item: any) => {
                  const ri = voidedItems.find(v => v.order_item_id === item.id)
                  if (!ri) return item
                  return { ...item, qty_returned: Math.max(0, Number(item.qty_returned) - Number(ri.qty_returned)) }
                })
                const newTotalQtyReturned = updatedItems.reduce((sum: number, item: any) => sum + (Number(item.qty_returned) || 0), 0)
                return {
                  ...o,
                  items: updatedItems,
                  return_count: Math.max(0, (Number(o.return_count) || 1) - 1),
                  total_qty_returned: newTotalQtyReturned,
                }
              }),
            }
          })
        }}
      />

      <PaymentDetailModal
        isOpen={showPaymentModal}
        onClose={() => setShowPaymentModal(false)}
        payment={selectedPayment}
        isPartnerPayment={false}
      />

      {data && (
        <CustomerLogModal
          isOpen={showLogModal}
          onClose={() => setShowLogModal(false)}
          customerId={data.customer.id}
          customerName={data.customer.name}
        />
      )}

      {/* DELIVERY MODAL (tri-state) */}
      {deliveryOrder && (
        <DeliveryModal
          order={deliveryOrder}
          saving={savingDelivery}
          onClose={() => setDeliveryOrder(null)}
          onSave={handleDeliverySave}
        />
      )}

      {printPreview && <DocPreview doc={printPreview} onClose={() => setPrintPreview(null)} />}
      <PrintDialog
        isOpen={!!printOptions}
        onClose={() => setPrintOptions(null)}
        options={printOptions}
        onPrint={printCustomer}
        defaultPeriod="all"
        sortMode="orderDate"
        orderSelection
        defaultOrderSelection="pending"
      />
    </div>
  )
}
function DeliveryModal({
  order,
  saving,
  onClose,
  onSave,
}: {
  order: any
  saving: boolean
  onClose: () => void
  onSave: (orderId: string, lines: { order_item_id: string; delivered_qty: number }[], deliveredAt?: string) => void
}) {
  const { t } = useTranslation()
  const { timezone } = useLocale()
  const items: any[] = order.items ?? []

  const [events, setEvents] = useState<any[]>([])
  useEffect(() => {
    if (!order?.id) return
    const base = API_BASE
    fetch(`${base}/api/order?id=${order.id}`, { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(data => {
        const evts: any[] = data.delivery_events || []
        // Compute how much was added or removed in each event (evts is ASC from server)
        const withDelta = evts.map((ev, i) => ({
          ...ev,
          delta: Number(ev.delivered_quantity) - (i > 0 ? Number(evts[i - 1].delivered_quantity) : 0),
        }))
        setEvents(withDelta.reverse()) // latest on top
      })
      .catch(() => {})
  }, [order?.id])
  const isMulti = items.length > 1

  // Per-item input state keyed by order_item_id
  const [inputValues, setInputValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {}
    for (const item of items) {
      const current = Number(item.delivered_qty ?? 0)
      // Fallback: if line has no delivered_qty but order is fully delivered, show full qty
      const fallback = (item.delivered_qty == null && order.delivered) ? Number(item.qty) : current
      init[item.id] = String(fallback)
    }
    // Single-product fallback when items array is empty (legacy data)
    if (items.length === 0) init['__legacy__'] = String(order.delivered_quantity ?? (order.delivered ? (order.total_qty ?? 0) : 0))
    return init
  })

  const [deliveredAt, setDeliveredAt] = useState<string>(order.delivered_at ?? todayYMD(timezone))
  const hasInteracted = useRef(false)

  function touchDate() {
    if (!hasInteracted.current) {
      hasInteracted.current = true
      setDeliveredAt(todayYMD(timezone))
    }
  }

  function clamp(val: string, max: number) {
    const n = Number(val)
    return Number.isFinite(n) ? Math.max(0, Math.min(n, max)) : 0
  }

  // Aggregate totals for status label
  const totalOrdered = items.reduce((s, i) => s + Number(i.qty), 0) || Number(order.total_qty ?? 0)
  const totalDelivered = items.length > 0
    ? items.reduce((s, i) => s + clamp(inputValues[i.id] ?? '0', Number(i.qty)), 0)
    : clamp(inputValues['__legacy__'] ?? '0', totalOrdered)

  let statusLabel = t('notDelivered')
  if (totalDelivered === 0) statusLabel = t('notDelivered')
  else if (totalDelivered >= totalOrdered) statusLabel = t('customerDetail.deliveredInFullStatus')
  else statusLabel = t('customerDetail.partiallyDelivered', { delivered: totalDelivered, total: totalOrdered })

  function buildLines() {
    if (items.length === 0) return [] // legacy — caller falls back to delivered_quantity
    return items.map(item => ({
      order_item_id: item.id,
      delivered_qty: clamp(inputValues[item.id] ?? '0', Number(item.qty)),
    }))
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.25)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 50,
      }}
      onClick={onClose}
    >
      <div
        className="card"
        style={{ maxWidth: 400, width: '90%', padding: 16 }}
        onClick={(e) => e.stopPropagation()}
      >
        <h4 style={{ marginTop: 0, marginBottom: 8 }}>{t('customerDetail.updateDelivery')}</h4>

        <div className="helper" style={{ marginBottom: 12 }}>
          Order #{orderRef(order) || order.id}
        </div>

        {isMulti ? (
          /* Multi-product: one row per line */
          <div style={{ marginBottom: 8 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: '4px 8px', alignItems: 'center', marginBottom: 4 }}>
              <div />
              <div className="helper" style={{ textAlign: 'right' }}>{t('customerDetail.orderedHeader')}</div>
              <div className="helper" style={{ textAlign: 'right' }}>{t('customerDetail.deliveredHeader')}</div>
            </div>
            {items.map(item => {
              const max = Number(item.qty)
              const val = inputValues[item.id] ?? '0'
              return (
                <div key={item.id} style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: '4px 8px', alignItems: 'center', marginBottom: 6 }}>
                  <div style={{ fontSize: 14 }}>{item.product_name}</div>
                  <div style={{ textAlign: 'right', fontSize: 14 }}>{max}</div>
                  <input
                    type="number"
                    min={0}
                    max={max}
                    value={val}
                    onChange={(e) => { touchDate(); setInputValues(prev => ({ ...prev, [item.id]: e.target.value })) }}
                    onFocus={(e) => { touchDate(); if (e.target.value === '0') setInputValues(prev => ({ ...prev, [item.id]: '' })) }}
                    style={{ width: 64, textAlign: 'right' }}
                  />
                </div>
              )
            })}
            <div style={{ display: 'flex', gap: 8, marginTop: 4, marginBottom: 8 }}>
              <button type="button" className="helper" style={{ flex: 1 }}
                onClick={() => { touchDate(); setInputValues(Object.fromEntries(items.map(i => [i.id, '0']))) }}>
                {t('customerDetail.setToZero')}
              </button>
              <button type="button" className="helper" style={{ flex: 1 }}
                onClick={() => { touchDate(); setInputValues(Object.fromEntries(items.map(i => [i.id, String(i.qty)]))) }}>
                {t('customerDetail.fullDelivery')}
              </button>
            </div>
          </div>
        ) : (
          /* Single product: same UX as before */
          (() => {
            const item = items[0]
            const max = item ? Number(item.qty) : totalOrdered
            const id = item?.id ?? '__legacy__'
            const val = inputValues[id] ?? '0'
            const clamped = clamp(val, max)
            const remaining = max - clamped
            const currentDelivered = Number(item?.delivered_qty ?? order.delivered_quantity ?? 0)
            return (
              <>
                <div className="helper" style={{ marginBottom: 4 }}>{t('customerDetail.orderedQty')}</div>
                <div style={{ marginBottom: 8 }}>{max}</div>
                {currentDelivered > 0 && (
                  <div className="helper" style={{ marginBottom: 8 }}>
                    {t('customerDetail.currentlyDelivered', { current: currentDelivered, total: max })}
                  </div>
                )}
                <div className="helper" style={{ marginBottom: 4 }}>{t('customerDetail.deliveredQty')}</div>
                <input
                  type="number"
                  min={0}
                  max={max}
                  value={val}
                  onChange={(e) => { touchDate(); setInputValues(prev => ({ ...prev, [id]: e.target.value })) }}
                  onFocus={(e) => { touchDate(); if (e.target.value === '0') setInputValues(prev => ({ ...prev, [id]: '' })) }}
                  style={{ width: '100%', marginBottom: 8 }}
                />
                <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                  <button type="button" className="helper" style={{ flex: 1 }}
                    onClick={() => { touchDate(); setInputValues(prev => ({ ...prev, [id]: '0' })) }}>
                    {t('customerDetail.setToZero')}
                  </button>
                  <button type="button" className="helper" style={{ flex: 1 }}
                    onClick={() => { touchDate(); setInputValues(prev => ({ ...prev, [id]: String(max) })) }}>
                    {t('customerDetail.fullDelivery')}
                  </button>
                </div>
                <div className="helper" style={{ marginBottom: 4 }}>{t('customerDetail.newStatus')}</div>
                <div style={{ marginBottom: 12 }}>
                  {statusLabel}{max > 0 && remaining !== 0 && t('customerDetail.partiallyDeliveredWithRemaining', { remaining })}
                </div>
              </>
            )
          })()
        )}

        {isMulti && (
          <div style={{ marginBottom: 12 }}>
            <span className="helper">{t('customerDetail.newStatus')}: </span>
            {statusLabel}
          </div>
        )}

        {totalDelivered > 0 && (
          <>
            <div className="helper" style={{ marginBottom: 4 }}>{t('customerDetail.deliveryDate')}</div>
            <DateInput value={deliveredAt} onChange={setDeliveredAt} style={{ width: '100%', marginBottom: 12 }} />
          </>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="helper" onClick={onClose} disabled={saving}>
            {t('cancel')}
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => onSave(order.id, buildLines(), totalDelivered > 0 ? deliveredAt : undefined)}
            disabled={saving}
          >
            {saving ? t('saving') : t('save')}
          </button>
        </div>

        {events.length > 0 && (
          <>
            <div style={{ borderTop: '1px solid var(--line)', marginTop: 16 }} />
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>
                {t('orderModal.deliveryHistory')}
              </div>
              {events.map((ev: any, idx: number) => {
                let symbol = '○', color = '#d1d5db'
                if (ev.delivery_status === 'delivered')    { symbol = '✓'; color = '#10b981' }
                else if (ev.delivery_status === 'partial') { symbol = '◐'; color = '#f59e0b' }
                const dqty = Number(ev.delivered_quantity)
                const tqty = Number(ev.total_qty)
                const delta = Number(ev.delta)
                const fmt = (n: number) => n % 1 === 0 ? String(n) : parseFloat(n.toFixed(4)).toString()
                const label = ev.delivery_status === 'delivered'
                  ? t('orderModal.deliveredInFull')
                  : ev.delivery_status === 'partial'
                  ? t('orderModal.partiallyDelivered')
                  : t('notDelivered')
                const deltaStr = delta > 0 ? `+${fmt(delta)}` : delta < 0 ? fmt(delta) : ''
                const deltaColor = delta > 0 ? '#10b981' : '#ef4444'
                return (
                  <div key={idx} style={{ display: 'grid', gridTemplateColumns: '16px 72px 1fr auto auto', gap: '4px 8px', alignItems: 'center', fontSize: 12, marginBottom: 6 }}>
                    <span style={{ color, fontWeight: 600, textAlign: 'center' }}>{symbol}</span>
                    <span className="helper">{formatDate(ev.event_date)}</span>
                    <span style={{ color: 'var(--text)' }}>{label}</span>
                    <span style={{ color: 'var(--text-secondary)' }}>{fmt(dqty)}/{fmt(tqty)}</span>
                    {deltaStr && <span style={{ color: deltaColor, fontWeight: 600, textAlign: 'right' }}>{deltaStr}</span>}
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}







