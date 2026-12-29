// src/pages/TenantAdminUISettingsTab.tsx
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ORDER_FORM_FIELDS, ORDER_FORM_PAGE_ID, orderFormFieldDefaults } from '../lib/orderFormFields'
import {
  getAuthHeaders,
  PAYMENT_TYPES, PAYMENT_TYPES_COP, PAYMENT_TYPES_SEK,
  PARTNER_PAYMENT_TYPES, PARTNER_PAYMENT_TYPES_COP, PARTNER_PAYMENT_TYPES_SEK,
  SUPPLIER_PAYMENT_TYPES, SUPPLIER_PAYMENT_TYPES_COP, SUPPLIER_PAYMENT_TYPES_SEK,
} from '../lib/api'
import { defaultConfig } from '../lib/tenantConfig'
import { useAuth } from '../contexts/AuthContext'
import { ALL_DASHBOARD_CARDS } from '../lib/dashboardCards'
import { AVAILABLE_FEATURES } from '../lib/features'
import { API_BASE } from '../lib/apiBase'

const base = API_BASE
const H = 40

type Section = 'terminology' | 'payments' | 'booking' | 'orders' | 'new-order' | 'welcome' | 'ui-info' | 'ui-nav' | 'dashboard' | 'customer-detail' | 'supplier-detail' | 'calc-sales-profit'

type UiConfig = {
  payments?: {
    showOrderSelection?: boolean
    visibleCustomerPaymentTypes?: string[] | null
    visiblePartnerPaymentTypes?: string[] | null
    visibleSupplierPaymentTypes?: string[] | null
    showPartnerTransfer?: boolean
  }
  labels?: {
    customer?: string; customers?: string
    order?: string; orders?: string
    directLabel?: string
  }
  ui?: { showCostEffectiveness?: boolean; requiresApproval?: boolean; showOrderNumberInList?: boolean; showWelcomeModal?: boolean; showInfoIconsPages?: boolean; showInfoIconsReports?: boolean; showNavArrowsMobile?: boolean; showNavArrowsDesktop?: boolean; showRefreshMobile?: boolean; showRefreshDesktop?: boolean; showOwedToSuppliers?: boolean; compactCustomerOrderRows?: boolean; excludePartnerShareOrderRows?: boolean; revenueByPaymentDate?: boolean; excludeOrdersFromRevenue?: boolean; multipleOrderRows?: boolean; dashboardCards?: string[]; customerDetailShowNewOrder?: boolean; customerDetailShowNewPayment?: boolean; customerDetailShowNewInvoice?: boolean; customerDetailShowNewBooking?: boolean; customerDetailShowShareBooking?: boolean; customerDetailShowShareOrder?: boolean; customerDetailShowConversation?: boolean; customerDetailShowLog?: boolean; customerDetailShowPurchaseOrders?: boolean; customerDetailShowTimeReport?: boolean; customerDetailShowProjects?: boolean; customerDetailOwedBreakdown?: boolean; supplierDetailShowNewOrder?: boolean; supplierDetailShowNewPayment?: boolean; supplierDetailShowPurchaseOrders?: boolean; supplierDetailShowTimeline?: boolean }
  booking?: {
    serviceTypeLabel?: string; bookingProviderName?: string
    smsRemindersEnabled?: boolean; showBookingParticipants?: boolean
  }
  pages?: {
    [pageId: string]: { fields?: Record<string, boolean> }
  }
}

function Badge({ customized }: { customized: boolean }) {
  const { t } = useTranslation()
  if (!customized) return null
  return (
    <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 10, background: 'var(--accent, #5b8dee)', color: '#fff', marginLeft: 8, verticalAlign: 'middle' }}>
      {t('tenantCustom.customized')}
    </span>
  )
}

function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  return (
    <div style={{ display: 'flex', gap: 4 }}>
      <button className={value ? 'primary' : ''} onClick={() => onChange(true)}
        style={{ height: H, padding: '0 18px', fontSize: 13 }}>
        {t('tenantCustom.on')}
      </button>
      <button className={!value ? 'primary' : ''} onClick={() => onChange(false)}
        style={{ height: H, padding: '0 18px', fontSize: 13 }}>
        {t('tenantCustom.off')}
      </button>
    </div>
  )
}

function CheckboxDropdown({ label, allTypes, visible, onChange }: {
  label: string
  allTypes: string[]
  visible: string[] | null
  onChange: (v: string[] | null) => void
}) {
  const [open, setOpen] = useState(false)
  const visibleSet = visible ? new Set(visible) : new Set(allTypes)
  const checkedCount = allTypes.filter(t => visibleSet.has(t)).length
  const allChecked = checkedCount === allTypes.length

  function toggle(type: string) {
    const next = new Set(visibleSet)
    next.has(type) ? next.delete(type) : next.add(type)
    onChange(next.size === allTypes.length ? null : [...next])
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          width: '100%', height: H, padding: '0 12px',
          border: '1px solid var(--line)', borderRadius: 6,
          background: 'var(--bg, #fff)', cursor: 'pointer', fontSize: 13, textAlign: 'left',
        }}
      >
        <span>{label}</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="helper" style={{ fontSize: 12 }}>
            {allChecked ? 'All' : `${checkedCount}/${allTypes.length}`}
          </span>
          <span style={{ fontSize: 10, opacity: 0.5 }}>{open ? '▲' : '▼'}</span>
        </span>
      </button>
      {open && (
        <div style={{
          marginTop: 4, padding: '8px 12px',
          border: '1px solid var(--line)', borderRadius: 6,
          background: 'var(--bg, #fff)',
          display: 'flex', flexDirection: 'column', gap: 4,
        }}>
          {allTypes.map(type => (
            <label key={type} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer', padding: '3px 0', userSelect: 'none' }}>
              <input
                type="checkbox"
                checked={visibleSet.has(type)}
                style={{ width: 14, height: 14, margin: 0, cursor: 'pointer', flexShrink: 0 }}
                onChange={() => toggle(type)}
              />
              {type}
            </label>
          ))}
        </div>
      )}
    </div>
  )
}

function Row({ label, help, customized, children }: { label: ReactNode; help?: string; customized: boolean; children: ReactNode }) {
  return (
    <div style={{ padding: '14px 0', borderBottom: '1px solid var(--line)' }}>
      <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 6 }}>
        {label}
        <Badge customized={customized} />
      </div>
      {help && <div className="helper" style={{ marginTop: 2, marginBottom: 8, fontSize: 12 }}>{help}</div>}
      <div>{children}</div>
    </div>
  )
}

