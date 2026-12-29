// src/lib/tenantConfig.ts
// Controls HOW the app looks and behaves per tenant.
// DB controls WHO can access WHAT — this controls everything else.

export interface TenantConfig {
  payments: {
    showOrderSelection: boolean
    visibleCustomerPaymentTypes: string[] | null  // null = all visible (default)
    visiblePartnerPaymentTypes: string[] | null
    visibleSupplierPaymentTypes: string[] | null
    showPartnerTransfer: boolean
  }
  labels: {
    customer: string        // "Customer" | "Client" | "Member" etc
    customers: string       // plural
    order: string           // "Order" | "Job" | "Booking" etc
    orders: string          // plural
    directLabel: string           // display label for direct customers everywhere, e.g. "Direct" or "BLV"
  }
  ui: {
    showCostEffectiveness: boolean  // defined but not yet wired in UI
    requiresApproval: boolean       // defined but not yet wired in UI
    showOrderNumberInList: boolean
    showWelcomeModal: boolean
    showInfoIconsPages: boolean
    showInfoIconsReports: boolean
    showNavArrowsMobile: boolean
    showNavArrowsDesktop: boolean
    /** Refresh button in the top row (App.tsx PageTopRow); on by default */
    showRefreshMobile: boolean
    showRefreshDesktop: boolean
    showOwedToSuppliers: boolean
    compactCustomerOrderRows: boolean
    excludePartnerShareOrderRows: boolean
    revenueByPaymentDate: boolean
    excludeOrdersFromRevenue: boolean
    multipleOrderRows: boolean
    dashboardCards: string[]
    customerDetailShowNewOrder: boolean
    customerDetailShowNewPayment: boolean
    customerDetailShowNewInvoice: boolean
    customerDetailShowNewBooking: boolean
    customerDetailShowShareBooking: boolean
    customerDetailShowShareOrder: boolean
    customerDetailShowConversation: boolean
    customerDetailShowLog: boolean
    /** Purchase Orders from this customer (db/124); shown by default. */
    customerDetailShowPurchaseOrders: boolean
    /** Time report (Work log, db/125); shown while the Work log page is on for the account. */
    customerDetailShowTimeReport: boolean
    customerDetailShowProjects: boolean
    /** Supplier Detail buttons (Tenant Admin > UI Settings > Supplier Detail); all shown by default. */
    supplierDetailShowNewOrder: boolean
    supplierDetailShowNewPayment: boolean
    supplierDetailShowPurchaseOrders: boolean
    supplierDetailShowTimeline: boolean
    customerDetailOwedBreakdown: boolean
    /** Tenant Admin > Employees > Other: Time Entry as an expandable section under
     *  Time Approval, instead of its own page. See isTimePagesCombined(). */
    timeApprovalEntryCombined: boolean
    /** The three-way setting that replaced the boolean above: 'sections' is the
     *  old true, 'combined' is Time Reporting. Unset on tenants saved before it,
     *  which then fall back to the boolean. See getTimePagesLayout(). */
    timePagesLayout?: TimePagesLayout
    /** Tenant Admin > Employees > Other: the language ticked for a new employee on
     *  the external employee page. 'tenant' = the tenant's own language. */
    employeeLanguage?: EmployeeLanguageSetting
    /** Tenant Admin > Employees > Other: the external employee pages every
     *  pages available to employees; a page off here is off for everyone. Time
     *  reporting starts ticked per employee, pending orders unticked. */
    employeePages?: Partial<EmployeePages>
  }
  booking: {
    serviceTypeLabel: string         // e.g. "Lesson", "Session", "Appointment"
    bookingProviderName: string      // display name of connected provider, e.g. "SimplyBook"
    smsRemindersEnabled: boolean     // show/hide reminder settings UI
    showBookingParticipants: boolean // show participant management for group bookings
    paymentProvider: 'none' | 'stripe' | 'amp'  // payment provider for public booking page
  }
  invoice: {
    autoInvoiceNumber: boolean       // generate invoice number from dates + customer initials
    companyName: string | null
    companyAddress1: string | null
    companyAddress2: string | null
    companyPhone: string | null
    contactName: string | null
    enabledPaymentMethods: string[]
    bankName: string | null
    bankAccountName: string | null
    bankAccountNumber: string | null
    bankRoutingNumber: string | null
    achBankName: string | null
    achBranch: string | null
    achCityState: string | null
    achAccountNumber: string | null
    achAba: string | null
  }
  pages: {
    [pageKey: string]: {
      hiddenFields?: string[]
      visibleFields?: string[]
      fields?: Record<string, boolean>
    }
  }
  theme: {
    defaultSkin: 'default' | 'vintage' | 'pool' | 'miami' | 'jersey' | 'fika' | 'framayson'
    defaultMode: 'dark' | 'light'
    selectableSkins: ('default' | 'vintage' | 'pool' | 'miami' | 'jersey' | 'fika' | 'framayson')[]
    selectableModes: ('dark' | 'light')[]
  }
  special: {
    paymentProvidersDisabled: boolean
    /** Tenant Admin's New User button is active (set by a SuperAdmin, Special). */
    createUserEnabled: boolean
  }
  frontPageKey: string | null
}

