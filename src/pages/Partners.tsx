import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { listPartnersWithOwed, type PartnerWithOwed, saveUserListOrder, resetUserListOrder } from '../lib/api'
import DragSortList from '../components/DragSortList'
import { useAuth } from '../contexts/AuthContext'
import { useCurrency } from '../lib/useCurrency'
import { getTenantConfig } from '../lib/tenantConfig'
import { useRefreshTick } from '../lib/appRefresh'

export default function Partners() {
  const { t } = useTranslation()
  const { t: ti } = useTranslation('info')
  const { fmtIntMoney } = useCurrency()
  const { user } = useAuth()
  const showInfoIcons = getTenantConfig(user?.tenantId).ui.showInfoIconsPages
  const [showInfo, setShowInfo] = useState(false)
  const [query, setQuery] = useState('')
  const { tick: refreshTick, takeQuiet } = useRefreshTick()
  const [partners, setPartners] = useState<PartnerWithOwed[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)
  const [sortBy, setSortBy] = useState<'owed' | 'name' | 'custom'>('name')
  const [sortTouched, setSortTouched] = useState(false)
  // Custom is offered when the admin has ticked "Use custom order". Its order is
  // this user's own (dragged on this page, db/89) when they have one, otherwise
  // the company order from Tenant Admin → Sorting.
  const [customEnabled, setCustomEnabled] = useState(false)
  const [hasUserOrder, setHasUserOrder] = useState(false)
  const [orderMsg, setOrderMsg] = useState('')
  const [baseSort, setBaseSort] = useState<'owed' | 'name'>('name')
  const inputRef = useRef<HTMLInputElement | null>(null)


  useEffect(() => {
    // A refresh (button / back in view) swaps the data without the Loading state
    const quiet = takeQuiet()
    ;(async () => {
      try {
        if (!quiet) setLoading(true)
        setErr(null)
        const res = await listPartnersWithOwed(query.trim() || undefined)
        setPartners(res.partners)
        // Settings arrive with every fetch, so admin changes land without a re-login.
        // The admin checkbox is the switch: positions alone don't expose Custom.
        const enabled = res.useCustom === true
        const own = res.hasUserOrder === true
        // Start in Custom when there is an order to show: the user's own or the company's
        const startCustom = enabled && (own || res.partners.some(p => p.sort_order != null))
        const base = res.defaultSort === 'owed' ? 'owed' : 'name'
        setCustomEnabled(enabled)
        setHasUserOrder(own)
        setBaseSort(base)
        if (!sortTouched) setSortBy(startCustom ? 'custom' : base)
      } catch (e: any) {
        setErr(e?.message || String(e))
      } finally {
        setLoading(false)
      }
    })()
  }, [query, refreshTick]) // eslint-disable-line react-hooks/exhaustive-deps

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const uniq = new Set<string>()
    return partners
      .filter(p => p.name.toLowerCase().includes(q))
      .filter(p => (uniq.has(p.name.toLowerCase()) ? false : (uniq.add(p.name.toLowerCase()), true)))
      .slice(0, 5)
  }, [query, partners])

  function pickSuggestion(name: string) {
    setQuery(name)
    setFocused(false)
    inputRef.current?.blur()
  }

  const totalPartnersOwed = useMemo(
    () => partners.reduce((sum, p) => sum + Number(p.total_owed || 0), 0),
    [partners]
  )

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return partners
    return partners.filter(p => p.name.toLowerCase().includes(q))
  }, [partners, query])

  // Apply sorting to the visible set. Under 'custom', positioned rows lead in position
  // order and everything unpositioned follows in the tenant's base sort. Positions are
  // the user's own when they have an order, else the company's.
  const customOn = sortBy === 'custom' && customEnabled
  const sortedVisible = useMemo(() => {
    const byName = (a: PartnerWithOwed, b: PartnerWithOwed) => (a.name || '').localeCompare(b.name || '')
    const byOwed = (a: PartnerWithOwed, b: PartnerWithOwed) => Number(b.total_owed || 0) - Number(a.total_owed || 0)
    const base = baseSort === 'owed' ? byOwed : byName
    const arr = [...visible]
    // A stale 'custom' selection falls back once an admin switches custom off.
    if (customOn) {
      const pos = (p: PartnerWithOwed) => (hasUserOrder ? p.user_sort_order : p.sort_order) ?? null
      arr.sort((a, b) => {
        const ap = pos(a), bp = pos(b)
        if (ap != null && bp != null) return ap - bp || base(a, b)
        if (ap != null) return -1
        if (bp != null) return 1
        return base(a, b)
      })
    } else {
      arr.sort(sortBy === 'owed' ? byOwed : byName)
    }
    return arr
  }, [visible, sortBy, baseSort, customOn, hasUserOrder])

  // Dragging only in Custom, on the full list (not while searching).
  const canDrag = customOn && !query.trim()

  async function onReorder(ids: string[]) {
    const prev = partners, prevOwn = hasUserOrder
    const pos = new Map(ids.map((id, i) => [id, i + 1]))
    setPartners(ps => ps.map(p => ({ ...p, user_sort_order: pos.get(p.id) ?? null })))
    setHasUserOrder(true)
    setOrderMsg('')
    try {
      await saveUserListOrder('partners', ids)
    } catch {
      setPartners(prev); setHasUserOrder(prevOwn)
      setOrderMsg(t('sorting.saveFailed'))
    }
  }

  async function onResetOrder() {
    try {
      await resetUserListOrder('partners')
      setPartners(ps => ps.map(p => ({ ...p, user_sort_order: null })))
      setHasUserOrder(false)
      setOrderMsg('')
    } catch {
      setOrderMsg(t('sorting.saveFailed'))
    }
  }

  const BTN_H = 'calc(var(--control-h) * 0.67)'

  return (
    <div className="card page-normal">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <h3 style={{ margin: 0 }}>{t('partners.title')}</h3>
        {showInfoIcons && (
          <button
            onClick={() => setShowInfo(v => !v)}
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

      {showInfo && (
        <div style={{
          marginBottom: 16, background: 'var(--card, #fff)',
          border: '1px solid var(--border)', borderRadius: 8,
          padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 10,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>{ti('partners.title')}</div>
            <button
              onClick={() => setShowInfo(false)}
              style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', fontSize: 18, cursor: 'pointer', lineHeight: 1, padding: 0 }}
            >✕</button>
          </div>
          <div style={{ fontSize: 14, color: 'var(--text)', lineHeight: 1.6 }}>
            <p style={{ margin: 0 }}>{ti('partners.p1')}</p>
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gap: 12 }}>
        {/* Create New button */}
        <Link to="/partners/new" style={{ display: 'block' }}>
          <button className="primary" style={{ height: BTN_H, width: '100%' }}>{t('partners.createNew')}</button>
        </Link>

        {/* Search */}
        <div style={{ position: 'relative' }}>
          <input
            ref={inputRef}
            placeholder={t('partners.searchPlaceholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setTimeout(() => setFocused(false), 120)}
          />
          {(focused && query && suggestions.length > 0) && (
            <div style={{
              position: 'absolute',
              top: '100%',
              left: 0,
              right: 0,
              marginTop: 4,
              borderRadius: 10,
              background: 'rgba(47,109,246,0.90)',
              color: '#fff',
              padding: 6,
              zIndex: 50,
              boxShadow: '0 6px 14px rgba(0,0,0,0.25)',
            }}>
              {suggestions.map(s => (
                <button
                  key={s.id}
                  className="primary"
                  onClick={() => pickSuggestion(s.name)}
                  style={{ width: '100%', background: 'transparent', border: 'none', textAlign: 'left', padding: '8px 10px', color: '#fff', borderRadius: 8, cursor: 'pointer' }}
                >
                  {s.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Separator */}
      <div style={{ borderTop: '1px solid var(--separator)', margin: '16px 0' }} />

      {/* Total owed to partners */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'center' }}>
        <div style={{ fontWeight: 600, color: 'var(--text)' }}>{t('partners.owedToPartners')}</div>
        <div style={{ textAlign: 'right', fontWeight: 700, fontSize: 18 }}>{fmtIntMoney(totalPartnersOwed)}</div>
      </div>

      {/* Separator */}
      <div style={{ borderTop: '1px solid var(--separator)', margin: '16px 0' }} />

      {/* Sort row */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'center' }}>
        <div style={{ fontWeight: 600, color: 'var(--text)' }}>{t('sortBy')}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <select aria-label="Sort partners by" value={sortBy}
            onChange={(e) => { setSortTouched(true); setSortBy(e.target.value as 'owed' | 'name' | 'custom') }}
            style={{ height: BTN_H, borderRadius: 8, padding: '0 10px' }}>
            <option value="owed">{t('partners.sortOwed')}</option>
            <option value="name">{t('partners.sortName')}</option>
            {customEnabled && <option value="custom">{t('sorting.custom')}</option>}
          </select>
        </div>
      </div>

      {/* The how-to only when the user picks Custom in the dropdown (when it is the
          default on arrival, no sorting text). Reset whenever Custom shows the
          user's own order. Dragging works either way. */}
      {customOn && (sortTouched || hasUserOrder) && (
        <div className="drag-hint">
          {sortTouched && (canDrag ? t('sorting.dragHint') : t('sorting.dragUnavailableSearch'))}
          {sortTouched && hasUserOrder && ' · '}
          {hasUserOrder && <button type="button" onClick={onResetOrder}>{t('sorting.resetOwn')}</button>}
        </div>
      )}
      {orderMsg && <div className="drag-hint" style={{ color: 'var(--color-error)' }}>{orderMsg}</div>}

      <div style={{ height: 8 }} />

      {err && <p style={{ color: 'var(--color-error)', marginTop: 8 }}>{t('error')} {err}</p>}

      {/* List */}
      <div>
        {loading ? (
          <p>{t('loading')}</p>
        ) : sortedVisible.length === 0 ? (
          <p className="helper">{t('partners.noPartners')}</p>
        ) : (
          <DragSortList
            items={sortedVisible}
            enabled={canDrag}
            onReorder={onReorder}
            renderItem={(p) => (
              <Link to={`/partners/${p.id}`} className="row-link" draggable={false}>
                <div>
                  <div style={{ fontWeight: 600 }}>{p.name}</div>
                  <div className="helper">{t('partner')}</div>
                </div>
                <div style={{ textAlign: 'right', alignSelf: 'center' }}>
                  {fmtIntMoney(p.total_owed)}
                </div>
              </Link>
            )}
          />
        )}
      </div>

      {query && sortedVisible.length === 1 && (
        <div style={{ marginTop: 8 }}>
          <button className="primary" onClick={() => setQuery('')}>{t('clearSearch')}</button>
        </div>
      )}
    </div>
  )
}