export default function TenantAdminUISettingsTab({ initialSection }: { initialSection?: Section }) {
  const { t } = useTranslation()
  const { user, hasFeature, refreshConfig } = useAuth()

  const [section, setSection] = useState<Section>(initialSection ?? 'terminology')
  const [cfg, setCfg]         = useState<UiConfig>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving]   = useState(false)
  const [saveMsg, setSaveMsg] = useState('')

  // Page field config overlay
  const [pageOverlay, setPageOverlay] = useState<{ pageId: string } | null>(null)
  const [pageFieldConfig, setPageFieldConfig] = useState<Record<string, boolean>>({})
  const [pageFieldConfigService, setPageFieldConfigService] = useState<Record<string, boolean>>({})
  const [pagePreviewTab, setPagePreviewTab] = useState<'product' | 'service'>('product')
  const [savingPageConfig, setSavingPageConfig] = useState(false)
  const currency = (user as any)?.tenant_default_currency || (user as any)?.default_currency || 'USD'

  useEffect(() => { loadCfg() }, [])

  async function loadCfg() {
    setLoading(true)
    try {
      const res = await fetch(`${base}/api/tenant-admin?action=getUiConfig`, { headers: getAuthHeaders() })
      const data = await res.json()
      setCfg(data.uiConfig || {})
    } catch { /* ignore */ }
    finally { setLoading(false) }
  }

  async function save() {
    setSaving(true)
    setSaveMsg('')
    try {
      const res = await fetch(`${base}/api/tenant-admin`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'updateUiConfig', uiConfig: cfg }),
      })
      if (!res.ok) throw new Error((await res.json()).error || 'Failed')
      try {
        const stored = JSON.parse(localStorage.getItem('userData') || '{}')
        stored.uiConfig = cfg
        localStorage.setItem('userData', JSON.stringify(stored))
      } catch { /* ignore */ }
      refreshConfig()
      setSaveMsg(t('tenantCustom.saved'))
      setTimeout(() => setSaveMsg(''), 3000)
    } catch (e: any) {
      alert(e?.message || 'Save failed')
    } finally { setSaving(false) }
  }

  function setLabel(key: keyof NonNullable<UiConfig['labels']>, val: string) {
    setCfg(p => ({ ...p, labels: { ...p.labels, [key]: val || undefined } }))
  }
  function setPayment(key: 'showOrderSelection' | 'showPartnerTransfer', val: boolean) {
    setCfg(p => ({ ...p, payments: { ...p.payments, [key]: val } }))
  }
  function setVisibleTypes(key: 'visibleCustomerPaymentTypes' | 'visiblePartnerPaymentTypes' | 'visibleSupplierPaymentTypes', val: string[] | null) {
    setCfg(p => ({ ...p, payments: { ...p.payments, [key]: val } }))
  }
  function setUi(key: keyof NonNullable<UiConfig['ui']>, val: boolean) {
    setCfg(p => ({ ...p, ui: { ...p.ui, [key]: val } }))
  }
  function setBookingBool(key: 'smsRemindersEnabled' | 'showBookingParticipants', val: boolean) {
    setCfg(p => ({ ...p, booking: { ...p.booking, [key]: val } }))
  }
  function setBookingText(key: 'serviceTypeLabel' | 'bookingProviderName', val: string) {
    setCfg(p => ({ ...p, booking: { ...p.booking, [key]: val || undefined } }))
  }

  function btDefaultsForPage(pageId: string): Record<string, boolean> {
    const appDefaults: Record<string, boolean> = pageId === 'new-product'
      ? { product_category: true, product_subcategory: true, sku: true, variant: true, variant_2: true, unit_tracking: true, input_goods: true, show_product_tab: true, show_service_tab: true }
      : pageId === 'edit-service'
      ? { product_category: true, product_subcategory: true, input_goods: true }
      : pageId === 'supply-chain'
      ? { demand: true, recentDeliveries: true, production: true, notDelivered: true, warehouse: true, inCustoms: true, inTransit: true, orderedFromSuppliers: true }
      : pageId === ORDER_FORM_PAGE_ID
      ? orderFormFieldDefaults()
      : { product_category: true, product_subcategory: true, sku: true, variant: true, variant_2: true, unit_tracking: true, input_goods: true }
    const btFields: Record<string, boolean> = (user as any)?.businessTypeConfig?.pages?.[pageId]?.fields ?? {}
    return { ...appDefaults, ...btFields }
  }

  function isPageCustomized(pageId: string): boolean {
    const tenantFields = cfg.pages?.[pageId]?.fields
    if (!tenantFields || Object.keys(tenantFields).length === 0) return false
    const bt = btDefaultsForPage(pageId)
    return Object.entries(tenantFields).some(([k, v]) => (bt[k] ?? true) !== v)
  }

  function openPageConfig(pageId: string) {
    const btEffective = btDefaultsForPage(pageId)
    const tenantFields = cfg.pages?.[pageId]?.fields ?? {}
    setPageFieldConfig({ ...btEffective, ...tenantFields })
    if (pageId === 'edit-product') {
      const btSvc = btDefaultsForPage('edit-service')
      const tenantSvcFields = cfg.pages?.['edit-service']?.fields ?? {}
      setPageFieldConfigService({ ...btSvc, ...tenantSvcFields })
      setPagePreviewTab('product')
    } else if (pageId !== 'supply-chain' && pageId !== ORDER_FORM_PAGE_ID) {
      const effective = { ...btEffective, ...tenantFields }
      setPagePreviewTab(effective.show_product_tab !== false ? 'product' : 'service')
    }
    setPageOverlay({ pageId })
  }

  async function handleSavePageConfig() {
    if (!pageOverlay) return
    setSavingPageConfig(true)
    try {
      const isEditProductService = pageOverlay.pageId === 'edit-product'
      const updatedCfg: UiConfig = {
        ...cfg,
        pages: {
          ...cfg.pages,
          [pageOverlay.pageId]: { fields: pageFieldConfig },
          ...(isEditProductService ? { 'edit-service': { fields: pageFieldConfigService } } : {}),
        },
      }
      const res = await fetch(`${base}/api/tenant-admin`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'updateUiConfig', uiConfig: updatedCfg }),
      })
      if (!res.ok) throw new Error((await res.json()).error || 'Failed')
      try {
        const stored = JSON.parse(localStorage.getItem('userData') || '{}')
        stored.uiConfig = updatedCfg
        localStorage.setItem('userData', JSON.stringify(stored))
      } catch { /* ignore */ }
      setCfg(updatedCfg)
      refreshConfig()
      setPageOverlay(null)
    } catch (e: any) {
      alert(e?.message || 'Failed')
    } finally {
      setSavingPageConfig(false)
    }
  }

  function resetPageConfig(pageId: string) {
    if (pageId === 'edit-product') {
      setPageFieldConfig(btDefaultsForPage('edit-product'))
      setPageFieldConfigService(btDefaultsForPage('edit-service'))
    } else {
      setPageFieldConfig(btDefaultsForPage(pageId))
    }
  }

  function resetSection() {
    if (section === 'terminology') {
      setCfg(p => { const next = { ...p }; delete next.labels; return next })
    } else if (section === 'payments') {
      setCfg(p => { const next = { ...p }; delete next.payments; return next })
    } else if (section === 'booking') {
      setCfg(p => { const next = { ...p }; delete next.booking; return next })
    } else if (section === 'orders') {
      setCfg(p => { const ui = { ...p.ui }; delete ui.showOrderNumberInList; return { ...p, ui } })
    } else if (section === 'welcome') {
      setCfg(p => { const ui = { ...p.ui }; delete ui.showWelcomeModal; return { ...p, ui } })
    } else if (section === 'ui-info') {
      setCfg(p => { const ui = { ...p.ui }; delete ui.showInfoIconsPages; delete ui.showInfoIconsReports; return { ...p, ui } })
    } else if (section === 'ui-nav') {
      setCfg(p => { const ui = { ...p.ui }; delete ui.showNavArrowsMobile; delete ui.showNavArrowsDesktop; delete ui.showRefreshMobile; delete ui.showRefreshDesktop; return { ...p, ui } })
    } else if (section === 'dashboard') {
      setCfg(p => { const ui = { ...p.ui }; delete ui.showOwedToSuppliers; delete ui.dashboardCards; return { ...p, ui } })
    } else if (section === 'customer-detail') {
      setCfg(p => { const ui = { ...p.ui }; delete ui.compactCustomerOrderRows; delete ui.excludePartnerShareOrderRows; delete ui.customerDetailShowNewOrder; delete ui.customerDetailShowNewPayment; delete ui.customerDetailShowNewInvoice; delete ui.customerDetailShowNewBooking; delete ui.customerDetailShowShareBooking; delete ui.customerDetailShowShareOrder; delete ui.customerDetailShowConversation; delete ui.customerDetailShowLog; delete ui.customerDetailShowPurchaseOrders; delete ui.customerDetailShowTimeReport; delete ui.customerDetailShowProjects; delete ui.customerDetailOwedBreakdown; return { ...p, ui } })
    } else if (section === 'supplier-detail') {
      setCfg(p => { const ui = { ...p.ui }; delete ui.supplierDetailShowNewOrder; delete ui.supplierDetailShowNewPayment; delete ui.supplierDetailShowPurchaseOrders; delete ui.supplierDetailShowTimeline; return { ...p, ui } })
    } else if (section === 'new-order') {
      setCfg(p => { const ui = { ...p.ui }; delete ui.multipleOrderRows; return { ...p, ui } })
    } else if (section === 'calc-sales-profit') {
      setCfg(p => { const ui = { ...p.ui }; delete ui.revenueByPaymentDate; delete ui.excludeOrdersFromRevenue; return { ...p, ui } })
    }
  }

  const dl = defaultConfig.labels
  const dp = defaultConfig.payments
  const du = defaultConfig.ui
  const db = defaultConfig.booking
  const cl = cfg.labels || {}
  const cp = cfg.payments || {}
  const cu = cfg.ui || {}
  const cb = cfg.booking || {}

  if (loading) return <p className="helper">{t('loadingDots')}</p>

  const isCOP = currency === 'COP'
  const isSEK = currency === 'SEK'
  const customerTypes = (isCOP ? PAYMENT_TYPES_COP : isSEK ? PAYMENT_TYPES_SEK : PAYMENT_TYPES) as string[]
  const partnerTypes  = (isCOP ? PARTNER_PAYMENT_TYPES_COP : isSEK ? PARTNER_PAYMENT_TYPES_SEK : PARTNER_PAYMENT_TYPES) as string[]
  const supplierTypes = (isCOP ? SUPPLIER_PAYMENT_TYPES_COP : isSEK ? SUPPLIER_PAYMENT_TYPES_SEK : SUPPLIER_PAYMENT_TYPES) as string[]

  return (
    <div>
      {/* Section selector */}
      <div style={{ marginBottom: 24, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <label style={{ fontWeight: 500, fontSize: 14 }}>{t('tenantCustom.section')}</label>
        <select value={section} onChange={e => setSection(e.target.value as Section)} style={{ height: H, minWidth: 220 }}>
          <optgroup label={t('tenantCustom.groupGlobal')}>
            <option value="terminology">{t('tenantCustom.sectionTerminology')}</option>
          </optgroup>
          <optgroup label={t('tenantCustom.groupFunctions')}>
            <option value="payments">{t('tenantCustom.sectionPayments')}</option>
            <option value="booking">{t('tenantCustom.sectionBooking')}</option>
            <option value="ui-nav">{t('tenantCustom.sectionNavigation')}</option>
          </optgroup>
          <optgroup label={t('tenantCustom.groupPages')}>
            <option value="orders">{t('tenantCustom.sectionOrders')}</option>
            <option value="new-order">{t('tenantCustom.sectionNewOrder')}</option>
            <option value="dashboard">{t('tenantCustom.sectionDashboard')}</option>
            <option value="customer-detail">{t('tenantCustom.sectionCustomerDetail')}</option>
            <option value="supplier-detail">{t('tenantCustom.sectionSupplierDetail')}</option>
          </optgroup>
          <optgroup label={t('tenantCustom.groupModals')}>
            <option value="welcome">{t('tenantCustom.sectionWelcome')}</option>
          </optgroup>
          <optgroup label={t('tenantCustom.groupUI')}>
            <option value="ui-info">{t('tenantCustom.sectionUiInfo')}</option>
          </optgroup>
          <optgroup label={t('tenantCustom.groupCalcAccounting')}>
            <option value="calc-sales-profit">{t('tenantCustom.sectionCalcSalesProfit')}</option>
          </optgroup>
        </select>
      </div>

      {section === 'terminology' && (
        <>
          <Row label={t('tenantCustom.directLabel')} help={t('tenantCustom.directLabelHelp')}
            customized={cl.directLabel !== undefined && cl.directLabel !== dl.directLabel}>
            <input value={cl.directLabel ?? dl.directLabel}
              onChange={e => setLabel('directLabel', e.target.value)}
              placeholder={dl.directLabel} style={{ height: H, width: 220 }} />
          </Row>
        </>
      )}

      {section === 'payments' && (
        <>
          <Row label={t('tenantCustom.showOrderSelection')} help={t('tenantCustom.showOrderSelectionHelp')}
            customized={cp.showOrderSelection !== undefined && cp.showOrderSelection !== dp.showOrderSelection}>
            <Toggle value={cp.showOrderSelection ?? dp.showOrderSelection} onChange={v => setPayment('showOrderSelection', v)} />
          </Row>
          <Row label={t('tenantCustom.visiblePaymentTypes')} help={t('tenantCustom.visiblePaymentTypesHelp')}
            customized={cp.visibleCustomerPaymentTypes != null || cp.visiblePartnerPaymentTypes != null || cp.visibleSupplierPaymentTypes != null}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <CheckboxDropdown label="From customer" allTypes={customerTypes}
                visible={cp.visibleCustomerPaymentTypes ?? null}
                onChange={v => setVisibleTypes('visibleCustomerPaymentTypes', v)} />
              <CheckboxDropdown label="To partner" allTypes={partnerTypes}
                visible={cp.visiblePartnerPaymentTypes ?? null}
                onChange={v => setVisibleTypes('visiblePartnerPaymentTypes', v)} />
              <CheckboxDropdown label="To supplier" allTypes={supplierTypes}
                visible={cp.visibleSupplierPaymentTypes ?? null}
                onChange={v => setVisibleTypes('visibleSupplierPaymentTypes', v)} />
            </div>
          </Row>
          <Row label={t('tenantCustom.showPartnerTransfer')} help={t('tenantCustom.showPartnerTransferHelp')}
            customized={cp.showPartnerTransfer !== undefined && cp.showPartnerTransfer !== dp.showPartnerTransfer}>
            <Toggle value={cp.showPartnerTransfer ?? dp.showPartnerTransfer} onChange={v => setPayment('showPartnerTransfer', v)} />
          </Row>
        </>
      )}

      {section === 'booking' && (
        <>
          <Row label={t('tenantCustom.serviceTypeLabel')} help={t('tenantCustom.serviceTypeLabelHelp')}
            customized={cb.serviceTypeLabel !== undefined && cb.serviceTypeLabel !== db.serviceTypeLabel}>
            <input value={cb.serviceTypeLabel ?? db.serviceTypeLabel}
              onChange={e => setBookingText('serviceTypeLabel', e.target.value)}
              placeholder={db.serviceTypeLabel} style={{ height: H, width: 220 }} />
          </Row>
          <Row label={t('tenantCustom.bookingProviderName')} help={t('tenantCustom.bookingProviderNameHelp')}
            customized={cb.bookingProviderName !== undefined && cb.bookingProviderName !== db.bookingProviderName}>
            <input value={cb.bookingProviderName ?? db.bookingProviderName}
              onChange={e => setBookingText('bookingProviderName', e.target.value)}
              placeholder={db.bookingProviderName || t('tenantCustom.bookingProviderNamePlaceholder')}
              style={{ height: H, width: 220 }} />
          </Row>
          <Row label={t('tenantCustom.smsRemindersEnabled')}
            customized={cb.smsRemindersEnabled !== undefined && cb.smsRemindersEnabled !== db.smsRemindersEnabled}>
            <Toggle value={cb.smsRemindersEnabled ?? db.smsRemindersEnabled} onChange={v => setBookingBool('smsRemindersEnabled', v)} />
          </Row>
          <Row label={t('tenantCustom.showBookingParticipants')} help={t('tenantCustom.showBookingParticipantsHelp')}
            customized={cb.showBookingParticipants !== undefined && cb.showBookingParticipants !== db.showBookingParticipants}>
            <Toggle value={cb.showBookingParticipants ?? db.showBookingParticipants} onChange={v => setBookingBool('showBookingParticipants', v)} />
          </Row>
        </>
      )}

      {section === 'supplier-detail' && (
        <Row label={t('tenantCustom.customerDetailButtons')}
          customized={
            cu.supplierDetailShowNewOrder !== undefined ||
            cu.supplierDetailShowNewPayment !== undefined ||
            cu.supplierDetailShowPurchaseOrders !== undefined ||
            cu.supplierDetailShowTimeline !== undefined
          }>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {([
              { key: 'supplierDetailShowNewOrder',       label: t('tenantCustom.customerDetailNewOrder') },
              { key: 'supplierDetailShowNewPayment',     label: t('tenantCustom.customerDetailNewPayment') },
              { key: 'supplierDetailShowPurchaseOrders', label: t('tenantCustom.supplierDetailPurchaseOrders') },
              { key: 'supplierDetailShowTimeline',       label: t('navigation:reportsTimeline') },
            ] as { key: keyof typeof cu; label: string }[]).map(({ key, label }) => (
              <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                <input type="checkbox"
                  checked={!!(cu[key] ?? du[key as keyof typeof du])}
                  onChange={e => setUi(key as any, e.target.checked)}
                  style={{ width: 16, height: 16, flexShrink: 0, cursor: 'pointer' }} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </Row>
      )}

      {section === 'customer-detail' && (
        <>
          <Row label={t('tenantCustom.customerDetailButtons')}
            customized={
              cu.customerDetailShowNewOrder !== undefined ||
              cu.customerDetailShowNewPayment !== undefined ||
              cu.customerDetailShowNewInvoice !== undefined ||
              cu.customerDetailShowNewBooking !== undefined ||
              cu.customerDetailShowShareBooking !== undefined ||
              cu.customerDetailShowShareOrder !== undefined ||
              cu.customerDetailShowConversation !== undefined ||
              cu.customerDetailShowLog !== undefined ||
              cu.customerDetailShowPurchaseOrders !== undefined ||
              cu.customerDetailShowTimeReport !== undefined ||
              cu.customerDetailShowProjects !== undefined
            }>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {([
                { key: 'customerDetailShowNewOrder',      label: t('tenantCustom.customerDetailNewOrder') },
                { key: 'customerDetailShowNewPayment',    label: t('tenantCustom.customerDetailNewPayment') },
                { key: 'customerDetailShowNewInvoice',    label: t('tenantCustom.customerDetailNewInvoice') },
                ...(hasFeature('new-booking') ? [
                  { key: 'customerDetailShowNewBooking',   label: t('tenantCustom.customerDetailNewBooking') },
                  { key: 'customerDetailShowShareBooking', label: t('tenantCustom.customerDetailShareBooking') },
                ] : []),
                { key: 'customerDetailShowShareOrder',    label: t('tenantCustom.customerDetailShareOrder') },
                { key: 'customerDetailShowConversation',  label: t('tenantCustom.customerDetailConversation') },
                { key: 'customerDetailShowLog',           label: t('tenantCustom.customerDetailLog') },
                { key: 'customerDetailShowProjects',       label: t('projects.title') },
                { key: 'customerDetailShowPurchaseOrders', label: t('tenantCustom.supplierDetailPurchaseOrders') },
                { key: 'customerDetailShowTimeReport',     label: t('timeReport.title') },
              ] as { key: keyof typeof cu; label: string }[]).map(({ key, label }) => (
                <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                  <input type="checkbox"
                    checked={!!(cu[key] ?? du[key as keyof typeof du])}
                    onChange={e => setUi(key as any, e.target.checked)}
                    style={{ width: 16, height: 16, flexShrink: 0, cursor: 'pointer' }} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </Row>
          {(() => {
            const multiOn = cu.multipleOrderRows ?? du.multipleOrderRows
            return (
              <Row label={t('tenantCustom.customerDetailOwedBreakdown')} help={t('tenantCustom.customerDetailOwedBreakdownHelp')}
                customized={!multiOn && cu.customerDetailOwedBreakdown !== undefined && cu.customerDetailOwedBreakdown !== du.customerDetailOwedBreakdown}>
                <div style={{ opacity: multiOn ? 0.4 : 1, pointerEvents: multiOn ? 'none' : undefined }}>
                  <Toggle value={!multiOn && !!(cu.customerDetailOwedBreakdown ?? du.customerDetailOwedBreakdown)} onChange={v => setUi('customerDetailOwedBreakdown', v)} />
                </div>
                {multiOn && <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>{t('tenantCustom.customerDetailOwedBreakdownDisabled')}</div>}
              </Row>
            )
          })()}

          {(() => {
            const compact      = !!(cu.compactCustomerOrderRows      ?? du.compactCustomerOrderRows)
            const excludeShare = !!(cu.excludePartnerShareOrderRows  ?? du.excludePartnerShareOrderRows)
            const customized   =
              (cu.compactCustomerOrderRows     !== undefined && cu.compactCustomerOrderRows     !== du.compactCustomerOrderRows) ||
              (cu.excludePartnerShareOrderRows !== undefined && cu.excludePartnerShareOrderRows !== du.excludePartnerShareOrderRows)
            return (
              <Row label={t('tenantCustom.customerOrderRows')} customized={customized}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                    <input type="radio" name="orderRows" checked={!compact && !excludeShare}
                      onChange={() => { setUi('compactCustomerOrderRows', false); setUi('excludePartnerShareOrderRows', false) }}
                      style={{ width: 16, height: 16, flexShrink: 0, cursor: 'pointer' }} />
                    <span>{t('tenantCustom.orderRowsFull')}</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                    <input type="radio" name="orderRows" checked={compact}
                      onChange={() => { setUi('compactCustomerOrderRows', true); setUi('excludePartnerShareOrderRows', false) }}
                      style={{ width: 16, height: 16, flexShrink: 0, cursor: 'pointer' }} />
                    <span>{t('tenantCustom.orderRowsCompact')}</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                    <input type="radio" name="orderRows" checked={!compact && excludeShare}
                      onChange={() => { setUi('compactCustomerOrderRows', false); setUi('excludePartnerShareOrderRows', true) }}
                      style={{ width: 16, height: 16, flexShrink: 0, cursor: 'pointer' }} />
                    <span>{t('tenantCustom.orderRowsExcludePartnerShare')}</span>
                  </label>
                </div>
              </Row>
            )
          })()}
        </>
      )}

      {section === 'dashboard' && (
        <>
          <Row label={t('tenantCustom.showOwedToSuppliers')} help={t('tenantCustom.showOwedToSuppliersHelp')}
            customized={cu.showOwedToSuppliers !== undefined && cu.showOwedToSuppliers !== du.showOwedToSuppliers}>
            <Toggle value={cu.showOwedToSuppliers ?? du.showOwedToSuppliers} onChange={v => setUi('showOwedToSuppliers', v)} />
          </Row>
          <Row
            label={<span style={{ opacity: 0.45 }}>{t('tenantCustom.dashboardCards')} <span style={{ fontWeight: 400 }}>(deprecated)</span></span>}
            customized={false}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, opacity: 0.45, pointerEvents: 'none' }}>
              {ALL_DASHBOARD_CARDS
                .filter(c => Object.values(AVAILABLE_FEATURES).filter(f => f.module === c.module).some(f => hasFeature(f.id as any)))
                .map(c => (
                  <label key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <input type="checkbox" checked readOnly style={{ width: 16, height: 16, flexShrink: 0 }} />
                    <span>{t(c.labelKey)}</span>
                  </label>
                ))
              }
            </div>
          </Row>
        </>
      )}

      {section === 'new-order' && (
        <Row label={t('tenantCustom.multipleOrderRows')} help={t('tenantCustom.multipleOrderRowsHelp')}
          customized={cu.multipleOrderRows !== undefined && cu.multipleOrderRows !== du.multipleOrderRows}>
          <Toggle value={cu.multipleOrderRows ?? du.multipleOrderRows} onChange={v => setUi('multipleOrderRows', v)} />
        </Row>
      )}

      {section === 'orders' && (
        <Row label={t('tenantCustom.showOrderNumber')} help={t('tenantCustom.showOrderNumberHelp')}
          customized={cu.showOrderNumberInList !== undefined && cu.showOrderNumberInList !== du.showOrderNumberInList}>
          <Toggle value={cu.showOrderNumberInList ?? du.showOrderNumberInList} onChange={v => setUi('showOrderNumberInList', v)} />
        </Row>
      )}

      {section === 'welcome' && (
        <Row label={t('tenantCustom.showWelcomeModal')} help={t('tenantCustom.showWelcomeModalHelp')}
          customized={cu.showWelcomeModal !== undefined && cu.showWelcomeModal !== du.showWelcomeModal}>
          <Toggle value={cu.showWelcomeModal ?? du.showWelcomeModal} onChange={v => setUi('showWelcomeModal', v)} />
        </Row>
      )}

      {section === 'ui-nav' && (
        <>
          <Row label={t('tenantCustom.showNavArrowsMobile')} help={t('tenantCustom.showNavArrowsMobileHelp')}
            customized={cu.showNavArrowsMobile !== undefined && cu.showNavArrowsMobile !== du.showNavArrowsMobile}>
            <Toggle value={cu.showNavArrowsMobile ?? du.showNavArrowsMobile} onChange={v => setUi('showNavArrowsMobile', v)} />
          </Row>
          <Row label={t('tenantCustom.showNavArrowsDesktop')} help={t('tenantCustom.showNavArrowsDesktopHelp')}
            customized={cu.showNavArrowsDesktop !== undefined && cu.showNavArrowsDesktop !== du.showNavArrowsDesktop}>
            <Toggle value={cu.showNavArrowsDesktop ?? du.showNavArrowsDesktop} onChange={v => setUi('showNavArrowsDesktop', v)} />
          </Row>
          <Row label={t('tenantCustom.showRefreshMobile')} help={t('tenantCustom.showRefreshMobileHelp')}
            customized={cu.showRefreshMobile !== undefined && cu.showRefreshMobile !== du.showRefreshMobile}>
            <Toggle value={cu.showRefreshMobile ?? du.showRefreshMobile} onChange={v => setUi('showRefreshMobile', v)} />
          </Row>
          <Row label={t('tenantCustom.showRefreshDesktop')} help={t('tenantCustom.showRefreshDesktopHelp')}
            customized={cu.showRefreshDesktop !== undefined && cu.showRefreshDesktop !== du.showRefreshDesktop}>
            <Toggle value={cu.showRefreshDesktop ?? du.showRefreshDesktop} onChange={v => setUi('showRefreshDesktop', v)} />
          </Row>
        </>
      )}

      {section === 'ui-info' && (
        <>
          <Row label={t('tenantCustom.showInfoIconsPages')} help={t('tenantCustom.showInfoIconsPagesHelp')}
            customized={cu.showInfoIconsPages !== undefined && cu.showInfoIconsPages !== du.showInfoIconsPages}>
            <Toggle value={cu.showInfoIconsPages ?? du.showInfoIconsPages} onChange={v => setUi('showInfoIconsPages', v)} />
          </Row>
          <Row label={t('tenantCustom.showInfoIconsReports')} help={t('tenantCustom.showInfoIconsReportsHelp')}
            customized={cu.showInfoIconsReports !== undefined && cu.showInfoIconsReports !== du.showInfoIconsReports}>
            <Toggle value={cu.showInfoIconsReports ?? du.showInfoIconsReports} onChange={v => setUi('showInfoIconsReports', v)} />
          </Row>
        </>
      )}

      {section === 'calc-sales-profit' && (
        <>
          <Row label={t('tenantCustom.excludeOrdersFromRevenue', 'Exclude selected orders from Revenue & Profit')}
            help={t('tenantCustom.excludeOrdersFromRevenueHelp', 'When on, a checkbox appears on new/edit order to mark specific orders as excluded from revenue and profit calculations.')}
            customized={cu.excludeOrdersFromRevenue !== undefined && cu.excludeOrdersFromRevenue !== du.excludeOrdersFromRevenue}>
            <Toggle value={cu.excludeOrdersFromRevenue ?? du.excludeOrdersFromRevenue} onChange={v => setUi('excludeOrdersFromRevenue', v)} />
          </Row>
          <Row label={t('tenantCustom.revenueBasis')} help={t('tenantCustom.revenueBasisHelp')}
            customized={cu.revenueByPaymentDate !== undefined && cu.revenueByPaymentDate !== du.revenueByPaymentDate}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                <input type="radio" name="revenueBasis" checked={!(cu.revenueByPaymentDate ?? du.revenueByPaymentDate)}
                  onChange={() => setUi('revenueByPaymentDate', false)}
                  style={{ width: 16, height: 16, flexShrink: 0, cursor: 'pointer' }} />
                <span>{t('tenantCustom.revenueBasisOrderDate')}</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                <input type="radio" name="revenueBasis" checked={!!(cu.revenueByPaymentDate ?? du.revenueByPaymentDate)}
                  onChange={() => setUi('revenueByPaymentDate', true)}
                  style={{ width: 16, height: 16, flexShrink: 0, cursor: 'pointer' }} />
                <span>{t('tenantCustom.revenueBasisPaymentDate')}</span>
              </label>
            </div>
          </Row>
        </>
      )}

      {/* Footer actions */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 24, flexWrap: 'wrap' }}>
        <button className="primary" onClick={save} disabled={saving}
          style={{ height: H, padding: '0 28px' }}>
          {saving ? t('saving') : t('save')}
        </button>
        <button onClick={resetSection} style={{ height: H, padding: '0 20px' }}>
          {t('tenantCustom.resetSection')}
        </button>
        {saveMsg && <span style={{ color: 'var(--success, #4caf50)', fontSize: 14 }}>{saveMsg}</span>}
      </div>

      {/* Page configurations */}
      <div style={{ marginTop: 36, borderTop: '1px solid var(--line)', paddingTop: 20 }}>
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 12 }}>Page configurations</div>
        {([
          { id: 'new-product', label: t('products', { ns: 'navigation' }) },
          { id: 'edit-product', label: `${t('products.editProductTitle')} / Service` },
          { id: 'supply-chain', label: 'Supply Chain Overview' },
          { id: ORDER_FORM_PAGE_ID, label: 'New / Edit order' },
        ] as const).map(page => (
          <div key={page.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 8, marginBottom: 8 }}>
            <div>
              <span style={{ fontWeight: 500, fontSize: 14 }}>{page.label}</span>
              <Badge customized={isPageCustomized(page.id) || (page.id === 'edit-product' && isPageCustomized('edit-service'))} />
            </div>
            <button onClick={() => openPageConfig(page.id)} style={{ height: H, padding: '0 16px', fontSize: 13 }}>
              Configure
            </button>
          </div>
        ))}
      </div>

      {/* Page config overlay */}
      {pageOverlay && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'var(--backdrop)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}
          onClick={() => setPageOverlay(null)}
        >
          <div className="card" style={{ maxWidth: 600, width: '100%', maxHeight: '80vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 16 }}>Page config</div>
                <div className="helper" style={{ marginTop: 2 }}>
                  {pageOverlay.pageId === 'new-product' ? t('products', { ns: 'navigation' }) : pageOverlay.pageId === 'supply-chain' ? 'Supply Chain Overview' : pageOverlay.pageId === ORDER_FORM_PAGE_ID ? 'New / Edit order' : `${t('products.editProductTitle')} / Service`}
                </div>
              </div>
              <button onClick={() => setPageOverlay(null)} style={{ height: 30, padding: '0 12px', fontSize: 12 }}>Close</button>
            </div>

            {/* Preview */}
            <div style={{ background: 'var(--bg, #f9fafb)', borderRadius: 8, padding: 16, border: '1px solid var(--line)' }}>
              {pageOverlay.pageId === ORDER_FORM_PAGE_ID ? (
                <div>
                  <div className="helper" style={{ marginBottom: 8 }}>Applies to both New order and Edit order. {t('orders.priceLastTime')} is on New order only.</div>
                  {ORDER_FORM_FIELDS.map(({ key, labelKey }) => {
                    const shown = pageFieldConfig[key] !== false
                    return (
                      <div key={key} style={{ position: 'relative', opacity: shown ? 1 : 0.35, marginBottom: 6 }}>
                        <div style={{ display: 'flex', alignItems: 'center', padding: '8px 50px 8px 10px', border: `1px solid ${shown ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6, fontSize: 13 }}>
                          {t(labelKey)}
                        </div>
                        <button
                          onClick={() => setPageFieldConfig(prev => ({ ...prev, [key]: !shown }))}
                          style={{ position: 'absolute', top: '50%', transform: 'translateY(-50%)', right: 8, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}
                        >
                          {shown ? 'Hide' : 'Show'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              ) : pageOverlay.pageId === 'supply-chain' ? (
                <div>
                  {([
                    { key: 'demand', label: 'Demand' },
                    { key: 'recentDeliveries', label: 'Recently Delivered' },
                    { key: 'production', label: 'Production' },
                    { key: 'notDelivered', label: 'Not Delivered' },
                    { key: 'warehouse', label: 'In Warehouse' },
                    { key: 'inCustoms', label: 'In Customs' },
                    { key: 'inTransit', label: 'In Transit' },
                    { key: 'orderedFromSuppliers', label: 'Ordered from Suppliers' },
                  ] as const).map(({ key, label }) => {
                    const shown = pageFieldConfig[key] !== false
                    return (
                      <div key={key} style={{ position: 'relative', opacity: shown ? 1 : 0.35, marginBottom: 6 }}>
                        <div style={{ display: 'flex', alignItems: 'center', padding: '8px 50px 8px 10px', border: `1px solid ${shown ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6, fontSize: 13 }}>
                          <span style={{ marginRight: 6, fontSize: 10, opacity: 0.5 }}>▶</span>
                          {label}
                        </div>
                        <button
                          onClick={() => setPageFieldConfig(prev => ({ ...prev, [key]: !shown }))}
                          style={{ position: 'absolute', top: '50%', transform: 'translateY(-50%)', right: 8, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}
                        >
                          {shown ? 'Hide' : 'Show'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              ) : pageOverlay.pageId === 'new-product' ? (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                    <div style={{ fontWeight: 700, fontSize: 16 }}>
                      {pagePreviewTab === 'service' ? t('products.newServiceTitle') : t('products.newProductTitle')}
                    </div>
                    <div style={{ height: 28, width: 90, background: 'var(--primary)', borderRadius: 4, opacity: 0.4 }} />
                  </div>

                  {/* Configurable: Product / Service tab toggle */}
                  <div style={{ display: 'flex', gap: 0, marginBottom: 12, width: 'fit-content' }}>
                    {(['product', 'service'] as const).map((tab, i) => {
                      const configKey = tab === 'product' ? 'show_product_tab' : 'show_service_tab'
                      const isVisible = pageFieldConfig[configKey] !== false
                      const isActive = pagePreviewTab === tab
                      return (
                        <div key={tab} style={{ position: 'relative' }}>
                          <button onClick={() => setPagePreviewTab(tab)} style={{
                            padding: '6px 28px 6px 12px',
                            border: `1px solid ${isVisible ? 'var(--color-success, #22c55e)' : 'var(--line)'}`,
                            borderRight: i === 0 ? 'none' : undefined,
                            borderRadius: i === 0 ? '6px 0 0 6px' : '0 6px 6px 0',
                            background: isActive ? 'var(--primary)' : 'transparent',
                            color: isActive ? 'var(--brand-contrast)' : 'inherit',
                            fontSize: 13, cursor: 'pointer', opacity: isVisible ? 1 : 0.35,
                          }}>
                            {tab === 'product' ? 'Product' : 'Service'}
                          </button>
                          <button
                            onClick={e => { e.stopPropagation(); setPageFieldConfig(prev => ({ ...prev, [configKey]: !isVisible })) }}
                            style={{ position: 'absolute', top: 0, right: 0, height: 20, padding: '0 4px', fontSize: 9, borderRadius: 4 }}
                          >
                            {isVisible ? 'Hide' : 'Show'}
                          </button>
                        </div>
                      )
                    })}
                  </div>

                  {/* One grid, in the form's order; hidden fields stay in place, dimmed. */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 8px', marginBottom: 12 }}>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>
                      {pagePreviewTab === 'service' ? t('products.serviceName') : t('products.productName')}
                    </div>
                    <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: '1px solid var(--line)', borderRadius: 6 }} />
                  </div>

                  {(() => {
                    const showCat = pageFieldConfig.product_category !== false
                    const showSub = pageFieldConfig.product_subcategory !== false
                    const catLabel = pagePreviewTab === 'service' ? 'Service category' : 'Product category'
                    const subLabel = pagePreviewTab === 'service' ? 'Service subcategory' : 'Product subcategory'
                    return (
                      <div style={{ display: 'contents' }}>
                        <div style={{ position: 'relative', opacity: showCat ? 1 : 0.35 }}>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>{catLabel}</div>
                          <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: `1px solid ${showCat ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6 }} />
                          <button onClick={() => setPageFieldConfig(prev => ({ ...prev, product_category: !showCat }))} style={{ position: 'absolute', top: 0, right: 0, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                            {showCat ? 'Hide' : 'Show'}
                          </button>
                        </div>
                        <div style={{ position: 'relative', opacity: showSub ? 1 : 0.35 }}>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>{subLabel}</div>
                          <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: `1px solid ${showSub ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6 }} />
                          <button onClick={() => setPageFieldConfig(prev => ({ ...prev, product_subcategory: !showSub }))} style={{ position: 'absolute', top: 0, right: 0, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                            {showSub ? 'Hide' : 'Show'}
                          </button>
                        </div>
                      </div>
                    )
                  })()}

                  {pagePreviewTab === 'product' && (() => {
                    const showSku = pageFieldConfig.sku !== false
                    const showBarcode = pageFieldConfig.barcode !== false
                    const showVariant = pageFieldConfig.variant !== false
                    const showVariant2 = pageFieldConfig.variant_2 !== false
                    return (
                      <div style={{ display: 'contents' }}>
                        <div style={{ position: 'relative', opacity: showVariant ? 1 : 0.35 }}>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>Variant</div>
                          <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: `1px solid ${showVariant ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6 }} />
                          <button onClick={() => setPageFieldConfig(prev => ({ ...prev, variant: !showVariant }))} style={{ position: 'absolute', top: 0, right: 0, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                            {showVariant ? 'Hide' : 'Show'}
                          </button>
                        </div>
                        <div style={{ position: 'relative', opacity: showVariant2 ? 1 : 0.35 }}>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>Variant 2</div>
                          <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: `1px solid ${showVariant2 ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6 }} />
                          <button onClick={() => setPageFieldConfig(prev => ({ ...prev, variant_2: !showVariant2 }))} style={{ position: 'absolute', top: 0, right: 0, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                            {showVariant2 ? 'Hide' : 'Show'}
                          </button>
                        </div>
                        <div style={{ position: 'relative', opacity: showSku ? 1 : 0.35 }}>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>Item ID / SKU</div>
                          <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: `1px solid ${showSku ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6 }} />
                          <button onClick={() => setPageFieldConfig(prev => ({ ...prev, sku: !showSku }))} style={{ position: 'absolute', top: 0, right: 0, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                            {showSku ? 'Hide' : 'Show'}
                          </button>
                        </div>
                        <div style={{ position: 'relative', opacity: showBarcode ? 1 : 0.35 }}>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>EAN / Barcode</div>
                          <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: `1px solid ${showBarcode ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6 }} />
                          <button onClick={() => setPageFieldConfig(prev => ({ ...prev, barcode: !showBarcode }))} style={{ position: 'absolute', top: 0, right: 0, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                            {showBarcode ? 'Hide' : 'Show'}
                          </button>
                        </div>
                      </div>
                    )
                  })()}


                  </div>

                  {pagePreviewTab === 'product' ? (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
                      {[t('products.servicePrice'), t('products.productCostUSD')].map(label => (
                        <div key={label}>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>{label}</div>
                          <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: '1px solid var(--line)', borderRadius: 6, opacity: 0.5 }} />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
                        {[t('products.duration'), t('products.servicePrice')].map(label => (
                          <div key={label}>
                            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>{label}</div>
                            <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: '1px solid var(--line)', borderRadius: 6, opacity: 0.5 }} />
                          </div>
                        ))}
                      </div>
                      <div style={{ marginBottom: 12 }}>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>{t('products.directServiceCost')}</div>
                        <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: '1px solid var(--line)', borderRadius: 6, opacity: 0.5 }} />
                      </div>
                    </>
                  )}
                  {(() => {
                    const showIG = pageFieldConfig.input_goods !== false
                    return (
                      <div style={{ position: 'relative', opacity: showIG ? 1 : 0.35, marginBottom: 12, border: `1px solid ${showIG ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6, padding: '8px 10px' }}>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>▶ {t('products.inputGoods')}</div>
                        <button onClick={() => setPageFieldConfig(prev => ({ ...prev, input_goods: !showIG }))} style={{ position: 'absolute', top: 6, right: 6, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                          {showIG ? 'Hide' : 'Show'}
                        </button>
                      </div>
                    )
                  })()}
                  {pagePreviewTab === 'product' && (() => {
                    const showUT = pageFieldConfig.unit_tracking !== false
                    return (
                      <div style={{ position: 'relative', opacity: showUT ? 1 : 0.35, marginBottom: 12, border: `1px solid ${showUT ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6, padding: '8px 10px 4px' }}>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>Unit tracking</div>
                        {[40, 55, 65].map(w => (
                          <div key={w} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 5 }}>
                            <div style={{ width: 13, height: 13, borderRadius: '50%', border: '1px solid var(--line)', flexShrink: 0 }} />
                            <div style={{ height: 8, background: 'var(--line)', borderRadius: 3, opacity: 0.5, width: `${w}%` }} />
                          </div>
                        ))}
                        <button onClick={() => setPageFieldConfig(prev => ({ ...prev, unit_tracking: !showUT }))} style={{ position: 'absolute', top: 6, right: 6, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                          {showUT ? 'Hide' : 'Show'}
                        </button>
                      </div>
                    )
                  })()}
                  {/* All products / services table — columns have their own settings */}
                  {(() => {
                    const showUTList = (pageFieldConfig.unit_tracking_list ?? pageFieldConfig.unit_tracking) !== false
                    const showIGList = pageFieldConfig.input_goods_list === true
                    return (
                  <div style={{ marginTop: 16, marginBottom: 12 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                      {pagePreviewTab === 'service' ? 'All services' : 'All products'}
                    </div>
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                      <thead>
                        <tr>
                          <th style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 600, padding: '3px 0', borderBottom: '1px solid var(--line)', textAlign: 'left' }}>{t('name')}</th>
                          {pagePreviewTab === 'product' && <th style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 600, padding: '3px 8px', borderBottom: '1px solid var(--line)', textAlign: 'left', opacity: showUTList ? 1 : 0.35 }}>{t('products.unitTracking')}<button onClick={() => setPageFieldConfig(prev => ({ ...prev, unit_tracking_list: !showUTList }))} style={{ display: 'block', marginTop: 2, height: 18, padding: '0 5px', fontSize: 10, borderRadius: 4 }}>{showUTList ? 'Hide' : 'Show'}</button></th>}
                          {pagePreviewTab === 'service' && <th style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 600, padding: '3px 8px', borderBottom: '1px solid var(--line)', textAlign: 'right' }}>{t('products.duration')}</th>}
                          <th style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 600, padding: '3px 0 3px 8px', borderBottom: '1px solid var(--line)', textAlign: 'right' }}>{t('products.servicePrice')}</th>
                          <th style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 600, padding: '3px 0 3px 8px', borderBottom: '1px solid var(--line)', textAlign: 'right', opacity: showIGList ? 1 : 0.35 }}>{t('products.inputGoods')}<button onClick={() => setPageFieldConfig(prev => ({ ...prev, input_goods_list: !showIGList }))} style={{ display: 'block', marginTop: 2, marginLeft: 'auto', height: 18, padding: '0 5px', fontSize: 10, borderRadius: 4 }}>{showIGList ? 'Hide' : 'Show'}</button></th>
                          <th style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 600, padding: '3px 0 3px 8px', borderBottom: '1px solid var(--line)', textAlign: 'right' }}>
                            {pagePreviewTab === 'service' ? t('products.directServiceCost') : ((user as any)?.businessTypeConfig?.labels?.productCostPerUnit || t('products.productCostUSD'))}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {[70, 55, 45].map(w => (
                          <tr key={w}>
                            <td style={{ padding: '4px 0', borderBottom: '1px solid var(--line)' }}><div style={{ height: 8, width: `${w}%`, background: 'var(--line)', borderRadius: 3 }} /></td>
                            {pagePreviewTab === 'product' && <td style={{ padding: '4px 8px', borderBottom: '1px solid var(--line)', opacity: showUTList ? 1 : 0.35 }}><div style={{ height: 8, width: 28, background: 'var(--line)', borderRadius: 3 }} /></td>}
                            {pagePreviewTab === 'service' && <td style={{ padding: '4px 8px', borderBottom: '1px solid var(--line)' }}><div style={{ height: 8, width: 28, background: 'var(--line)', borderRadius: 3, marginLeft: 'auto' }} /></td>}
                            <td style={{ padding: '4px 0 4px 8px', borderBottom: '1px solid var(--line)' }}><div style={{ height: 8, width: 32, background: 'var(--line)', borderRadius: 3, marginLeft: 'auto' }} /></td>
                            <td style={{ padding: '4px 0 4px 8px', borderBottom: '1px solid var(--line)', opacity: showIGList ? 1 : 0.35 }}><div style={{ height: 8, width: 32, background: 'var(--line)', borderRadius: 3, marginLeft: 'auto' }} /></td>
                            <td style={{ padding: '4px 0 4px 8px', borderBottom: '1px solid var(--line)' }}><div style={{ height: 8, width: 32, background: 'var(--line)', borderRadius: 3, marginLeft: 'auto' }} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                    )
                  })()}

                  <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: '1px solid var(--line)', borderRadius: 6, opacity: 0.4, marginBottom: 12 }} />
                  <div style={{ display: 'flex', gap: 8, opacity: 0.4 }}>
                    <div style={{ height: 36, width: 80, background: 'var(--primary)', borderRadius: 6 }} />
                    <div style={{ height: 36, width: 60, background: 'var(--line)', borderRadius: 6 }} />
                  </div>
                </>
              ) : (
                /* Edit Product / Service — toggle between independent configs */
                <>
                  <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 12 }}>
                    {pagePreviewTab === 'service' ? 'Edit Service' : t('products.editProductTitle')}
                  </div>
                  <div className="seg-bar" style={{ marginBottom: 12 }}>
                    {(['product', 'service'] as const).map(tab => (
                      <button key={tab} onClick={() => setPagePreviewTab(tab)} className={pagePreviewTab === tab ? 'seg seg--lg active' : 'seg seg--lg'}>
                        {tab === 'product' ? 'Product' : 'Service'}
                      </button>
                    ))}
                  </div>

                  {/* One grid, in the form's order; hidden fields stay in place, dimmed. */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 8px', marginBottom: 12 }}>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>Select {pagePreviewTab === 'service' ? 'service' : 'product'}</div>
                    <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: '1px solid var(--line)', borderRadius: 6, opacity: 0.5 }} />
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>
                      {pagePreviewTab === 'service' ? t('products.serviceName') : t('products.productName')}
                    </div>
                    <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: '1px solid var(--line)', borderRadius: 6, opacity: 0.5 }} />
                  </div>

                  {(() => {
                    const cfg2 = pagePreviewTab === 'service' ? pageFieldConfigService : pageFieldConfig
                    const setCfg2 = pagePreviewTab === 'service' ? setPageFieldConfigService : setPageFieldConfig
                    const showCat = cfg2.product_category !== false
                    const showSub = cfg2.product_subcategory !== false
                    const catLabel = pagePreviewTab === 'service' ? 'Service category' : 'Product category'
                    const subLabel = pagePreviewTab === 'service' ? 'Service subcategory' : 'Product subcategory'
                    return (
                      <div style={{ display: 'contents' }}>
                        <div style={{ position: 'relative', opacity: showCat ? 1 : 0.35 }}>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>{catLabel}</div>
                          <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: `1px solid ${showCat ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6 }} />
                          <button onClick={() => setCfg2(prev => ({ ...prev, product_category: !showCat }))} style={{ position: 'absolute', top: 0, right: 0, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                            {showCat ? 'Hide' : 'Show'}
                          </button>
                        </div>
                        <div style={{ position: 'relative', opacity: showSub ? 1 : 0.35 }}>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>{subLabel}</div>
                          <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: `1px solid ${showSub ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6 }} />
                          <button onClick={() => setCfg2(prev => ({ ...prev, product_subcategory: !showSub }))} style={{ position: 'absolute', top: 0, right: 0, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                            {showSub ? 'Hide' : 'Show'}
                          </button>
                        </div>
                      </div>
                    )
                  })()}

                  {pagePreviewTab === 'product' && (() => {
                    const showSku = pageFieldConfig.sku !== false
                    const showBarcode = pageFieldConfig.barcode !== false
                    const showVariant = pageFieldConfig.variant !== false
                    const showVariant2 = pageFieldConfig.variant_2 !== false
                    return (
                      <div style={{ display: 'contents' }}>
                        <div style={{ position: 'relative', opacity: showVariant ? 1 : 0.35 }}>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>Variant</div>
                          <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: `1px solid ${showVariant ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6 }} />
                          <button onClick={() => setPageFieldConfig(prev => ({ ...prev, variant: !showVariant }))} style={{ position: 'absolute', top: 0, right: 0, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                            {showVariant ? 'Hide' : 'Show'}
                          </button>
                        </div>
                        <div style={{ position: 'relative', opacity: showVariant2 ? 1 : 0.35 }}>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>Variant 2</div>
                          <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: `1px solid ${showVariant2 ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6 }} />
                          <button onClick={() => setPageFieldConfig(prev => ({ ...prev, variant_2: !showVariant2 }))} style={{ position: 'absolute', top: 0, right: 0, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                            {showVariant2 ? 'Hide' : 'Show'}
                          </button>
                        </div>
                        <div style={{ position: 'relative', opacity: showSku ? 1 : 0.35 }}>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>Item ID / SKU</div>
                          <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: `1px solid ${showSku ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6 }} />
                          <button onClick={() => setPageFieldConfig(prev => ({ ...prev, sku: !showSku }))} style={{ position: 'absolute', top: 0, right: 0, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                            {showSku ? 'Hide' : 'Show'}
                          </button>
                        </div>
                        <div style={{ position: 'relative', opacity: showBarcode ? 1 : 0.35 }}>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>EAN / Barcode</div>
                          <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: `1px solid ${showBarcode ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6 }} />
                          <button onClick={() => setPageFieldConfig(prev => ({ ...prev, barcode: !showBarcode }))} style={{ position: 'absolute', top: 0, right: 0, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                            {showBarcode ? 'Hide' : 'Show'}
                          </button>
                        </div>
                      </div>
                    )
                  })()}


                  </div>

                  {pagePreviewTab === 'product' ? (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
                      {[t('products.servicePrice'), t('products.productCostUSD')].map(label => (
                        <div key={label}>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>{label}</div>
                          <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: '1px solid var(--line)', borderRadius: 6, opacity: 0.5 }} />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
                        {[t('products.duration'), t('products.servicePrice')].map(label => (
                          <div key={label}>
                            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>{label}</div>
                            <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: '1px solid var(--line)', borderRadius: 6, opacity: 0.5 }} />
                          </div>
                        ))}
                      </div>
                      <div style={{ marginBottom: 12 }}>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>{t('products.directServiceCost')}</div>
                        <div style={{ height: 36, background: 'var(--input-bg, #fff)', border: '1px solid var(--line)', borderRadius: 6, opacity: 0.5 }} />
                      </div>
                    </>
                  )}
                  {(() => {
                    const igCfg = pagePreviewTab === 'service' ? pageFieldConfigService : pageFieldConfig
                    const setIgCfg = pagePreviewTab === 'service' ? setPageFieldConfigService : setPageFieldConfig
                    const showIG = igCfg.input_goods !== false
                    return (
                      <div style={{ position: 'relative', opacity: showIG ? 1 : 0.35, marginBottom: 12, border: `1px solid ${showIG ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6, padding: '8px 10px' }}>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>▶ {t('products.inputGoods')}</div>
                        <button onClick={() => setIgCfg(prev => ({ ...prev, input_goods: !showIG }))} style={{ position: 'absolute', top: 6, right: 6, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                          {showIG ? 'Hide' : 'Show'}
                        </button>
                      </div>
                    )
                  })()}
                  {pagePreviewTab === 'product' && (() => {
                    const showUT = pageFieldConfig.unit_tracking !== false
                    return (
                      <div style={{ position: 'relative', opacity: showUT ? 1 : 0.35, marginBottom: 12, border: `1px solid ${showUT ? 'var(--color-success, #22c55e)' : 'var(--line)'}`, borderRadius: 6, padding: '8px 10px 4px' }}>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>Unit tracking</div>
                        {[40, 55, 65].map(w => (
                          <div key={w} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 5 }}>
                            <div style={{ width: 13, height: 13, borderRadius: '50%', border: '1px solid var(--line)', flexShrink: 0 }} />
                            <div style={{ height: 8, background: 'var(--line)', borderRadius: 3, opacity: 0.5, width: `${w}%` }} />
                          </div>
                        ))}
                        <button onClick={() => setPageFieldConfig(prev => ({ ...prev, unit_tracking: !showUT }))} style={{ position: 'absolute', top: 6, right: 6, height: 20, padding: '0 6px', fontSize: 10, borderRadius: 4 }}>
                          {showUT ? 'Hide' : 'Show'}
                        </button>
                      </div>
                    )
                  })()}
                  <div style={{ display: 'flex', gap: 8, opacity: 0.4 }}>
                    <div style={{ height: 36, width: 80, background: 'var(--primary)', borderRadius: 6 }} />
                    <div style={{ height: 36, width: 60, background: 'var(--line)', borderRadius: 6 }} />
                  </div>
                </>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <button className="primary" onClick={handleSavePageConfig} disabled={savingPageConfig} style={{ height: H, padding: '0 16px', fontSize: 13 }}>
                {savingPageConfig ? t('saving') : t('save')}
              </button>
              <button onClick={() => resetPageConfig(pageOverlay.pageId)} style={{ height: H, padding: '0 16px', fontSize: 13 }}>
                Reset to BT default
              </button>
              <button onClick={() => setPageOverlay(null)} style={{ height: H, padding: '0 16px', fontSize: 13 }}>{t('cancel')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