export const defaultConfig: TenantConfig = {
  payments: {
    showOrderSelection: true,
    visibleCustomerPaymentTypes: null,
    visiblePartnerPaymentTypes: null,
    visibleSupplierPaymentTypes: null,
    showPartnerTransfer: false,
  },
  labels: {
    customer: 'Customer',
    customers: 'Customers',
    order: 'Order',
    orders: 'Orders',
    directLabel: 'Direct',
  },
  ui: {
    showCostEffectiveness: true,
    requiresApproval: false,
    showOrderNumberInList: true,
    showWelcomeModal: true,
    showInfoIconsPages: true,
    showInfoIconsReports: true,
    showNavArrowsMobile: true,
    showNavArrowsDesktop: true,
    showRefreshMobile: true,
    showRefreshDesktop: true,
    showOwedToSuppliers: true,
    compactCustomerOrderRows: true,
    excludePartnerShareOrderRows: false,
    revenueByPaymentDate: false,
    excludeOrdersFromRevenue: false,
    multipleOrderRows: true,
    dashboardCards: ['financials', 'charts'],
    customerDetailShowNewOrder: true,
    customerDetailShowNewPayment: true,
    customerDetailShowNewInvoice: false,
    customerDetailShowNewBooking: false,
    customerDetailShowShareBooking: false,
    customerDetailShowShareOrder: false,
    customerDetailShowConversation: true,
    customerDetailShowLog: false,
    customerDetailShowPurchaseOrders: true,
    customerDetailShowTimeReport: true,
    customerDetailShowProjects: true,
    supplierDetailShowNewOrder: true,
    supplierDetailShowNewPayment: true,
    supplierDetailShowPurchaseOrders: true,
    supplierDetailShowTimeline: true,
    customerDetailOwedBreakdown: false,
    timeApprovalEntryCombined: false,
  },
  booking: {
    serviceTypeLabel: 'Session',
    bookingProviderName: '',
    smsRemindersEnabled: false,
    showBookingParticipants: false,
    paymentProvider: 'none' as const,
  },
  invoice: {
    autoInvoiceNumber: false,
    companyName: null,
    companyAddress1: null,
    companyAddress2: null,
    companyPhone: null,
    contactName: null,
    enabledPaymentMethods: [],
    bankName: null,
    bankAccountName: null,
    bankAccountNumber: null,
    bankRoutingNumber: null,
    achBankName: null,
    achBranch: null,
    achCityState: null,
    achAccountNumber: null,
    achAba: null,
  },
  pages: {},
  theme: {
    defaultSkin: 'default',
    defaultMode: 'dark',
    selectableSkins: ['default', 'vintage'],
    selectableModes: ['dark', 'light'],
  },
  special: {
    paymentProvidersDisabled: false,
    createUserEnabled: false,
  },
  frontPageKey: null,
}

const tenantOverrides: Record<string, DeepPartial<TenantConfig>> = {
  // Tenant-specific overrides are now managed via DB (ui_config column on tenants table)
  // and edited through the UI Customization page in SuperAdmin.
}

