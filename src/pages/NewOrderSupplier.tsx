// src/pages/NewOrderSupplier.tsx
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useLocale } from '../contexts/LocaleContext'
import { todayYMD } from '../lib/time'
import { DateInput } from '../components/DateInput'
import { buildGroupOptions } from '../lib/productOptions'
import { getAuthHeaders } from '../lib/api'
import { useCurrency } from '../lib/useCurrency'
import SearchOrdersCard from '../components/SearchOrdersCard'
import { API_BASE } from '../lib/apiBase'
import { BranchField, useBranchChoice } from '../components/BranchField'
import { branchErrorKey } from '../lib/branchView'

type Supplier = { id: string; name: string }
type Product  = { id: string; name: string; category: string; variant?: string | null; sku?: string | null; product_category?: string | null }

type POItem = { product_id: string | null; product_name: string | null; match_mode: string }
type PurchaseOrder = {
  id: string
  po_number: string
  total_amount: number | null
  remaining_amount: number | null
  items: POItem[]
}

type Line = {
  product_id: string | ''
  qty: string            // integer as string for input control
  cost: string           // up to 3 decimals as string
  lastCost?: number | null
  purchase_order_id?: string
}


export default function NewOrderSupplier() {
  const { t } = useTranslation()
  const { timezone } = useLocale()
  const { fmtInput, fmtMoney } = useCurrency()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()

  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [products,  setProducts]  = useState<Product[]>([])
  const [pos,       setPos]       = useState<PurchaseOrder[]>([])
  const [loading,   setLoading]   = useState(true)
  const [saving,    setSaving]    = useState(false)
  // Branch field: suppliers are shared, so empty and required with several in view
  const branch = useBranchChoice()
  const [err,       setErr]       = useState<string | null>(null)
  const [formOpen,  setFormOpen]  = useState(() => searchParams.get('expand') === '1')

  // Header
  const [supplierId, setSupplierId] = useState('')
  const [delivered, setDelivered]   = useState(false)
  const [received, setReceived]     = useState(false)
  const [inCustoms, setInCustoms]   = useState(false)
  const [orderDate, setOrderDate]   = useState(todayYMD(timezone))
  const [estDeliveryDate, setEstDeliveryDate] = useState('')
  const [notes, setNotes] = useState('')
  const [trackingNumber, setTrackingNumber] = useState('')

  // Lines
  const [lines, setLines] = useState<Line[]>([{ product_id:'', qty:'', cost:'', lastCost:null }])

  useEffect(() => {
    (async () => {
      try {
        setLoading(true); setErr(null)
        const base = API_BASE

        const [sRes, pRes] = await Promise.allSettled([
  fetch(`${base}/api/suppliers`, {
    cache: 'no-store',
    headers: getAuthHeaders(),
  }),
  fetch(`${base}/api/product`, {
    cache: 'no-store',
    headers: getAuthHeaders(),
  }),
])

        if (sRes.status === 'fulfilled' && sRes.value.ok) {
          const data = await sRes.value.json()
          setSuppliers((data.suppliers || []).map((s: any)=>({id:s.id, name:s.name})))
        } else {
          throw new Error('Failed to load suppliers')
        }

        if (pRes.status === 'fulfilled' && pRes.value.ok) {
          const data = await pRes.value.json()
          setProducts((data.products || []).map((p:any)=>({id:p.id, name:p.name, category: p.category ?? 'product', variant: p.variant ?? null, sku: p.sku ?? null, product_category: p.product_category ?? null})))
        } else {
          setProducts([])
        }
      } catch (e:any) {
        setErr(e?.message || String(e))
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  // Pre-fill supplier from URL if provided
  useEffect(() => {
    const supplierIdParam = searchParams.get('supplier_id')
    if (supplierIdParam) {
      setSupplierId(supplierIdParam)
    }
  }, [])

  // Fetch last cost for a given supplier+product
  async function fetchLastCostFor(lineIdx: number, supplier_id: string, product_id: string) {
    try {
      if (!supplier_id || !product_id) {
        setLines(prev => prev.map((l,i)=> i===lineIdx ? { ...l, lastCost: null } : l))
        return
      }
      const base = API_BASE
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
      setLines(prev => prev.map((l,i)=> i===lineIdx ? { ...l, lastCost: Number.isFinite(last) ? last : null } : l))
    } catch {
      setLines(prev => prev.map((l,i)=> i===lineIdx ? { ...l, lastCost: null } : l))
    }
  }

  function addProductBlock() {
    setLines(prev => [...prev, { product_id:'', qty:'', cost:'', lastCost:null }])
  }
  function removeProductBlock(idx: number) {
    setLines(prev => prev.length > 1 ? prev.filter((_,i)=>i!==idx) : prev)
  }
  function updateLine(idx: number, patch: Partial<Line>) {
    setLines(prev => prev.map((l,i)=> i===idx ? { ...l, ...patch } : l))
  }

  // Refresh last costs for selected products when supplier changes
  useEffect(() => {
    if (!supplierId) {
      setLines(prev => prev.map(l => ({...l, lastCost: null})))
      return
    }
    lines.forEach((l, i) => { if (l.product_id) fetchLastCostFor(i, supplierId, l.product_id) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supplierId])

  // Fetch POs for the selected supplier
  useEffect(() => {
    if (!supplierId) { setPos([]); return }
    const base = API_BASE
    fetch(`${base}/.netlify/functions/purchase-orders?supplier_id=${supplierId}`, {
      cache: 'no-store',
      headers: getAuthHeaders(),
    })
      .then(r => r.ok ? r.json() : null)
      .then(d => setPos(d?.purchase_orders ?? []))
      .catch(() => setPos([]))
  }, [supplierId])

  const orderValue = useMemo(() => {
    const total = lines.reduce((sum, l) => {
      const qty = parseInt(l.qty, 10)
      const cost = parseFloat(l.cost)
      return Number.isFinite(qty) && qty > 0 && Number.isFinite(cost) ? sum + qty * cost : sum
    }, 0)
    return total > 0 ? total : null
  }, [lines])

  const canSave = useMemo(() => {
    if (!supplierId) return false
    return lines.some(l => {
      const qtyInt = /^[1-9]\d*$/.test(l.qty) // integer >=1
      const costOk = l.cost !== '' && /^-?\d+(\.\d{1,3})?$/.test(l.cost)
      return l.product_id && qtyInt && costOk
    })
  }, [supplierId, lines])

  async function handleSave() {
    if (!canSave) { alert(t('supplierOrders.alertCanSave')); return }
    if (branch.missing) { alert(t('branchView.required')); return }
    try {
      setSaving(true)
      const base = API_BASE

      const cleanLines = lines
        .filter(l => l.product_id && /^[1-9]\d*$/.test(l.qty) && l.cost !== '' && /^-?\d+(\.\d{1,3})?$/.test(l.cost))
        .map(l => ({
          product_id: l.product_id,
          qty: Number(l.qty),
          product_cost: Number(Number(l.cost).toFixed(3)),
          shipping_cost: 0,
          purchase_order_id: l.purchase_order_id || null,
        }))

      const body = {
        branch_id: branch.branchId ?? undefined,
        supplier_id: supplierId,
        delivered, received, in_customs: inCustoms,
        order_date: orderDate || null,
        est_delivery_date: estDeliveryDate || null,
        notes: notes?.trim() || null,
        tracking_number: trackingNumber.trim() || null,
        lines: cleanLines,
      }

      const res = await fetch(`${base}/api/order-supplier`, {
  method: 'POST',
  headers: getAuthHeaders(),
  body: JSON.stringify(body),
})
      if (!res.ok) {
        const t = await res.text().catch(()=> '')
        throw new Error(`Save failed (${res.status}) ${t?.slice(0,140)}`)
      }
      alert(t('supplierOrders.saved'))
      navigate('/suppliers')
    } catch (e:any) {
      const key = branchErrorKey(e?.message)
      alert(key ? t(key) : (e?.message || t('payments.alertSaveFailed')))
    } finally {
      setSaving(false)
    }
  }

  function handleClear() {
    setSupplierId('')
    setDelivered(false); setReceived(false); setInCustoms(false)
    setOrderDate(todayYMD(timezone)); setEstDeliveryDate('')
    setNotes('')
    setLines([{ product_id:'', qty:'', cost:'', lastCost:null }])
  }

  return (
    <>
    <div className="card page-normal">
      <div
        onClick={() => setFormOpen(v => !v)}
        style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', userSelect: 'none' }}
      >
        <span style={{ fontSize: 'var(--expand-icon-size)', color: 'var(--muted)' }}>{formOpen ? '▼' : '▶'}</span>
        <h3 style={{ margin: 0 }}>{t('supplierOrders.newTitle')}</h3>
      </div>

      {formOpen && <>
      {err && <p style={{ color:'var(--color-error)' }}>{t('error')} {err}</p>}
      {loading ? <p>{t('loading')}</p> : (
        <>
          <BranchField choice={branch} />

          {/* Supplier row (stacks on mobile) */}
          <div className="row" style={{ marginTop: 12 }}>
            <div style={{ width: '100%' }}>
              <label>{t('supplierOrders.chooseSupplier')}</label>
              <select value={supplierId} onChange={e=>setSupplierId(e.target.value)}>
                <option value="">{t('supplierOrders.selectPlaceholder')}</option>
                {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
          </div>

          {/* Repeating product blocks */}
          {lines.map((l, idx) => (
            <div key={idx} style={{ borderTop: idx===0 ? 'none':'1px solid #eee', marginTop: idx===0? 12 : 16, paddingTop: idx===0? 0 : 12 }}>
              {/* Product & Quantity: force 2 cols even on mobile */}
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
                    type="number"
                    inputMode="numeric"
                    step="1"
                    min="1"
                    value={l.qty}
                    onChange={e => {
                      const v = e.target.value
                      if (v === '' || /^[0-9]+$/.test(v)) updateLine(idx, { qty: v })
                    }}
                  />
                </div>
              </div>

              {/* Cost & Cost last time: force 2 cols even on mobile */}
              <div className="row row-2col-mobile" style={{ marginTop: 6 }}>
                <div>
                  <label>{t('cost')}</label>
                  <input
                    type="number"
                    step="0.001"
                    value={l.cost}
                    onChange={e => {
                      const v = e.target.value
                      if (v === '' || /^-?\d+(\.\d{0,3})?$/.test(v)) updateLine(idx, { cost: v })
                    }}
                  />
                </div>
                <div>
                  <label>{t('supplierOrders.costLastTime')}</label>
                  <input
                    type="text"
                    value={l.lastCost == null ? '' : fmtInput(l.lastCost, 3)}
                    readOnly
                    disabled
                  />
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
              <div style={{ marginTop: 8, display:'flex', gap:16, alignItems:'center' }}>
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

          {/* Order value, and the tracking number beside it */}
          <div className="row" style={{ marginTop: 12 }}>
            <div>
              <label>{t('supplierOrders.orderValue')}</label>
              <input type="text" value={orderValue != null ? fmtMoney(orderValue) : ''} readOnly disabled />
            </div>
            <div>
              <label>{t('supplierOrders.trackingNumber')}</label>
              <input type="text" value={trackingNumber} maxLength={100} onChange={e=>setTrackingNumber(e.target.value)} />
            </div>
          </div>

          {/* Checkboxes (smaller) */}
          <div style={{ marginTop: 12, display:'flex', gap:18, alignItems:'center', flexWrap:'wrap' }}>
            <label style={{ display:'flex', alignItems:'center', gap:6 }}>
              <input type="checkbox" checked={delivered} onChange={e=>setDelivered(e.target.checked)} style={{ width:14, height:14 }} />
              {t('shipped')}
            </label>
            <label style={{ display:'flex', alignItems:'center', gap:6 }}>
              <input type="checkbox" checked={inCustoms} onChange={e=>setInCustoms(e.target.checked)} style={{ width:14, height:14 }} />
              {t('inCustoms')}
            </label>
            <label style={{ display:'flex', alignItems:'center', gap:6 }}>
              <input type="checkbox" checked={received} onChange={e=>setReceived(e.target.checked)} style={{ width:14, height:14 }} />
              {t('received')}
            </label>
          </div>

          {/* Dates (stack on mobile; 50/50 on desktop via your base .row) */}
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

          {/* Notes */}
          <div className="row" style={{ marginTop: 12 }}>
            <div style={{ width:'100%' }}>
              <label>{t('notes')}</label>
              <input type="text" value={notes} onChange={e=>setNotes(e.target.value)} />
            </div>
          </div>

          {/* Actions */}
          <div style={{ marginTop: 16, display:'flex', gap:8 }}>
            <button className="primary" onClick={handleSave} disabled={!canSave || saving} style={{ height: 'var(--control-h)' }}>
              {saving ? t('saving') : t('supplierOrders.saveOrder')}
            </button>
            <button onClick={handleClear} style={{ height: 'var(--control-h)' }}>{t('clear')}</button>
          </div>
        </>
      )}
      </>}
    </div>
    <SearchOrdersCard suppliers={suppliers} />
    </>
  )
}

