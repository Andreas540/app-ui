// src/pages/NewOrder.tsx
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { CustomerPoField, poFitsProject, posOverTotal, useCustomerPos } from '../components/CustomerPoField'
import { orderFormShown } from '../lib/orderFormFields'
import { ProjectField, useCustomerProjects } from '../components/ProjectField'
import { useLocale } from '../contexts/LocaleContext'
import { fetchBootstrap, type Person, type Product, getAuthHeaders } from '../lib/api'
import { BranchField, useBranchChoice } from '../components/BranchField'
import { branchErrorKey } from '../lib/branchView'
import { buildGroupOptions, optLabel } from '../lib/productOptions'
import { useCurrency } from '../lib/useCurrency'
import { todayYMD } from '../lib/time'
import { DateInput } from '../components/DateInput'
import { useAuth } from '../contexts/AuthContext'
import { getTenantConfig, isEarlyRemovalEnabled, isStockRemovable } from '../lib/tenantConfig'
import ReturnsPage from './ReturnsPage'
import SearchCustomerOrdersCard, { type DeliveryFilter } from '../components/SearchCustomerOrdersCard'
import { API_BASE } from '../lib/apiBase'
import { orderRef } from '../lib/orderRef'

type PartnerRef = { id: string; name: string }

type AvailableUnit = { id: number; serial_number: string | null; condition: string | null }

type Line = {
  product_id: string
  qtyStr: string
  priceStr: string
  historicalPrice: number | null
  historicalProductCost: number | null
  unit_id?: number | null
  availableUnits?: AvailableUnit[] | 'loading'
  covers_product_id: string | null
  covers_order_item_id: string | null
  unit_identifier: string
  /** "Removed from inventory" before delivery (db/85) */
  stock_removed?: boolean
  /** The customer PO the line goes against (db/124) */
  purchase_order_id?: string | null
}

type PrevOrderItem = {
  order_id: string
  order_no: number
  order_date: string
  order_item_id: string
  product_name: string | null
  product_kind: string | null
}

function emptyLine(product_id = ''): Line {
  return { product_id, qtyStr: '', priceStr: '', historicalPrice: null, historicalProductCost: null, covers_product_id: null, covers_order_item_id: null, unit_identifier: '' }
}

