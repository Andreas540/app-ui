import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import BranchTag, { useBranchStripe } from '../components/BranchTag'
import { listCustomersWithOwed, type CustomerWithOwed, getAuthHeaders, saveUserListOrder, resetUserListOrder } from '../lib/api'
import DragSortList from '../components/DragSortList'
import { useAuth } from '../contexts/AuthContext'
import { getTenantConfig } from '../lib/tenantConfig'
import { useCurrency } from '../lib/useCurrency'
import { useRefreshTick } from '../lib/appRefresh'
import { API_BASE } from '../lib/apiBase'

// Any non-Partner type is "direct" — tenants can customize the stored label
function isDirectType(customerType: string | null | undefined) {
  return !!customerType && customerType !== 'Partner'
}

export default function Customers() {
  const { t } = useTranslation()
  const stripe = useBranchStripe()
  const { t: ti } = useTranslation('info')
  const { fmtIntMoney } = useCurrency()
  const { user } = useAuth()
  const config = getTenantConfig(user?.tenantId)
  const directLabel = config.labels.directLabel
  const showInfoIcons = config.ui.showInfoIconsPages

  const [showInfo, setShowInfo] = useState(false)
  const [query, setQuery] = useState('')
  const { tick: refreshTick, takeQuiet } = useRefreshTick()
  const [customers, setCustomers] = useState<CustomerWithOwed[]>([])
  const [partnerTotals, setPartnerTotals] = useState({ owed: 0, paid: 0, net: 0 })
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)
  const [filterType, setFilterType] = useState<'All' | 'Direct' | 'Partner'>('All')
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


  // Net owed for partner "JJ Boston" to exclude from Owed to partners
  const [jjNet, setJjNet] = useState<number>(0)

  useEffect(() => {
    // A refresh (button / back in view) swaps the data without the Loading state
    const quiet = takeQuiet()
    ;(async () => {
      try {
        if (!quiet) setLoading(true)
        setErr(null)
        const res = await listCustomersWithOwed(query.trim() || undefined)
        setCustomers(res.customers)
        if ((res as any).partner_totals) {
          setPartnerTotals((res as any).partner_totals)
        }
        // Settings arrive with every fetch, so admin changes land without a re-login.
        // The admin checkbox is the switch: positions alone don't expose Custom.
        const enabled = res.useCustom === true
        const own = res.hasUserOrder === true
        // Start in Custom when there is an order to show: the user's own or the company's
        const startCustom = enabled && (own || res.customers.some(c => c.sort_order != null))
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

  // Load JJ Boston's partner net so we can exclude it
  useEffect(() => {
    (async () => {
      try {
        const base = API_BASE
        const bootRes = await fetch(`${base}/api/bootstrap`, { 
          cache: 'no-store',
          headers: getAuthHeaders()
        })
        if (!bootRes.ok) throw new Error('bootstrap failed')
        const boot = await bootRes.json()
        const partners: Array<{ id: string; name: string }> = boot.partners ?? []
        const jj = partners.find(p => (p.name || '').trim().toLowerCase() === 'jj boston')
        if (!jj) { setJjNet(0); return }
        const res = await fetch(`${base}/api/partner?id=${encodeURIComponent(jj.id)}`, { 
          cache: 'no-store',
          headers: getAuthHeaders()
        })
        if (!res.ok) throw new Error('partner fetch failed')
        const data = await res.json()
        const net = Number(data?.totals?.net_owed ?? 0)
        setJjNet(Number.isFinite(net) ? net : 0)
      } catch {
        setJjNet(0)
      }
    })()
  }, [])

  // Suggestions from current results; show while typing/focused
  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const uniq = new Set<string>()
    return customers
      .filter(c => c.name.toLowerCase().includes(q))
      .filter(c => (uniq.has(c.name.toLowerCase()) ? false : (uniq.add(c.name.toLowerCase()), true)))
      .slice(0, 5)
  }, [query, customers])

  function pickSuggestion(name: string) {
    setQuery(name)
    setFocused(false)
    inputRef.current?.blur()
  }

  // Apply customer_type filter locally
  const visible = useMemo(() => {
    if (filterType === 'All') return customers
    if (filterType === 'Direct') {
      // Catch both 'Direct' and legacy 'BLV' records on any tenant
      return customers.filter(c => isDirectType((c as any).customer_type))
    }
    return customers.filter(c => (c as any).customer_type === filterType)
  }, [customers, filterType])

  // Apply sorting to the visible set. Under 'custom', positioned rows lead in position
  // order and everything unpositioned follows in the tenant's base sort. Positions are
  // the user's own when they have an order, else the company's.
  const customOn = sortBy === 'custom' && customEnabled
  const sortedVisible = useMemo(() => {
    const byName = (a: CustomerWithOwed, b: CustomerWithOwed) => (a.name || '').localeCompare(b.name || '')
    const byOwed = (a: CustomerWithOwed, b: CustomerWithOwed) => Number(b.owed_to_me || 0) - Number(a.owed_to_me || 0)
    const base = baseSort === 'owed' ? byOwed : byName
    const arr = [...visible]
    // A stale 'custom' selection falls back once an admin switches custom off.
    if (customOn) {
      const pos = (c: CustomerWithOwed) => (hasUserOrder ? c.user_sort_order : c.sort_order) ?? null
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

  // Dragging only in Custom, on the full list: with a search or filter on, it would
  // be unclear where the hidden rows go.
  const canDrag = customOn && !query.trim() && filterType === 'All'

  async function onReorder(ids: string[]) {
    const prev = customers, prevOwn = hasUserOrder
    const pos = new Map(ids.map((id, i) => [id, i + 1]))
    setCustomers(cs => cs.map(c => ({ ...c, user_sort_order: pos.get(c.id) ?? null })))
    setHasUserOrder(true)
    setOrderMsg('')
    try {
      await saveUserListOrder('customers', ids)
    } catch {
      setCustomers(prev); setHasUserOrder(prevOwn)
      setOrderMsg(t('sorting.saveFailed'))
    }
  }

  async function onResetOrder() {
    try {
      await resetUserListOrder('customers')
      setCustomers(cs => cs.map(c => ({ ...c, user_sort_order: null })))
      setHasUserOrder(false)
      setOrderMsg('')
    } catch {
      setOrderMsg(t('sorting.saveFailed'))
    }
  }

  // Sum owed_to_me over the visible (filtered) set, BUT treat negatives as 0 for the total
  const totalVisibleOwed = useMemo(
    () =>
      visible.reduce((sum, c) => {
        const n = Number((c as any).owed_to_me || 0)
        return sum + Math.max(0, n)
      }, 0),
    [visible]
  )

  // Owed to partners: exclude JJ Boston; direct filter shows 0
  const filteredPartnerNet = useMemo(() => {
    if (filterType === 'Direct') return 0
    const net = Number(partnerTotals.net) || 0
    const adjusted = net - (Number(jjNet) || 0)
    return adjusted < 0 ? 0 : adjusted
  }, [partnerTotals.net, filterType, jjNet])

  // "My $" = Total owed to me (filtered) - Owed to partners (filtered), never below 0
  const myDollars = useMemo(
    () => Math.max(0, Number(totalVisibleOwed) - Number(filteredPartnerNet)),
    [totalVisibleOwed, filteredPartnerNet]
  )

  const BTN_H = 'calc(var(--control-h) * 0.67)'

  return (
    <div className="card page-normal">

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <h3 style={{ margin: 0 }}>{t('customers.title')}</h3>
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
            <div style={{ fontWeight: 600, fontSize: 14 }}>{ti('customers.title')}</div>
            <button
              onClick={() => setShowInfo(false)}
              style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', fontSize: 18, cursor: 'pointer', lineHeight: 1, padding: 0 }}
            >✕</button>
          </div>
          <div style={{ fontSize: 14, color: 'var(--text)', lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {(['p1', 'p2', 'p3'] as const).map(k => (
              <p key={k} style={{ margin: 0 }}>{ti(`customers.${k}`)}</p>
            ))}
            <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '2px 0' }} />
            {(['p4', 'p5', 'p6'] as const).map(k => (
              <p key={k} style={{ margin: 0 }}>{ti(`customers.${k}`)}</p>
            ))}
          </div>
        </div>
      )}

      {/* Top section — uniform 12px gap between every row */}
      <div style={{ display: 'grid', gap: 12 }}>

        {/* Row 1: action buttons — equal width 1/3 each */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          <Link to="/customers/new" style={{ display: 'block' }}>
            <button className="primary" style={{ height: BTN_H, width: '100%' }}>{t('customers.createNew')}</button>
          </Link>
          <Link to="/customers/merge" style={{ display: 'block' }}>
            <button className="primary" style={{ height: BTN_H, width: '100%' }}>{t('customers.mergeCustomers')}</button>
          </Link>
          <Link to="/reports/customers" style={{ display: 'block' }}>
            <button className="primary" style={{ height: BTN_H, width: '100%' }}>
              {t('customers.customerReports')}
            </button>
          </Link>
        </div>

        {/* Row 2: Filter by label */}
        <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-secondary)' }}>
          {t('customers.filterBy')}
        </div>

        {/* Row 3: filter buttons — equal width */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          <button className="primary" onClick={() => setFilterType('All')}     aria-pressed={filterType === 'All'}     style={{ height: BTN_H }}>{t('customers.allFilter')}</button>
          <button className="primary" onClick={() => setFilterType('Direct')}  aria-pressed={filterType === 'Direct'}  style={{ height: BTN_H }}>{directLabel}</button>
          <button className="primary" onClick={() => setFilterType('Partner')} aria-pressed={filterType === 'Partner'} style={{ height: BTN_H }}>{t('customers.partnerFilter')}</button>
        </div>

        {/* Row 4: search */}
        <div style={{ position: 'relative' }}>
          <input
            ref={inputRef}
            placeholder={t('customers.searchPlaceholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setTimeout(() => setFocused(false), 120)}
          />
          {(focused && query && suggestions.length > 0) && (
            <div className="suggest-list">
              {suggestions.map(s => (
                <button key={s.id} type="button" className="suggest-item" onClick={() => pickSuggestion(s.name)}>
                  {s.name}
                </button>
              ))}
            </div>
          )}
        </div>

      </div>

      {/* Separator */}
      <div style={{ borderTop: '1px solid var(--separator)', margin: '16px 0' }} />

      {/* Totals — Dashboard style */}
      <div style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'center' }}>
          <div style={{ fontWeight: 600, color: 'var(--text)' }}>{t('customers.totalOwedToMe')}</div>
          <div style={{ textAlign: 'right', fontWeight: 600, fontSize: 18 }}>{fmtIntMoney(totalVisibleOwed)}</div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'center' }}>
          <div style={{ fontWeight: 600, color: 'var(--text)' }}>{t('customers.owedToPartners')}</div>
          <div style={{ textAlign: 'right', fontWeight: 600, fontSize: 18 }}>{fmtIntMoney(filteredPartnerNet)}</div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'center', paddingTop: 8, borderTop: '1px solid #eee' }}>
          <div style={{ fontWeight: 600, color: 'var(--text)' }}>{t('customers.myDollars')}</div>
          <div style={{ textAlign: 'right', fontWeight: 700, fontSize: 20, color: 'var(--primary)' }}>{fmtIntMoney(myDollars)}</div>
        </div>
      </div>

      {/* Separator */}
      <div style={{ borderTop: '1px solid var(--separator)', margin: '16px 0' }} />

      {/* Sort row */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'center' }}>
        <div style={{ fontWeight: 600, color: 'var(--text)' }}>{t('sortBy')}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <select aria-label="Sort customers by" value={sortBy}
            onChange={(e) => { setSortTouched(true); setSortBy(e.target.value as 'owed' | 'name' | 'custom') }}
            style={{ height: BTN_H, borderRadius: 8, padding: '0 10px' }}>
            <option value="owed">{t('customers.sortOwed')}</option>
            <option value="name">{t('customers.sortName')}</option>
            {customEnabled && <option value="custom">{t('sorting.custom')}</option>}
          </select>
        </div>
      </div>

      {/* The how-to only when the user picks Custom in the dropdown (when it is the
          default on arrival, no sorting text). Reset whenever Custom shows the
          user's own order. Dragging works either way. */}
      {customOn && (sortTouched || hasUserOrder) && (
        <div className="drag-hint">
          {sortTouched && (canDrag ? t('sorting.dragHint') : t('sorting.dragUnavailable'))}
          {sortTouched && hasUserOrder && ' · '}
          {hasUserOrder && <button type="button" onClick={onResetOrder}>{t('sorting.resetOwn')}</button>}
        </div>
      )}
      {orderMsg && <div className="drag-hint" style={{ color: 'var(--color-error)' }}>{orderMsg}</div>}

      <div style={{ height: 8 }} />

      {err && <p style={{ color: 'var(--color-error)', marginTop: 8 }}>{t('error')} {err}</p>}

      {/* List */}
      <div style={{ marginTop: 12 }}>
        {loading ? (
          <p>{t('loading')}</p>
        ) : sortedVisible.length === 0 ? (
          <p className="helper">{t('customers.noCustomers')}</p>
        ) : (
          <DragSortList
            items={sortedVisible}
            enabled={canDrag}
            onReorder={onReorder}
            renderItem={(c) => (
              <Link to={`/customers/${c.id}`} {...stripe((c as any).branch_id, 'row-link')} draggable={false}>
                <div>
                  <div style={{ fontWeight: 600 }}>{c.name}</div>
                  <div className="helper">{(ct => (ct === 'Direct' || ct === 'BLV') ? directLabel : (ct ?? '—'))((c as any).customer_type)}{' '}<BranchTag branchId={(c as any).branch_id} /></div>
                </div>
                <div style={{ textAlign: 'right', alignSelf: 'center' }}>
                  {fmtIntMoney(c.owed_to_me)}
                </div>
              </Link>
            )}
          />
        )}
      </div>

      {/* Clear search below the (single) result */}
      {query && sortedVisible.length === 1 && (
        <div style={{ marginTop: 8 }}>
          <button className="primary" onClick={() => setQuery('')}>{t('clearSearch')}</button>
        </div>
      )}
    </div>
  )
}




















