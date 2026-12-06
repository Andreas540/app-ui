// src/components/InputGoodsSection.tsx
// Expandable "Input goods" section on New / Edit Product (products and services).
// Breaks the production cost per unit down by input goods. It edits the same
// recipe as Tenant Admin → Recipes (product_boms + bom_items), so it also drives
// stock consumption: production registered on Labor/Production for products, and
// delivered order lines for services.
//
// The cost belongs to the input good (products.cost of the 'material' product), so
// changing it here changes it for every product that uses it. It is a snapshot of
// the current cost — no valid-from date yet. The production cost per unit stays
// independent; the total here is shown against it as a share.
import { forwardRef, useEffect, useImperativeHandle, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createProduct, getAuthHeaders, listProducts, updateProduct } from '../lib/api'
import { useCurrency } from '../lib/useCurrency'

type InputGood = { id: string; name: string; cost: number }
type Row = { key: number; materialId: string; qtyStr: string; costStr: string; adding: boolean; newName: string }
type SavedItem = { materialId: string; qty: number }

export type InputGoodsHandle = {
  /** Message to show if the rows can't be saved, else null. Call before saving the product. */
  validate: () => string | null
  /** Saves changed input-good costs and the recipe for `productId`, if anything changed. */
  save: (productId: string) => Promise<void>
  /** Empties the rows (after New Product saves and clears its form). */
  reset: () => void
}

type Props = {
  /** Product whose recipe to load; null on New Product. */
  productId: string | null
  /** The production cost per unit currently in the form, for the share. */
  productionCost: number
  /** Start expanded when the product has input goods (Edit Product, where Unit tracking is always open). */
  openIfAny?: boolean
}

const BASE = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
let nextKey = 1
const blankRow = (): Row => ({ key: nextKey++, materialId: '', qtyStr: '1', costStr: '', adding: false, newName: '' })