export default function NewOrder() {
  const { t } = useTranslation()
  const { timezone } = useLocale()
  const navigate = useNavigate()
  const location = useLocation()
  const { parseAmount, fmtMoney, fmtInput, fmtPct } = useCurrency()
  const { user } = useAuth()
  // Fields the account hides (Page configurations: New / Edit order).
  const shownField = orderFormShown(user?.tenantId)
  // Tenant Admin → Inventory: lines may be ticked "removed from inventory" before delivery.
  const earlyRemoval = isEarlyRemovalEnabled(user)
  const config = getTenantConfig(user?.tenantId)
  const allowMultipleRows = config.ui.multipleOrderRows

  const [formOpen, setFormOpen] = useState(() => new URLSearchParams(location.search).get('customer_id') !== null)

  const [people, setPeople] = useState<Person[]>([])
  const [partners, setPartners] = useState<PartnerRef[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)

  // Customer search + selection
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [entityId, setEntityId] = useState('')

  // Order-level fields
  const [orderDate, setOrderDate] = useState<string>(todayYMD(timezone))
  const [delivered, setDelivered] = useState(false)
  const [deliveredAt, setDeliveredAt] = useState<string>(todayYMD(timezone))
  // Delivery due date (promised to the customer); a reminder only, empty = none
  const [dueDate, setDueDate] = useState<string>('')
  const [notes, setNotes] = useState('')
  const [projectId, setProjectId] = useState<string | null>(null)

  // Line items
  const [lines, setLines] = useState<Line[]>([emptyLine()])

  // Previous order items for coverage dropdown (fetched when customer changes)
  const [prevOrderItems, setPrevOrderItems] = useState<PrevOrderItem[]>([])

  // Partner splits
  const [partner1Id, setPartner1Id] = useState('')
  const [partner2Id, setPartner2Id] = useState('')
  const [partner1PerItemStr, setPartner1PerItemStr] = useState('')
  const [partner2PerItemStr, setPartner2PerItemStr] = useState('')
  const [partner1Mode, setPartner1Mode] = useState<'per-item' | 'percent' | 'fixed'>('per-item')
  const [partner2Mode, setPartner2Mode] = useState<'per-item' | 'percent' | 'fixed'>('per-item')

  // Order site expander
  const [orderSiteExpanded, setOrderSiteExpanded] = useState(false)
  const [orderSlug, setOrderSlug] = useState<string | null>(null)

  // Cost overrides (order-level)
  const [showMoreFields, setShowMoreFields] = useState(false)
  const [productCostStr, setProductCostStr] = useState('')
  const [shippingCostStr, setShippingCostStr] = useState('')
  const [excludeFromRevenue, setExcludeFromRevenue] = useState(false)
  const [historicalShippingCost, setHistoricalShippingCost] = useState<number | null>(null)


  useEffect(() => {
    const base = API_BASE
    fetch(`${base}/api/tenant-admin?action=getOrderPageConfig`, { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(data => setOrderSlug(data.config?.slug || null))
      .catch(() => {})
  }, [])

  // Read URL parameters for pre-populating customer
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const customerId = params.get('customer_id')
    const customerName = params.get('customer_name')
    if (customerId && customerName) {
      setEntityId(customerId)
      setQuery(customerName)
    }
  }, [location.search])

  useEffect(() => {
    (async () => {
      try {
        setLoading(true); setErr(null)
        const { customers, products: prods, partners: bootPartners } = await fetchBootstrap()
        setPeople(customers)
        setProducts(prods)
        setPartners(bootPartners ?? [])
        const params = new URLSearchParams(location.search)
        const paramProductId = params.get('product_id')
        const paramUnitId = params.get('unit_id') ? Number(params.get('unit_id')) : null

        const targetProduct = paramProductId
          ? prods.find(p => p.id === paramProductId)
          : null

        if (targetProduct) {
          const line = emptyLine(targetProduct.id)
          const pa = targetProduct.price_amount
          if (pa != null && pa > 0) line.priceStr = fmtInput(pa)

          if (paramUnitId && targetProduct.unit_tracking !== 'none') {
            line.availableUnits = 'loading'
            setLines([line])
            const base = API_BASE
            fetch(`${base}/api/inventory-units?product_id=${targetProduct.id}&status=Inventory`, { headers: getAuthHeaders() })
              .then(r => r.json())
              .then(d => setLines(prev => prev.map((l, i) => i === 0
                ? { ...l, availableUnits: d.units ?? [], unit_id: paramUnitId, qtyStr: '1' }
                : l)))
              .catch(() => setLines(prev => prev.map((l, i) => i === 0 ? { ...l, availableUnits: [] } : l)))
          } else {
            setLines([line])
          }
        }
      } catch (e: any) {
        setErr(e?.message || String(e))
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  // Historical costs (order-level, based on first line's product)
  useEffect(() => {
    const firstProductId = lines[0]?.product_id
    if (!firstProductId || !entityId || !orderDate) return
    ;(async () => {
      try {
        const base = API_BASE
        const res = await fetch(
          `${base}/api/historical-costs?product_id=${firstProductId}&customer_id=${entityId}&order_date=${orderDate}`,
          { headers: getAuthHeaders() }
        )
        if (res.ok) {
          const data = await res.json()
          setHistoricalShippingCost(data.shipping_cost)
        }
      } catch { /* silent */ }
    })()
  }, [lines[0]?.product_id, entityId, orderDate]) // eslint-disable-line react-hooks/exhaustive-deps

  // Fetch last price + historical product cost per line
  function fetchLastPrice(lineIdx: number, product_id: string) {
    if (!product_id || !entityId || !orderDate) return
    ;(async () => {
      try {
        const base = API_BASE
        const [priceRes, costRes] = await Promise.allSettled([
          fetch(`${base}/api/last-price?product_id=${product_id}&customer_id=${entityId}&order_date=${orderDate}`, { headers: getAuthHeaders() }),
          fetch(`${base}/api/historical-costs?product_id=${product_id}&customer_id=${entityId}&order_date=${orderDate}`, { headers: getAuthHeaders() }),
        ])
        const patch: Partial<Line> = {}
        if (priceRes.status === 'fulfilled' && priceRes.value.ok) {
          const d = await priceRes.value.json()
          patch.historicalPrice = d.unit_price
        }
        if (costRes.status === 'fulfilled' && costRes.value.ok) {
          const d = await costRes.value.json()
          patch.historicalProductCost = d.product_cost
        }
        setLines(prev => prev.map((l, i) => i === lineIdx ? { ...l, ...patch } : l))
      } catch { /* silent */ }
    })()
  }

  // Re-fetch last prices for all lines when customer, date, or first product changes.
  // lines[0]?.product_id is included so the fetch fires when bootstrap sets the default
  // product after the customer is already known (e.g. navigating from Customer Detail).
  useEffect(() => {
    lines.forEach((l, i) => { if (l.product_id) fetchLastPrice(i, l.product_id) })
  }, [entityId, orderDate, lines[0]?.product_id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Fetch previous order items for coverage dropdown when customer changes
  useEffect(() => {
    if (!entityId) { setPrevOrderItems([]); return }
    const base = API_BASE
    fetch(`${base}/api/orders?customer_id=${entityId}&include_items=true`, { headers: getAuthHeaders() })
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d) setPrevOrderItems(d.order_items ?? []) })
      .catch(() => {})
  }, [entityId]) // eslint-disable-line react-hooks/exhaustive-deps

  const prevCoverableItems = useMemo(
    () => prevOrderItems.filter(it => it.product_kind !== 'addon'),
    [prevOrderItems]
  )

  // Pre-fill price from product's price_amount when product on a line changes
  // Barcode scanner: live ref so the event handler always calls with latest closure
  const barcodeAddProductRef = useRef<(productId: string) => void>(() => {})
  barcodeAddProductRef.current = (productId: string) => {
    const prod = products.find(p => p.id === productId)
    const pa = prod?.price_amount
    const isRefund = (prod?.name || '').trim().toLowerCase() === 'refund/discount'
    let priceStr = ''
    if (pa != null && pa > 0) priceStr = isRefund ? '-' + fmtInput(Math.abs(pa)) : fmtInput(pa)
    const needsUnit = prod?.unit_tracking === 'serialized_intake'
    const isCoverageProduct = prod?.product_kind === 'addon'
    const patch = { product_id: productId, priceStr, historicalPrice: null as null, qtyStr: isCoverageProduct ? '1' : '' }
    const emptyIdx = lines.findIndex(l => !l.product_id)
    const targetIdx = emptyIdx >= 0 ? emptyIdx : lines.length
    setFormOpen(true)
    setLines(prev => {
      const ei = prev.findIndex(l => !l.product_id)
      if (ei >= 0) return prev.map((l, i) => i === ei ? { ...l, ...patch, qtyStr: l.qtyStr || patch.qtyStr } : l)
      return [...prev, { ...emptyLine(productId), ...patch }]
    })
    fetchLastPrice(targetIdx, productId)
    if (needsUnit && productId) {
      const base = API_BASE
      setLines(prev => prev.map((l, i) => i === targetIdx ? { ...l, availableUnits: 'loading' } : l))
      fetch(`${base}/.netlify/functions/inventory-units?product_id=${productId}&status=Inventory`, { headers: getAuthHeaders() })
        .then(r => r.json())
        .then(d => setLines(prev => prev.map((l, i) => i === targetIdx ? { ...l, availableUnits: (d.units ?? []) as AvailableUnit[] } : l)))
        .catch(() => setLines(prev => prev.map((l, i) => i === targetIdx ? { ...l, availableUnits: [] } : l)))
    }
  }

  useEffect(() => {
    const handler = (e: Event) => barcodeAddProductRef.current((e as CustomEvent<{ productId: string }>).detail.productId)
    window.addEventListener('barcode-order-product', handler)
    return () => window.removeEventListener('barcode-order-product', handler)
  }, [])

  function onLineProductChange(idx: number, product_id: string) {
    const prod = products.find(p => p.id === product_id)
    const pa = prod?.price_amount
    const isRefund = (prod?.name || '').trim().toLowerCase() === 'refund/discount'
    let priceStr = ''
    if (pa != null && pa > 0) priceStr = isRefund ? '-' + fmtInput(Math.abs(pa)) : fmtInput(pa)
    const needsUnit = prod?.unit_tracking === 'serialized_intake'
    const isCoverageProduct = prod?.product_kind === 'addon'
    setLines(prev => prev.map((l, i) => i === idx
      ? { ...l, product_id, priceStr, historicalPrice: null, unit_id: null, availableUnits: needsUnit ? 'loading' : undefined,
          qtyStr: l.qtyStr || (isCoverageProduct ? '1' : '') }
      : l
    ))
    fetchLastPrice(idx, product_id)
    if (needsUnit && product_id) {
      fetch(`/.netlify/functions/inventory-units?product_id=${product_id}&status=Inventory`, { headers: getAuthHeaders() })
        .then(r => r.json())
        .then(d => setLines(prev => prev.map((l, i) => i === idx ? { ...l, availableUnits: (d.units ?? []) as AvailableUnit[] } : l)))
        .catch(() => setLines(prev => prev.map((l, i) => i === idx ? { ...l, availableUnits: [] } : l)))
    }
  }

  function updateLine(idx: number, patch: Partial<Line>) {
    setLines(prev => prev.map((l, i) => i === idx ? { ...l, ...patch } : l))
  }

  function addLine() {
    const defaultProd = productGroup[0] ?? serviceGroup[0]
    const line = emptyLine(defaultProd?.id ?? '')
    if (defaultProd?.price_amount != null && defaultProd.price_amount > 0) {
      line.priceStr = fmtInput(defaultProd.price_amount)
    }
    setLines(prev => [...prev, line])
  }

  function removeLine(idx: number) {
    setLines(prev => prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev)
  }

  // Per-line computed helpers
  function lineProduct(l: Line) {
    return products.find(p => p.id === l.product_id)
  }
  function lineIsRefund(l: Line) {
    return (lineProduct(l)?.name || '').trim().toLowerCase() === 'refund/discount'
  }
  function lineQty(l: Line) { return parseAmount(l.qtyStr || '0') }
  function linePrice(l: Line) { return parseAmount(l.priceStr) }
  function lineValue(l: Line) {
    const q = lineQty(l); const p = linePrice(l)
    return q > 0 && Number.isFinite(q) && Number.isFinite(p) ? q * p : NaN
  }

  // Filter and group products
  const { filteredProducts, productGroup, serviceGroup, addOnGroup } = useMemo(() => {
    const excludedNames = ['boutiq', 'perfect day_2', 'muha meds', 'clouds', 'mix pack', 'bodega boys', 'hex fuel']
    const filtered = products
      .filter(p => !excludedNames.includes(p.name.toLowerCase()))
      .sort((a, b) => a.name.localeCompare(b.name))
    return {
      filteredProducts: filtered,
      addOnGroup:   filtered.filter(p => p.product_kind === 'addon'),
      productGroup: filtered.filter(p => (p.category ?? 'product') === 'product' && p.product_kind !== 'addon'),
      serviceGroup: filtered.filter(p => p.category === 'service' && p.product_kind !== 'addon'),
    }
  }, [products])

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const uniq = new Set<string>()
    return people
      .filter(c => c.name.toLowerCase().includes(q))
      .filter(c => (uniq.has(c.name.toLowerCase()) ? false : (uniq.add(c.name.toLowerCase()), true)))
      .slice(0, 5)
  }, [query, people])

  function pickSuggestion(id: string, name: string) {
    setEntityId(id)
    setQuery(name)
    setFocused(false)
    inputRef.current?.blur()
  }

  const person = useMemo(() => people.find(p => p.id === entityId), [people, entityId])
  // The customer's purchase orders (db/124); a partner has none. Another customer: lines lose theirs.
  const customerPos = useCustomerPos(person && person.type !== 'Partner' ? entityId : null)
  useEffect(() => { setLines(ls => ls.some(l => l.purchase_order_id) ? ls.map(l => ({ ...l, purchase_order_id: null })) : ls) }, [entityId])
  // The customer's projects (db/126); another customer: the order loses the old one's.
  const customerProjects = useCustomerProjects(shownField.project && person && person.type !== 'Partner' ? entityId : null)
  useEffect(() => { setProjectId(null) }, [entityId])
  // Another project: lines lose POs of another project (db/127)
  useEffect(() => {
    setLines(ls => ls.some(l => { const po = customerPos.find(p => p.id === l.purchase_order_id); return po && !poFitsProject(po, projectId) })
      ? ls.map(l => { const po = customerPos.find(p => p.id === l.purchase_order_id); return po && !poFitsProject(po, projectId) ? { ...l, purchase_order_id: null } : l })
      : ls)
  }, [projectId, customerPos])
  // POs this order takes past their total: a warning on those lines, and a question on save
  const posOver = posOverTotal(customerPos, lines.map(l => ({ purchase_order_id: l.purchase_order_id, amount: (lineQty(l) || 0) * (linePrice(l) || 0) })))
  // Branch field: shown with several branches in view, pre-filled with the customer's
  const branch = useBranchChoice({ customerBranchId: person?.branch_id ?? null })

  // Order totals
  const totalOrderValue = useMemo(() => {
    const sum = lines.reduce((s, l) => { const v = lineValue(l); return s + (Number.isFinite(v) ? v : 0) }, 0)
    return sum !== 0 ? sum : NaN
  }, [lines]) // eslint-disable-line react-hooks/exhaustive-deps

  const totalQty = useMemo(() => lines.reduce((s, l) => s + (lineQty(l) > 0 ? lineQty(l) : 0), 0), [lines]) // eslint-disable-line react-hooks/exhaustive-deps

  // Partner totals — mode-aware calculation
  function computePartnerTotal(mode: 'per-item' | 'percent' | 'fixed', valueStr: string) {
    const v = parseAmount(valueStr)
    if (!Number.isFinite(v) || v <= 0) return 0
    if (mode === 'per-item') return totalQty > 0 ? v * totalQty : 0
    if (mode === 'percent') return Number.isFinite(totalOrderValue) && totalOrderValue > 0 ? (v / 100) * totalOrderValue : 0
    if (mode === 'fixed') return v
    return 0
  }
  const partner1Total = useMemo(() => computePartnerTotal(partner1Mode, partner1PerItemStr), [partner1Mode, partner1PerItemStr, totalQty, totalOrderValue]) // eslint-disable-line react-hooks/exhaustive-deps
  const partner2Total = useMemo(() => computePartnerTotal(partner2Mode, partner2PerItemStr), [partner2Mode, partner2PerItemStr, totalQty, totalOrderValue]) // eslint-disable-line react-hooks/exhaustive-deps

  // Effective shipping cost (order-level, per customer)
  const effectiveShippingCost = useMemo(() => {
    const override = shippingCostStr.trim() ? parseAmount(shippingCostStr) : null
    if (override !== null && Number.isFinite(override)) return override
    return historicalShippingCost ?? 0
  }, [shippingCostStr, historicalShippingCost])

  // Profit — product cost summed per line for accuracy with multiple products
  const profit = useMemo(() => {
    if (!Number.isFinite(totalOrderValue) || totalOrderValue <= 0) return 0
    const productCostOverride = productCostStr.trim() ? parseAmount(productCostStr) : null
    const totalProductCost = productCostOverride !== null && Number.isFinite(productCostOverride)
      ? productCostOverride * totalQty
      : lines.reduce((s, l) => s + lineQty(l) * (l.historicalProductCost ?? 0), 0)
    const totalShippingCost = effectiveShippingCost * totalQty
    return totalOrderValue - partner1Total - partner2Total - totalProductCost - totalShippingCost
  }, [totalOrderValue, partner1Total, partner2Total, productCostStr, lines, effectiveShippingCost, totalQty]) // eslint-disable-line react-hooks/exhaustive-deps

  const profitPercent = useMemo(() => {
    if (!Number.isFinite(totalOrderValue) || totalOrderValue <= 0) return 0
    return (profit / totalOrderValue) * 100
  }, [profit, totalOrderValue])

  const personCustomerType = (person as any)?.customer_type
  const isPartnerCustomer = personCustomerType === 'Partner'

  const partner2Options = useMemo(() => partners.filter(p => p.id !== partner1Id), [partners, partner1Id])

  const BLANCO_IDS = ['f4bfabe7-62cb-4e08-b98a-b3faed93278f', '9f5b9939-e35f-435f-93aa-0ed5be64b2a1']

  if (loading) return <div className="card page-normal"><p>{t('loading')}</p></div>
  if (err) return <div className="card page-normal"><p style={{ color: 'var(--color-error)' }}>{t('error')} {err}</p></div>

  const hasCustomers = people.length > 0
  const hasProducts = filteredProducts.length > 0
  const CONTROL_H = 44

  const orderValueStr = Number.isFinite(totalOrderValue) ? fmtMoney(totalOrderValue) : ''
  const partner1TotalStr = partner1Total > 0 ? fmtMoney(partner1Total) : ''
  const partner2TotalStr = partner2Total > 0 ? fmtMoney(partner2Total) : ''

  const tabParam = new URLSearchParams(location.search).get('tab')
  const activeTab = tabParam === 'return' ? 'return' : 'order'

  function switchTab(tab: 'order' | 'return') {
    const next = tab === 'return' ? '/orders/new?tab=return' : '/orders/new'
    navigate(next, { replace: true })
  }

  if (activeTab === 'return') {
    return (
      <div className="page-normal">
        <div className="seg-bar" style={{ marginBottom: 20, alignSelf: 'flex-start' }}>
          {(['order', 'return'] as const).map(tab => (
            <button key={tab} type="button" onClick={() => switchTab(tab)} className={activeTab === tab ? 'seg seg--lg active' : 'seg seg--lg'}>
              {tab === 'order' ? 'Order' : 'Return'}
            </button>
          ))}
        </div>
        <ReturnsPage />
      </div>
    )
  }

  return (
    <div className="page-normal">
      <div className="seg-bar" style={{ marginBottom: 16 }}>
        {(['order', 'return'] as const).map(tab => (
          <button key={tab} type="button" onClick={() => switchTab(tab)} className={activeTab === tab ? 'seg seg--lg active' : 'seg seg--lg'}>
            {tab === 'order' ? 'Order' : 'Return'}
          </button>
        ))}
      </div>
      <div className="card">
      <div
        onClick={() => setFormOpen(v => !v)}
        style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', userSelect: 'none' }}
      >
        <span style={{ fontSize: 'var(--expand-icon-size)', color: 'var(--muted)' }}>{formOpen ? '▼' : '▶'}</span>
        <h3 style={{ margin: 0 }}>{t('orders.newOrderTitle')}</h3>
      </div>

      {formOpen && <>
      {Number.isFinite(totalOrderValue) && totalOrderValue > 0 && (
        <div style={{ textAlign: 'right', fontSize: 14, marginTop: 8 }}>
          <div style={{ color: 'var(--text-secondary)' }}>{t('orders.profit')}</div>
          <div style={{ fontWeight: 600, fontSize: 16, color: profit >= 0 ? 'var(--primary)' : 'var(--color-error)' }}>
            {fmtMoney(profit)}
          </div>
          <div style={{ color: 'var(--text-secondary)', fontSize: 13, marginTop: 2 }}>
            {fmtPct(profitPercent)}
          </div>
        </div>
      )}

      {/* Order site expander */}
      <div style={{ marginBottom: 16, marginTop: 12 }}>
        <button
          type="button"
          onClick={() => setOrderSiteExpanded(v => !v)}
          className="helper"
          style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: 13, textDecoration: 'underline' }}
        >
          {t('orders.customerOrderOnline', 'Let your customers order online')}
        </button>

        {orderSiteExpanded && (
          <div style={{ marginTop: 10, padding: '12px 14px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13, display: 'grid', gap: 6 }}>
            {orderSlug ? (
              <div>
                {t('orders.orderSiteLink', 'Link to your order site:')}
                {' '}
                <a
                  href={`${window.location.origin}/order/${orderSlug}`}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: 'var(--primary)' }}
                >
                  {`${window.location.origin}/order/${orderSlug}`}
                </a>
              </div>
            ) : (
              <div>
                <Link to="/admin" state={{ openTab: 'order-page' }} style={{ color: 'var(--primary)' }}>
                  {t('orders.missingOrderSlug', 'First specify your URL here')}
                </Link>
              </div>
            )}
            <div>
              <Link to="/admin" state={{ openTab: 'order-page' }} style={{ color: 'var(--primary)' }}>
                {t('orders.manageOrderSite', 'Manage your Order site')}
              </Link>
            </div>
          </div>
        )}
      </div>

      <BranchField choice={branch} />

      {/* Search customer | Order date — 50/50 */}
      <div className="row row-2col-mobile" style={{ marginTop: 12 }}>
        <div style={{ position: 'relative' }}>
          <label>{t('orders.searchCustomer')}</label>
          {!hasCustomers && <div className="helper" style={{ marginTop: 4 }}>{t('orders.noCustomersYet')}</div>}
          <input
            ref={inputRef}
            placeholder={t('orders.startTyping')}
            value={query}
            onChange={(e) => {
              const val = e.target.value
              setQuery(val)
              if (person && !person.name.toLowerCase().includes(val.trim().toLowerCase())) setEntityId('')
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setTimeout(() => setFocused(false), 120)}
            style={{ height: CONTROL_H }}
          />
          {(focused && query && suggestions.length > 0) && (
            <div style={{
              position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 4,
              borderRadius: 10, background: 'rgba(47,109,246,0.90)', color: '#fff',
              padding: 6, zIndex: 50, boxShadow: '0 6px 14px rgba(0,0,0,0.25)',
            }}>
              {suggestions.map(s => (
                <button key={s.id} className="primary"
                  onMouseDown={(e) => { e.preventDefault(); pickSuggestion(s.id, s.name) }}
                  style={{ width: '100%', background: 'transparent', border: 'none', textAlign: 'left', padding: '8px 10px', color: '#fff', borderRadius: 8, cursor: 'pointer' }}>
                  {s.name}
                </button>
              ))}
            </div>
          )}
        </div>
        <div>
          <label>{t('orders.orderDate')}</label>
          <DateInput value={orderDate} onChange={v => setOrderDate(v)} style={{ height: CONTROL_H }} />
        </div>
      </div>

      {/* Line items */}
      {lines.map((l, idx) => {
        const isRefund = lineIsRefund(l)
        const isMinusOnly = isRefund && l.priceStr.trim() === '-'
        const prod         = products.find(p => p.id === l.product_id)
        const isCoverage   = prod?.product_kind === 'addon'
        const coveredLines = lines.filter((ol, oi) => oi !== idx && products.find(p => p.id === ol.product_id)?.product_kind !== 'addon')
        return (
          <div key={idx} style={{ borderTop: idx === 0 ? 'none' : '1px solid var(--line)', marginTop: idx === 0 ? 12 : 16, paddingTop: idx === 0 ? 0 : 12 }}>
            {/* Row 1: Product | Qty */}
            <div className="row row-2col-mobile" style={{ marginTop: 0 }}>
              <div>
                <label>{t('orders.productOrService')}</label>
                <select
                  value={l.product_id}
                  onChange={e => onLineProductChange(idx, e.target.value)}
                  style={{ height: CONTROL_H }}
                  disabled={!hasProducts}
                >
                  {!hasProducts ? (
                    <option value="">{t('orders.noProductsYet')}</option>
                  ) : (
                    <>
                      <option value="">—</option>
                      {productGroup.length > 0 && (
                        <optgroup label={t('orders.groupProducts')}>
                          {buildGroupOptions(productGroup)}
                        </optgroup>
                      )}
                      {serviceGroup.length > 0 && (
                        <optgroup label={t('orders.groupServices')}>
                          {buildGroupOptions(serviceGroup)}
                        </optgroup>
                      )}
                      {addOnGroup.length > 0 && (
                        <optgroup label={t('orders.groupAddOns')}>
                          {buildGroupOptions(addOnGroup)}
                        </optgroup>
                      )}
                    </>
                  )}
                </select>
                {prod?.sku && <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 3 }}>SKU: {prod.sku}</div>}
              </div>
              <div>
                <label>{t('quantity')}</label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="0"
                  value={l.qtyStr}
                  readOnly={!!l.unit_id}
                  onChange={e => {
                    if (l.unit_id) return
                    const v = e.target.value.replace(/[^0-9.,]/g, '').replace(/^0+(?=\d)/, '')
                    updateLine(idx, { qtyStr: v })
                  }}
                  style={{ height: CONTROL_H, opacity: l.unit_id ? 0.6 : undefined }}
                />
              </div>
            </div>
            {earlyRemoval && !delivered && isStockRemovable(prod) && (
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={l.stock_removed === true}
                  onChange={e => updateLine(idx, { stock_removed: e.target.checked })}
                />
                {t('orders.stockRemoved')}
              </label>
            )}
            {/* Unit picker — serialized_intake products only */}
            {l.availableUnits !== undefined && (
              <div style={{ marginTop: 8 }}>
                <label>{t('warehouse.unitSerialCol')} / {t('warehouse.unitConditionCol')}</label>
                {l.availableUnits === 'loading' ? (
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)', padding: '6px 0' }}>{t('warehouse.loadingUnits')}</div>
                ) : l.availableUnits.length === 0 ? (
                  <div style={{ fontSize: 13, color: 'var(--color-error)', padding: '6px 0' }}>{t('orders.noUnitsAvailable')}</div>
                ) : (
                  <select
                    value={l.unit_id ?? ''}
                    onChange={e => {
                      const uid = e.target.value ? Number(e.target.value) : null
                      updateLine(idx, { unit_id: uid, qtyStr: uid ? '1' : l.qtyStr })
                    }}
                    style={{ height: CONTROL_H }}
                  >
                    <option value="">{t('orders.selectUnit')}</option>
                    {(l.availableUnits as AvailableUnit[]).map(u => (
                      <option key={u.id} value={u.id}>
                        {[u.serial_number, u.condition].filter(Boolean).join(' — ') || `#${u.id}`}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
            {/* Row 2: Price | Price last time */}
            <div className="row row-2col-mobile" style={{ marginTop: 8 }}>
              <div>
                <label>{t('price')}</label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder={fmtInput(0)}
                  value={l.priceStr}
                  onChange={e => {
                    const raw = e.target.value
                    if (isRefund) {
                      const withoutSigns = raw.replace(/^[+-]+/, '')
                      const v = '-' + withoutSigns
                      updateLine(idx, { priceStr: v === '-' ? '-' : v })
                    } else {
                      updateLine(idx, { priceStr: raw.replace(/^[+-]+/, '') })
                    }
                  }}
                  onKeyDown={e => {
                    if (!isRefund) return
                    const target = e.currentTarget
                    const { selectionStart, selectionEnd, value } = target
                    if (e.key === 'Backspace' && selectionStart === 1 && selectionEnd === 1 && value.startsWith('-')) { e.preventDefault(); return }
                    if ((e.key === 'Backspace' || e.key === 'Delete') && selectionStart === 0 && value.startsWith('-')) { e.preventDefault(); return }
                  }}
                  style={{ height: CONTROL_H, color: isMinusOnly ? 'var(--text-secondary)' : undefined, opacity: isMinusOnly ? 0.6 : undefined }}
                />
              </div>
              {shownField.price_last_time && <div>
                <label>{t('orders.priceLastTime')}</label>
                <input
                  type="text"
                  value={l.historicalPrice !== null ? (isRefund ? '-' + fmtInput(Math.abs(l.historicalPrice)) : fmtInput(l.historicalPrice)) : '—'}
                  readOnly
                  style={{ height: CONTROL_H, opacity: 0.6 }}
                />
              </div>}
            </div>

            {isCoverage && (coveredLines.length > 0 || prevCoverableItems.length > 0) && (
              <div style={{ marginTop: 8 }}>
                <label>{t('orders.coversProduct')}</label>
                <select
                  value={l.covers_order_item_id ? `item:${l.covers_order_item_id}` : l.covers_product_id ? `prod:${l.covers_product_id}` : ''}
                  onChange={e => {
                    const v = e.target.value
                    if (!v) {
                      updateLine(idx, { covers_product_id: null, covers_order_item_id: null })
                    } else if (v.startsWith('prod:')) {
                      updateLine(idx, { covers_product_id: v.slice(5), covers_order_item_id: null })
                    } else if (v.startsWith('item:')) {
                      updateLine(idx, { covers_product_id: null, covers_order_item_id: v.slice(5) })
                    }
                  }}
                  style={{ height: CONTROL_H }}
                >
                  <option value="">{t('orders.coversProductNone')}</option>
                  {coveredLines.length > 0 && (
                    <optgroup label={t('orders.coversThisOrder')}>
                      {coveredLines.map((ol, oi) => {
                        const op = products.find(p => p.id === ol.product_id)
                        return <option key={`prod-${oi}`} value={`prod:${ol.product_id}`}>{op ? optLabel(op) : ol.product_id}</option>
                      })}
                    </optgroup>
                  )}
                  {prevCoverableItems.length > 0 && (
                    <optgroup label={t('orders.coversPrevOrders')}>
                      {prevCoverableItems.map(it => (
                        <option key={it.order_item_id} value={`item:${it.order_item_id}`}>
                          {`#${orderRef(it)} (${it.order_date}) — ${it.product_name ?? it.order_item_id}`}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
            )}

            {!isCoverage && !l.unit_id && shownField.unit_identifier && (
              <div style={{ marginTop: 8 }}>
                <label>{t('orders.unitIdentifier')}</label>
                <input
                  type="text"
                  placeholder={t('orders.unitIdentifierPlaceholder')}
                  value={l.unit_identifier}
                  onChange={e => updateLine(idx, { unit_identifier: e.target.value })}
                  style={{ height: CONTROL_H }}
                />
              </div>
            )}

            {!isCoverage && (
              <CustomerPoField
                pos={customerPos}
                value={l.purchase_order_id}
                projectId={projectId}
                onChange={(id, poProject) => { updateLine(idx, { purchase_order_id: id }); if (poProject && !projectId) setProjectId(poProject) }}
                over={!!l.purchase_order_id && posOver.has(l.purchase_order_id)}
              />
            )}

            {/* Add / Remove links */}
            {allowMultipleRows && (
              <div style={{ marginTop: 6, display: 'flex', gap: 16 }}>
                <button className="helper link-btn" onClick={addLine}>
                  + {t('supplierOrders.addProduct')}
                </button>
                {lines.length > 1 && (
                  <button className="helper link-btn" onClick={() => removeLine(idx)}>
                    – {t('supplierOrders.removeProduct')}
                  </button>
                )}
              </div>
            )}
          </div>
        )
      })}

      {/* Order value | Due date */}
      <div className="row row-2col-mobile" style={{ marginTop: 12 }}>
        <div>
          <label>{t('orders.orderValue')}</label>
          <input
            type="text"
            value={orderValueStr}
            placeholder="auto"
            readOnly
            style={{ height: CONTROL_H, opacity: 0.9, color: Number.isFinite(totalOrderValue) && totalOrderValue < 0 ? 'var(--color-error)' : undefined }}
          />
        </div>
        {shownField.due_date && <div>
          <label>{t('orders.dueDate')}</label>
          <DateInput value={dueDate} onChange={setDueDate} style={{ height: CONTROL_H }} />
        </div>}
      </div>

      {/* Fully delivered | Delivery date (when delivered) */}
      <div className="row row-2col-mobile" style={{ marginTop: 12 }}>
        <div>
          <label>{t('fullyDelivered')}</label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
            <input
              type="checkbox"
              checked={delivered}
              onChange={e => setDelivered(e.target.checked)}
              style={{ width: 18, height: 18 }}
            />
            {delivered && <span className="helper">{t('yes')}</span>}
          </div>
        </div>
        {delivered && (
          <div>
            <label>{t('customerDetail.deliveryDate')}</label>
            <DateInput value={deliveredAt} onChange={setDeliveredAt} style={{ height: CONTROL_H }} />
          </div>
        )}
      </div>

      {/* Partner splits */}
      {isPartnerCustomer && (
        <>
          {(
            [
              { label: t('orders.partner1'), id: partner1Id, setId: setPartner1Id, valueStr: partner1PerItemStr, setValueStr: setPartner1PerItemStr, mode: partner1Mode, setMode: setPartner1Mode, totalStr: partner1TotalStr, toLabel: t('orders.toPartner1'), opts: partners },
              { label: t('orders.partner2'), id: partner2Id, setId: setPartner2Id, valueStr: partner2PerItemStr, setValueStr: setPartner2PerItemStr, mode: partner2Mode, setMode: setPartner2Mode, totalStr: partner2TotalStr, toLabel: t('orders.toPartner2'), opts: partner2Options },
            ] as const
          ).map((p, i) => (
            <div key={i} style={{ marginTop: 12, display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12, alignItems: 'end' }}>
              <div>
                <label>{p.label}</label>
                <select value={p.id} onChange={e => p.setId(e.target.value)} style={{ height: CONTROL_H }}>
                  <option value="">—</option>
                  {p.opts.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </div>
              <div>
                <select
                  value={p.mode}
                  onChange={e => { p.setMode(e.target.value as any); p.setValueStr('') }}
                  className="mode-select"
                >
                  <option value="per-item">{t('orders.perItem')}</option>
                  <option value="percent">{t('orders.percentOfOrder')}</option>
                  <option value="fixed">{t('orders.fixedAmount')}</option>
                </select>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder={p.mode === 'percent' ? '0.0' : '0.00'}
                  value={p.valueStr}
                  onChange={e => p.setValueStr(e.target.value)}
                  style={{ height: CONTROL_H }}
                />
              </div>
              <div>
                <label>{p.toLabel}</label>
                <input type="text" value={p.totalStr} placeholder="auto" readOnly style={{ height: CONTROL_H, opacity: 0.6 }} />
              </div>
            </div>
          ))}
        </>
      )}

      {shownField.project && <ProjectField projects={customerProjects} value={projectId} onChange={setProjectId} height={CONTROL_H} />}

      {/* Notes */}
      <div style={{ marginTop: 12 }}>
        <label>{t('notesOptional')}</label>
        <input type="text" placeholder={t('optionalNotesPlaceholder')} value={notes}
          onChange={e => setNotes(e.target.value)} style={{ height: CONTROL_H }} />
      </div>

      {/* Blanco special case */}
      {BLANCO_IDS.includes(entityId) && totalQty > 0 && (
        <div style={{ marginTop: 12, padding: '12px 16px', backgroundColor: 'rgba(255,193,7,0.1)', border: '1px solid rgba(255,193,7,0.3)', borderRadius: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 14 }}>
            <span style={{ fontWeight: 600, color: 'var(--text)' }}>Owed to Tony by Blanco:</span>
            <span style={{ fontWeight: 600, color: '#f57c00' }}>{totalQty} × $0.50 = ${(totalQty * 0.50).toFixed(2)}</span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>This amount will be recorded as partner-to-partner debt</div>
        </div>
      )}

      {/* More fields */}
      {showMoreFields && (
        <>
          <div className="row row-2col-mobile" style={{ marginTop: 12 }}>
            <div>
              <label>{t('orders.productCostThisOrder')}</label>
              <input type="text" inputMode="decimal" placeholder={fmtInput(0)} value={productCostStr}
                onChange={e => setProductCostStr(e.target.value)} style={{ height: CONTROL_H }} />
            </div>
            <div>
              <label>{t('orders.shippingCostThisOrder')}</label>
              <input type="text" inputMode="decimal" placeholder={fmtInput(0)} value={shippingCostStr}
                onChange={e => setShippingCostStr(e.target.value)} style={{ height: CONTROL_H }} />
            </div>
          </div>
          {config.ui.excludeOrdersFromRevenue && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12, cursor: 'pointer', width: 'fit-content' }}>
              <input type="checkbox" checked={excludeFromRevenue} onChange={e => setExcludeFromRevenue(e.target.checked)}
                style={{ width: 16, height: 16, flexShrink: 0, cursor: 'pointer' }} />
              {t('orders.excludeFromRevenue', 'Exclude order from Revenue and Profit')}
            </label>
          )}
        </>
      )}

      <div style={{ marginTop: 16, display: 'flex', gap: 8 }}>
        <button className="primary" onClick={async () => {
          if (!person) { alert(t('orders.alertSelectCustomer')); return }

          const validLines = lines.filter(l => {
            if (!l.product_id) return false
            const qty = lineQty(l)
            const price = linePrice(l)
            if (!Number.isFinite(qty) || qty <= 0) return false
            if (!Number.isFinite(price)) return false
            const isRefund = lineIsRefund(l)
            if (isRefund && !(price < 0)) return false
            if (!isRefund && !(price > 0)) return false
            return true
          })

          if (validLines.length === 0) {
            alert(t('orders.alertPickProduct')); return
          }

          // Build partner_splits using already-computed totals
          const splits: Array<{ partner_id: string; amount: number; share_mode: string; share_value: number }> = []
          if (isPartnerCustomer) {
            if (partner1Id && partner1Total > 0) splits.push({ partner_id: partner1Id, amount: partner1Total, share_mode: partner1Mode, share_value: parseAmount(partner1PerItemStr) })
            if (partner2Id && partner2Total > 0) splits.push({ partner_id: partner2Id, amount: partner2Total, share_mode: partner2Mode, share_value: parseAmount(partner2PerItemStr) })
          }

          let productCostToSend: number | undefined = undefined
          let shippingCostToSend: number | undefined = undefined
          if (productCostStr.trim()) { const p = parseAmount(productCostStr); if (Number.isFinite(p) && p > 0) productCostToSend = p }
          if (shippingCostStr.trim()) { const p = parseAmount(shippingCostStr); if (Number.isFinite(p) && p >= 0) shippingCostToSend = p }

          if (branch.missing) { alert(t('branchView.required')); return }
          if (posOver.size > 0) {
            const names = customerPos.filter(p => posOver.has(p.id)).map(p => p.po_number).join(', ')
            if (!confirm(t('purchaseOrders.confirmOver', { pos: names }))) return
          }

          try {
            const base = API_BASE
            const body: any = {
              branch_id: branch.branchId ?? undefined,
              customer_id: person.id,
              date: orderDate,
              delivered,
              delivered_at: delivered ? deliveredAt : null,
              due_date: dueDate || null,
              discount: 0,
              notes: notes.trim() || undefined,
              // Also when the field is hidden: a project's PO puts the order on it
              project_id: projectId || undefined,
              product_cost: productCostToSend,
              shipping_cost: shippingCostToSend,
              exclude_from_revenue: excludeFromRevenue || undefined,
              partner_splits: splits.length ? splits : undefined,
              items: validLines.map(l => ({
                product_id: l.product_id,
                qty: lineQty(l),
                unit_price: linePrice(l),
                ...(l.unit_id ? { unit_id: l.unit_id } : {}),
                covers_product_id: l.covers_product_id || null,
                covers_order_item_id: l.covers_order_item_id || null,
                unit_identifier: l.unit_identifier?.trim() || null,
                stock_removed: earlyRemoval && !delivered && l.stock_removed === true && isStockRemovable(products.find(p => p.id === l.product_id)),
                purchase_order_id: l.purchase_order_id || null,
              })),
            }

            const res = await fetch(`${base}/api/orders`, {
              method: 'POST',
              headers: getAuthHeaders(),
              body: JSON.stringify(body),
            })
            if (!res.ok) {
              const text = await res.text().catch(() => '')
              throw new Error(`Save failed (${res.status}) ${text?.slice(0, 140)}`)
            }
            const data = await res.json()
            alert(t('orders.orderSaved', { number: data.order_ref ?? data.order_no }))

            const params = new URLSearchParams(location.search)
            const returnTo = params.get('return_to')
            const returnId = params.get('return_id')
            if (returnTo === 'customer' && returnId) { navigate(`/customers/${returnId}`); return }

            setLines([emptyLine(lines[0]?.product_id || '')])
            setOrderDate(todayYMD(timezone))
            setDelivered(false)
            setNotes('')
            setPartner1Id(''); setPartner2Id('')
            setPartner1PerItemStr(''); setPartner2PerItemStr('')
            setPartner1Mode('per-item'); setPartner2Mode('per-item')
            setProductCostStr(''); setShippingCostStr(''); setExcludeFromRevenue(false)
            setShowMoreFields(false)
          } catch (e: any) {
            const branchKey = branchErrorKey(e?.message)
            alert(branchKey ? t(branchKey) : (e?.message || t('payments.alertSaveFailed')))
          }
        }} style={{ height: CONTROL_H }}>{t('orders.saveOrder')}</button>

        <button onClick={() => {
          setLines([emptyLine(lines[0]?.product_id || '')])
          setNotes(''); setQuery(''); setEntityId('')
          setPartner1Id(''); setPartner2Id(''); setPartner1PerItemStr(''); setPartner2PerItemStr('')
          setPartner1Mode('per-item'); setPartner2Mode('per-item')
          setProductCostStr(''); setShippingCostStr(''); setExcludeFromRevenue(false); setShowMoreFields(false)
        }} style={{ height: CONTROL_H }}>{t('clear')}</button>

        <button onClick={() => setShowMoreFields(v => !v)} style={{ height: CONTROL_H }}>
          {showMoreFields ? t('orders.less') : t('orders.more')}
        </button>
      </div>
      </>}
      </div>
      {(() => {
        // The Dashboard Orders card links here with router state to open Search
        // Orders, optionally with a delivery filter preset.
        const st = location.state as { openOrderSearch?: boolean; orderSearchDelivery?: DeliveryFilter } | null
        return (
          <SearchCustomerOrdersCard
            defaultOpen={!!st?.openOrderSearch}
            initialDelivery={st?.orderSearchDelivery}
            scrollIntoView={!!st?.openOrderSearch}
          />
        )
      })()}
    </div>
  )
}
