import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppRefresh } from '../lib/appRefresh'
import { useTranslation } from 'react-i18next'
import { listProducts, getAuthHeaders, type ProductWithCost } from '../lib/api'
import { useCurrency } from '../lib/useCurrency'
import { useAuth } from '../contexts/AuthContext'
import { getTenantConfig } from '../lib/tenantConfig'
import ProductDetailModal from './ProductDetailModal'
import { getUserPref, getUserJsonPref, setUserPref } from '../lib/userPrefs'

const BASE = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''

// Remembered per user in this browser (lib/userPrefs).
const PREF_VIEW   = 'products_list_view'    // 'list' | 'grouped'
const PREF_IMAGES = 'products_list_images'  // 'on' | 'off'
const PREF_IG_COLS = 'products_list_ig_columns' // InputGoodColumn[] as JSON

/** A column the user adds to the table: the cost of the listed input goods in each
 *  product's recipe (qty × the input good's current cost), summed when several match.
 *  E.g. "Device" collecting Device and Device Big. Totals are not affected. */
type InputGoodColumn = { id: string; name: string; goodIds: string[] }
type RecipeLine = { product_id: string; input_product_id: string; input_name: string; qty_per_unit: number; cost: number }
const isColumns = (v: unknown): v is InputGoodColumn[] =>
  Array.isArray(v) && v.every(c => c && typeof c.id === 'string' && typeof c.name === 'string' && Array.isArray(c.goodIds))

/** Products group when their names are identical, ignoring only spaces at the
 *  ends and repeated spaces. Case matters: "new product" and "New Product" stay apart. */
const groupKey = (name: string) => name.trim().replace(/\s+/g, ' ')

interface Props {
  defaultOpen?: boolean
  hideHeader?: boolean
}

