// src/pages/TenantAdminBookingTab.tsx
// Booking configuration tab rendered inside TenantAdmin.

import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { fetchBootstrap, getAuthHeaders, listProducts, type ProductWithCost } from '../lib/api'
import { useCurrency } from '../lib/useCurrency'
import { BookingFormTab } from './TenantAdminCustomerOffersTab'
import type { CustomerOption } from './TenantAdminCustomerOffersTab'
import BookingSmsUsagePage from './BookingSmsUsagePage'
import BookingRemindersPage from './BookingRemindersPage'
import BookingIntegrationPage from './BookingIntegrationPage'
import { API_BASE } from '../lib/apiBase'
import { fetchBranches, type Branch } from './TenantAdminBranchesTab'

const DOWS = [1, 2, 3, 4, 5, 6, 0] // Mon–Sun

type DayState = { active: boolean; start: string; end: string }
type WeekState = Record<number, DayState>

const DEFAULT_DAY: DayState = { active: false, start: '09:00', end: '17:00' }

function defaultWeek(): WeekState {
  return Object.fromEntries(DOWS.map(d => [d, { ...DEFAULT_DAY }]))
}

function apiBase() {
  return API_BASE
}

function sanitizeSlug(raw: string) {
  return raw.toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/^-+/, '').slice(0, 60)
}

// Returns the localised weekday name for a given day-of-week (0=Sun … 6=Sat)
function dowLabel(dow: number, locale: string) {
  return new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(
    new Date(2024, 0, dow === 0 ? 7 : 7 + dow)
  )
}

type BookingSubTab = 'availability' | 'booking-page' | 'customer-booking' | 'widget' | 'sms' | 'simplybook' | 'connect-site'
type SmsView = 'usage' | 'reminders'

