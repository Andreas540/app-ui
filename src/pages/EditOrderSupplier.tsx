// src/pages/EditOrderSupplier.tsx
import { useEffect, useMemo, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useLocale } from '../contexts/LocaleContext'
import { todayYMD } from '../lib/time'
import { DateInput } from '../components/DateInput'
import { getAuthHeaders } from '../lib/api'
import { buildGroupOptions } from '../lib/productOptions'
import { useCurrency } from '../lib/useCurrency'
import SupplierOrderStagesModal from '../components/SupplierOrderStagesModal'

type Product = { id: string; name: string; category: string; variant?: string | null; sku?: string | null; product_category?: string | null }

type POItem = { product_id: string | null; product_name: string | null; match_mode: string }
type PurchaseOrder = {
  id: string
  po_number: string
  total_amount: number | null
  remaining_amount: number | null
  items: POItem[]
}

type Line = {
  id: string
  product_id: string
  qty: string
  cost: string
  lastCost?: number | null
  purchase_order_id?: string
}



// Detect a brand-new fully blank line (ignore for validation/payload)
function isBrandNewBlank(l: Line) {
  const hasId = !!(l.id && l.id.trim())
  const hasAny = (l.product_id && l.product_id.trim()) || (l.qty && l.qty.trim()) || (l.cost && l.cost.trim())
  return !hasId && !hasAny
}

// Normalize any qty-like value to an integer string (e.g. "5000.000" -> "5000")
function toQtyIntString(v: any): string {
  const n = Number(v)
  if (!Number.isFinite(n)) return ''
  const t = Math.trunc(n)
  return t > 0 ? String(t) : ''
}