export function getTenantConfig(tenantId: string | null | undefined): TenantConfig {
  if (!tenantId) return defaultConfig

  // Code-level overrides (backwards compat — removed once fully migrated to DB)
  const codeOverrides = tenantOverrides[tenantId]

  // Business-type defaults (from business_types.config_defaults, delivered on auth payload)
  let businessTypeOverrides: DeepPartial<TenantConfig> = {}
  // Per-tenant UI overrides (from tenants.ui_config)
  let dbOverrides: DeepPartial<TenantConfig> = {}
  try {
    const userData = JSON.parse(localStorage.getItem('userData') || '{}')
    if (userData.businessTypeConfig && typeof userData.businessTypeConfig === 'object') {
      businessTypeOverrides = userData.businessTypeConfig
    }
    if (userData.uiConfig && typeof userData.uiConfig === 'object') {
      dbOverrides = userData.uiConfig
    }
  } catch { /* ignore */ }

  // Merge order: platform defaults → business-type defaults → per-tenant overrides
  let result = defaultConfig
  if (codeOverrides) result = deepMerge(result, codeOverrides)
  if (Object.keys(businessTypeOverrides).length > 0) result = deepMerge(result, businessTypeOverrides)
  if (Object.keys(dbOverrides).length > 0) result = deepMerge(result, dbOverrides)
  return result
}

export type InventoryMode = 'manufacturing' | 'retail'

/**
 * How inventory is shown: 'manufacturing' splits stock into Pre-production and
 * Finished, 'retail' shows one In stock figure. The tenant's own choice
 * (tenants.ui_config.inventoryMode, Tenant Admin → Inventory) wins over the business
 * type's config_defaults.inventory_mode. Display only: stock is calculated the same.
 * Takes the auth user so pages re-render when refreshConfig() updates it.
 */
export function getInventoryMode(user: unknown): InventoryMode {
  const u = user as { uiConfig?: { inventoryMode?: unknown }; businessTypeConfig?: { inventory_mode?: unknown } } | null
  const own = u?.uiConfig?.inventoryMode
  if (own === 'manufacturing' || own === 'retail') return own
  return u?.businessTypeConfig?.inventory_mode === 'retail' ? 'retail' : 'manufacturing'
}

/**
 * Whether lines on not-delivered orders may be ticked "removed from inventory"
 * (Tenant Admin → Inventory; tenants.ui_config.inventoryEarlyRemoval, db/85).
 * Takes the auth user so pages re-render when refreshConfig() updates it.
 */
export function isEarlyRemovalEnabled(user: unknown): boolean {
  return (user as { uiConfig?: { inventoryEarlyRemoval?: unknown } } | null)?.uiConfig?.inventoryEarlyRemoval === true
}

/** Products whose stock a ticked order line can take: counted by stock rows, not
 *  services, input goods, add-ons, Refund/Discount or unit-tracked products (same as
 *  removableProductIds in netlify/functions/utils/order-stock.mjs). */
export function isStockRemovable(p: { name?: string; category?: string | null; product_kind?: string | null; unit_tracking?: string | null } | undefined): boolean {
  if (!p) return false
  return (p.category ?? 'product') === 'product'
    && (p.product_kind ?? 'standard') === 'standard'
    && (p.unit_tracking ?? 'none') === 'none'
    && (p.name ?? '').trim().toLowerCase() !== 'refund/discount'
}

export type TimePagesLayout = 'separate' | 'sections' | 'combined'

/** External employee pages (outside the app, opened from the employee's link).
 *  Mirrors netlify/functions/utils/employee-pages.mjs. */
export type EmployeePage = 'timeReporting' | 'pendingOrders' | 'workLog'
export type EmployeePages = Record<EmployeePage, boolean>
export const EMPLOYEE_PAGES: EmployeePage[] = ['timeReporting', 'pendingOrders', 'workLog']
const EMPLOYEE_PAGES_BUILTIN: EmployeePages = { timeReporting: true, pendingOrders: false, workLog: false }