export default function TenantAdminBookingTab({ initialSubTab, initialCustomerId }: { initialSubTab?: BookingSubTab; initialCustomerId?: string }) {
  const { t, i18n } = useTranslation()
  const { fmtMoney } = useCurrency()
  const [subTab, setSubTab] = useState<BookingSubTab>(initialSubTab ?? 'availability')
  const [customers, setCustomers] = useState<CustomerOption[]>([])
  const [customerId, setCustomerId] = useState(initialCustomerId ?? '')
  const [smsView, setSmsView] = useState<SmsView>('usage')

  // ── Booking settings ──────────────────────────────────────────────────────
  const [slug, setSlug]           = useState('')
  const [savingConfig, setSavingConfig] = useState(false)
  const [configLoaded, setConfigLoaded]       = useState(false)

  // ── Availability ──────────────────────────────────────────────────────────
  const [services, setServices]         = useState<ProductWithCost[]>([])
  const [selectedId, setSelectedId]     = useState('')
  const [week, setWeek]                 = useState<WeekState>(defaultWeek())
  const [loadingAvail, setLoadingAvail] = useState(false)
  const [savingAvail, setSavingAvail]   = useState(false)
  // The booking link and service hours are per branch (db/101). '' = the account's
  // only branch, which the server picks; with several, one is always chosen here.
  const [branches, setBranches]         = useState<Branch[]>([])
  const [branchId, setBranchId]         = useState('')
  const [branchesLoaded, setBranchesLoaded] = useState(false)
  const branchQ = branchId ? `&branch_id=${encodeURIComponent(branchId)}` : ''

  useEffect(() => {
    fetchBranches().then(list => {
      setBranches(list)
      if (list.length > 1) setBranchId(id => id || list[0].id)
      setBranchesLoaded(true)
    })
  }, [])

  useEffect(() => {
    fetchBootstrap()
      .then(d => setCustomers(
        (d.customers || [])
          .map((c: any) => ({ id: c.id, name: c.name } as CustomerOption))
          .sort((a: CustomerOption, b: CustomerOption) => a.name.localeCompare(b.name))
      ))
      .catch(() => {})
  }, [])

  // The branch's booking link
  useEffect(() => {
    if (!branchesLoaded) return
    fetch(`${apiBase()}/api/tenant-admin?action=getBookingConfig${branchQ}`, { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(data => {
        setSlug(data.slug || '')
        setConfigLoaded(true)
      })
      .catch(console.error)
  }, [branchesLoaded, branchId])

  // Services on mount
  useEffect(() => {
    listProducts().then(({ products }) => {
      const svcs = products.filter(p => p.category === 'service')
      setServices(svcs)
      if (svcs.length) setSelectedId(svcs[0].id)
    }).catch(console.error)
  }, [])

  // Load availability when service selection changes
  useEffect(() => {
    if (!selectedId || !branchesLoaded) return
    setLoadingAvail(true)
    fetch(`${apiBase()}/api/booking-availability?service_id=${selectedId}${branchQ}`, { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(data => {
        const w = defaultWeek()
        for (const row of (data.availability || [])) {
          w[row.day_of_week] = {
            active: true,
            start: String(row.start_time).slice(0, 5),
            end:   String(row.end_time).slice(0, 5),
          }
        }
        setWeek(w)
      })
      .catch(console.error)
      .finally(() => setLoadingAvail(false))
  }, [selectedId, branchesLoaded, branchId])

  function setDay(dow: number, patch: Partial<DayState>) {
    setWeek(prev => ({ ...prev, [dow]: { ...prev[dow], ...patch } }))
  }

  async function saveConfig() {
    setSavingConfig(true)
    try {
      const res = await fetch(`${apiBase()}/api/tenant-admin`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'updateBookingConfig', slug, branch_id: branchId || undefined }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || t('tenantAdmin.booking.failedSave'))
      setSlug(data.slug || '')
      alert(t('tenantAdmin.booking.settingsSaved'))
    } catch (e: any) {
      alert(e?.message || t('tenantAdmin.booking.failedSave'))
    } finally {
      setSavingConfig(false)
    }
  }

  async function saveAvailability() {
    if (!selectedId) return
    setSavingAvail(true)
    try {
      const availability = DOWS
        .filter(d => week[d].active)
        .map(d => ({ day_of_week: d, start_time: week[d].start, end_time: week[d].end }))

      const res = await fetch(`${apiBase()}/api/booking-availability`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ service_id: selectedId, availability, branch_id: branchId || undefined }),
      })
      if (!res.ok) throw new Error(`Save failed (${res.status})`)
      alert(t('tenantAdmin.booking.availabilitySaved'))
    } catch (e: any) {
      alert(e?.message || t('tenantAdmin.booking.failedSave'))
    } finally {
      setSavingAvail(false)
    }
  }

  const [copiedUrl, setCopiedUrl] = useState(false)
  const [copiedWidget, setCopiedWidget] = useState(false)
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([])
  const [copiedSnippet, setCopiedSnippet] = useState(false)

  const siteOrigin = (import.meta.env.VITE_SITE_URL as string | undefined)?.replace(/\/$/, '') || window.location.origin
  const selected   = services.find(s => s.id === selectedId)
  const publicUrl  = slug ? `${siteOrigin}/book/${slug}` : ''

  function copyPublicUrl() {
    navigator.clipboard.writeText(publicUrl)
    setCopiedUrl(true)
    setTimeout(() => setCopiedUrl(false), 2000)
  }

  const selectedConnectServices = services.filter(s => selectedServiceIds.includes(s.id))

  const codeSnippet = (() => {
    const base = publicUrl || 'https://yourapp.com/book/your-slug'
    const entries = selectedConnectServices.length
      ? selectedConnectServices.map(s => `  "YOUR_KEY_FOR_${s.name.replace(/\s+/g, '_')}": "?service=${s.id}",  // ${s.name}`).join('\n')
      : `  "YOUR_KEY_HERE": "?service=...",  // (no services selected yet)`
    return `const bookingBaseUrl = "${base}";

const serviceUrls = {
${entries}
};

// When the user clicks "Continue to book":
// bookButton.href = bookingBaseUrl + serviceUrls[currentSelectionKey];`
  })()

  function copySnippet() {
    navigator.clipboard.writeText(codeSnippet)
    setCopiedSnippet(true)
    setTimeout(() => setCopiedSnippet(false), 2000)
  }

  const widgetUrl = publicUrl ? `${publicUrl}?widget=1` : ''
  const widgetEmbedCode = widgetUrl
    ? `<iframe\n  src="${widgetUrl}"\n  style="width: 100%; min-height: 650px; border: none; border-radius: 12px;"\n  loading="lazy"\n></iframe>`
    : ''

  function copyWidgetCode() {
    navigator.clipboard.writeText(widgetEmbedCode)
    setCopiedWidget(true)
    setTimeout(() => setCopiedWidget(false), 2000)
  }

  function toggleConnectService(id: string) {
    setSelectedServiceIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    )
  }

  const SUB_TABS: { id: BookingSubTab; label: string }[] = [
    { id: 'availability',     label: t('tenantAdmin.booking.tabAvailability') },
    { id: 'booking-page',     label: t('tenantAdmin.booking.tabBookingPage') },
    { id: 'customer-booking', label: t('tenantAdmin.booking.tabCustomerBooking') },
    { id: 'widget',           label: t('tenantAdmin.booking.tabWidget') },
    { id: 'sms',           label: t('tenantAdmin.booking.tabSms') },
    { id: 'simplybook',    label: t('tenantAdmin.booking.tabSimplyBook') },
    { id: 'connect-site',  label: t('tenantAdmin.booking.tabConnectSite') },
  ]

  return (
    <div>
      {/* Which branch's booking page: each branch has its own link and service hours. */}
      {branches.length > 1 && (
        <div className="branch-setting-picker" style={{ marginBottom: 16 }}>
          <select value={branchId} onChange={e => setBranchId(e.target.value)} aria-label={t('tenantAdmin.branches.settingFor')}>
            {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <span className="helper">{t('tenantAdmin.booking.perBranch')}</span>
        </div>
      )}

      {/* Sub-tab bar — dropdown on mobile, tabs on desktop */}
      <div className="booking-subtab-bar" style={{ marginBottom: 24 }}>
        {/* Mobile dropdown */}
        <select
          className="booking-subtab-select"
          value={subTab}
          onChange={e => setSubTab(e.target.value as BookingSubTab)}
        >
          {SUB_TABS.map(tab => (
            <option key={tab.id} value={tab.id}>{tab.label}</option>
          ))}
        </select>
        {/* Desktop tabs */}
        <div className="booking-subtab-tabs" style={{ gap: 4, borderBottom: '1px solid var(--separator)' }}>
          {SUB_TABS.map(tab => (
            <button
              key={tab.id}
              onClick={() => setSubTab(tab.id)}
              style={{
                background: 'none', border: 'none',
                borderBottom: subTab === tab.id ? '2px solid var(--primary)' : '2px solid transparent',
                color: subTab === tab.id ? 'var(--primary)' : 'var(--text-secondary)',
                fontWeight: subTab === tab.id ? 600 : 400,
                fontSize: 14, padding: '6px 14px 10px', cursor: 'pointer', marginBottom: -1,
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Customer selector — only for customer-booking tab */}
      {subTab === 'customer-booking' && (
        <div style={{ marginBottom: 20 }}>
          <label style={{ display: 'block', fontSize: 12, color: 'var(--muted)', marginBottom: 4 }}>
            {t('customerOffers.selectCustomer')}
          </label>
          <select
            value={customerId}
            onChange={e => setCustomerId(e.target.value)}
            style={{ maxWidth: 320 }}
          >
            <option value="">{t('customerOffers.selectCustomerPlaceholder')}</option>
            {customers.map(c => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
      )}

      {subTab === 'customer-booking' && (
        <BookingFormTab customerId={customerId} customers={customers} />
      )}

      {/* ── Availability ── */}
      {subTab === 'availability' && (
        <div>
          {services.length === 0 && !loadingAvail ? (
            <p style={{ color: 'var(--muted)', fontSize: 14, margin: 0 }}>
              {t('tenantAdmin.booking.noServices')} <Link to="/products/new?type=service">{t('tenantAdmin.booking.noServicesLink')}</Link>.
            </p>
          ) : (
            <>
              <div style={{ marginBottom: 20 }}>
                <label>{t('tenantAdmin.booking.serviceLabel')}</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <select value={selectedId} onChange={e => setSelectedId(e.target.value)} style={{ maxWidth: 280 }}>
                    {services.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                  {selected?.duration_minutes != null && (
                    <span style={{ fontSize: 13, color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                      {t('tenantAdmin.booking.minSlots', { min: selected.duration_minutes })}
                    </span>
                  )}
                  {selected?.price_amount != null && (
                    <span style={{ fontSize: 13, color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                      · {fmtMoney(Number(selected.price_amount))}
                    </span>
                  )}
                </div>
              </div>

              {loadingAvail ? (
                <p style={{ color: 'var(--muted)', fontSize: 14 }}>{t('loading')}</p>
              ) : (
                <div style={{ display: 'grid', gap: 10 }}>
                  {DOWS.map(dow => {
                    const day = week[dow]
                    return (
                      <div key={dow} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <input
                          type="checkbox"
                          id={`day-${dow}`}
                          checked={day.active}
                          onChange={e => setDay(dow, { active: e.target.checked })}
                          style={{ width: 16, height: 16, flexShrink: 0, cursor: 'pointer' }}
                        />
                        <label
                          htmlFor={`day-${dow}`}
                          style={{ width: 110, fontSize: 14, margin: 0, color: 'var(--text)', cursor: 'pointer', flexShrink: 0 }}
                        >
                          {dowLabel(dow, i18n.language)}
                        </label>
                        {day.active ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <input type="time" value={day.start} onChange={e => setDay(dow, { start: e.target.value })}
                              style={{ width: 120, height: 36, fontSize: 14, padding: '0 8px' }} />
                            <span style={{ fontSize: 13, color: 'var(--muted)' }}>{t('tenantAdmin.booking.to')}</span>
                            <input type="time" value={day.end} onChange={e => setDay(dow, { end: e.target.value })}
                              style={{ width: 120, height: 36, fontSize: 14, padding: '0 8px' }} />
                          </div>
                        ) : (
                          <span style={{ fontSize: 13, color: 'var(--muted)' }}>{t('tenantAdmin.booking.closed')}</span>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}

              <button className="primary" onClick={saveAvailability} disabled={savingAvail || loadingAvail} style={{ marginTop: 20 }}>
                {savingAvail ? t('tenantAdmin.booking.saving') : t('tenantAdmin.booking.saveAvailability')}
              </button>
            </>
          )}
        </div>
      )}

      {/* ── Booking page ── */}
      {subTab === 'booking-page' && (
        <div>
          <div style={{ marginBottom: 16 }}>
            <label>{t('tenantAdmin.booking.bookingPageUrl')}</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 0 }}>
              <span style={{
                padding: '0 10px', height: 'var(--control-h)', display: 'flex', alignItems: 'center',
                fontSize: 14, color: 'var(--muted)', background: 'var(--btn-bg)',
                border: '1px solid var(--border)', borderRight: 'none', borderRadius: '10px 0 0 10px',
                whiteSpace: 'nowrap',
              }}>
                /book/
              </span>
              <input
                value={slug}
                onChange={e => setSlug(sanitizeSlug(e.target.value))}
                placeholder="your-business-name"
                style={{ borderRadius: '0 10px 10px 0', flex: 1, maxWidth: 260 }}
              />
            </div>
            {publicUrl && (
              <div style={{ marginTop: 10, display: 'grid', gap: 4 }}>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{t('tenantAdmin.booking.yourBookingSite')}</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <a href={publicUrl} target="_blank" rel="noreferrer" style={{ fontSize: 13, color: 'var(--primary)', wordBreak: 'break-all' }}>{publicUrl}</a>
                  <button type="button" onClick={copyPublicUrl} style={{ height: 32, padding: '0 12px', fontSize: 12, flexShrink: 0 }}>
                    {copiedUrl ? t('tenantAdmin.booking.copied') : t('tenantAdmin.booking.copyUrl')}
                  </button>
                </div>
              </div>
            )}
          </div>

          <button className="primary" onClick={saveConfig} disabled={savingConfig || !configLoaded}>
            {savingConfig ? t('tenantAdmin.booking.saving') : t('tenantAdmin.booking.saveSettings')}
          </button>
        </div>
      )}

      {/* ── Widget ── */}
      {subTab === 'widget' && (
        <div>
          <p style={{ marginTop: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            {t('tenantAdmin.booking.widgetDesc')}
          </p>
          {!widgetUrl ? (
            <p style={{ fontSize: 14, color: 'var(--color-error)' }}>
              {t('tenantAdmin.booking.widgetNoSlug')}
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 6 }}>{t('tenantAdmin.booking.widgetEmbedCode')}</div>
                <pre style={{
                  background: 'var(--panel, #f5f5f5)',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  padding: '12px 14px',
                  fontSize: 12,
                  overflowX: 'auto',
                  margin: 0,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-all',
                  color: 'var(--text)',
                }}>{widgetEmbedCode}</pre>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={copyWidgetCode} style={{ height: 36, padding: '0 16px', fontSize: 13 }}>
                  {copiedWidget ? t('customers.copied') : t('tenantAdmin.booking.widgetCopyCode')}
                </button>
                <a href={`/widget-preview?src=${encodeURIComponent(widgetUrl)}`} target="_blank" rel="noreferrer">
                  <button style={{ height: 36, padding: '0 16px', fontSize: 13 }}>
                    {t('tenantAdmin.booking.widgetPreview')}
                  </button>
                </a>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── SMS ── */}
      {subTab === 'sms' && (
        <div>
          <div style={{ display: 'flex', gap: 0, marginBottom: 20, border: '1px solid var(--border, #e6e6e6)', borderRadius: 6, overflow: 'hidden', width: 'fit-content' }}>
            {(['usage', 'reminders'] as const).map(v => (
              <button key={v} onClick={() => setSmsView(v)} style={{
                padding: '6px 18px', border: 'none', borderRadius: 0,
                background: smsView === v ? 'var(--primary, #2563eb)' : 'transparent',
                color: smsView === v ? '#fff' : 'inherit',
                cursor: 'pointer', fontWeight: smsView === v ? 600 : 400,
              }}>
                {v === 'usage' ? t('tenantAdmin.booking.smsUsageTab') : t('tenantAdmin.booking.remindersTab')}
              </button>
            ))}
          </div>
          {smsView === 'usage'     && <BookingSmsUsagePage />}
          {smsView === 'reminders' && <BookingRemindersPage />}
        </div>
      )}

      {/* ── Simply Book ── */}
      {subTab === 'simplybook' && <BookingIntegrationPage />}

      {/* ── Connect site ── */}
      {subTab === 'connect-site' && (
        <div style={{ display: 'grid', gap: 20, maxWidth: '100%', overflowWrap: 'break-word', wordBreak: 'break-word' }}>
          <p style={{ margin: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            {t('tenantAdmin.booking.connectSiteIntro')}
          </p>

          <p style={{ margin: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            {t('tenantAdmin.booking.connectSiteAvailabilityReminder')}{' '}
            <button
              onClick={() => setSubTab('availability')}
              style={{ background: 'none', border: 'none', padding: 0, color: 'var(--primary)', fontSize: 14, cursor: 'pointer', textDecoration: 'underline' }}
            >
              {t('tenantAdmin.booking.connectSiteAvailabilityLink')}
            </button>.
          </p>

          {/* Service selector */}
          <div>
            <label style={{ display: 'block', marginBottom: 10 }}>{t('tenantAdmin.booking.connectSiteSelectServices')}</label>
            {services.length === 0 ? (
              <p style={{ fontSize: 14, color: 'var(--muted)', margin: 0 }}>
                {t('tenantAdmin.booking.noServices')} <Link to="/products/new?type=service">{t('tenantAdmin.booking.noServicesLink')}</Link>.
              </p>
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {services.map(s => (
                  <label key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={selectedServiceIds.includes(s.id)}
                      onChange={() => toggleConnectService(s.id)}
                      style={{ width: 16, height: 16, flexShrink: 0, cursor: 'pointer' }}
                    />
                    <span>{s.name}</span>
                    {s.price_amount != null && (
                      <span style={{ color: 'var(--muted)', fontSize: 13 }}>· {fmtMoney(Number(s.price_amount))}</span>
                    )}
                    {s.duration_minutes != null && (
                      <span style={{ color: 'var(--muted)', fontSize: 13 }}>· {s.duration_minutes} min</span>
                    )}
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Instructions + code snippet */}
          <div style={{ minWidth: 0 }}>
            <ul style={{ fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.8, margin: '0 0 14px', paddingLeft: 20, wordBreak: 'break-word' }}>
              <li>{t('tenantAdmin.booking.connectSiteStep1')}</li>
              <li>{t('tenantAdmin.booking.connectSiteStep2')}</li>
              <li>{t('tenantAdmin.booking.connectSiteStep3')}</li>
              <li>{t('tenantAdmin.booking.connectSiteStep4')}</li>
              <li>{t('tenantAdmin.booking.connectSiteStep5')}</li>
            </ul>
            <div style={{ position: 'relative' }}>
              <pre style={{
                background: 'var(--btn-bg)', border: '1px solid var(--border)',
                borderRadius: 10, padding: '14px 16px', paddingRight: 80, fontSize: 12,
                lineHeight: 1.7, margin: 0, overflowX: 'auto',
                color: 'var(--text)', whiteSpace: 'pre', wordBreak: 'normal', overflowWrap: 'normal',
              }}>
                {codeSnippet}
              </pre>
              <button
                onClick={copySnippet}
                style={{ position: 'absolute', top: 10, right: 10, height: 30, padding: '0 12px', fontSize: 12, background: '#93c5fd', color: '#1e3a5f', border: 'none', borderRadius: 6, cursor: 'pointer', fontWeight: 600 }}
              >
                {copiedSnippet ? t('tenantAdmin.booking.copied') : t('tenantAdmin.booking.copyCode')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