export default function EditOrderSupplier() {
  const { t } = useTranslation()
  const { timezone } = useLocale()
  const { id } = useParams<{ id: string }>()
  const { parseAmount, fmtInput, fmtMoney } = useCurrency()
  const navigate = useNavigate()

  const [products, setProducts] = useState<Product[]>([])
  const [pos, setPos] = useState<PurchaseOrder[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [showStagesModal, setShowStagesModal] = useState(false)

  // Header
  const [orderNo, setOrderNo] = useState('')
  const [supplierId, setSupplierId] = useState('')
  const [supplierName, setSupplierName] = useState('')
  const [delivered, setDelivered] = useState(false)
  const [deliveryDate, setDeliveryDate] = useState('')
  const [received, setReceived] = useState(false)
  const [receivedDate, setReceivedDate] = useState('')
  const [inCustoms, setInCustoms] = useState(false)
  const [inCustomsDate, setInCustomsDate] = useState('')
  const [orderDate, setOrderDate] = useState(todayYMD(timezone))
  const [estDeliveryDate, setEstDeliveryDate] = useState('')
  const [notes, setNotes] = useState('')
  const [trackingNumber, setTrackingNumber] = useState('')

  // Lines
  const [lines, setLines] = useState<Line[]>([])

  // Load products and order data
  useEffect(() => {
    (async () => {
      try {
        setLoading(true)
        setErr(null)
        const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''

        // Load products
const pRes = await fetch(`${base}/api/product`, {
  cache: 'no-store',
  headers: getAuthHeaders(),
})
        if (pRes.ok) {
          const data = await pRes.json()
          setProducts((data.products || []).map((p: any) => ({ id: p.id, name: p.name, category: p.category ?? 'product', variant: p.variant ?? null, sku: p.sku ?? null, product_category: p.product_category ?? null })))
        } else {
          setProducts([])
        }

        // Load order data
        if (!id) throw new Error('Order ID missing')
        
        const orderRes = await fetch(`${base}/api/order-supplier?id=${id}`, {
  cache: 'no-store',
  headers: getAuthHeaders(),
})
        if (!orderRes.ok) throw new Error('Failed to load order')
        
        const orderData = await orderRes.json()
        const order = orderData.order
        
        // Populate form with order data
        setOrderNo(order.order_no)
        setSupplierId(order.supplier_id)
        setSupplierName(order.supplier_name)
        setDelivered(order.delivered || false)
        setDeliveryDate(order.delivery_date ? order.delivery_date.split('T')[0] : '')
        setReceived(order.received || false)
        setReceivedDate(order.received_date ? order.received_date.split('T')[0] : '')
        setInCustoms(order.in_customs || false)
        setInCustomsDate(order.in_customs_date ? order.in_customs_date.split('T')[0] : '')
        setOrderDate(order.order_date ? order.order_date.split('T')[0] : todayYMD(timezone))
        setEstDeliveryDate(order.est_delivery_date ? order.est_delivery_date.split('T')[0] : '')
        setNotes(order.notes || '')
        setTrackingNumber(order.tracking_number || '')
        
        // Load order items — normalize qty to integer string so UI/validation accept it
        if (orderData.items && orderData.items.length > 0) {
          setLines(
            orderData.items.map((item: any) => ({
              id: item.id,
              product_id: item.product_id,
              qty: toQtyIntString(item.qty), // <-- normalize "5000.000" -> "5000"
              cost: item.product_cost != null ? fmtInput(item.product_cost, 3) : '',
              lastCost: null,
              purchase_order_id: item.purchase_order_id ?? undefined,
            }))
          )
        }
      } catch (e: any) {
        setErr(e?.message || String(e))
      } finally {
        setLoading(false)
      }
    })()
  }, [id])

  // Fetch last cost for a given supplier+product
  async function fetchLastCostFor(lineIdx: number, supplier_id: string, product_id: string) {
    try {
      if (!supplier_id || !product_id) {
        setLines((prev) => prev.map((l, i) => (i === lineIdx ? { ...l, lastCost: null } : l)))
        return
      }
      const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
      const url = new URL(`${base}/api/order-supplier`, window.location.origin)
      url.searchParams.set('fn', 'last-cost')
      url.searchParams.set('supplier_id', supplier_id)
      url.searchParams.set('product_id', product_id)
      const res = await fetch(url.toString(), {
  cache: 'no-store',
  headers: getAuthHeaders(),
})
      if (!res.ok) throw new Error('last-cost fetch failed')
      const data = await res.json()
      const last = Number(data?.last_cost ?? 0)
      setLines((prev) => prev.map((l, i) => (i === lineIdx ? { ...l, lastCost: Number.isFinite(last) ? last : null } : l)))
    } catch {
      setLines((prev) => prev.map((l, i) => (i === lineIdx ? { ...l, lastCost: null } : l)))
    }
  }

  function addProductBlock() {
    setLines((prev) => [...prev, { id: '', product_id: '', qty: '', cost: '', lastCost: null }])
  }

  function removeProductBlock(idx: number) {
    setLines((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))
  }

  function updateLine(idx: number, patch: Partial<Line>) {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)))
  }

  // Refresh last costs for selected products when supplier changes
  useEffect(() => {
    if (!supplierId) {
      setLines((prev) => prev.map((l) => ({ ...l, lastCost: null })))
      return
    }
    lines.forEach((l, i) => {
      if (l.product_id) fetchLastCostFor(i, supplierId, l.product_id)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supplierId])

  // Fetch POs for this supplier
  useEffect(() => {
    if (!supplierId) { setPos([]); return }
    const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
    fetch(`${base}/.netlify/functions/purchase-orders?supplier_id=${supplierId}`, {
      cache: 'no-store',
      headers: getAuthHeaders(),
    })
      .then(r => r.ok ? r.json() : null)
      .then(d => setPos(d?.purchase_orders ?? []))
      .catch(() => setPos([]))
  }, [supplierId])

  // Consider only "relevant" lines:
  const relevantLines = useMemo(
    () => lines.filter(l => !!l.id || !isBrandNewBlank(l)),
    [lines]
  )

  const orderValue = useMemo(() => {
    const total = lines.reduce((sum, l) => {
      const qty = parseInt(l.qty, 10)
      const cost = parseAmount(l.cost)
      return Number.isFinite(qty) && qty > 0 && Number.isFinite(cost) && cost > 0 ? sum + qty * cost : sum
    }, 0)
    return total > 0 ? total : null
  }, [lines]) // eslint-disable-line react-hooks/exhaustive-deps

  // Require supplier, at least one relevant line, and ALL relevant lines valid
  const canSave = useMemo(() => {
    if (!supplierId) return false
    if (relevantLines.length === 0) return false
    return relevantLines.every((l) => {
      const qtyInt = /^[1-9]\d*$/.test(l.qty)
      const costNum = parseAmount(l.cost ?? '')
      const costOk = (l.cost ?? '') !== '' && Number.isFinite(costNum) && costNum > 0
      return !!l.product_id && qtyInt && costOk
    })
  }, [supplierId, relevantLines])

  // Reason helper (used for the tooltip)
  const disableReason = useMemo(() => {
    if (supplierId === '') return 'Missing supplier'
    if (relevantLines.length === 0) return 'Add at least one product line'
    for (const l of relevantLines) {
      if (!l.product_id) return 'Pick product'
      if (!/^[1-9]\d*$/.test(l.qty || '')) return 'Qty must be integer ≥ 1'
      const costNum = parseAmount(l.cost ?? '')
      if (!((l.cost ?? '') !== '' && Number.isFinite(costNum) && costNum > 0)) return 'Cost must be a valid number'
    }
    return ''
  }, [supplierId, relevantLines])

  async function handleSave() {
    if (!canSave) {
      alert(t('supplierOrders.alertAllLinesValid'))
      return
    }
    try {
      setSaving(true)
      const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''

      // Map ALL relevant lines (no filter): server deletes then inserts exactly what we send
      const cleanLines = relevantLines.map((l) => {
        const cost = parseAmount(l.cost)
        return {
          id: l.id || undefined,
          product_id: l.product_id,
          qty: Number(toQtyIntString(l.qty)), // ensure integer
          product_cost: Number(cost.toFixed(3)),
          shipping_cost: 0,
          purchase_order_id: l.purchase_order_id || null,
        }
      })

      const body = {
        id,
        supplier_id: supplierId,
        delivered,
        delivery_date: delivered && deliveryDate ? deliveryDate : null,
        received,
        received_date: received && receivedDate ? receivedDate : null,
        in_customs: inCustoms,
        in_customs_date: inCustoms && inCustomsDate ? inCustomsDate : null,
        order_date: orderDate || null,
        est_delivery_date: estDeliveryDate || null,
        notes: notes?.trim() || null,
        tracking_number: trackingNumber.trim() || null,
        lines: cleanLines,
      }

      const res = await fetch(`${base}/api/order-supplier`, {
  method: 'PUT',
  headers: getAuthHeaders(),
  body: JSON.stringify(body),
})
      if (!res.ok) {
        const t = await res.text().catch(() => '')
        throw new Error(`Save failed (${res.status}) ${t?.slice(0, 200)}`)
      }
      if (received) {
        // Open stages modal — it fetches fresh data, detects any unregistered
        // serialized units, and prompts accordingly. Closes → navigate away.
        setShowStagesModal(true)
      } else {
        alert(t('supplierOrders.updated'))
        navigate(-1)
      }
    } catch (e: any) {
      alert(e?.message || t('payments.alertSaveFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!confirm(t('orders.confirmDelete', { number: orderNo }))) return

    try {
      const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
      const res = await fetch(`${base}/api/order-supplier`, {
  method: 'DELETE',
  headers: getAuthHeaders(),
  body: JSON.stringify({ id }),
})
      if (!res.ok) throw new Error(t('supplierOrders.failedDelete'))

      alert(t('supplierOrders.deleted'))
      navigate('/suppliers')
    } catch (e: any) {
      alert(e?.message || t('supplierOrders.failedDelete'))
    }
  }

  if (loading) return <div className="card page-normal"><p>{t('loading')}</p></div>
  if (err) return <div className="card page-normal"><p style={{ color: 'var(--color-error)' }}>{t('error')} {err}</p></div>

  return (
    <div className="card page-normal">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
        <div>
          <h3 style={{ margin: 0 }}>{t('supplierOrders.editTitle')}</h3>
          <div className="helper" style={{ marginTop: 4 }}>{t('orders.orderNumber', { number: orderNo })}</div>
        </div>
      </div>

      {/* Supplier row (read-only) */}
      <div className="row" style={{ marginTop: 12 }}>
        <div style={{ width: '100%' }}>
          <label>{t('supplier')}</label>
          <input type="text" value={supplierName} readOnly style={{ opacity: 0.9 }} />
        </div>
      </div>

      {/* Repeating product blocks */}
      {lines.map((l, idx) => (
        <div key={idx} style={{ borderTop: idx === 0 ? 'none' : '1px solid #eee', marginTop: idx === 0 ? 12 : 16, paddingTop: idx === 0 ? 0 : 12 }}>
          {/* Product & Quantity */}
          <div className="row row-2col-mobile" style={{ marginTop: 6 }}>
            <div>
              <label>{t('product')}</label>
              <select
                value={l.product_id}
                onChange={(e) => {
                  const val = e.target.value
                  updateLine(idx, { product_id: val })
                  if (val && supplierId) fetchLastCostFor(idx, supplierId, val)
                  else updateLine(idx, { lastCost: null })
                }}
              >
                <option value="">{t('supplierOrders.selectPlaceholder')}</option>
                {(() => {
                  const sellable = products.filter(p => p.category === 'product')
                  const mats = products.filter(p => p.category === 'material')
                  return (
                    <>
                      {sellable.length > 0 && (
                        <optgroup label={t('orders.groupProducts')}>
                          {buildGroupOptions(sellable)}
                        </optgroup>
                      )}
                      {mats.length > 0 && (
                        <optgroup label={t('orders.groupMaterials')}>
                          {buildGroupOptions(mats)}
                        </optgroup>
                      )}
                    </>
                  )
                })()}
              </select>
              {(() => { const p = products.find(p => p.id === l.product_id); return p?.sku ? <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 3 }}>SKU: {p.sku}</div> : null })()}
            </div>
            <div>
              <label>{t('quantity')}</label>
              <input
                type="text"
                inputMode="numeric"
                value={l.qty}
                onChange={(e) => {
                  const v = e.target.value
                  if (v === '' || /^[0-9]+$/.test(v)) updateLine(idx, { qty: v })
                }}
                onBlur={(e) => {
                  // normalize any accidental decimals pasted/typed into an int string
                  const norm = toQtyIntString(e.target.value)
                  updateLine(idx, { qty: norm })
                }}
              />
            </div>
          </div>

          {/* Cost & Cost last time */}
          <div className="row row-2col-mobile" style={{ marginTop: 6 }}>
            <div>
              <label>{t('cost')}</label>
              <input
                type="text"
                inputMode="decimal"
                value={l.cost}
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^\d.,]/g, '')
                  updateLine(idx, { cost: raw })
                }}
              />
            </div>
            <div>
              <label>{t('supplierOrders.costLastTime')}</label>
              <input type="text" value={l.lastCost == null ? '' : fmtInput(l.lastCost, 3)} readOnly disabled />
            </div>
          </div>

          {/* PO dropdown — shown once a product is selected */}
          {l.product_id && (() => {
            const lineProductName = products.find(p => p.id === l.product_id)?.name
            const matchingPos = pos.filter(po =>
              po.items.length === 0 || po.items.some(i => {
                if (!i.product_id) return true
                if (i.match_mode === 'product') return lineProductName != null && i.product_name === lineProductName
                return i.product_id === l.product_id
              })
            )
            if (matchingPos.length === 0) return null
            return (
              <div style={{ marginTop: 6 }}>
                <label>Purchase Order <span style={{ color: 'var(--text-secondary)', fontSize: 12 }}>(optional)</span></label>
                <select
                  value={l.purchase_order_id ?? ''}
                  onChange={e => updateLine(idx, { purchase_order_id: e.target.value || undefined })}
                >
                  <option value="">— No PO —</option>
                  {matchingPos.map(po => (
                    <option key={po.id} value={po.id}>
                      {po.po_number}
                      {po.total_amount != null ? ` · Total: ${fmtMoney(po.total_amount)}` : ''}
                      {po.remaining_amount != null ? ` · Remaining: ${fmtMoney(po.remaining_amount)}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )
          })()}

          {/* Add / Remove product controls */}
          <div style={{ marginTop: 8, display: 'flex', gap: 16, alignItems: 'center' }}>
            <button
              className="helper link-btn"
              onClick={addProductBlock}
            >+ {t('supplierOrders.addProduct')}</button>

            <button
              className="helper link-btn"
              onClick={() => removeProductBlock(idx)}
            >– {t('supplierOrders.removeProduct')}</button>
          </div>
        </div>
      ))}

      {/* Order value */}
      <div className="row" style={{ marginTop: 12 }}>
        <div style={{ width: '100%' }}>
          <label>{t('supplierOrders.orderValue')}</label>
          <input type="text" value={orderValue != null ? fmtMoney(orderValue) : ''} readOnly disabled />
        </div>
      </div>

      {/* Status checkboxes with date fields */}
      <div style={{ marginTop: 16, border: '1px solid #eee', borderRadius: 8, padding: 12 }}>
        <div className="helper" style={{ marginBottom: 8, fontWeight: 600 }}>{t('supplierOrders.orderStatus')}</div>
        
        {/* Delivered */}
        <div className="row row-2col-mobile" style={{ marginTop: 8 }}>
          <div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={delivered}
                onChange={(e) => {
                  setDelivered(e.target.checked)
                  if (!e.target.checked) setDeliveryDate('')
                }}
                style={{ width: 14, height: 14 }}
              />
              {t('shipped')}
            </label>
          </div>
          <div>
            <label>{t('supplierOrders.deliveryDate')}</label>
            <DateInput
              value={deliveryDate}
              onChange={v => setDeliveryDate(v)}
              disabled={!delivered}
              style={{ opacity: delivered ? 1 : 0.5 }}
            />
          </div>
        </div>

        {/* In Customs */}
        <div className="row row-2col-mobile" style={{ marginTop: 8 }}>
          <div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={inCustoms}
                onChange={(e) => {
                  setInCustoms(e.target.checked)
                  if (!e.target.checked) setInCustomsDate('')
                }}
                style={{ width: 14, height: 14 }}
              />
              {t('inCustoms')}
            </label>
          </div>
          <div>
            <label>{t('supplierOrders.inCustomsDate')}</label>
            <DateInput
              value={inCustomsDate}
              onChange={v => setInCustomsDate(v)}
              disabled={!inCustoms}
              style={{ opacity: inCustoms ? 1 : 0.5 }}
            />
          </div>
        </div>

        {/* Received */}
        <div className="row row-2col-mobile" style={{ marginTop: 8 }}>
          <div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={received}
                onChange={(e) => {
                  setReceived(e.target.checked)
                  if (!e.target.checked) setReceivedDate('')
                }}
                style={{ width: 14, height: 14 }}
              />
              {t('received')}
            </label>
          </div>
          <div>
            <label>{t('supplierOrders.receivedDate')}</label>
            <DateInput
              value={receivedDate}
              onChange={v => setReceivedDate(v)}
              disabled={!received}
              style={{ opacity: received ? 1 : 0.5 }}
            />
          </div>
        </div>
      </div>

      {/* Dates */}
      <div className="row" style={{ marginTop: 12 }}>
        <div>
          <label>{t('supplierOrders.orderDate')}</label>
          <DateInput value={orderDate} onChange={v => setOrderDate(v)} />
        </div>
        <div>
          <label>{t('supplierOrders.estDeliveryDate')}</label>
          <DateInput value={estDeliveryDate} onChange={v => setEstDeliveryDate(v)} />
        </div>
      </div>

      {/* Tracking number */}
      <div className="row" style={{ marginTop: 12 }}>
        <div style={{ width: '100%' }}>
          <label>{t('supplierOrders.trackingNumber')}</label>
          <input type="text" value={trackingNumber} maxLength={100} onChange={(e) => setTrackingNumber(e.target.value)} />
        </div>
      </div>

      {/* Notes */}
      <div className="row" style={{ marginTop: 12 }}>
        <div style={{ width: '100%' }}>
          <label>{t('notes')}</label>
          <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>

      <SupplierOrderStagesModal
        isOpen={showStagesModal}
        onClose={() => { setShowStagesModal(false); navigate(-1) }}
        order={showStagesModal ? { id, order_no: orderNo } : null}
        onSaved={() => {}}
      />

      {/* Actions */}
      <div style={{ marginTop: 16, display: 'flex', gap: 8 }}>
        <button
          type="button"
          className="primary"
          onClick={handleSave}
          disabled={!canSave || saving}
          title={!canSave ? (disableReason || 'All lines must be valid') : 'Click to save'}
          style={{ height: 'var(--control-h)' }}
        >
          {saving ? t('saving') : t('saveChanges')}
        </button>
        <button onClick={() => navigate(-1)} style={{ height: 'var(--control-h)' }}>
          {t('cancel')}
        </button>
        <button
          onClick={handleDelete}
          style={{
            height: 'var(--control-h)',
            marginLeft: 'auto',
            backgroundColor: 'var(--color-error)',
            color: 'white',
            border: 'none',
          }}
        >
          {t('delete')}
        </button>
      </div>
    </div>
  )
}