const InputGoodsSection = forwardRef<InputGoodsHandle, Props>(function InputGoodsSection({ productId, productionCost, openIfAny = false }, ref) {
  const { t } = useTranslation()
  const { fmtMoney, fmtInput, parseAmount } = useCurrency()

  const [open, setOpen] = useState(false)
  const [goods, setGoods] = useState<InputGood[]>([])
  const [rows, setRows] = useState<Row[]>([])
  const [saved, setSaved] = useState<SavedItem[]>([])
  const [hasRecipe, setHasRecipe] = useState(false)

  // Up to 3 decimals, as products.cost stores them; 2 when that's enough.
  const costInput = (c: number) => fmtInput(c, Math.abs(Math.round(c * 100) - c * 100) < 1e-9 ? 2 : 3)
  const parseQty = (s: string) => parseAmount(s)

  async function loadGoods(): Promise<InputGood[]> {
    const { products } = await listProducts()
    const list = products
      .filter(p => p.category === 'material')
      .map(p => ({ id: p.id, name: p.name, cost: Number(p.cost) || 0 }))
    setGoods(list)
    return list
  }

  async function loadRecipe(pid: string | null, list: InputGood[]) {
    if (!pid) { setRows([]); setSaved([]); setHasRecipe(false); return }
    const res = await fetch(`${BASE}/api/product-bom?product_id=${pid}`, { headers: getAuthHeaders() })
    const data = await res.json().catch(() => ({}))
    const items: { input_product_id: string; qty_per_unit: number }[] = data?.bom?.items ?? []
    setHasRecipe(!!data?.bom)
    if (openIfAny) setOpen(items.length > 0)
    setSaved(items.map(i => ({ materialId: i.input_product_id, qty: Number(i.qty_per_unit) })))
    setRows(items.map(i => {
      const g = list.find(x => x.id === i.input_product_id)
      return { ...blankRow(), materialId: i.input_product_id, qtyStr: fmtInputQty(Number(i.qty_per_unit)), costStr: g ? costInput(g.cost) : '' }
    }))
  }

  // Quantities keep their own precision (bom qty is numeric(10,4)).
  function fmtInputQty(q: number) {
    const decimals = (String(Number(q.toFixed(4))).split('.')[1] ?? '').length
    return fmtInput(q, decimals)
  }

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const list = await loadGoods()
        if (!cancelled) await loadRecipe(productId, list)
      } catch { /* the section just stays empty */ }
    })()
    return () => { cancelled = true }
  }, [productId]) // eslint-disable-line react-hooks/exhaustive-deps

  function update(key: number, patch: Partial<Row>) {
    setRows(prev => prev.map(r => r.key === key ? { ...r, ...patch } : r))
  }

  function pick(key: number, materialId: string) {
    if (materialId === '__new__') { update(key, { adding: true, materialId: '', costStr: '' }); return }
    // A good already used in another row brings that row's (possibly edited) cost along.
    const other = rows.find(r => r.key !== key && r.materialId === materialId)
    const g = goods.find(x => x.id === materialId)
    update(key, { materialId, costStr: other ? other.costStr : g ? costInput(g.cost) : '' })
  }

  // The cost belongs to the input good: keep every row with the same good in step.
  function setCost(key: number, costStr: string) {
    const clean = costStr.replace(/[^\d.,]/g, '')
    const id = rows.find(r => r.key === key)?.materialId
    setRows(prev => prev.map(r => r.key === key || (id && r.materialId === id) ? { ...r, costStr: clean } : r))
  }

  async function addNew(key: number) {
    const row = rows.find(r => r.key === key)
    const name = row?.newName.trim()
    if (!row || !name) return
    const existing = goods.find(g => g.name.trim().toLowerCase() === name.toLowerCase())
    if (existing) {
      update(key, { adding: false, newName: '', materialId: existing.id, costStr: costInput(existing.cost) })
      return
    }
    try {
      const { product } = await createProduct({ name, cost: 0, category: 'material' })
      setGoods(prev => [...prev, { id: product.id, name: product.name, cost: 0 }].sort((a, b) => a.name.localeCompare(b.name)))
      update(key, { adding: false, newName: '', materialId: product.id, costStr: '' })
    } catch (e: any) {
      alert(e?.message || t('payments.alertSaveFailed'))
    }
  }

  const lineCost = (r: Row) => r.materialId ? parseQty(r.qtyStr) * parseAmount(r.costStr) : 0
  const total = rows.reduce((s, r) => s + lineCost(r), 0)
  const used = rows.filter(r => r.materialId)

  useImperativeHandle(ref, () => ({
    validate() {
      for (const r of rows) {
        if (r.materialId && !(parseQty(r.qtyStr) > 0)) return t('products.alertInputGoodQty')
      }
      return null
    },
    async save(pid: string) {
      // 1. Costs that changed, once per input good.
      const done = new Set<string>()
      for (const r of rows) {
        if (!r.materialId || done.has(r.materialId)) continue
        done.add(r.materialId)
        const g = goods.find(x => x.id === r.materialId)
        const cost = parseAmount(r.costStr)
        if (g && Math.abs(cost - g.cost) > 1e-9) await updateProduct({ id: g.id, cost })
      }
      // 2. The recipe, only when the rows differ from what was loaded (each save is a new version).
      const items = rows
        .filter(r => r.materialId && parseQty(r.qtyStr) > 0)
        .map(r => ({ materialId: r.materialId, qty: parseQty(r.qtyStr) }))
      const changed = items.length !== saved.length
        || items.some((it, i) => it.materialId !== saved[i].materialId || Math.abs(it.qty - saved[i].qty) > 1e-9)
      if (changed) {
        if (items.length === 0) {
          if (hasRecipe) {
            const res = await fetch(`${BASE}/api/product-bom?product_id=${pid}`, { method: 'DELETE', headers: getAuthHeaders() })
            if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error || 'Failed')
          }
        } else {
          const res = await fetch(`${BASE}/api/product-bom`, {
            method: 'POST',
            headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
            body: JSON.stringify({ product_id: pid, items: items.map(it => ({ input_product_id: it.materialId, qty_per_unit: it.qty })) }),
          })
          if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error || 'Failed')
        }
      }
      const list = await loadGoods()
      if (productId) await loadRecipe(productId, list)
    },
    reset() {
      setRows([]); setSaved([]); setHasRecipe(false); setOpen(false)
    },
  }), [rows, goods, saved, hasRecipe, productId]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div style={{ marginTop: 12 }}>
      <div
        onClick={() => {
          // Expanding shows the input fields straight away, not just the add link.
          if (!open && rows.length === 0) setRows([blankRow()])
          setOpen(!open)
        }}
        style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', userSelect: 'none' }}
      >
        <span style={{ fontSize: 'var(--expand-icon-size)', color: 'var(--muted)' }}>{open ? '▼' : '▶'}</span>
        <label style={{ cursor: 'pointer', margin: 0 }}>
          {t('products.inputGoods')}{used.length > 0 ? ` (${used.length})` : ''}
        </label>
      </div>

      {open && (
        <div style={{ marginTop: 6 }}>
          {rows.length > 0 && (
            <div className="input-goods-grid" style={{ marginBottom: 4 }}>
              <div className="helper">{t('products.inputGood')}</div>
              <div className="helper">{t('products.qtyPerUnit')}</div>
              <div className="helper">{t('products.inputGoodCost')}</div>
            </div>
          )}

          {rows.map(r => (
            <div key={r.key} style={{ marginBottom: 10 }}>
              <div className="input-goods-grid">
                {r.adding ? (
                  <div style={{ display: 'flex', gap: 6, minWidth: 0 }}>
                    <input
                      type="text"
                      autoFocus
                      placeholder={t('tenantAdmin.recipes.materialName')}
                      value={r.newName}
                      onChange={e => update(r.key, { newName: e.target.value })}
                      onKeyDown={e => {
                        if (e.key === 'Enter') addNew(r.key)
                        if (e.key === 'Escape') update(r.key, { adding: false, newName: '' })
                      }}
                      style={{ flex: 1, minWidth: 0 }}
                    />
                    <button type="button" onClick={() => addNew(r.key)} style={{ height: 'var(--control-h)', padding: '0 10px', flexShrink: 0 }}>{t('add')}</button>
                    <button type="button" onClick={() => update(r.key, { adding: false, newName: '' })} style={{ height: 'var(--control-h)', padding: '0 10px', flexShrink: 0 }}>✕</button>
                  </div>
                ) : (
                  <select value={r.materialId} onChange={e => pick(r.key, e.target.value)} style={{ minWidth: 0 }}>
                    <option value="">—</option>
                    <option value="__new__">＋ {t('tenantAdmin.recipes.newMaterial')}</option>
                    {goods.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                )}
                <input
                  type="text"
                  inputMode="decimal"
                  value={r.qtyStr}
                  onChange={e => update(r.key, { qtyStr: e.target.value.replace(/[^\d.,]/g, '') })}
                  style={{ minWidth: 0 }}
                />
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder={fmtInput(0)}
                  value={r.costStr}
                  disabled={!r.materialId}
                  onChange={e => setCost(r.key, e.target.value)}
                  style={{ minWidth: 0 }}
                />
              </div>
              <div style={{ marginTop: 4 }}>
                <button type="button" className="helper link-btn" onClick={() => {
                  // Removing the last row returns to the start: collapsed, and expanding adds a row.
                  if (rows.length === 1) setOpen(false)
                  setRows(prev => prev.filter(x => x.key !== r.key))
                }}>
                  – {t('products.removeInputGood')}
                </button>
              </div>
            </div>
          ))}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '4px 12px', marginTop: 6 }}>
            <button type="button" className="helper link-btn" onClick={() => setRows(prev => [...prev, blankRow()])}>
              + {t('products.addInputGood')}
            </button>
            {used.length > 0 && (
              <span className="helper" style={{ marginLeft: 'auto', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                {t('products.inputGoodsTotal', { amount: fmtMoney(total) })}
                {productionCost > 0 && ` · ${t('products.inputGoodsShare', { pct: Math.round((total / productionCost) * 100) })}`}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  )
})

export default InputGoodsSection