export default function SearchProductsCard({ defaultOpen = false, hideHeader = false }: Props) {
  const { t } = useTranslation()
  const { fmtMoney } = useCurrency()
  const { user } = useAuth()
  const pageFields = getTenantConfig(user?.tenantId).pages['new-product']?.fields ?? {}
  const btLabels = (user as any)?.businessTypeConfig?.labels ?? {}
  const labelProductCost: string = btLabels.productCostPerUnit || t('products.productCostUSD')

  const showVariant      = pageFields.variant        !== false
  const showVariant2     = pageFields.variant_2      !== false
  // Table columns have their own settings, separate from the form fields. Unit tracking
  // falls back to the form setting, which used to control both; Input goods is opt-in.
  const showUnitTracking = (pageFields.unit_tracking_list ?? pageFields.unit_tracking) !== false
  const showInputGoods   = pageFields.input_goods_list === true
  const showProductTab   = pageFields.show_product_tab !== false
  const showServiceTab   = pageFields.show_service_tab !== false

  type SortCol = 'name' | 'variant' | 'variant_2' | 'unit' | 'price' | 'cost' | 'ig' | `col:${string}`

  const [open, setOpen]           = useState(defaultOpen || hideHeader)
  const [loading, setLoading]     = useState(false)
  const [products, setProducts]   = useState<ProductWithCost[]>([])
  const [listCategory, setListCategory] = useState<'product' | 'service'>('product')
  const [productSearch, setProductSearch] = useState('')
  const [showImages, setShowImagesState] = useState(() => getUserPref(PREF_IMAGES, ['on', 'off'] as const, 'off') === 'on')
  const [view, setViewState] = useState<'list' | 'grouped'>(() => getUserPref(PREF_VIEW, ['list', 'grouped'] as const, 'list'))
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  function setShowImages(v: boolean) { setShowImagesState(v); setUserPref(PREF_IMAGES, v ? 'on' : 'off') }
  function setView(v: 'list' | 'grouped') { setViewState(v); setUserPref(PREF_VIEW, v) }
  const [detailProduct, setDetailProduct] = useState<ProductWithCost | null>(null)

  // Input-good columns, remembered per user in this browser.
  const [igColumns, setIgColumnsState] = useState<InputGoodColumn[]>(() => getUserJsonPref(PREF_IG_COLS, isColumns, []))
  function setIgColumns(cols: InputGoodColumn[]) { setIgColumnsState(cols); setUserPref(PREF_IG_COLS, JSON.stringify(cols)) }
  const [recipeLines, setRecipeLines] = useState<RecipeLine[]>([])
  // Column editor: null = closed; id '' = a new column.
  const [colDraft, setColDraft] = useState<InputGoodColumn | null>(null)
  const [sortCol, setSortCol]     = useState<SortCol>('name')
  const [sortDir, setSortDir]     = useState<'asc' | 'desc'>('asc')
  const fetchedRef = useRef(false)

  function toggleSort(col: SortCol) {
    if (sortCol === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortCol(col); setSortDir(col === 'price' || col === 'cost' || col === 'ig' || col.startsWith('col:') ? 'desc' : 'asc') }
  }

  function thStyle(col: SortCol, align: 'left' | 'right' = 'left') {
    const active = sortCol === col
    return {
      fontSize: 12, fontWeight: 600,
      color: active ? 'var(--primary)' : 'var(--text-secondary)',
      padding: align === 'right' ? '4px 0 4px 8px' : '4px 8px 4px 0',
      borderBottom: '1px solid var(--border)', textAlign: align as 'left' | 'right',
      cursor: 'pointer', userSelect: 'none' as const, whiteSpace: 'nowrap' as const,
    }
  }

  function thArrow(col: SortCol) {
    return sortCol === col ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''
  }

  function loadList(quiet = false) {
    if (!quiet) setLoading(true)
    return Promise.all([
      listProducts().then(({ products: raw }) => setProducts(raw.filter(p => p.product_kind !== 'addon'))),
      fetch(`${BASE}/api/product-bom?all=1`, { headers: getAuthHeaders() })
        .then(r => r.ok ? r.json() : { items: [] })
        .then(d => setRecipeLines(d.items ?? [])),
    ])
      .catch(() => {})
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    if (!open || fetchedRef.current) return
    fetchedRef.current = true
    loadList()
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  // Refresh button / back in view: an open list reloads quietly (a closed one
  // loads fresh when it is opened anyway)
  useAppRefresh(() => (open && fetchedRef.current ? loadList(true) : undefined))

  const inputGoods = useMemo(() =>
    products.filter(p => p.category === 'material').sort((a, b) => a.name.localeCompare(b.name)),
    [products]
  )
  const linesByProduct = useMemo(() => {
    const m = new Map<string, RecipeLine[]>()
    for (const l of recipeLines) m.set(l.product_id, [...(m.get(l.product_id) ?? []), l])
    return m
  }, [recipeLines])
  /** Cost of a column's input goods in a product's recipe; null when none of them is in it. */
  function colValue(col: InputGoodColumn, productId: string): { cost: number; names: string } | null {
    const hits = (linesByProduct.get(productId) ?? []).filter(l => col.goodIds.includes(l.input_product_id))
    if (!hits.length) return null
    return {
      cost: hits.reduce((s, l) => s + l.qty_per_unit * l.cost, 0),
      names: hits.map(l => `${l.input_name} × ${l.qty_per_unit}`).join(', '),
    }
  }

  function saveColDraft() {
    if (!colDraft) return
    const name = colDraft.name.trim()
    if (!name || colDraft.goodIds.length === 0) return
    const col = { ...colDraft, name, id: colDraft.id || `c${Date.now()}` }
    setIgColumns(colDraft.id ? igColumns.map(c => c.id === col.id ? col : c) : [...igColumns, col])
    setColDraft(null)
  }
  function deleteColDraft() {
    if (!colDraft?.id) return
    setIgColumns(igColumns.filter(c => c.id !== colDraft.id))
    if (sortCol === `col:${colDraft.id}`) setSortCol('name')
    setColDraft(null)
  }

  const filtered = useMemo(() =>
    products.filter(p => (p.category ?? 'product') === listCategory),
    [products, listCategory]
  )

  useEffect(() => {
    const handler = (e: Event) => {
      const { component, productName, barcode } = (e as CustomEvent).detail
      if (component !== 'products') return
      setProductSearch(productName ?? barcode)
      setOpen(true)
    }
    window.addEventListener('barcode-search-scan', handler)
    return () => window.removeEventListener('barcode-search-scan', handler)
  }, [])

  const searchFiltered = useMemo(() => {
    const q = productSearch.trim().toLowerCase()
    if (!q) return filtered
    return filtered.filter(p =>
      p.name.toLowerCase().includes(q) ||
      (p.variant ?? '').toLowerCase().includes(q) ||
      (p.variant_2 ?? '').toLowerCase().includes(q) ||
      (p.sku ?? '').toLowerCase().includes(q) ||
      (p.barcode ?? '').toLowerCase().includes(q)
    )
  }, [filtered, productSearch])

  type Entry =
    | { type: 'row'; product: ProductWithCost; sub?: boolean }
    | { type: 'header'; cat: string }
    | { type: 'group'; key: string; name: string; products: ProductWithCost[] }
  const sorted: Entry[] = useMemo(() => {
    if (sortCol !== 'name') {
      // Flat sort — no category grouping
      // The value a column shows; null for an empty cell ("—"), which always sorts last.
      const col = sortCol.startsWith('col:') ? igColumns.find(c => `col:${c.id}` === sortCol) : undefined
      const num = (x: unknown) => x == null || x === '' ? null : Number(x)
      const valueOf = (p: ProductWithCost): string | number | null => {
        switch (sortCol) {
          case 'variant':   return p.variant || null
          case 'variant_2': return p.variant_2 || null
          // The services tab shows Duration in this column, products show Unit tracking.
          case 'unit':      return listCategory === 'service' ? num(p.duration_minutes) : (p.unit_tracking ?? 'none')
          case 'price':     return num(p.price_amount)
          case 'cost':      return num(p.cost)
          case 'ig':        return num(p.input_goods_cost)
          default:          return col ? colValue(col, p.id)?.cost ?? null : null
        }
      }
      const arr = [...searchFiltered]
      arr.sort((a, b) => {
        const va = valueOf(a), vb = valueOf(b)
        if (va == null || vb == null) {
          if (va != null) return -1
          if (vb != null) return 1
        } else {
          const v = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb))
          if (v !== 0) return sortDir === 'asc' ? v : -v
        }
        // Ties (and empty cells) keep name order.
        return a.name.localeCompare(b.name)
      })
      return arr.map(p => ({ type: 'row' as const, product: p }))
    }
    // Name sort — preserve category grouping
    const dir = sortDir === 'asc' ? 1 : -1
    const uncategorized = searchFiltered.filter(p => !p.product_category).sort((a, b) => dir * a.name.localeCompare(b.name))
    const cats = [...new Set(searchFiltered.filter(p => p.product_category).map(p => p.product_category!))].sort((a, b) => dir * a.localeCompare(b))
    return [
      ...uncategorized.map(p => ({ type: 'row' as const, product: p })),
      ...cats.flatMap(cat => [
        { type: 'header' as const, cat },
        ...searchFiltered.filter(p => p.product_category === cat).sort((a, b) => dir * a.name.localeCompare(b.name)).map(p => ({ type: 'row' as const, product: p })),
      ]),
    ]
  }, [searchFiltered, sortCol, sortDir, listCategory, igColumns, linesByProduct]) // eslint-disable-line react-hooks/exhaustive-deps

  // Grouped view (products only): within each category section, products with
  // identical names become one expandable row with a sub-row per product. Groups
  // keep name order; sub-rows keep the chosen sort (by variants under name sort).
  const grouped = listCategory === 'product' && view === 'grouped'
  const searching = productSearch.trim() !== ''
  const display: Entry[] = useMemo(() => {
    if (!grouped) return sorted
    const out: Entry[] = []
    let section = ''
    let rows: ProductWithCost[] = []
    const flush = () => {
      const byKey = new Map<string, ProductWithCost[]>()
      for (const p of rows) {
        const k = groupKey(p.name)
        if (!byKey.has(k)) byKey.set(k, [])
        byKey.get(k)!.push(p)
      }
      // Map keeps first-appearance order, so groups follow the chosen sort.
      const keys = [...byKey.keys()]
      for (const k of keys) {
        let members = byKey.get(k)!
        if (members.length === 1) { out.push({ type: 'row', product: members[0] }); continue }
        if (sortCol === 'name') {
          members = [...members].sort((a, b) =>
            (a.variant ?? '').localeCompare(b.variant ?? '') || (a.variant_2 ?? '').localeCompare(b.variant_2 ?? ''))
        }
        const key = `${section}|${k}`
        out.push({ type: 'group', key, name: k, products: members })
        // While searching, groups open so the matching product shows at once.
        if (searching || expanded.has(key)) {
          for (const p of members) out.push({ type: 'row', product: p, sub: true })
        }
      }
      rows = []
    }
    for (const e of sorted) {
      if (e.type === 'header') { flush(); section = e.cat; out.push(e) }
      else if (e.type === 'row') rows.push(e.product)
    }
    flush()
    return out
  }, [grouped, sorted, sortCol, searching, expanded])

  function toggleGroup(key: string) {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key); else next.add(key)
      return next
    })
  }

  // Columns after the image and name columns, for full-width cells.
  const restCols = (listCategory === 'product' ? (showVariant ? 1 : 0) + (showVariant2 ? 1 : 0) + (showUnitTracking ? 1 : 0) : 1) + 2 + (showInputGoods ? 1 : 0) + igColumns.length

  const tabs = ([
    showProductTab && { key: 'product' as const, label: t('products.allProducts') },
    showServiceTab && { key: 'service' as const, label: t('products.allServices') },
  ].filter(Boolean) as Array<{ key: 'product' | 'service'; label: string }>)

  return (
    <>
      <div className="card page-normal" style={{ marginTop: 12 }}>
        {!hideHeader && (
          <div
            onClick={() => setOpen(v => !v)}
            style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', userSelect: 'none', marginBottom: open ? 4 : 0 }}
          >
            <span style={{ fontSize: 'var(--expand-icon-size)', color: 'var(--muted)' }}>{open ? '▼' : '▶'}</span>
            <h3 style={{ margin: 0 }}>
              {t('products.allProductsServices')}
            </h3>
          </div>
        )}

        {open && (
          <>
            {/* Category tabs */}
            {tabs.length > 1 && (
              <div style={{ display: 'flex', gap: 4, marginBottom: 8, borderBottom: '1px solid var(--separator, var(--border))' }}>
                {tabs.map(({ key, label }) => (
                  <button
                    key={key}
                    onClick={() => { setListCategory(key); setProductSearch('') }}
                    style={{
                      background: 'none', border: 'none', fontSize: 14,
                      padding: '6px 14px 10px', marginBottom: -1, cursor: 'pointer',
                      borderBottom: listCategory === key ? '2px solid var(--primary)' : '2px solid transparent',
                      color: listCategory === key ? 'var(--primary)' : 'var(--text-secondary)',
                      fontWeight: listCategory === key ? 600 : 400,
                    }}
                  >{label}</button>
                ))}
              </div>
            )}

            {/* Search + images toggle */}
            <div style={{ marginBottom: 8 }}>
              <input
                type="text"
                placeholder={listCategory === 'service' ? 'Search by name or barcode…' : 'Search by name, variant, SKU, or barcode…'}
                value={productSearch}
                onChange={e => setProductSearch(e.target.value)}
                data-barcode-search="products"
                style={{ width: '100%' }}
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', marginTop: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="helper" style={{ fontSize: 12 }}>{t('products.images')}</span>
                  <div className="seg-bar">
                    <button type="button" className={`seg seg--sm${!showImages ? ' active' : ''}`} onClick={() => setShowImages(false)}>{t('products.imagesOff')}</button>
                    <button type="button" className={`seg seg--sm${showImages ? ' active' : ''}`} onClick={() => setShowImages(true)}>{t('products.imagesOn')}</button>
                  </div>
                </div>
                {listCategory === 'product' && (
                  <div className="seg-bar">
                    <button type="button" className={`seg seg--sm${view === 'list' ? ' active' : ''}`} onClick={() => setView('list')}>{t('products.viewList')}</button>
                    <button type="button" className={`seg seg--sm${view === 'grouped' ? ' active' : ''}`} onClick={() => setView('grouped')}>{t('products.viewGrouped')}</button>
                  </div>
                )}
                {inputGoods.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {igColumns.map(c => (
                      <button key={c.id} type="button" className={`chip-toggle${colDraft?.id === c.id ? ' active' : ''}`} onClick={() => setColDraft(colDraft?.id === c.id ? null : { ...c })}>
                        {c.name} ✎
                      </button>
                    ))}
                    <button type="button" className="helper link-btn" onClick={() => setColDraft(colDraft && !colDraft.id ? null : { id: '', name: '', goodIds: [] })}>
                      + {t('products.addColumn')}
                    </button>
                  </div>
                )}
              </div>

              {colDraft && (
                <div style={{ marginTop: 8, padding: 10, border: '1px solid var(--border)', borderRadius: 8 }}>
                  <label>{t('products.columnName')}</label>
                  <input type="text" value={colDraft.name} autoFocus onChange={e => setColDraft({ ...colDraft, name: e.target.value })} style={{ width: '100%' }} />
                  <div className="helper" style={{ margin: '8px 0 4px' }}>{t('products.columnGoods')}</div>
                  <div style={{ display: 'grid', gap: 6, maxHeight: 200, overflowY: 'auto' }}>
                    {inputGoods.map(g => (
                      <label key={g.id} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', margin: 0 }}>
                        <input
                          type="checkbox"
                          checked={colDraft.goodIds.includes(g.id)}
                          onChange={e => setColDraft({ ...colDraft, goodIds: e.target.checked ? [...colDraft.goodIds, g.id] : colDraft.goodIds.filter(x => x !== g.id) })}
                          style={{ width: 18, height: 18, flexShrink: 0 }}
                        />
                        <span>{g.name}</span>
                      </label>
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                    <button type="button" className="primary" onClick={saveColDraft} disabled={!colDraft.name.trim() || colDraft.goodIds.length === 0}>{t('save')}</button>
                    <button type="button" onClick={() => setColDraft(null)}>{t('cancel')}</button>
                    {colDraft.id && <button type="button" onClick={deleteColDraft} style={{ color: 'var(--color-error)' }}>{t('products.removeColumn')}</button>}
                  </div>
                </div>
              )}
            </div>

            {/* Table */}
            <div style={{ overflowX: 'auto', marginTop: 4 }}>
              {loading ? (
                <div style={{ color: 'var(--muted)', fontSize: 14 }}>{t('loading')}</div>
              ) : searchFiltered.length === 0 ? (
                <div style={{ opacity: 0.7, fontSize: 14 }}>{productSearch.trim() ? 'No products match your search.' : t('products.noProducts')}</div>
              ) : (
                <table style={{ width: '100%', minWidth: showImages ? 440 : undefined, borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr>
                      {showImages && <th style={{ padding: '4px 8px 4px 0', borderBottom: '1px solid var(--border)', width: 48 }} />}
                      <th onClick={() => toggleSort('name')} style={thStyle('name')}>{t('name')}{thArrow('name')}</th>
                      {listCategory === 'product' && showVariant && <th onClick={() => toggleSort('variant')} style={thStyle('variant')}>Variant{thArrow('variant')}</th>}
                      {listCategory === 'product' && showVariant2 && <th onClick={() => toggleSort('variant_2')} style={thStyle('variant_2')}>Variant 2{thArrow('variant_2')}</th>}
                      {listCategory === 'product' && showUnitTracking && <th onClick={() => toggleSort('unit')} style={thStyle('unit')}>{t('products.unitTracking')}{thArrow('unit')}</th>}
                      {listCategory === 'service' && <th onClick={() => toggleSort('unit')} style={thStyle('unit', 'right')}>{t('products.duration')}{thArrow('unit')}</th>}
                      <th onClick={() => toggleSort('price')} style={thStyle('price', 'right')}>{t('products.servicePrice')}{thArrow('price')}</th>
                      {igColumns.map(c => <th key={c.id} onClick={() => toggleSort(`col:${c.id}`)} style={thStyle(`col:${c.id}`, 'right')}>{c.name}{thArrow(`col:${c.id}`)}</th>)}
                      {showInputGoods && <th onClick={() => toggleSort('ig')} style={thStyle('ig', 'right')}>{t('products.inputGoods')}{thArrow('ig')}</th>}
                      <th onClick={() => toggleSort('cost')} style={thStyle('cost', 'right')}>{listCategory === 'service' ? t('products.directServiceCost') : labelProductCost}{thArrow('cost')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {display.map(entry => {
                      if (entry.type === 'header') return (
                        <tr key={`hdr-${entry.cat}`}>
                          <td colSpan={(showImages ? 1 : 0) + 1 + restCols}
                            style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', padding: '10px 0 2px', letterSpacing: '0.04em', textTransform: 'uppercase', borderBottom: '1px solid var(--border)' }}>
                            {entry.cat}
                          </td>
                        </tr>
                      )
                      if (entry.type === 'group') {
                        const isOpen = searching || expanded.has(entry.key)
                        return (
                          <tr key={`grp-${entry.key}`} onClick={() => toggleGroup(entry.key)} style={{ cursor: 'pointer' }} aria-expanded={isOpen}>
                            {showImages && <td style={{ padding: '4px 8px 4px 0', borderBottom: '1px solid var(--border)' }} />}
                            <td style={{ fontSize: 13, padding: '6px 0', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap' }}>
                              {entry.name}
                              <span className="helper" style={{ marginLeft: 6 }}>({entry.products.length})</span>
                              <span className="group-toggle">{isOpen ? '−' : '+'}</span>
                            </td>
                            <td colSpan={restCols} style={{ borderBottom: '1px solid var(--border)' }} />
                          </tr>
                        )
                      }
                      const sub = !!entry.sub
                      return (
                        <tr key={entry.product.id} onClick={() => setDetailProduct(entry.product)} style={{ cursor: 'pointer' }}>
                          {showImages && (
                            <td style={{ padding: '4px 8px 4px 0', borderBottom: '1px solid var(--border)', verticalAlign: 'middle' }}>
                              {entry.product.has_image
                                ? <img src={`${BASE}/.netlify/functions/serve-product-image?id=${entry.product.id}`} alt="" style={{ width: 40, height: 40, borderRadius: 6, objectFit: 'cover', display: 'block' }} />
                                : <div style={{ width: 40, height: 40, borderRadius: 6, background: 'var(--border)' }} />
                              }
                            </td>
                          )}
                          <td style={{ fontSize: 13, padding: sub ? '6px 0 6px 22px' : '6px 0', borderBottom: '1px solid var(--border)', color: sub ? 'var(--text-secondary)' : undefined }}>{entry.product.name}</td>
                          {listCategory === 'product' && showVariant && (
                            <td style={{ fontSize: 13, padding: '6px 8px', borderBottom: '1px solid var(--border)', color: entry.product.variant ? undefined : 'var(--text-secondary)' }}>{entry.product.variant || '—'}</td>
                          )}
                          {listCategory === 'product' && showVariant2 && (
                            <td style={{ fontSize: 13, padding: '6px 8px', borderBottom: '1px solid var(--border)', color: entry.product.variant_2 ? undefined : 'var(--text-secondary)' }}>{entry.product.variant_2 || '—'}</td>
                          )}
                          {listCategory === 'product' && showUnitTracking && (
                            <td style={{ fontSize: 13, padding: '6px 8px', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap' }}>
                              {entry.product.unit_tracking === 'on_promote' ? t('products.unitTrackingOnPromote')
                                : entry.product.unit_tracking === 'serialized_intake' ? t('products.unitTrackingSerializedIntake')
                                : t('products.unitTrackingNone')}
                            </td>
                          )}
                          {listCategory === 'service' && (
                            <td style={{ fontSize: 13, padding: '6px 8px', borderBottom: '1px solid var(--border)', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                              {entry.product.duration_minutes != null ? `${entry.product.duration_minutes} min` : '—'}
                            </td>
                          )}
                          <td style={{ fontSize: 13, padding: '6px 0 6px 8px', borderBottom: '1px solid var(--border)', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{entry.product.price_amount != null ? fmtMoney(entry.product.price_amount) : '—'}</td>
                          {igColumns.map(c => {
                            const v = colValue(c, entry.product.id)
                            return (
                              <td key={c.id} title={v?.names} style={{ fontSize: 13, padding: '6px 0 6px 8px', borderBottom: '1px solid var(--border)', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color: v ? undefined : 'var(--text-secondary)' }}>
                                {v ? fmtMoney(v.cost) : '—'}
                              </td>
                            )
                          })}
                          {showInputGoods && (
                            <td style={{ fontSize: 13, padding: '6px 0 6px 8px', borderBottom: '1px solid var(--border)', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color: entry.product.input_goods_cost != null ? undefined : 'var(--text-secondary)' }}>
                              {entry.product.input_goods_cost != null ? fmtMoney(Number(entry.product.input_goods_cost)) : '—'}
                            </td>
                          )}
                          <td style={{ fontSize: 13, padding: '6px 0 6px 8px', borderBottom: '1px solid var(--border)', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                            {entry.product.cost_method && entry.product.cost_method !== 'manual' && (
                              <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 10, background: 'var(--primary-light, #dbeafe)', color: 'var(--primary, #2563eb)', fontWeight: 600, marginRight: 6 }}>
                                {entry.product.cost_method === 'last_purchase' ? 'last' : entry.product.cost_method.replace('avg_', 'avg ')}
                              </span>
                            )}
                            {fmtMoney(entry.product.cost ?? 0, 3)}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </div>

      <ProductDetailModal
        product={detailProduct}
        onClose={() => setDetailProduct(null)}
        pageFields={pageFields}
        labelProductCost={labelProductCost}
      />
    </>
  )
}
