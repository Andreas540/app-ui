import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useLocale } from '../contexts/LocaleContext'
import SuggestInput from '../components/SuggestInput'
import InputGoodsSection, { type InputGoodsHandle } from '../components/InputGoodsSection'
import { listProducts, updateProduct, listProductCategories, createProductCategory, getAuthHeaders, type ProductWithCost } from '../lib/api'
import { optLabel } from '../lib/productOptions'
import { ImagePicker } from '../components/ImagePicker'
import { todayYMD } from '../lib/time'
import { DateInput } from '../components/DateInput'
import { useCurrency } from '../lib/useCurrency'
import { useAuth } from '../contexts/AuthContext'
import { getTenantConfig } from '../lib/tenantConfig'

export default function EditProduct() {
  const { t } = useTranslation()
  const { timezone } = useLocale()
  const { fmtInput, parseAmount } = useCurrency()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const type = searchParams.get('type') === 'service' ? 'service' : 'product'
  const pageConfigKey = type === 'service' ? 'edit-service' : 'edit-product'
  const pageFields = getTenantConfig(user?.tenantId).pages[pageConfigKey]?.fields ?? {}
  const btLabels = (user as any)?.businessTypeConfig?.labels ?? {}
  const labelProductCost: string = btLabels.productCostPerUnit || t('products.newProductCostUSD')
  const allowSupplierAvgCost = !!(user as any)?.businessTypeConfig?.allow_supplier_avg_cost
  const showCategory    = pageFields.product_category    !== false
  const showSubcategory = pageFields.product_subcategory !== false
  const showSku         = pageFields.sku                 !== false
  const showBarcode     = pageFields.barcode             !== false
  const showVariant     = pageFields.variant             !== false
  const showVariant2    = pageFields.variant_2           !== false
  const showUnitTracking = pageFields.unit_tracking      !== false
  const showInputGoods   = pageFields.input_goods        !== false
  const inputGoodsRef = useRef<InputGoodsHandle>(null)
  const preselectedId = searchParams.get('id') || ''
  const [products, setProducts] = useState<ProductWithCost[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)

  const [selectedId, setSelectedId] = useState('')
  const [newName, setNewName] = useState('')
  const [costStr, setCostStr] = useState('') // decimal string
  const [costOption, setCostOption] = useState<'history' | 'next' | 'specific'>('next')
  const [specificDate, setSpecificDate] = useState<string>(todayYMD(timezone))
  const [saving, setSaving] = useState(false)
  const [costMethod, setCostMethod] = useState<'manual' | 'avg_3m' | 'avg_6m' | 'avg_12m' | 'last_purchase'>('manual')
  const [methodTiming, setMethodTiming] = useState<'next' | 'history' | 'specific'>('next')
  const [methodTimingDate, setMethodTimingDate] = useState<string>(todayYMD(timezone))
  const [savingMethod, setSavingMethod] = useState(false)

  const [durationStr, setDurationStr] = useState('')
  const [priceStr, setPriceStr] = useState('')

  const BASE = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
  const [imageDisplayUrl, setImageDisplayUrl] = useState<string | null>(null)
  const [imageChangeData, setImageChangeData] = useState<string | null | undefined>(undefined)

  const [productCategory, setProductCategory] = useState('')
  const [productSubcategory, setProductSubcategory] = useState('')
  const [sku, setSku] = useState('')
  const [barcode, setBarcode] = useState('')
  const [variant, setVariant] = useState('')
  const [variant2, setVariant2] = useState('')
  const [variants, setVariants] = useState<string[]>([])
  const [variants2, setVariants2] = useState<string[]>([])
  const [addingVariant, setAddingVariant] = useState(false)
  const [addingVariant2, setAddingVariant2] = useState(false)
  const [newVariantName, setNewVariantName] = useState('')
  const [newVariant2Name, setNewVariant2Name] = useState('')
  const [unitTracking, setUnitTracking] = useState<'none' | 'on_promote' | 'serialized_intake'>('none')

  const [categories, setCategories] = useState<string[]>([])
  const [subcategories, setSubcategories] = useState<string[]>([])
  const [addingCategory, setAddingCategory] = useState(false)
  const [addingSubcategory, setAddingSubcategory] = useState(false)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [newSubcategoryName, setNewSubcategoryName] = useState('')
  const [hiding, setHiding] = useState(false)

  useEffect(() => {
    (async () => {
      try {
        setLoading(true); setErr(null)
        const { products } = await listProducts()
        setProducts(products)
        // default selection — preselected id from URL, or first item matching type
        const filtered = products.filter(p => (p.category ?? 'product') === type)
        const match = preselectedId && products.find(p => p.id === preselectedId)
        if (match) setSelectedId(match.id)
        else if (filtered.length) setSelectedId(filtered[0].id)
      } catch (e:any) {
        setErr(e?.message || String(e))
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  const selected = useMemo(() => products.find(p => p.id === selectedId) || null, [products, selectedId])

  useEffect(() => {
    loadCategories()
    loadSubcategories()
    loadVariants()
    loadVariants2()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  async function loadCategories() {
    try { setCategories(await listProductCategories('category')) } catch {}
  }
  async function loadSubcategories() {
    try { setSubcategories(await listProductCategories('subcategory')) } catch {}
  }
  async function loadVariants() {
    try { setVariants(await listProductCategories('variant')) } catch {}
  }
  async function loadVariants2() {
    try { setVariants2(await listProductCategories('variant_2')) } catch {}
  }

  async function handleAddCategory() {
    const nm = newCategoryName.trim()
    if (!nm) return
    try {
      await createProductCategory('category', nm)
      setCategories(prev => [...prev, nm].sort((a, b) => a.localeCompare(b)))
      setProductCategory(nm)
      setAddingCategory(false)
      setNewCategoryName('')
    } catch (e: any) { alert(e?.message || 'Failed to save category') }
  }

  async function handleAddSubcategory() {
    const nm = newSubcategoryName.trim()
    if (!nm) return
    try {
      await createProductCategory('subcategory', nm)
      setSubcategories(prev => [...prev, nm].sort((a, b) => a.localeCompare(b)))
      setProductSubcategory(nm)
      setAddingSubcategory(false)
      setNewSubcategoryName('')
    } catch (e: any) { alert(e?.message || 'Failed to save subcategory') }
  }

  async function handleAddVariant() {
    const nm = newVariantName.trim()
    if (!nm) return
    try {
      await createProductCategory('variant', nm)
      setVariants(prev => [...prev, nm].sort((a, b) => a.localeCompare(b)))
      setVariant(nm)
      setAddingVariant(false)
      setNewVariantName('')
    } catch (e: any) { alert(e?.message || 'Failed to save variant') }
  }

  async function handleAddVariant2() {
    const nm = newVariant2Name.trim()
    if (!nm) return
    try {
      await createProductCategory('variant_2', nm)
      setVariants2(prev => [...prev, nm].sort((a, b) => a.localeCompare(b)))
      setVariant2(nm)
      setAddingVariant2(false)
      setNewVariant2Name('')
    } catch (e: any) { alert(e?.message || 'Failed to save variant') }
  }

  // When product changes, prefill fields
  useEffect(() => {
    if (!selected) return
    setNewName(selected.name)
    setCostStr(selected.cost == null ? '' : fmtInput(selected.cost, 3))
    setCostOption('next')
    setSpecificDate(todayYMD(timezone))
    if (selected.category === 'service') {
      setDurationStr(selected.duration_minutes == null ? '' : String(selected.duration_minutes))
      setPriceStr(selected.price_amount == null ? '' : fmtInput(selected.price_amount))
    } else {
      setPriceStr(selected.price_amount == null ? '' : fmtInput(selected.price_amount))
    }
    setProductCategory(selected.product_category ?? '')
    setProductSubcategory(selected.product_subcategory ?? '')
    setSku(selected.sku ?? '')
    setBarcode(selected.barcode ?? '')
    const v1 = selected.variant ?? ''
    const v2 = selected.variant_2 ?? ''
    setVariant(v1)
    setVariant2(v2)
    if (v1) setVariants(prev => prev.includes(v1) ? prev : [...prev, v1].sort((a, b) => a.localeCompare(b)))
    if (v2) setVariants2(prev => prev.includes(v2) ? prev : [...prev, v2].sort((a, b) => a.localeCompare(b)))
    setUnitTracking(selected.unit_tracking ?? 'none')
    setCostMethod(selected.cost_method ?? 'manual')
    setMethodTiming('next')
    setMethodTimingDate(todayYMD(timezone))
    setImageDisplayUrl(selected.has_image ? `${BASE}/.netlify/functions/serve-product-image?id=${selected.id}&v=${Date.now()}` : null)
    setImageChangeData(undefined)
    setAddingCategory(false)
    setAddingSubcategory(false)
    setAddingVariant(false)
    setAddingVariant2(false)
  }, [selectedId]) // eslint-disable-line react-hooks/exhaustive-deps

  function parseCostInput(s: string) {
    return s.replace(/[^\d.,]/g, '')
  }

  async function hideProduct() {
    if (!selectedId) return
    if (!window.confirm(t('tenantAdmin.productSettings.hideConfirm'))) return
    setHiding(true)
    try {
      const res = await fetch(`${BASE}/.netlify/functions/tenant-admin`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'toggleHideProduct', productId: selectedId, hide: true }),
      })
      if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed') }
      navigate(`/products/new?type=${type}`)
    } catch (e: any) { alert(e?.message || 'Failed to hide') }
    finally { setHiding(false) }
  }

  async function save() {
    if (!selected) { alert(t('products.alertPickProduct')); return }
    const name = (newName || '').trim()
    if (!name) { alert(t('products.alertEnterName')); return }
    const costNum = parseAmount(costStr)
    if (!Number.isFinite(costNum) || costNum < 0) { alert(t('products.alertEnterValidCost')); return }
    const inputGoodsError = showInputGoods ? inputGoodsRef.current?.validate() : null
    if (inputGoodsError) { alert(inputGoodsError); return }

    if (costOption === 'specific' && !specificDate) {
      alert(t('products.alertSelectDate'))
      return
    }

    const durationMinutes = type === 'service' && durationStr
      ? Math.max(1, parseInt(durationStr, 10) || 60)
      : undefined
    const priceAmount: number | null | undefined = priceStr.trim() === '' ? null : parseAmount(priceStr)

    try {
      setSaving(true)
      const res = await updateProduct({
        id: selected.id,
        name: selected.category === 'service' && !!selected.external_service_id ? undefined : name,
        cost: costNum,
        apply_to_history: costOption === 'history',
        effective_date: costOption === 'specific' ? specificDate : undefined,
        duration_minutes: durationMinutes,
        price_amount: priceAmount,
        ...(imageChangeData !== undefined ? { image_data: imageChangeData } : {}),
        product_category: productCategory || null,
        product_subcategory: productSubcategory || null,
        ...(type === 'product' ? { sku: sku || null, barcode: barcode || null, variant: variant || null, variant_2: variant2 || null, ...(showUnitTracking ? { unit_tracking: unitTracking } : {}) } : {}),
      })
      if (showInputGoods && inputGoodsRef.current) {
        try { await inputGoodsRef.current.save(selected.id) }
        catch (e: any) { alert(t('products.inputGoodsSaveFailed', { error: e?.message || '' })) }
      }
      window.dispatchEvent(new Event('product-saved'))

      let message = t('products.updatedProduct', { product: res.product.name })
      if (res.applied_to_history) {
        message += ' ' + t('products.appliedToHistory')
      } else if (costOption === 'specific') {
        message += ' ' + t('products.effectiveFrom', { date: specificDate })
      }

      alert(message)
      navigate(`/products/new?type=${type}`)
    } catch (e:any) {
      alert(e?.message || t('payments.alertSaveFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function saveMethod() {
    if (!selected) return
    if (methodTiming === 'specific' && !methodTimingDate) { alert(t('products.alertSelectDate')); return }
    try {
      setSavingMethod(true)
      const timing = methodTiming === 'history' ? 'beginning' : methodTiming === 'specific' ? 'date' : 'next'
      const res = await fetch(`${BASE}/api/product-avg-cost`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ product_id: selected.id, cost_method: costMethod, timing, from_date: timing === 'date' ? methodTimingDate : undefined }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed')
      alert(data.message || `Cost method updated${data.cost != null ? ` — current avg: ${data.cost}` : ''}`)
      const { products: updated } = await (await fetch(`${BASE}/api/product`, { headers: getAuthHeaders() })).json()
      setProducts(updated)
    } catch (e: any) { alert(e?.message || 'Failed') }
    finally { setSavingMethod(false) }
  }

  if (loading) return <div className="card page-normal"><p>{t('loading')}</p></div>
  if (err) return <div className="card page-normal"><p style={{color:'var(--color-error)'}}>{t('error')} {err}</p></div>
  if (!products.length) return <div className="card page-normal"><p>{t('products.noProducts')}</p></div>

  const BTN_H = 'calc(var(--control-h) * 0.67)'

  return (
    <div className="card page-normal">
      <div style={{ display:'grid', gridTemplateColumns:'1fr auto', alignItems:'center', gap:8 }}>
        <h3 style={{ margin:0 }}>{type === 'service' ? t('products.editServiceTitle') : t('products.editProductTitle')}</h3>
      </div>

      <div className="row" style={{ marginTop: 12 }}>
        <div>
          <label>{t('product')}</label>
          <select value={selectedId} onChange={e=>setSelectedId(e.target.value)}>
            {products.filter(p => (p.category ?? 'product') === type).map(p => (
              <option key={p.id} value={p.id}>
                {optLabel(p)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label>{t('products.newName')}</label>
          <SuggestInput
            placeholder="e.g. ACE Ultra"
            value={newName}
            onChange={setNewName}
            options={products.filter(p => (p.category ?? 'product') === type).map(p => p.name)}
            disabled={selected?.category === 'service' && !!selected?.external_service_id}
            title={selected?.category === 'service' && !!selected?.external_service_id ? 'Name is managed by SimplyBook' : undefined}
          />
          {selected?.category === 'service' && !!selected?.external_service_id && (
            <p className="helper" style={{ marginTop: 4 }}>Name is synced from SimplyBook and cannot be edited here.</p>
          )}
        </div>
      </div>

      {/* Optional fields in config order (category, subcategory, variants, SKU,
          barcode) in one grid: each visible field takes the next free cell. */}
      {(showCategory || showSubcategory || (type === 'product' && (showVariant || showVariant2 || showSku || showBarcode))) && (
        <div className="row" style={{ marginTop: 12 }}>
          {showCategory && (
            <div>
              <label>{type === 'service' ? 'Service category' : 'Product category'}</label>
              {addingCategory ? (
                <div style={{ display: 'flex', gap: 6 }}>
                  <input type="text" autoFocus placeholder="Category name" value={newCategoryName}
                    onChange={e => setNewCategoryName(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') handleAddCategory(); if (e.key === 'Escape') { setAddingCategory(false); setNewCategoryName('') } }}
                    style={{ flex: 1, minWidth: 0 }} />
                  <button onClick={handleAddCategory} style={{ height: 'var(--control-h)', padding: '0 10px', flexShrink: 0 }}>Add</button>
                  <button onClick={() => { setAddingCategory(false); setNewCategoryName(''); setProductCategory('') }} style={{ height: 'var(--control-h)', padding: '0 10px', flexShrink: 0 }}>✕</button>
                </div>
              ) : (
                <select value={productCategory} onChange={e => { if (e.target.value === '__new__') { setAddingCategory(true); setProductCategory('') } else setProductCategory(e.target.value) }}>
                  <option value="">—</option>
                  <option value="__new__">＋ New category</option>
                  {categories.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              )}
            </div>
          )}
          {showSubcategory && (
            <div>
              <label>{type === 'service' ? 'Service subcategory' : 'Product subcategory'}</label>
              {addingSubcategory ? (
                <div style={{ display: 'flex', gap: 6 }}>
                  <input type="text" autoFocus placeholder="Subcategory name" value={newSubcategoryName}
                    onChange={e => setNewSubcategoryName(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') handleAddSubcategory(); if (e.key === 'Escape') { setAddingSubcategory(false); setNewSubcategoryName('') } }}
                    style={{ flex: 1, minWidth: 0 }} />
                  <button onClick={handleAddSubcategory} style={{ height: 'var(--control-h)', padding: '0 10px', flexShrink: 0 }}>Add</button>
                  <button onClick={() => { setAddingSubcategory(false); setNewSubcategoryName(''); setProductSubcategory('') }} style={{ height: 'var(--control-h)', padding: '0 10px', flexShrink: 0 }}>✕</button>
                </div>
              ) : (
                <select value={productSubcategory} onChange={e => { if (e.target.value === '__new__') { setAddingSubcategory(true); setProductSubcategory('') } else setProductSubcategory(e.target.value) }}>
                  <option value="">—</option>
                  <option value="__new__">＋ New subcategory</option>
                  {subcategories.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              )}
            </div>
          )}
          {type === 'product' && (<>
          {showVariant && (
          <div>
            <label>Variant</label>
            {addingVariant ? (
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="text" autoFocus placeholder="Variant name" value={newVariantName}
                  onChange={e => setNewVariantName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleAddVariant(); if (e.key === 'Escape') { setAddingVariant(false); setNewVariantName('') } }}
                  style={{ flex: 1, minWidth: 0 }} />
                <button onClick={handleAddVariant} style={{ height: 'var(--control-h)', padding: '0 10px', flexShrink: 0 }}>Add</button>
                <button onClick={() => { setAddingVariant(false); setNewVariantName(''); setVariant('') }} style={{ height: 'var(--control-h)', padding: '0 10px', flexShrink: 0 }}>✕</button>
              </div>
            ) : (
              <select value={variant} onChange={e => { if (e.target.value === '__new__') { setAddingVariant(true); setVariant('') } else setVariant(e.target.value) }}>
                <option value="">—</option>
                <option value="__new__">＋ New variant</option>
                {variants.map(v => <option key={v} value={v}>{v}</option>)}
              </select>
            )}
          </div>
          )}
          {showVariant2 && (
          <div>
            <label>Variant 2</label>
            {addingVariant2 ? (
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="text" autoFocus placeholder="Variant 2 name" value={newVariant2Name}
                  onChange={e => setNewVariant2Name(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleAddVariant2(); if (e.key === 'Escape') { setAddingVariant2(false); setNewVariant2Name('') } }}
                  style={{ flex: 1, minWidth: 0 }} />
                <button onClick={handleAddVariant2} style={{ height: 'var(--control-h)', padding: '0 10px', flexShrink: 0 }}>Add</button>
                <button onClick={() => { setAddingVariant2(false); setNewVariant2Name(''); setVariant2('') }} style={{ height: 'var(--control-h)', padding: '0 10px', flexShrink: 0 }}>✕</button>
              </div>
            ) : (
              <select value={variant2} onChange={e => { if (e.target.value === '__new__') { setAddingVariant2(true); setVariant2('') } else setVariant2(e.target.value) }}>
                <option value="">—</option>
                <option value="__new__">＋ New variant 2</option>
                {variants2.map(v => <option key={v} value={v}>{v}</option>)}
              </select>
            )}
          </div>
          )}
          </>)}
          {type === 'product' && showSku && (
            <div>
              <label>Item ID / SKU</label>
              <input type="text" value={sku} onChange={e => setSku(e.target.value)} />
            </div>
          )}
          {type === 'product' && showBarcode && (
            <div>
              <label>EAN / Barcode</label>
              <input
                type="text"
                value={barcode}
                onChange={e => setBarcode(e.target.value)}
                placeholder="e.g. 1234567890128"
              />
            </div>
          )}
        </div>
      )}

      {type === 'product' && (
        <div style={{ marginTop: 12 }}>
          <label>{t('products.servicePrice')}</label>
          <input
            type="text"
            inputMode="decimal"
            placeholder={fmtInput(0)}
            value={priceStr}
            onChange={e => setPriceStr(parseCostInput(e.target.value))}
          />
        </div>
      )}

      {type === 'service' && (
        <div className="row" style={{ marginTop: 12 }}>
          <div>
            <label>{t('products.duration')}</label>
            <input
              type="number"
              min={1}
              placeholder="60"
              value={durationStr}
              onChange={e => setDurationStr(e.target.value)}
            />
          </div>
          <div>
            <label>{t('products.servicePrice')}</label>
            <input
              type="text"
              inputMode="decimal"
              placeholder={fmtInput(0)}
              value={priceStr}
              onChange={e => setPriceStr(parseCostInput(e.target.value))}
            />
          </div>
        </div>
      )}

      <div style={{ marginTop: 12 }}>
        <label>{labelProductCost}</label>
        <input
          type="text"
          inputMode="decimal"
          placeholder={fmtInput(0, 3)}
          value={costStr}
          onChange={e=>setCostStr(parseCostInput(e.target.value))}
        />
      </div>

      {/* Cost application options */}
      <div style={{ marginTop: 12, display: 'grid', gap: 12 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
          <input
            type="radio"
            name="costOption"
            checked={costOption === 'history'}
            onChange={() => setCostOption('history')}
            style={{ width: 18, height: 18 }}
          />
          <span>{t('products.applyCostToHistory')}</span>
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
          <input
            type="radio"
            name="costOption"
            checked={costOption === 'next'}
            onChange={() => setCostOption('next')}
            style={{ width: 18, height: 18 }}
          />
          <span>{t('products.applyCostFromNextOrder')}</span>
        </label>

        <div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
            <input
              type="radio"
              name="costOption"
              checked={costOption === 'specific'}
              onChange={() => setCostOption('specific')}
              style={{ width: 18, height: 18 }}
            />
            <span>{t('products.applyCostFromSpecificDate')}</span>
          </label>
          
          {costOption === 'specific' && (
            <div style={{ marginTop: 8, marginLeft: 28 }}>
              <DateInput
                value={specificDate}
                onChange={v => setSpecificDate(v)}
                style={{ width: '100%', maxWidth: 200 }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Input goods — breaks the production cost per unit down */}
      {showInputGoods && (
        <InputGoodsSection ref={inputGoodsRef} productId={selected?.id ?? null} productionCost={parseAmount(costStr)} openIfAny />
      )}

      {/* Unit tracking — below prices and input goods, as on New Product */}
      {type === 'product' && showUnitTracking && (
        <div style={{ marginTop: 12 }}>
          <label>{t('products.unitTracking')}</label>
          <div style={{ display: 'grid', gap: 10, marginTop: 6 }}>
            {(['none', 'on_promote', 'serialized_intake'] as const).map(mode => (
              <label key={mode} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
                <input type="radio" name="unit_tracking" value={mode} checked={unitTracking === mode} onChange={() => setUnitTracking(mode)} style={{ width: 18, height: 18, marginTop: 1, flexShrink: 0 }} />
                <span>
                  <span style={{ display: 'block', fontWeight: 500 }}>
                    {mode === 'none' ? t('products.unitTrackingNone') : mode === 'on_promote' ? t('products.unitTrackingOnPromote') : t('products.unitTrackingSerializedIntake')}
                  </span>
                  <span style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginTop: 1 }}>
                    {mode === 'none' ? t('products.unitTrackingNoneDesc') : mode === 'on_promote' ? t('products.unitTrackingOnPromoteDesc') : t('products.unitTrackingSerializedIntakeDesc')}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </div>
      )}

      {allowSupplierAvgCost && (
        <div style={{ marginTop: 20, padding: 12, border: '1px solid var(--border)', borderRadius: 8 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10 }}>Cost method</div>
          <select
            value={costMethod}
            onChange={e => setCostMethod(e.target.value as typeof costMethod)}
            style={{ display: 'block', marginBottom: 12, padding: '5px 8px', fontSize: 13, width: '100%', maxWidth: 260 }}
          >
            <option value="manual">Manual</option>
            <option value="avg_3m">Avg — last 3 months</option>
            <option value="avg_6m">Avg — last 6 months</option>
            <option value="avg_12m">Avg — last 12 months</option>
            <option value="last_purchase">Last purchase price</option>
          </select>

          <div style={{ display: 'grid', gap: 10, marginBottom: 12 }}>
            {([['history', t('products.applyCostToHistory')], ['next', t('products.applyCostFromNextOrder')], ['specific', t('products.applyCostFromSpecificDate')]] as const).map(([val, label]) => (
              <div key={val}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                  <input type="radio" name="methodTiming" checked={methodTiming === val} onChange={() => setMethodTiming(val)} style={{ width: 18, height: 18 }} />
                  <span style={{ fontSize: 14 }}>{label}</span>
                </label>
                {val === 'specific' && methodTiming === 'specific' && (
                  <div style={{ marginTop: 8, marginLeft: 28 }}>
                    <DateInput value={methodTimingDate} onChange={v => setMethodTimingDate(v)} style={{ width: '100%', maxWidth: 200 }} />
                  </div>
                )}
              </div>
            ))}
          </div>

          <button onClick={saveMethod} disabled={savingMethod} style={{ height: 32, padding: '0 14px', fontSize: 13 }}>
            {savingMethod ? t('saving') : 'Save cost method'}
          </button>
          {costMethod !== 'manual' && (
            <div className="helper" style={{ marginTop: 8 }}>
              Avg cost updates automatically each time a supplier order is saved for this product.
            </div>
          )}
        </div>
      )}

      <ImagePicker
        label={type === 'service' ? t('products.serviceImage') : t('products.productImage')}
        value={imageDisplayUrl}
        onChange={dataUrl => { setImageDisplayUrl(dataUrl); setImageChangeData(dataUrl) }}
      />

      <div style={{ marginTop: 16, display:'flex', gap:8 }}>
        <button className="primary" onClick={save} disabled={saving} style={{ height: BTN_H }}>
          {saving ? t('saving') : t('saveChanges')}
        </button>
        <button
          onClick={() => {
            if (selected) {
              setNewName(selected.name)
              setCostStr(selected.cost == null ? '' : fmtInput(selected.cost, 3))
              if (selected.category === 'service') {
                setDurationStr(selected.duration_minutes == null ? '' : String(selected.duration_minutes))
                setPriceStr(selected.price_amount == null ? '' : fmtInput(selected.price_amount))
              } else {
                setPriceStr(selected.price_amount == null ? '' : fmtInput(selected.price_amount))
              }
              setProductCategory(selected.product_category ?? '')
              setProductSubcategory(selected.product_subcategory ?? '')
              setSku(selected.sku ?? '')
              setBarcode(selected.barcode ?? '')
              setVariant(selected.variant ?? '')
              setImageDisplayUrl(selected.has_image ? `${BASE}/.netlify/functions/serve-product-image?id=${selected.id}&v=${Date.now()}` : null)
            }
            setCostOption('next')
            setSpecificDate(todayYMD(timezone))
            setImageChangeData(undefined)
            setAddingCategory(false)
            setAddingSubcategory(false)
          }}
          disabled={saving}
        >
          {t('reset')}
        </button>
        <button onClick={() => navigate(`/products/new?type=${type}`)} disabled={saving}>
          {t('cancel')}
        </button>
        <button
          onClick={hideProduct}
          disabled={saving || hiding || !selectedId}
          style={{ marginLeft: 'auto', color: 'var(--color-error)', border: '1px solid var(--color-error)', background: 'transparent' }}
        >
          {hiding ? t('loading') : t('tenantAdmin.productSettings.hide')}
        </button>
      </div>
    </div>
  )
}

