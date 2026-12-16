import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { useAuth } from '../contexts/AuthContext'
import { getInventoryMode, type InventoryMode } from '../lib/tenantConfig'
import { API_BASE } from '../lib/apiBase'
import { orderRef } from '../lib/orderRef'

interface InventoryRow {
  product_id: string
  product: string
  pre_prod: number
  finished: number
  qty: number
}

function apiBase() { return API_BASE }

export default function TenantAdminInventoryTab() {
  const { t } = useTranslation()
  const { user, refreshConfig } = useAuth()
  const isRetail = getInventoryMode(user) === 'retail'

  // Inventory mode: the business type's default unless the tenant picks one.
  // Stored as tenants.ui_config.inventoryMode; 'default' removes the key.
  const btMode: InventoryMode = (user as any)?.businessTypeConfig?.inventory_mode === 'retail' ? 'retail' : 'manufacturing'
  type ModeChoice = 'default' | InventoryMode
  const [mode,       setMode]       = useState<ModeChoice>('default')
  const [modeLoaded, setModeLoaded] = useState<ModeChoice | null>(null)
  const [modeSaving, setModeSaving] = useState(false)
  const [modeDone,   setModeDone]   = useState('')
  const modeChanged = modeLoaded !== null && modeLoaded !== mode

  async function fetchUiConfig(): Promise<Record<string, any>> {
    const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin?action=getUiConfig`, { headers: getAuthHeaders() })
    if (!res.ok) throw new Error(t('tenantAdmin.employees.saveFailed'))
    const data = await res.json()
    return data.uiConfig && typeof data.uiConfig === 'object' ? data.uiConfig : {}
  }

  useEffect(() => {
    fetchUiConfig().then(cfg => {
      const v: ModeChoice = cfg.inventoryMode === 'manufacturing' || cfg.inventoryMode === 'retail' ? cfg.inventoryMode : 'default'
      setMode(v); setModeLoaded(v)
    }).catch(() => { /* nothing is saved without a click */ })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Orders: only delivered products leave stock (default), or lines on not-delivered
  // orders may be ticked "removed from inventory". Saved by its own action, since
  // switching off clears every tick (stock returns) — confirmed first in a warning.
  const [early,       setEarly]       = useState(false)
  const [earlyLoaded, setEarlyLoaded] = useState<boolean | null>(null)
  const [earlySaving, setEarlySaving] = useState(false)
  const [earlyDone,   setEarlyDone]   = useState('')
  const [earlyImpact, setEarlyImpact] = useState<{ order_id: string; order_no: number; customer: string; product: string; qty: number }[] | null>(null)
  const earlyChanged = earlyLoaded !== null && earlyLoaded !== early

  async function loadEarly() {
    const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin?action=getEarlyRemoval`, { headers: getAuthHeaders() })
    if (!res.ok) throw new Error(t('tenantAdmin.employees.saveFailed'))
    return await res.json() as { enabled: boolean; affected: NonNullable<typeof earlyImpact> }
  }

  useEffect(() => {
    loadEarly().then(d => { setEarly(d.enabled); setEarlyLoaded(d.enabled) }).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  async function saveEarly(confirmed = false) {
    if (!earlyChanged) return
    try {
      setEarlySaving(true)
      if (!early && !confirmed) {
        // Read the affected lines now, not when the tab opened: show what will happen.
        const d = await loadEarly()
        if (d.affected.length > 0) { setEarlyImpact(d.affected); return }
      }
      const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'setEarlyRemoval', enabled: early }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || t('tenantAdmin.employees.saveFailed'))
      // The order forms and Warehouse read it from the auth user: applies without reload.
      try {
        const stored = JSON.parse(localStorage.getItem('userData') || '{}')
        stored.uiConfig = d.uiConfig
        localStorage.setItem('userData', JSON.stringify(stored))
      } catch { /* ignore */ }
      refreshConfig()
      setEarlyImpact(null)
      setEarlyLoaded(early)
      setEarlyDone(t('saved'))
    } catch (e) {
      alert(e instanceof Error ? e.message : t('tenantAdmin.employees.saveFailed'))
    } finally {
      setEarlySaving(false)
    }
  }

  async function saveMode() {
    if (!modeChanged) return
    try {
      setModeSaving(true)
      // ui_config is saved whole: read the current copy and change only this key.
      const { inventoryMode: _old, ...rest } = await fetchUiConfig()
      const updated = mode === 'default' ? rest : { ...rest, inventoryMode: mode }
      const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'updateUiConfig', uiConfig: updated }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || t('tenantAdmin.employees.saveFailed'))
      }
      // Pages read the mode from the auth user, so this applies without a reload.
      try {
        const stored = JSON.parse(localStorage.getItem('userData') || '{}')
        stored.uiConfig = updated
        localStorage.setItem('userData', JSON.stringify(stored))
      } catch { /* ignore */ }
      refreshConfig()
      setModeLoaded(mode)
      setModeDone(t('saved'))
    } catch (e) {
      alert(e instanceof Error ? e.message : t('tenantAdmin.employees.saveFailed'))
    } finally {
      setModeSaving(false)
    }
  }
  const [rows,      setRows]      = useState<InventoryRow[]>([])
  const [checked,   setChecked]   = useState<Set<string>>(new Set())
  const [loading,   setLoading]   = useState(true)
  const [clearing,  setClearing]  = useState(false)
  const [confirm,   setConfirm]   = useState<'selected' | 'all' | null>(null)
  const [doneMsg,   setDoneMsg]   = useState('')

  useEffect(() => {
    fetch(`${apiBase()}/.netlify/functions/warehouse-inventory`, { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(data => setRows(data.inventory ?? []))
      .finally(() => setLoading(false))
  }, [])

  const allSelected = rows.length > 0 && checked.size === rows.length

  function toggleAll() {
    setChecked(allSelected ? new Set() : new Set(rows.map(r => r.product_id)))
  }

  function toggle(id: string) {
    setChecked(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  async function executeClear(scope: 'selected' | 'all') {
    setClearing(true)
    setConfirm(null)
    try {
      const productIds = scope === 'all' ? 'all' : [...checked]
      const res = await fetch(`${apiBase()}/.netlify/functions/admin-inventory`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'clearInventory', productIds }),
      })
      const data = await res.json()
      if (res.ok) {
        setDoneMsg(t('tenantAdmin.inventory.clearDone', { count: data.cleared }))
        // Reload inventory
        const inv = await fetch(`${apiBase()}/.netlify/functions/warehouse-inventory`, { headers: getAuthHeaders() })
        const invData = await inv.json()
        setRows(invData.inventory ?? [])
        setChecked(new Set())
      }
    } finally {
      setClearing(false)
    }
  }

  const hasStock = (row: InventoryRow) =>
    isRetail ? Number(row.qty) !== 0 : (Number(row.pre_prod) !== 0 || Number(row.finished) !== 0)

  const selectedHasStock = [...checked].some(id => {
    const row = rows.find(r => r.product_id === id)
    return row && hasStock(row)
  })
  const anyHasStock = rows.some(hasStock)

  if (loading) return <div style={{ color: 'var(--muted)', fontSize: 14 }}>{t('loading')}</div>

  return (
    <div>
      <h4 style={{ marginTop: 0, marginBottom: 6 }}>{t('tenantAdmin.inventory.modeTitle')}</h4>
      <p style={{ marginTop: 0, marginBottom: 16, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
        {t('tenantAdmin.inventory.modeDesc')}
      </p>
      <div style={{ marginBottom: 16, maxWidth: 480 }}>
        <div className="seg-bar seg-bar--fill">
          {([
            ['default', t('tenantAdmin.inventory.modeDefault', { mode: t(`tenantAdmin.inventory.mode_${btMode}`) })],
            ['manufacturing', t('tenantAdmin.inventory.mode_manufacturing')],
            ['retail', t('tenantAdmin.inventory.mode_retail')],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`seg${mode === value ? ' active' : ''}`}
              onClick={() => { setModeDone(''); setMode(value) }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 32 }}>
        <button
          className={modeChanged ? 'primary' : ''}
          onClick={saveMode}
          disabled={!modeChanged || modeSaving}
          style={{
            height: 36, padding: '0 20px', fontSize: 13,
            opacity: modeChanged ? 1 : 0.5,
            cursor: modeChanged ? 'pointer' : 'not-allowed',
          }}
        >
          {modeSaving ? t('saving') : t('saveChanges')}
        </button>
        {modeDone && <span style={{ color: 'var(--color-success)', fontSize: 13 }}>{modeDone}</span>}
      </div>

      <h4 style={{ marginTop: 0, marginBottom: 6 }}>{t('tenantAdmin.inventory.earlyTitle')}</h4>
      <div style={{ marginBottom: 16, maxWidth: 480 }}>
        <div className="seg-bar seg-bar--fill">
          {([
            [false, t('tenantAdmin.inventory.earlyOff')],
            [true,  t('tenantAdmin.inventory.earlyOn')],
          ] as const).map(([value, label]) => (
            <button
              key={String(value)}
              type="button"
              className={`seg${early === value ? ' active' : ''}`}
              onClick={() => { setEarlyDone(''); setEarly(value) }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <p style={{ marginTop: 0, marginBottom: 16, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
        {t(early ? 'tenantAdmin.inventory.earlyOnDesc' : 'tenantAdmin.inventory.earlyOffDesc')}
      </p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 32 }}>
        <button
          className={earlyChanged ? 'primary' : ''}
          onClick={() => saveEarly()}
          disabled={!earlyChanged || earlySaving}
          style={{
            height: 36, padding: '0 20px', fontSize: 13,
            opacity: earlyChanged ? 1 : 0.5,
            cursor: earlyChanged ? 'pointer' : 'not-allowed',
          }}
        >
          {earlySaving ? t('saving') : t('saveChanges')}
        </button>
        {earlyDone && <span style={{ color: 'var(--color-success)', fontSize: 13 }}>{earlyDone}</span>}
      </div>

      {/* Switching off returns every removed, not-delivered line to stock: say which. */}
      {earlyImpact && (
        <div className="confirm-backdrop" onClick={() => setEarlyImpact(null)}>
          <div className="card confirm-dialog" onClick={e => e.stopPropagation()}>
            <h3>{t('tenantAdmin.inventory.earlyConfirmTitle')}</h3>
            <p className="confirm-dialog__text">
              {t('tenantAdmin.inventory.earlyConfirmText', {
                lines: earlyImpact.length,
                orders: new Set(earlyImpact.map(a => a.order_id)).size,
              })}
            </p>
            <div className="confirm-dialog__list">
              {earlyImpact.map((a, i) => (
                <div key={i} className="confirm-dialog__item">
                  <span>#{orderRef(a)} · {a.customer}</span>
                  <span>{a.product}</span>
                  <span className="confirm-dialog__qty">{Number(a.qty).toLocaleString()}</span>
                </div>
              ))}
            </div>
            <div className="confirm-dialog__actions">
              <button onClick={() => setEarlyImpact(null)}>{t('cancel')}</button>
              <button onClick={() => saveEarly(true)} disabled={earlySaving} className="primary btn-danger">
                {t('tenantAdmin.inventory.earlyConfirmButton')}
              </button>
            </div>
          </div>
        </div>
      )}

      <h4 style={{ marginTop: 0, marginBottom: 6 }}>{t('tenantAdmin.inventory.clearTitle')}</h4>
      <p style={{ marginTop: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
        {t('tenantAdmin.inventory.clearDesc')}
      </p>

      {doneMsg && (
        <div style={{
          padding: '10px 14px', borderRadius: 8, background: '#f0fdf4',
          border: '1px solid #86efac', color: '#166534', fontSize: 14, marginBottom: 16,
        }}>
          {doneMsg}
        </div>
      )}

      {/* Confirmation modal */}
      {confirm && (
        <div className="confirm-backdrop" onClick={() => setConfirm(null)}>
          <div className="card confirm-dialog" onClick={e => e.stopPropagation()}>
            <h3>
              {confirm === 'all'
                ? t('tenantAdmin.inventory.confirmAll')
                : t('tenantAdmin.inventory.confirmSelected', { count: checked.size })}
            </h3>
            <p className="confirm-dialog__text">{t('tenantAdmin.inventory.confirmWarning')}</p>
            <div className="confirm-dialog__actions">
              <button onClick={() => setConfirm(null)}>{t('cancel')}</button>
              <button onClick={() => executeClear(confirm)} disabled={clearing} className="primary btn-danger">
                {t('tenantAdmin.inventory.confirmButton')}
              </button>
            </div>
          </div>
        </div>
      )}

      {rows.length === 0 ? (
        <p style={{ fontSize: 14, color: 'var(--muted)' }}>{t('tenantAdmin.inventory.noProducts')}</p>
      ) : (
        <>
          {/* Select all */}
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 14, cursor: 'pointer', marginBottom: 10 }}>
            <input
              type="checkbox"
              checked={allSelected}
              onChange={toggleAll}
              style={{ width: 16, height: 16, cursor: 'pointer' }}
            />
            {t('tenantAdmin.inventory.selectAll')}
          </label>

          {/* Product table */}
          <div style={{ border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden', marginBottom: 16 }}>
            {/* Header row */}
            <div style={{
              display: 'grid', gridTemplateColumns: isRetail ? '24px 1fr 80px' : '24px 1fr 80px 80px',
              padding: '8px 12px', background: 'var(--bg-secondary, #f8f9fa)',
              borderBottom: '1px solid var(--border)', fontSize: 11, color: 'var(--muted)', fontWeight: 600,
            }}>
              <span />
              <span>{t('tenantAdmin.inventory.product')}</span>
              {isRetail
                ? <span style={{ textAlign: 'right' }}>{t('warehouse.inStockColumn', { defaultValue: 'In Stock' })}</span>
                : <>
                    <span style={{ textAlign: 'right' }}>{t('tenantAdmin.inventory.preProd')}</span>
                    <span style={{ textAlign: 'right' }}>{t('tenantAdmin.inventory.finished')}</span>
                  </>
              }
            </div>

            {rows.map((row, i) => {
              const preProd  = Number(row.pre_prod)
              const finished = Number(row.finished)
              const qty      = Number(row.qty)
              const isZero   = isRetail ? qty === 0 : (preProd === 0 && finished === 0)
              return (
                <div
                  key={row.product_id}
                  style={{
                    display: 'grid', gridTemplateColumns: isRetail ? '24px 1fr 80px' : '24px 1fr 80px 80px',
                    padding: '8px 12px', fontSize: 14,
                    borderTop: i === 0 ? 'none' : '1px solid var(--border)',
                    opacity: isZero ? 0.45 : 1,
                  }}
                >
                  <label style={{ display: 'flex', alignItems: 'center', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={checked.has(row.product_id)}
                      onChange={() => toggle(row.product_id)}
                      style={{ width: 16, height: 16, cursor: 'pointer' }}
                    />
                  </label>
                  <span style={{ alignSelf: 'center' }}>{row.product}</span>
                  {isRetail
                    ? <span style={{
                        textAlign: 'right', alignSelf: 'center', fontWeight: 600,
                        color: qty < 0 ? '#ef4444' : qty === 0 ? 'var(--muted)' : undefined,
                      }}>{qty}</span>
                    : <>
                        <span style={{
                          textAlign: 'right', alignSelf: 'center', fontWeight: 600,
                          color: preProd < 0 ? '#ef4444' : preProd === 0 ? 'var(--muted)' : undefined,
                        }}>{preProd}</span>
                        <span style={{
                          textAlign: 'right', alignSelf: 'center', fontWeight: 600,
                          color: finished < 0 ? '#ef4444' : finished === 0 ? 'var(--muted)' : undefined,
                        }}>{finished}</span>
                      </>
                  }
                </div>
              )
            })}
          </div>

          {/* Action buttons */}
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              onClick={() => { setDoneMsg(''); setConfirm('selected') }}
              disabled={checked.size === 0 || !selectedHasStock || clearing}
              style={{ height: 36, padding: '0 16px', fontSize: 13 }}
            >
              {t('tenantAdmin.inventory.clearSelected', { count: checked.size })}
            </button>
            <button
              onClick={() => { setDoneMsg(''); setConfirm('all') }}
              disabled={!anyHasStock || clearing}
              style={{ height: 36, padding: '0 16px', fontSize: 13 }}
            >
              {t('tenantAdmin.inventory.clearAll')}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