/** The tenant's default pages, from a ui_config object (or the cached one). */
export function employeePageDefaultsFrom(ui: { employeePages?: Partial<EmployeePages> } | undefined): EmployeePages {
  const s = ui?.employeePages ?? {}
  const out = { ...EMPLOYEE_PAGES_BUILTIN }
  for (const k of EMPLOYEE_PAGES) if (typeof s[k] === 'boolean') out[k] = s[k] as boolean
  return out
}
export function getEmployeePageDefaults(tenantId: string | null | undefined): EmployeePages {
  return employeePageDefaultsFrom(getTenantConfig(tenantId).ui)
}
// What an employee has when the tenant has the page on and nothing is stored for
// them: time reporting ticked, pending orders unticked (given per employee).
const EMPLOYEE_PAGES_START: EmployeePages = { timeReporting: true, pendingOrders: false, workLog: false }

/** An employee's pages: only pages the tenant has on (the master switch); within
 *  those, what is stored for the employee, else EMPLOYEE_PAGES_START. Pass {} for
 *  a new employee. */
export function employeePagesOf(defaults: EmployeePages, overrides: unknown): EmployeePages {
  const o = (overrides && typeof overrides === 'object' ? overrides : {}) as Partial<EmployeePages>
  const out = { ...defaults }
  for (const k of EMPLOYEE_PAGES) {
    out[k] = defaults[k] === true && (typeof o[k] === 'boolean' ? o[k] as boolean : EMPLOYEE_PAGES_START[k])
  }
  return out
}

/** Languages of the external employee page (time reporting). */
export type EmployeeLanguage = 'en' | 'es'
export type EmployeeLanguageSetting = 'tenant' | EmployeeLanguage
export const EMPLOYEE_LANGUAGES: EmployeeLanguage[] = ['es', 'en']

/** The language ticked by default for a new employee. Mirrors
 *  netlify/functions/utils/employee-language.mjs: a tenant language the page does
 *  not have (e.g. Swedish) gives English. */
export function getNewEmployeeLanguage(
  tenantId: string | null | undefined,
  tenantLanguage: string | null | undefined,
): EmployeeLanguage {
  const setting = getTenantConfig(tenantId).ui.employeeLanguage
  if (setting === 'en' || setting === 'es') return setting
  const own = String(tenantLanguage || '').slice(0, 2).toLowerCase()
  return own === 'es' ? 'es' : 'en'
}

/** The tenant's chosen layout, whatever this user can access. */
export function getTenantTimePagesLayout(tenantId: string | null | undefined): TimePagesLayout {
  const ui = getTenantConfig(tenantId).ui
  if (ui.timePagesLayout === 'separate' || ui.timePagesLayout === 'sections' || ui.timePagesLayout === 'combined') {
    return ui.timePagesLayout
  }
  return ui.timeApprovalEntryCombined ? 'sections' : 'separate'
}

/**
 * How /time-approval is laid out for this user. A user without both features gets
 * 'separate': someone with just one keeps that page as it is.
 */
export function getTimePagesLayout(
  tenantId: string | null | undefined,
  hasFeature: (id: any) => boolean,
): TimePagesLayout {
  if (!(hasFeature('time-approval') && hasFeature('time-entry'))) return 'separate'
  return getTenantTimePagesLayout(tenantId)
}

/**
 * Whether Time Approval and Time Entry show as one page for this user. Only when
 * the user has both features: someone with just one keeps that page as it is.
 */
export function isTimePagesCombined(
  tenantId: string | null | undefined,
  hasFeature: (id: any) => boolean,
): boolean {
  return getTimePagesLayout(tenantId, hasFeature) !== 'separate'
}

// ---- Utility types and functions ----

type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P]
}

function deepMerge<T>(base: T, override: DeepPartial<T>): T {
  const result = { ...base }
  for (const key in override) {
    const val = override[key]
    if (val !== undefined && val !== null) {
      if (typeof val === 'object' && !Array.isArray(val)) {
        result[key] = deepMerge((base as any)?.[key], val as any)
      } else {
        result[key] = val as any
      }
    }
  }
  return result
}