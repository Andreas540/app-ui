// src/App.tsx
import MaintenanceGate from './components/MaintenanceGate'
import { Fragment, type ReactElement, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { NavLink, Link, Route, Routes, useLocation, useNavigate, Navigate } from 'react-router-dom'
import { RefreshIcon, ChevronIcon } from './components/RefreshIcon'
import { hasRefreshHandlers, runRefreshHandlers } from './lib/appRefresh'
import { useAuth } from './contexts/AuthContext'
import { useTranslation, Trans } from 'react-i18next'
import { DEFAULT_SHORTCUTS, ALL_SHORTCUTS, SHORTCUTS_EVENT, loadShortcuts, shortcutAvailable, useShortcutLetters } from './lib/shortcuts'
import { NAV_ITEMS, NAV_SECTIONS, getFeatureLabelKey } from './lib/navItems'
import { AVAILABLE_FEATURES, type FeatureId } from './lib/features'
import { getTenantConfig, isTimePagesCombined, getTimePagesLayout } from './lib/tenantConfig'
import { getAuthHeaders, listProducts, logPageView, type ProductWithCost } from './lib/api'
import QuickSalesCart, { type QuickSalesCartHandle } from './components/QuickSalesCart'
import { FRONT_PAGE_COMPONENTS } from './lib/frontPages'
import { applyTheme, getMode, getSkin } from './lib/theme'

import Dashboard from './pages/Dashboard'
import NewOrder from './pages/NewOrder'
import EditOrder from './pages/EditOrder'
import Customers from './pages/Customers'
import Settings from './pages/Settings'
import Payments from './pages/Payments'
import CreateCustomer from './pages/CreateCustomer'
import CustomerDetail from './pages/CustomerDetail'
import MergeCustomer from './pages/MergeCustomer'
import EditCustomer from './pages/EditCustomer'
import NewProduct from './pages/NewProduct'
import EditProduct from './pages/EditProduct'
import EditAddonProduct from './pages/EditAddonProduct'
import Partners from './pages/Partners'
import CreatePartner from './pages/CreatePartner'
import PartnerDetail from './pages/PartnerDetail'
import EditPartner from './pages/EditPartner'
import Login from './pages/Login'
import EditPayment from './pages/EditPayment'
import './print.css'
import CreateInvoicePage from './pages/CreateInvoice'
import InvoicePreview from './pages/InvoicePreview'
import PriceChecker from './pages/PriceChecker'
import Suppliers from './pages/Suppliers'
import CreateSupplier from './pages/CreateSupplier'
import NewOrderSupplier from './pages/NewOrderSupplier'
import SupplierDetail from './pages/SupplierDetail'
import EditOrderSupplier from './pages/EditOrderSupplier'
import NewCost from './pages/NewCost'
import CashManagementPage from './pages/CashManagementPage'
import CashOverviewPage from './pages/CashOverviewPage'
import Warehouse from './pages/Warehouse'
import SupplyChainOverview from './pages/SupplyChainOverview'
import NotDelivered from './pages/NotDelivered'
import SupplyTracking from './pages/SupplyTracking'
import TenantAdmin from './pages/TenantAdmin'
import BranchAdmin, { isBranchAdminOnly } from './pages/BranchAdmin'
import CustomerImportPage from './pages/CustomerImportPage'
import CustomerConversationPage from './pages/CustomerConversationPage'
import ConversationPortalPage from './pages/ConversationPortalPage'
import EditSupplier from './pages/EditSupplier'
import SuperAdmin from './pages/SuperAdmin'
import TenantCustomization from './pages/TenantCustomization'
import CustomerFormPage from './pages/CustomerFormPage'
import OrderFormPage from './pages/OrderFormPage'
import OrderPaidPage from './pages/OrderPaidPage'
import PayRedirectPage from './pages/PayRedirectPage'
import WidgetPreviewPage from './pages/WidgetPreviewPage'
import DashboardStore from './pages/DashboardStore'
import LaborProduction from './pages/LaborProduction'
import TimeEntry from './pages/TimeEntry'
import EmployeeManagement from './pages/EmployeeManagement'
import TimeApproval from './pages/TimeApproval'
import TimeApprovalEntryPage from './pages/TimeApprovalEntryPage'
import TimeReporting from './pages/TimeReporting'
import TimeEntrySimple from './pages/TimeEntrySimple'
import { useIdleTimeout, clearIdleActivity } from './hooks/useIdleTimeout'
import { useIdleLock, clearIdleLockActivity } from './hooks/useIdleLock'
import LockOverlay from './components/LockOverlay'
import TenantSwitcher from './components/TenantSwitcher'
import BranchBar from './components/BranchBar'
import { getViewableBranches, branchesForPage, branchesHiddenOnPage, featureForPath, pageInNoBranch } from './lib/branchView'
import ProductDetailModal from './components/ProductDetailModal'
import Contact from './pages/Contact'
import Messages from './pages/Messages'
import StatsLogs from './pages/StatsLogs'
import QuickSalesPage from './pages/QuickSalesPage'
import BookingDashboardPage from './pages/BookingDashboardPage'
import BookingPage from './pages/BookingPage'
import PublicOrderPage from './pages/PublicOrderPage'
import BookingsPage from './pages/BookingsPage'
import BookingCustomersPage from './pages/BookingCustomersPage'
import BookingPaymentsPage from './pages/BookingPaymentsPage'
import BookingDetailPage from './pages/BookingDetailPage'
import NewBookingPage from './pages/NewBookingPage'
import ReportsPage from './pages/ReportsPage'
import CustomerReportsPage from './pages/CustomerReportsPage'
import TimelineOverviewPage from './pages/TimelineOverviewPage'
import BizWizPage from './pages/BizWizPage'
import SimulationsPage from './pages/SimulationsPage'
import Search from './pages/Search'
import { API_BASE } from './lib/apiBase'

function apiBase() {
  return API_BASE
}

export default function App() {
  const location = useLocation()

  const isCustomerFormPath = useMemo(() =>
    (location.pathname || '/').startsWith('/customer-form'),
  [location.pathname])

  const isOrderFormPath = useMemo(() =>
    (location.pathname || '/').startsWith('/order-form'),
  [location.pathname])

  const isOrderPaidPath = useMemo(() =>
    (location.pathname || '/').startsWith('/order-paid'),
  [location.pathname])

  const isPayPath = useMemo(() =>
    (location.pathname || '/').startsWith('/pay/'),
  [location.pathname])

  const isWidgetPreviewPath = useMemo(() =>
    (location.pathname || '/').startsWith('/widget-preview'),
  [location.pathname])

  const isBookingPath = useMemo(() =>
    (location.pathname || '/').startsWith('/book/'),
  [location.pathname])

  const isPublicOrderPagePath = useMemo(() =>
    (location.pathname || '/').startsWith('/order/'),
  [location.pathname])

  const isConversationPortalPath = useMemo(() =>
    (location.pathname || '/').startsWith('/conversation/'),
  [location.pathname])

  const isEmployeePath = useMemo(() => {
  const p = location.pathname || '/'
  const hash = window.location.hash || ''

  // Only treat as employee path if:
  // 1. Starts with /time-entry-simple, OR
  // 2. Has /time-entry/ with something after it (the token)
  return p.startsWith('/time-entry-simple') ||
         p.match(/^\/time-entry\/.+/) !== null ||
         hash.includes('/time-entry-simple') ||
         hash.match(/\/time-entry\/.+/) !== null
}, [location.pathname])

  const [employeeMode, setEmployeeMode] = useState<null | boolean>(null)

  useEffect(() => {
    let alive = true

    async function decideEmployeeMode() {
      if (isCustomerFormPath || isOrderFormPath || isOrderPaidPath || isBookingPath || isPayPath || isConversationPortalPath || isPublicOrderPagePath) {
        if (alive) setEmployeeMode(false)
        return
      }
      if (isEmployeePath) {
        if (alive) setEmployeeMode(true)
        return
      }

      try {
        const base = apiBase()
        const res = await fetch(`${base}/api/employee-session`, {
          method: 'GET',
          credentials: 'include',
        })

        if (!alive) return

        if (res.ok) {
          const j = await res.json().catch(() => ({}))
          if (j?.active === true) {
            setEmployeeMode(true)
            return
          }
        }
      } catch {
        // ignore
      }

      if (alive) setEmployeeMode(false)
    }

    decideEmployeeMode()
    return () => {
      alive = false
    }
  }, [isEmployeePath, isCustomerFormPath, isOrderFormPath, isOrderPaidPath, isBookingPath, isConversationPortalPath, isPublicOrderPagePath])

  if (isCustomerFormPath) return <CustomerFormShell />
  if (isOrderFormPath) return <OrderFormShell />
  if (isOrderPaidPath) return <Routes><Route path="/order-paid/:orderId" element={<OrderPaidPage />} /></Routes>
  if (isPayPath) return <Routes><Route path="/pay/:token" element={<PayRedirectPage />} /></Routes>
  if (isWidgetPreviewPath) return <Routes><Route path="/widget-preview" element={<WidgetPreviewPage />} /></Routes>
  if (isBookingPath) return <BookingShell />
  if (isConversationPortalPath) return <ConversationPortalShell />
  if (isPublicOrderPagePath) return <PublicOrderPageShell />

  if (employeeMode === null) {
    return <div style={{ padding: 16, color: '#fff' }}>Loading…</div>
  }

  if (employeeMode === true) {
    return <EmployeeShell />
  }

  return <MainApp />
}

function EmployeeShell() {
  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        overflow: 'auto',
        background: 'var(--bg, #1a1a2e)',
        WebkitOverflowScrolling: 'touch',
      }}
    >
      <main className="content" style={{ padding: 16, minHeight: '100%' }}>
        <Routes>
          <Route path="/time-entry-simple/:token" element={<TimeEntrySimple />} />
          <Route path="/time-entry/:token" element={<TimeEntry />} />
          <Route path="/time-entry-simple" element={<TimeEntrySimple />} />
          <Route path="/time-entry" element={<TimeEntry />} />
          <Route path="*" element={<Navigate to="/time-entry-simple" replace />} />
        </Routes>
      </main>
    </div>
  )
}

function CustomerFormShell() {
  return (
    <Routes>
      <Route path="/customer-form/:token" element={<CustomerFormPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

function OrderFormShell() {
  return (
    <Routes>
      <Route path="/order-form/:token" element={<OrderFormPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

function BookingShell() {
  return (
    <Routes>
      <Route path="/book/:slug" element={<BookingPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

function ConversationPortalShell() {
  return (
    <Routes>
      <Route path="/conversation/:token" element={<ConversationPortalPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

function PublicOrderPageShell() {
  return (
    <Routes>
      <Route path="/order/:slug" element={<PublicOrderPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

// ── Page-view action mapping ───────────────────────────────────────────────────
const PAGE_ACTIONS: Record<string, string> = {
  '/search':                     'page_view_search',
  '/':                           'page_view_dashboard',
  '/customers':                  'page_view_customers',
  '/customers/new':              'page_view_create_customer',
  '/customers/:id':              'page_view_customer_detail',
  '/customers/:id/edit':         'page_view_edit_customer',
  '/customers/:id/conversation': 'page_view_customer_conversation',
  '/customers/merge':            'page_view_merge_customers',
  '/partners':                   'page_view_partners',
  '/partners/new':               'page_view_create_partner',
  '/partners/:id':               'page_view_partner_detail',
  '/partners/:id/edit':          'page_view_edit_partner',
  '/price-checker':              'page_view_price_checker',
  '/orders/new':                 'page_view_new_order',
  '/orders/:id/edit':            'page_view_edit_order',
  '/payments':                   'page_view_payments',
  '/payments/:id/edit':          'page_view_edit_payment',
  '/products/new':               'page_view_new_product',
  '/products/edit':              'page_view_edit_product',
  '/products/edit-addon':        'page_view_edit_addon_product',
  '/invoices/create':            'page_view_create_invoice',
  '/invoices/preview':           'page_view_invoice_preview',
  '/suppliers':                  'page_view_suppliers',
  '/suppliers/new':              'page_view_create_supplier',
  '/suppliers/:id':              'page_view_supplier_detail',
  '/suppliers/:id/edit':         'page_view_edit_supplier',
  '/supplier-orders/new':        'page_view_new_supplier_order',
  '/supplier-orders/:id/edit':   'page_view_edit_supplier_order',
  '/costs/new':                  'page_view_new_cost',
  '/cash/money-in-out':         'page_view_cash_money_in_out',
  '/cash/overview':             'page_view_cash_overview',
  '/reports':                    'page_view_reports',
  '/reports/customers':          'page_view_customer_reports',
  '/reports/timeline':           'page_view_timeline_overview',
  '/reports/simulations':        'page_view_simulations',
  '/reports/bizwiz':             'page_view_bizwiz',
  '/warehouse':                  'page_view_warehouse',
  '/supply-chain':               'page_view_supply_chain',
  '/not-delivered':              'page_view_not_delivered',
  '/supply-tracking':            'page_view_supply_tracking',
  '/labor-production':           'page_view_labor_production',
  '/time-entry':                 'page_view_time_entry',
  '/employees':                  'page_view_employees',
  '/time-approval':              'page_view_time_approval',
  '/settings':                   'page_view_settings',
  '/contact':                    'page_view_contact',
  // '/admin' is logged by TenantAdmin itself, once per tab (page_view_tenant_admin_<tab>).
  '/admin/import/customers':     'page_view_data_import_customers',
  '/super-admin':                'page_view_super_admin',
  '/tenant-customization':       'page_view_tenant_customization',
  '/messages':                   'page_view_messages',
  '/stats-logs':                 'page_view_stats_logs',
  '/bookings':                   'page_view_booking_dashboard',
  '/bookings/new':               'page_view_new_booking',
  '/bookings/list':              'page_view_bookings_list',
  '/bookings/:id':               'page_view_booking_detail',
  '/bookings/clients':           'page_view_booking_clients',
  '/bookings/payments':          'page_view_booking_payments',
  '/order/:slug':                'page_view_public_order_page',
  '/pos/quick-sales':            'page_view_pos_quick_sales',

}

function pathnameToAction(pathname: string): string | null {
  // Normalise dynamic segments (UUIDs and numeric IDs → :id)
  const normalised = pathname
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/\/\d+(?=\/|$)/g, '/:id')
  return PAGE_ACTIONS[normalised] ?? null
}

// Pages where you type: no refresh button there (a remount would throw away what
// you have entered). Everything else is a view page.
const NO_REFRESH: RegExp[] = [
  /\/new$/, /\/edit(\/|$)/, /\/edit-addon$/, /^\/customers\/merge/, /^\/admin/, /^\/super-admin/,
  /^\/tenant-customization/, /^\/settings/, /^\/pos\//, /^\/payments$/, /^\/costs\//, /^\/invoices\//,
  /^\/reports\/bizwiz/, /^\/reports\/simulations/, /^\/products\//, /^\/orders\//, /^\/supplier-orders\//,
  /^\/time-entry/, /^\/time-approval/, /^\/bookings\/new/, /^\/contact/, /^\/search/, /^\/price-checker/,
]
// Exceptions: pages that hold forms but reload only their lists, quietly
const REFRESH_ANYWAY: RegExp[] = [/^\/products\/new$/]
function refreshAvailable(path: string) {
  return REFRESH_ANYWAY.some(r => r.test(path)) || !NO_REFRESH.some(r => r.test(path))
}

const SPIN_MS = 500 // one full, fast turn

// The row above every page: ‹ back, ⟳ refresh, › forward (each per UI Settings).
// Refresh reloads the page's data: quietly where the page supports it
// (lib/appRefresh), otherwise by remounting the page.
/**
 * The row above every page: back arrow, branch selector, refresh, forward arrow.
 * The selector sits on the arrows' centre line and starts at the left edge of the
 * page below it (.page-narrow/.page-normal/.page-wide), measured live so it follows
 * each page's width, window resizes and loading states; it never overlaps the
 * arrows (on mobile both arrows are on the right, so it starts at the content edge).
 */
function useBranchSlot(rowRef: React.RefObject<HTMLDivElement | null>, leftRef: React.RefObject<HTMLElement | null>,
                       rightRef: React.RefObject<HTMLElement | null>, active: boolean) {
  const location = useLocation()
  const [slot, setSlot] = useState<{ left: number; maxWidth: number } | null>(null)
  useLayoutEffect(() => {
    const row = rowRef.current
    if (!row || !active) return
    const main = row.parentElement
    let frame = 0
    const measure = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const box = row.getBoundingClientRect()
        const page = main?.querySelector('.page-narrow, .page-normal, .page-wide') as HTMLElement | null
        const afterLeft = leftRef.current ? leftRef.current.getBoundingClientRect().right - box.left + 8 : 0
        const beforeRight = rightRef.current ? rightRef.current.getBoundingClientRect().left - box.left - 8 : box.width
        const pageLeft = page ? page.getBoundingClientRect().left - box.left : afterLeft
        const left = Math.round(Math.max(afterLeft, pageLeft))
        const maxWidth = Math.max(0, Math.round(beforeRight - left))
        setSlot(s => (s && s.left === left && s.maxWidth === maxWidth) ? s : { left, maxWidth })
      })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(row)
    if (main) ro.observe(main)
    // The page renders after the row (and again after loading): watch for it
    const mo = new MutationObserver(measure)
    if (main) mo.observe(main, { childList: true, subtree: true })
    window.addEventListener('resize', measure)
    return () => { cancelAnimationFrame(frame); ro.disconnect(); mo.disconnect(); window.removeEventListener('resize', measure) }
  }, [rowRef, leftRef, rightRef, active, location.pathname])
  return slot
}

function PageTopRow({ showArrows, showRefresh, onRemount, branchBar }: {
  showArrows: { mobile: boolean; desktop: boolean }
  showRefresh: { mobile: boolean; desktop: boolean }
  onRemount: () => void
  /** The branch selector (renders nothing with fewer than two branches) */
  branchBar?: ReactNode
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < 768)
  const [spinning, setSpinning] = useState(false)
  const rowRef = useRef<HTMLDivElement>(null)
  const leftRef = useRef<HTMLButtonElement>(null)
  const rightRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth < 768)
    window.addEventListener('resize', handler)
    return () => window.removeEventListener('resize', handler)
  }, [])
  const arrows = isMobile ? showArrows.mobile : showArrows.desktop
  const refresh = (isMobile ? showRefresh.mobile : showRefresh.desktop) && refreshAvailable(location.pathname)
  const slot = useBranchSlot(rowRef, leftRef, rightRef, !!branchBar)
  if (!arrows && !refresh && !branchBar) return null

  async function onRefresh() {
    if (spinning) return
    const started = Date.now()
    setSpinning(true)
    if (hasRefreshHandlers()) await runRefreshHandlers()
    else onRemount()
    // Stop on a whole turn so the icon ends where it started
    const elapsed = Date.now() - started
    const turns = Math.max(1, Math.ceil(elapsed / SPIN_MS))
    setTimeout(() => setSpinning(false), turns * SPIN_MS - elapsed)
  }

  const btnStyle: React.CSSProperties = {
    background: 'none', border: 'none', cursor: 'pointer',
    padding: '3px 6px', minWidth: 40, minHeight: 33,
    fontSize: 30, color: 'var(--text-secondary)',
    lineHeight: 1, display: 'flex', alignItems: 'center',
  }
  return (
    <div ref={rowRef} className="page-top-row">
      {/* Mobile: both arrows sit together on the right (back, a gap, forward), so the
          branch selector can start at the content's left edge (useBranchSlot). */}
      {arrows && !isMobile ? <button ref={leftRef} onClick={() => navigate(-1)} aria-label="Back" style={btnStyle}><ChevronIcon dir="left" /></button> : <span />}
      {branchBar && (
        <div className="page-top-row__branch"
          style={slot ? { left: slot.left, maxWidth: slot.maxWidth } : { visibility: 'hidden' }}>
          {branchBar}
        </div>
      )}
      <div ref={rightRef} style={{ display: 'flex', alignItems: 'center' }}>
        {refresh && (
          <button onClick={onRefresh} aria-label="Refresh" title="Refresh"
            style={{ ...btnStyle, justifyContent: 'center', marginRight: -6 }}>
            {/* Arrows and icon are all drawn centred in 22px, so their centres line
                up exactly in every browser */}
            <span className={`refresh-spin${spinning ? ' refresh-spin--on' : ''}`}><RefreshIcon size={22} /></span>
          </button>
        )}
        {arrows && isMobile && <button onClick={() => navigate(-1)} aria-label="Back" style={{ ...btnStyle, justifyContent: 'center', marginRight: 12 }}><ChevronIcon dir="left" /></button>}
        {arrows && <button onClick={() => navigate(1)} aria-label="Forward" style={{ ...btnStyle, justifyContent: 'flex-end' }}><ChevronIcon dir="right" /></button>}
      </div>
    </div>
  )
}

function MainApp() {
  const { t } = useTranslation('navigation')
  const { t: ti, ready: tiReady } = useTranslation('info')
  const { t: tc, i18n } = useTranslation('common')
  const location = useLocation()
  const navigate = useNavigate()
  const [navOpen, setNavOpen] = useState(false)
  // Bumped by the refresh button on pages without a quiet reload: remounts the page
  const [routesKey, setRoutesKey] = useState(0)
  const [showWelcome, setShowWelcome] = useState(true)
  const [showWelcomeModal, setShowWelcomeModal] = useState(() => !localStorage.getItem('welcomeDismissed') && !sessionStorage.getItem('welcomeClosed'))
  const [userName, setUserName] = useState('')
  const [selectedShortcuts, setSelectedShortcuts] = useState<string[]>(DEFAULT_SHORTCUTS)

  // Letters from the menu names in the current language (same as App Settings)
  const translatedShortcuts = useShortcutLetters()
  // App Settings saved (name, hidden menu items): re-render without a reload
  const [, setSettingsTick] = useState(0)

  const [externalEvents, setExternalEvents] = useState<any[]>([])
  const [externalSeenAt, setExternalSeenAt] = useState<number>(() => Number(localStorage.getItem('externalSeenAt') || '0'))
  const [showExternalOverlay, setShowExternalOverlay] = useState(false)

  const [barcodeModalBarcode, setBarcodeModalBarcode] = useState<string | null>(null)
  const [barcodeFoundProduct, setBarcodeFoundProduct] = useState<ProductWithCost | null>(null)
  const [barcodeActionProduct, setBarcodeActionProduct] = useState<ProductWithCost | null>(null)

  const cartRef = useRef<QuickSalesCartHandle>(null)

  const barcodeBufferRef = useRef('')
  const barcodeLastTimeRef = useRef(0)
  const cachedProductsRef = useRef<ProductWithCost[] | null>(null)
  const pendingScanRef = useRef<string | null>(null)
  const pathnameRef = useRef(location.pathname)
  const barcodeFeatureEnabledRef = useRef(true)

  const [availableTenants, setAvailableTenants] = useState<Array<{ id: string; name: string; display_name: string; role: string }>>([])
  const [activeTenantId, setActiveTenantId] = useState<string | null>(localStorage.getItem('activeTenantId'))
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem('nav_collapsed') || '{}') } catch { return {} }
  })

  const { isAuthenticated, user, logout: authLogout, hasFeature, verifyAuth, pinLock, isLocked, lock } = useAuth()

  // When impersonating a specific tenant user, use their role for nav/route guards
  // so we see exactly what they see. user.role stays 'super_admin' so TenantSwitcher stays visible.
  const effectiveRole = user?.impersonatingUser?.role ?? user?.role
  // A branch admin who is not an account admin gets Tenant Admin with only their
  // branch's settings (pages/BranchAdmin.tsx).
  const branchAdminOnly = isBranchAdminOnly(effectiveRole)

  const [legacyUserLevel, setLegacyUserLevel] = useState<'admin' | 'inventory' | null>(
    (localStorage.getItem('userLevel') as 'admin' | 'inventory') || null
  )

  const isLoggedIn = isAuthenticated || legacyUserLevel !== null

  // Re-resolve and re-apply the theme whenever the logged-in identity changes.
  // Login happens via SPA navigation (no page reload), so without this the
  // DOM would keep showing whichever theme was resolved at the last full
  // page load — e.g. a previous tenant's vintage skin bleeding into a new
  // tenant's session. Logout/tenant-switch already force a full reload
  // elsewhere, but this keeps every transition correct regardless.
  // user.branches: a branch's new theme or name arrives with the next verify.
  useEffect(() => {
    applyTheme(getMode(), getSkin())
  }, [user?.tenantId, user?.id, JSON.stringify(user?.branches ?? []), isLoggedIn])

  // Business-type front page — shown once per browser session right after
  // login, before the dashboard. Cleared on logout so it reappears next login.
  const [frontPageDismissed, setFrontPageDismissed] = useState(
    () => sessionStorage.getItem('frontPageDismissed') === '1'
  )

  // A SuperAdmin viewing a tenant reads that tenant's real PIN Lock policy (so Tenant
  // Admin can show and edit it) but is deliberately not subject to it — the tenant's
  // idle lock covers the tenant's staff, not a support session. The server sets
  // `enforced`; we do NOT test user.role here, because public.users.role can hold
  // 'super_admin' for an ordinary tenant user and that would disable their lock.
  // Only an explicit false disables, so a config cached before `enforced` existed locks.
  const pinLockActive = !!(pinLock?.enabled && pinLock?.enforced !== false)

  // Hard logout after idle. The same period whether or not PIN lock is on: the
  // PIN overlay is a convenience for stepping away for a minute, not a reason to
  // leave a session alive for hours. Coming back to a machine that has been idle
  // this long means logging in again, PIN or no PIN.
  //
  // Per tenant, from Tenant Admin > Security (db/77_security_settings.sql).
  // 90 minutes when nothing is configured, or when this session's cached config
  // predates the setting.
  const hardLogoutMs = (pinLock?.idleLogoutMinutes ?? 90) * 60 * 1000
  useIdleTimeout({
    timeoutMs: hardLogoutMs,
    enabled: isAuthenticated,
    // While the PIN overlay is up, the clock keeps running but taps on it do not
    // count as working — otherwise anything brushing the keyboard would hold a
    // locked session open indefinitely. Entering the PIN unlocks and restarts it.
    paused: isLocked,
    userKey: user?.id ?? null,
    onTimeout: () => {
      console.log('Auto-logout due to inactivity')
      handleLogout(null)
    },
  })

  // Soft lock: show PIN overlay after tenant-configured idle period
  useIdleLock({
    enabled: !!(isAuthenticated && pinLockActive),
    idleLockMinutes: pinLock?.idleLockMinutes ?? 15,
    isLocked,
    userKey: user?.id ?? null,
    onLock: lock,
  })

  const handleLogout = async (logAction: string | null = 'logout_active') => {
    if (logAction) {
      try {
        const base = apiBase()
        await fetch(`${base}/api/log-activity`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({ action: logAction }),
        })
      } catch {}
    }

    try {
      authLogout()
    } catch {}

    setLegacyUserLevel(null)
    localStorage.removeItem('userLevel')
    localStorage.removeItem('authToken')
    localStorage.removeItem('activeTenantId')
    sessionStorage.removeItem('frontPageDismissed')
    // So the next person to log in on this browser starts fresh idle clocks
    // rather than inheriting this one's.
    clearIdleActivity(user?.id ?? null)
    clearIdleLockActivity(user?.id ?? null)

    window.location.href = '/login'
  }

  // Periodically verify the token so expired sessions redirect to login
  // without waiting for the idle timeout or an API call to fail.
  // verifyAuthRef avoids stale closure without restarting the interval on every render.
  const verifyAuthRef = useRef(verifyAuth)
  useEffect(() => { verifyAuthRef.current = verifyAuth })
  useEffect(() => {
    if (!isAuthenticated) return
    const id = setInterval(async () => {
      if (isLocked) return // skip verify while PIN lock overlay is showing
      const valid = await verifyAuthRef.current()
      if (!valid) window.location.href = '/login'
    }, 5 * 60 * 1000) // every 5 minutes
    // Also on return to the app (tab shown again, phone unlocked), at most once a
    // minute: pages and permissions changed by an admin meanwhile then show in the
    // menu without a refresh or waiting for the 5-minute check.
    let lastVisibleCheck = 0
    const onVisible = async () => {
      if (document.hidden || isLocked) return
      if (Date.now() - lastVisibleCheck < 60 * 1000) return
      lastVisibleCheck = Date.now()
      const valid = await verifyAuthRef.current()
      if (!valid) window.location.href = '/login'
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [isAuthenticated, isLocked])

  // Back in view (phone unlocked, tab or window switched back to): pages that can
  // reload quietly do so (at most once per 5 s, against rapid flipping), so a device picked up after another
  // was used shows current data. Never remounts: that could lose typed input.
  useEffect(() => {
    if (!isLoggedIn) return
    let last = Date.now()
    const onBack = () => {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - last < 5_000) return
      last = Date.now()
      void runRefreshHandlers()
    }
    document.addEventListener('visibilitychange', onBack)
    window.addEventListener('focus', onBack)
    return () => {
      document.removeEventListener('visibilitychange', onBack)
      window.removeEventListener('focus', onBack)
    }
  }, [isLoggedIn])

  // Keep pathname ref in sync for the barcode scanner (avoids re-registering listener on nav)
  useEffect(() => { pathnameRef.current = location.pathname }, [location.pathname])


  // Keep barcode feature gate in sync with tenant config
  useEffect(() => {
    const fields = getTenantConfig(user?.tenantId).pages?.['new-product']?.fields ?? {}
    barcodeFeatureEnabledRef.current = fields.barcode !== false
  }, [user?.tenantId])

  // Shared cache loader — called on mount, on tab return, on product-saved, and
  // as a retry when a scan arrives before the cache is ready.
  const loadProductCache = () => {
    listProducts().then(({ products }) => {
      cachedProductsRef.current = products
      if (pendingScanRef.current) {
        processBarcodeResult(pendingScanRef.current)
        pendingScanRef.current = null
      }
    }).catch(() => {})
  }

  useEffect(() => {
    if (!isLoggedIn) return
    loadProductCache()
  }, [isLoggedIn])

  useEffect(() => {
    try {
      const saved = localStorage.getItem('userSettings')
      if (saved) {
        const settings = JSON.parse(saved)
        const loadedName = settings.userName || 'User'
        setUserName(loadedName)
      } else {
        setUserName('User')
      }
    } catch {
      setUserName('User')
    }

    const timer = setTimeout(() => setShowWelcome(false), 5000)
    return () => clearTimeout(timer)
  }, [])

  // The shortcuts shown: saved ones this person has the page for (same rule as App Settings)
  const visibleShortcuts = selectedShortcuts.filter(id => shortcutAvailable(id, hasFeature, user?.impersonatingUser?.role ?? user?.role))

  // Shortcuts are the person's own in this account (db/119), from the server: loaded
  // again whenever who is logged in, or who is impersonated, changes.
  const shortcutOwner = `${user?.tenantId ?? ''}:${user?.impersonatingUser?.id ?? user?.id ?? ''}`
  useEffect(() => {
    if (!isLoggedIn || !user) { setSelectedShortcuts(DEFAULT_SHORTCUTS); return }
    let live = true
    loadShortcuts().then(list => { if (live) setSelectedShortcuts(list) })
    return () => { live = false }
  }, [isLoggedIn, shortcutOwner])

  // Saved in App Settings: shortcuts arrive with the event; name and hidden menu
  // items are re-read from this browser.
  useEffect(() => {
    const onShortcuts = (e: Event) => setSelectedShortcuts((e as CustomEvent).detail ?? [])
    const onSettings = () => {
      try { setUserName(JSON.parse(localStorage.getItem('userSettings') || '{}').userName || 'User') } catch {}
      setSettingsTick(n => n + 1)
    }
    window.addEventListener(SHORTCUTS_EVENT, onShortcuts)
    window.addEventListener('user-settings-change', onSettings)
    return () => {
      window.removeEventListener(SHORTCUTS_EVENT, onShortcuts)
      window.removeEventListener('user-settings-change', onSettings)
    }
  }, [])

  useEffect(() => {
    if (!isAuthenticated || !user) return

    const loadTenants = async () => {
      try {
        const base = apiBase()
        const token = localStorage.getItem('authToken')

        const res = await fetch(`${base}/api/user-tenants`, {
          headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        })

        if (res.ok) {
          const data = await res.json()
          setAvailableTenants(data.tenants || [])

          if (!activeTenantId) {
            // login() may have already written activeTenantId to localStorage
            // after this component mounted (state init) — read it fresh here.
            const storedId = localStorage.getItem('activeTenantId')
            if (storedId) {
              setActiveTenantId(storedId)
            } else if (data.tenants.length > 0) {
              const firstTenantId = data.tenants[0].id
              setActiveTenantId(firstTenantId)
              localStorage.setItem('activeTenantId', firstTenantId)
              // Reload once after first tenant is set (prevents iOS using the default icon)
              if (!localStorage.getItem('didPostLoginReload')) {
                localStorage.setItem('didPostLoginReload', '1')
                window.location.reload()
              }
            }
          }

        }
      } catch (e) {
        console.error('Failed to load tenants:', e)
      }
    }

    loadTenants()
  }, [isAuthenticated, user])

  // ── External events polling ──────────────────────────────────────────────────
  useEffect(() => {
    if (!isLoggedIn) return
    const fetchEvents = async () => {
      try {
        const base = apiBase()
        const res = await fetch(`${base}/api/external-events`, { headers: getAuthHeaders() })
        if (res.ok) {
          const data = await res.json()
          setExternalEvents(data.events || [])
        }
      } catch {}
    }
    fetchEvents()
    const id = setInterval(fetchEvents, 60 * 1000)
    return () => clearInterval(id)
  }, [isLoggedIn])

  const processBarcodeResult = (buf: string) => {
    const found = cachedProductsRef.current!.find(p => p.barcode === buf)
    if (found) {
      if (pathnameRef.current === '/products/new') setBarcodeFoundProduct(found)
      else if (pathnameRef.current === '/warehouse') window.dispatchEvent(new CustomEvent('barcode-warehouse-product', { detail: { productId: found.id } }))
      else if (pathnameRef.current === '/orders/new') window.dispatchEvent(new CustomEvent('barcode-order-product', { detail: { productId: found.id } }))
      else if (pathnameRef.current === '/price-checker') window.dispatchEvent(new CustomEvent('barcode-price-checker-product', { detail: { productId: found.id } }))
      else if (pathnameRef.current === '/pos/quick-sales' || cartRef.current?.isActive) cartRef.current?.addToCart(found)
      else setBarcodeActionProduct(found)
    } else {
      setBarcodeModalBarcode(buf)
    }
  }

  // ── Global barcode scanner ───────────────────────────────────────────────────
  useEffect(() => {
    if (!isLoggedIn) return

    const handleFocusin = (e: FocusEvent) => {
      const tag = ((e.target as Element)?.tagName ?? '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        barcodeBufferRef.current = ''
      }
    }
    const handleFocusout = (e: FocusEvent) => {
      const tag = ((e.target as Element)?.tagName ?? '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        barcodeBufferRef.current = ''
      }
    }

    const handleKeydown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName ?? '').toLowerCase()
      const activeEl = document.activeElement as HTMLElement | null
      const isBarcodeSearch = activeEl?.dataset?.barcodeSearch != null
      if ((tag === 'input' || tag === 'textarea') && !isBarcodeSearch) return
      // Skip modifier combos (shortcuts)
      if (e.ctrlKey || e.metaKey || e.altKey) return
      // Skip if barcode field is disabled for this tenant
      if (!barcodeFeatureEnabledRef.current) return
      const now = Date.now()
      const gap = now - barcodeLastTimeRef.current

      if (e.key === 'Enter') {
        const buf = barcodeBufferRef.current
        barcodeBufferRef.current = ''
        barcodeLastTimeRef.current = 0
        // Only treat as barcode if ≥4 chars accumulated rapidly before Enter
        if (buf.length >= 4) {
          e.preventDefault()
          if (isBarcodeSearch && activeEl) {
            const found = cachedProductsRef.current?.find(p => p.barcode === buf) ?? null
            window.dispatchEvent(new CustomEvent('barcode-search-scan', {
              detail: { barcode: buf, productId: found?.id ?? null, productName: found?.name ?? null, component: activeEl.dataset.barcodeSearch }
            }))
            activeEl.blur()
          } else {
            if (activeEl?.tagName.toLowerCase() === 'select') {
              (activeEl as HTMLSelectElement).value = ''
            }
            activeEl?.blur()
            if (cachedProductsRef.current) {
              processBarcodeResult(buf)
            } else {
              pendingScanRef.current = buf
              loadProductCache() // retry if initial load failed or cache is gone
            }
          }
        }
        return
      }

      // Only accumulate printable single characters
      if (e.key.length !== 1) return

      if (gap > 100) {
        barcodeBufferRef.current = e.key
      } else {
        barcodeBufferRef.current += e.key
      }
      barcodeLastTimeRef.current = now
    }

    const handleProductSaved = () => loadProductCache()

    const handleVisibilityChange = () => {
      if (!document.hidden) loadProductCache()
    }

    window.addEventListener('keydown', handleKeydown)
    window.addEventListener('focusin', handleFocusin)
    window.addEventListener('focusout', handleFocusout)
    window.addEventListener('product-saved', handleProductSaved)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      window.removeEventListener('keydown', handleKeydown)
      window.removeEventListener('focusin', handleFocusin)
      window.removeEventListener('focusout', handleFocusout)
      window.removeEventListener('product-saved', handleProductSaved)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [isLoggedIn, navigate])

  const handleExternalBadgeClick = () => {
    const now = Date.now()
    setExternalSeenAt(now)
    localStorage.setItem('externalSeenAt', String(now))
    setShowExternalOverlay(true)
  }

  // ── Page-view logging ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!isLoggedIn) return
    // Skip logging if the user is about to be redirected away from this page
    // (e.g. navigating to "/" without dashboard access triggers an auto-redirect)
    if (location.pathname === '/' && !hasFeature('dashboard')) return
    let action = pathnameToAction(location.pathname)
    if (!action) return
    // With the Combined layout, /time-approval is the Time Reporting page.
    if (action === 'page_view_time_approval' && getTimePagesLayout(activeTenantId, hasFeature) === 'combined') {
      action = 'page_view_time_reporting'
    }
    logPageView(action)
  }, [location.pathname, isLoggedIn, hasFeature, activeTenantId])

  // Start page: the Dashboard for anyone who has it. Otherwise the first page the
  // user can see in the menu, top to bottom (NAV_SECTIONS order, NAV_ITEMS within
  // each), skipping pages they have hidden from their menu. Search is a tool, not
  // a page to land on, so it is skipped. If every menu page is hidden, the first
  // accessible one is used anyway.
  useEffect(() => {
    if (location.pathname !== '/' || hasFeature('dashboard') || !user) return
    const hidden: Set<string> = (() => {
      try { return new Set<string>(JSON.parse(localStorage.getItem('userSettings') || '{}').hiddenNavItems || []) } catch { return new Set<string>() }
    })()
    const timeCombined = isTimePagesCombined(activeTenantId, hasFeature)
    const sectionOrder = ['top', ...NAV_SECTIONS.map(s => s.id)]
    const menuOrder = sectionOrder.flatMap(sec => NAV_ITEMS.filter(i => i.section === sec))
      .filter(i => i.id !== 'search' && !(timeCombined && i.id === 'time-entry'))
      .filter(i => hasFeature(i.id as FeatureId) && AVAILABLE_FEATURES[i.id as FeatureId])
    const start = menuOrder.find(i => !hidden.has(i.id)) ?? menuOrder[0]
    if (start) {
      window.location.href = AVAILABLE_FEATURES[start.id as FeatureId].route
    } else if (effectiveRole === 'tenant_admin' || effectiveRole === 'super_admin') {
      window.location.href = '/admin'
    } else {
      window.location.href = '/contact'
    }
  }, [location.pathname, user, hasFeature, activeTenantId, effectiveRole])

  if (!isLoggedIn) return <Login />

  const frontPageKey = getTenantConfig(user?.tenantId).frontPageKey
  const FrontPage = frontPageKey ? FRONT_PAGE_COMPONENTS[frontPageKey] : null
  if (FrontPage && !frontPageDismissed && effectiveRole !== 'super_admin') {
    return <FrontPage onContinue={() => {
      sessionStorage.setItem('frontPageDismissed', '1')
      setFrontPageDismissed(true)
    }} />
  }

  const handleTenantSwitch = async () => {
    if (availableTenants.length <= 1) return

    const currentIndex = availableTenants.findIndex(t => t.id === activeTenantId)
    const nextIndex = (currentIndex + 1) % availableTenants.length
    const nextTenant = availableTenants[nextIndex]

    localStorage.setItem('activeTenantId', nextTenant.id)

    try {
      const base = apiBase()
      const token = localStorage.getItem('authToken')

      const res = await fetch(`${base}/api/auth-verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Active-Tenant': nextTenant.id,
        },
        body: JSON.stringify({ token }),
      })

      if (res.ok) {
        const data = await res.json()
        if (data.user) localStorage.setItem('userData', JSON.stringify(data.user))
      }
    } catch (e) {
      console.error('Failed to refresh user data:', e)
    }

    window.location.reload()
  }

  const currentTenant = availableTenants.find(t => t.id === activeTenantId)
  // A SuperAdmin has no membership, so no currentTenant: tenantDisplayName carries the app name.
  const currentTenantName = currentTenant?.display_name || currentTenant?.name || user?.tenantDisplayName || user?.tenantName || 'My Biz'

  return (
    <div className="app">
    <MaintenanceGate />  {/* 👈 ADD HERE */}
      <LockOverlay />
      <header className="topbar">        
        <div className="brand">
          <button className="hamburger" aria-label="Toggle menu" onClick={() => setNavOpen(v => !v)}>
            <span></span>
            <span></span>
            <span></span>
          </button>
          {(() => {
            const total  = externalEvents.length
            const unread = externalEvents.filter(e => new Date(e.created_at).getTime() > externalSeenAt).length
            if (total === 0) return null
            const isNew = unread > 0
            return (
              <button
                onClick={handleExternalBadgeClick}
                style={{
                  position: 'absolute', top: 6, left: 6,
                  width: 28, height: 28, borderRadius: '50%',
                  background: isNew ? '#22c55e' : '#9ca3af',
                  border: 'none', cursor: 'pointer',
                  color: '#fff', fontSize: 12, fontWeight: 700,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  zIndex: 10, padding: 0, lineHeight: 1,
                  transition: 'background 0.3s',
                }}
                aria-label={tc('externalEvents.title')}
              >
                {(isNew ? unread : total) > 9 ? '9+' : (isNew ? unread : total)}
              </button>
            )
          })()}

          <div
            className="brand-title"
            onClick={handleTenantSwitch}
            style={{
              cursor: availableTenants.length > 1 ? 'pointer' : 'default',
              userSelect: 'none',
            }}
            title={availableTenants.length > 1 ? 'Click to switch tenant' : ''}
          >
            <div
              style={{
                transform: showWelcome ? 'translateY(0)' : 'translateY(-100%)',
                transition: 'transform 0.6s ease-in-out',
                position: 'absolute',
                width: '100%',
              }}
            >
              {t('welcome', { name: userName })}
            </div>
            <div
              style={{
                transform: showWelcome ? 'translateY(100%)' : 'translateY(0)',
                transition: 'transform 0.6s ease-in-out',
                position: 'absolute',
                width: '100%',
              }}
            >
              {currentTenantName}
            </div>
          </div>
        </div>

        <div className="quick-buttons" aria-label="Quick navigation">
  {user?.businessType !== 'physical_store' && (
    visibleShortcuts.length === 0
      ? <NavLink to="/settings" className="add-quick-nav-link" onClick={() => setNavOpen(false)}>{t('addQuickNavigation')}</NavLink>
      : visibleShortcuts.map(featureId => {
          const shortcut = ALL_SHORTCUTS.find(s => s.id === featureId)
          if (!shortcut) return null
          const translated = translatedShortcuts.get(featureId as any)
          return (
            <NavLink
              key={featureId}
              to={shortcut.route}
              end={shortcut.route === '/'}
              className={({ isActive }) => `icon-btn ${isActive ? 'active' : ''}`}
              title={translated?.label ?? shortcut.label}
              onClick={() => setNavOpen(false)}
            >
              {translated?.letter ?? shortcut.letter}
            </NavLink>
          )
        })
  )}
</div>
      </header>

      {navOpen && <div className="scrim" onClick={() => setNavOpen(false)} />}

      <div className="layout">
        <nav className={`nav ${navOpen ? 'open' : ''}`}>
          {(() => {
            const hiddenNav: Set<string> = (() => {
              try { return new Set<string>(JSON.parse(localStorage.getItem('userSettings') || '{}').hiddenNavItems || []) } catch { return new Set<string>() }
            })()
            // On the combined page Time Entry lives under Time Approval, so it has no
            // menu item of its own. The /time-entry route stays for links and shortcuts.
            const timeCombined = isTimePagesCombined(activeTenantId, hasFeature)
            const canAccess = (featureId: string) =>
              hasFeature(featureId as any) && !hiddenNav.has(featureId) &&
              !(timeCombined && featureId === 'time-entry')

            if (user?.businessType === 'physical_store') {
              return (
                <>
                  {canAccess('dashboard') && (
                    <NavLink to="/" onClick={() => setNavOpen(false)}>
                      {t('storeDashboard')}
                    </NavLink>
                  )}
                  {canAccess('settings') && (
                    <NavLink to="/settings" onClick={() => setNavOpen(false)}>
                      {t('settings')}
                    </NavLink>
                  )}
                  <button
                    onClick={() => handleLogout()}
                    style={{
                      background: 'transparent',
                      border: '1px solid var(--muted)',
                      color: 'var(--muted)',
                      padding: '10px 12px',
                      borderRadius: '10px',
                      cursor: 'pointer',
                      marginTop: '8px',
                      width: '75%',
                    }}
                  >
                    {t('logout')}
                  </button>
                </>
              )
            }

            const toggleSection = (id: string) => {
              setCollapsed(prev => {
                const next = { ...prev, [id]: !prev[id] }
                localStorage.setItem('nav_collapsed', JSON.stringify(next))
                return next
              })
            }
            const sectionHeader = (id: string, label: string, first = false) => (
              <button
                onClick={() => toggleSection(id)}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  width: '100%', background: 'transparent', border: 'none', cursor: 'pointer',
                  fontWeight: 700, color: 'var(--text)', fontSize: 15,
                  marginTop: first ? 8 : 16, marginBottom: collapsed[id] ? 0 : 8,
                  paddingBottom: 8, borderBottom: '1px solid var(--line)',
                  textAlign: 'left', padding: '0 0 8px 0',
                }}
              >
                <span>{label}</span>
                <span style={{ fontSize: 'var(--expand-icon-size)', opacity: 0.6 }}>{collapsed[id] ? '▶' : '▼'}</span>
              </button>
            )

            // BizWiz has a custom image link instead of a text NavLink
            const customNavRender: Partial<Record<string, () => ReactElement>> = {
              bizwiz: () => (
                <NavLink to="/reports/bizwiz" onClick={() => setNavOpen(false)} style={{ padding: '6px 12px 4px 7px' }}>
                  <img src="/images/bizwiz_ai_dark.svg"  alt={t('reportsBizWiz')} className="bizwiz-logo-dark"  style={{ height: 40, width: 'auto' }} />
                  <img src="/images/bizwiz_ai_light.svg" alt=""                   className="bizwiz-logo-light" style={{ height: 40, width: 'auto' }} />
                </NavLink>
              ),
            }

            // Sections visible to this user (admin handled separately below)
            const visibleSections = NAV_SECTIONS.filter(s => {
              if (s.id === 'admin') return false
              if (s.alwaysShow) return true
              return NAV_ITEMS.filter(i => i.section === s.id).some(i => canAccess(i.id))
            })

            return (
              <>
                {/* Top-level items (no section header) */}
                {NAV_ITEMS.filter(i => i.section === 'top' && canAccess(i.id)).map(item => {
                  const feat = AVAILABLE_FEATURES[item.id as FeatureId]
                  if (!feat) return null
                  return (
                    <NavLink key={item.id} to={feat.route} end={item.end} onClick={() => setNavOpen(false)}>
                      {t(item.labelKey, { ns: 'navigation' })}
                    </NavLink>
                  )
                })}

                {/* Section-driven items — order follows NAV_SECTIONS */}
                {visibleSections.map((section, idx) => (
                  <Fragment key={section.id}>
                    {sectionHeader(section.id, t(section.labelKey, { ns: 'navigation' }), idx === 0)}
                    {!collapsed[section.id] && NAV_ITEMS.filter(i => i.section === section.id).map(item => {
                      if (!canAccess(item.id)) return null
                      const renderer = customNavRender[item.id]
                      if (renderer) return <Fragment key={item.id}>{renderer()}</Fragment>
                      const feat = AVAILABLE_FEATURES[item.id as FeatureId]
                      if (!feat) return null
                      return (
                        <NavLink key={item.id} to={feat.route} end={item.end} onClick={() => setNavOpen(false)}>
                          {t(timeCombined && item.id === 'time-approval' ? (getTimePagesLayout(activeTenantId, hasFeature) === 'combined' ? 'timeReporting' : 'timeApprovalEntry') : item.labelKey, { ns: 'navigation' })}
                        </NavLink>
                      )
                    })}
                  </Fragment>
                ))}

                {/* Admin section — always shown, includes role-gated extras */}
                {sectionHeader('admin', t('admin'))}
                {!collapsed['admin'] && (<>
                  {!hiddenNav.has('contact') && (
                    <NavLink to="/contact" onClick={() => setNavOpen(false)}>{t('contact')}</NavLink>
                  )}
                  {/* Account Admin follows the role, never a feature (a regular user's features never include it) */}
                  {(effectiveRole === 'tenant_admin' || effectiveRole === 'super_admin' || branchAdminOnly) && (
                    <NavLink to="/admin" onClick={() => setNavOpen(false)}>{t('accountAdmin')}</NavLink>
                  )}
                  {canAccess('settings') && (
                    <NavLink to="/settings" onClick={() => setNavOpen(false)}>{t('settings')}</NavLink>
                  )}
                  {effectiveRole === 'super_admin' && (
                    <NavLink to="/super-admin" onClick={() => setNavOpen(false)}>{t('superAdmin')}</NavLink>
                  )}
                  {effectiveRole === 'super_admin' && (
                    <NavLink to="/messages" onClick={() => setNavOpen(false)}>{t('messages')}</NavLink>
                  )}
                  {effectiveRole === 'super_admin' && (
                    <NavLink to="/tenant-customization" onClick={() => setNavOpen(false)}>{t('tenantCustomization')}</NavLink>
                  )}
                  {effectiveRole === 'super_admin' && (
                    <NavLink to="/stats-logs" onClick={() => setNavOpen(false)}>Stats &amp; Logs</NavLink>
                  )}
                </>)}

                <button
                  onClick={() => handleLogout()}
                  style={{
                    background: 'transparent',
                    border: '1px solid var(--muted)',
                    color: 'var(--muted)',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    cursor: 'pointer',
                    marginTop: '16px',
                    width: '75%',
                  }}
                >
                  {t('logout')}
                </button>
              </>
            )
          })()}
        </nav>

        <main className="content">
          <TenantSwitcher />
          {(() => {
            const cfg = getTenantConfig(activeTenantId)
            return <PageTopRow
              showArrows={{ mobile: cfg.ui.showNavArrowsMobile, desktop: cfg.ui.showNavArrowsDesktop }}
              showRefresh={{ mobile: cfg.ui.showRefreshMobile, desktop: cfg.ui.showRefreshDesktop }}
              onRemount={() => setRoutesKey(k => k + 1)}
              // A new selection remounts the page so it refetches with the new branches.
              branchBar={getViewableBranches().length > 1 ? <BranchBar onChange={() => setRoutesKey(k => k + 1)} /> : null}
            />
          })()}
          {/* Feature access per branch: none of the selected branches has this page,
              so show only the selector (above) and say so, not a page that looks usable. */}
          {(() => {
            const forPage = branchesForPage(location.pathname)
            if (!forPage || forPage.length > 0) return null
            const names = branchesHiddenOnPage(location.pathname).map(b => b.name).join(', ')
            // The page by its menu name (navigation namespace), e.g. "Money In / Out".
            const feature = featureForPath(location.pathname)
            const labelKey = feature ? getFeatureLabelKey(feature as FeatureId) : null
            const page = labelKey ? t(labelKey) : tc('branchView.thisPage')
            return (
              <div className="card no-branch-access">
                {pageInNoBranch(location.pathname) ? (
                  <p>{tc('branchView.noAccessAnywhere', { page })}</p>
                ) : (
                  <>
                    <p>{tc('branchView.noAccessHere', { page, names })}</p>
                    <p className="helper">{tc('branchView.noAccessHereHint')}</p>
                  </>
                )}
              </div>
            )
          })()}
          {!(branchesForPage(location.pathname)?.length === 0) && <Routes key={routesKey}>
            {user?.businessType === 'physical_store' ? (
              <>
                {hasFeature('dashboard') && <Route path="/" element={<DashboardStore />} />}
                {hasFeature('settings') && <Route path="/settings" element={<Settings />} />}
              </>
            ) : (
              <>
                {hasFeature('dashboard') && <Route path="/" element={<Dashboard />} />}
                {hasFeature('orders') && (
                  <>
                    <Route path="/orders/new" element={<NewOrder />} />
                    <Route path="/orders/:orderId/edit" element={<EditOrder />} />
                  </>
                )}
                {hasFeature('payments') && (
                  <>
                    <Route path="/payments" element={<Payments />} />
                    <Route path="/payments/:paymentId/edit" element={<EditPayment />} />
                  </>
                )}
                {hasFeature('products') && (
                  <>
                    <Route path="/products/new" element={<NewProduct />} />
                    <Route path="/products/edit" element={<EditProduct />} />
                    <Route path="/products/edit-addon" element={<EditAddonProduct />} />
                  </>
                )}
                {hasFeature('customers') && (
                  <>
                    <Route path="/customers" element={<Customers />} />
                    <Route path="/customers/new" element={<CreateCustomer />} />
                    <Route path="/customers/merge" element={<MergeCustomer />} />
                    <Route path="/customers/:id" element={<CustomerDetail />} />
                    <Route path="/customers/:id/edit" element={<EditCustomer />} />
                    <Route path="/customers/:id/conversation" element={<CustomerConversationPage />} />
                  </>
                )}
                {hasFeature('settings') && <Route path="/settings" element={<Settings />} />}
                <Route path="/contact" element={<Contact />} />
                {hasFeature('partners') && (
                  <>
                    <Route path="/partners" element={<Partners />} />
                    <Route path="/partners/new" element={<CreatePartner />} />
                    <Route path="/partners/:id" element={<PartnerDetail />} />
                    <Route path="/partners/:id/edit" element={<EditPartner />} />
                  </>
                )}                
                {hasFeature('invoices') && (
                  <>
                    <Route path="/invoices/create" element={<CreateInvoicePage />} />
                    <Route path="/invoices/preview" element={<InvoicePreview />} />
                  </>
                )}
                {hasFeature('price-checker') && <Route path="/price-checker" element={<PriceChecker />} />}
                {hasFeature('suppliers') && (
                  <>
                    <Route path="/suppliers" element={<Suppliers />} />
                    <Route path="/suppliers/new" element={<CreateSupplier />} />
                    <Route path="/suppliers/:id" element={<SupplierDetail />} />
                    <Route path="/suppliers/:id/edit" element={<EditSupplier />} />
                  </>
                )}
                {hasFeature('supplier-orders') && (
                  <>
                    <Route path="/supplier-orders/new" element={<NewOrderSupplier />} />
                    <Route path="/supplier-orders/:id/edit" element={<EditOrderSupplier />} />
                  </>
                )}
                {hasFeature('search') && <Route path="/search" element={<Search />} />}
                {hasFeature('costs') && <Route path="/costs/new" element={<NewCost />} />}
                {hasFeature('cash-management') && <Route path="/cash/money-in-out" element={<CashManagementPage />} />}
                {hasFeature('cash-overview') && <Route path="/cash/overview" element={<CashOverviewPage />} />}
                {hasFeature('reports') && <Route path="/reports" element={<ReportsPage />} />}
                {hasFeature('customer-reports') && <Route path="/reports/customers" element={<CustomerReportsPage />} />}
                {hasFeature('timeline-overview') && <Route path="/reports/timeline" element={<TimelineOverviewPage />} />}
                {hasFeature('bizwiz') && <Route path="/reports/bizwiz" element={<BizWizPage />} />}
                {hasFeature('simulations') && <Route path="/reports/simulations" element={<SimulationsPage />} />}
                {hasFeature('warehouse') && <Route path="/warehouse" element={<Warehouse />} />}
                {hasFeature('supply-chain') && <Route path="/supply-chain" element={<SupplyChainOverview />} />}
                {hasFeature('not-delivered') && <Route path="/not-delivered" element={<NotDelivered />} />}
                {hasFeature('supply-tracking') && <Route path="/supply-tracking" element={<SupplyTracking />} />}
                {branchAdminOnly ? (
                  <Route path="/admin" element={<BranchAdmin />} />
                ) : (effectiveRole === 'tenant_admin' || effectiveRole === 'super_admin') && (
                  <Route path="/admin" element={<TenantAdmin />} />
                )}
                {(effectiveRole === 'tenant_admin' || effectiveRole === 'super_admin') && (
                  <Route path="/admin/import/customers" element={<CustomerImportPage />} />
                )}
                {effectiveRole === 'super_admin' && <Route path="/super-admin" element={<SuperAdmin />} />}
                {effectiveRole === 'super_admin' && <Route path="/tenant-customization" element={<TenantCustomization />} />}
                {effectiveRole === 'super_admin' && <Route path="/messages" element={<Messages />} />}
                {effectiveRole === 'super_admin' && <Route path="/stats-logs" element={<StatsLogs />} />}
                {hasFeature('production') && <Route path="/labor-production" element={<LaborProduction />} />}
                {hasFeature('time-entry') && <Route path="/time-entry" element={<TimeEntry />} />}
                {hasFeature('employees') && <Route path="/employees" element={<EmployeeManagement />} />}
                {hasFeature('time-approval') && <Route path="/time-approval" element={(() => {
                  const layout = getTimePagesLayout(activeTenantId, hasFeature)
                  return layout === 'combined' ? <TimeReporting /> : layout === 'sections' ? <TimeApprovalEntryPage /> : <TimeApproval />
                })()} />}

                {/* Booking module */}
                {hasFeature('quick-sales') && <Route path="/pos/quick-sales" element={<QuickSalesPage />} />}
                {hasFeature('booking-dashboard') && <Route path="/bookings" element={<BookingDashboardPage />} />}
                {hasFeature('new-booking') && <Route path="/bookings/new" element={<NewBookingPage />} />}
                {hasFeature('bookings') && <Route path="/bookings/list" element={<BookingsPage />} />}
                {hasFeature('bookings') && <Route path="/bookings/:id" element={<BookingDetailPage />} />}
                {hasFeature('booking-customers') && <Route path="/bookings/clients" element={<BookingCustomersPage />} />}
                {hasFeature('booking-payments') && <Route path="/bookings/payments" element={<BookingPaymentsPage />} />}

                {/* Time entry simple accessible for testing */}
                <Route path="/time-entry-simple" element={<TimeEntrySimple />} />

                {/* Redirect /login to home when already authenticated */}
                <Route path="/login" element={<Navigate to="/" replace />} />
              </>
            )}
          </Routes>}
        </main>
      </div>

      {/* ── External events overlay ── */}
      {showExternalOverlay && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'var(--backdrop)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}
          onClick={() => setShowExternalOverlay(false)}
        >
          <div
            className="card"
            style={{ maxWidth: 480, width: '100%', display: 'flex', flexDirection: 'column', gap: 12, maxHeight: '80vh', overflow: 'hidden' }}
            onClick={e => e.stopPropagation()}
          >
            <h3 style={{ margin: 0 }}>{tc('externalEvents.title')}</h3>
            <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {externalEvents.length === 0
                ? <p style={{ margin: 0, color: 'var(--text-secondary)' }}>{tc('externalEvents.noEvents')}</p>
                : externalEvents.map(ev => {
                  const linkStyle: React.CSSProperties = { color: 'var(--primary)', textDecoration: 'none', fontWeight: 500 }
                  let label: React.ReactNode = null
                  let href: string | null = null
                  if (ev.event_type === 'order') {
                    label = tc('externalEvents.order', { name: ev.customer_name })
                    href = ev.extra?.order_id ? `/orders/${ev.extra.order_id}/edit` : null
                  } else if (ev.event_type === 'customer_info') {
                    label = tc('externalEvents.customerInfo', { name: ev.customer_name })
                    href = ev.extra?.customer_id ? `/customers/${ev.extra.customer_id}` : null
                  } else if (ev.event_type === 'booking') {
                    label = tc('externalEvents.booking', { name: ev.customer_name, service: ev.extra?.service_name || '' })
                    href = ev.extra?.booking_id ? `/bookings/${ev.extra.booking_id}` : null
                  } else if (ev.event_type === 'customer_message') {
                    label = tc('externalEvents.customerMessage', { name: ev.customer_name })
                    href = ev.extra?.customer_id ? `/customers/${ev.extra.customer_id}/conversation` : null
                  } else if (ev.event_type === 'message_reply' && ev.extra?.via === 'email') {
                    label = tc('externalEvents.messageReplyEmail', { email: ev.customer_name })
                  } else if (ev.event_type === 'message_reply' && ev.extra?.via === 'app') {
                    label = tc('externalEvents.messageReplyApp')
                    href = effectiveRole === 'super_admin' ? '/messages' : '/contact'
                  }
                  return (
                    <div key={ev.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                        {new Date(ev.created_at).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })}
                      </span>
                      {href
                        ? <Link to={href} style={linkStyle} onClick={() => setShowExternalOverlay(false)}>{label}</Link>
                        : <span>{label}</span>
                      }
                    </div>
                  )
                })
              }
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button className="primary" onClick={() => setShowExternalOverlay(false)}>{tc('close')}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Barcode scanner modal ── */}
      {barcodeModalBarcode !== null && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'var(--backdrop)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}
          onClick={() => setBarcodeModalBarcode(null)}
        >
          <div
            className="card"
            style={{ maxWidth: 400, width: '100%', display: 'flex', flexDirection: 'column', gap: 16 }}
            onClick={e => e.stopPropagation()}
          >
            <h3 style={{ margin: 0 }}>{tc('barcodeScanner.productNotFound')}</h3>
            <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
              {tc('barcodeScanner.productNotFoundSub', { barcode: barcodeModalBarcode })}
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={() => setBarcodeModalBarcode(null)}>{tc('cancel')}</button>
              <button className="primary" onClick={() => {
                navigate(`/products/new?barcode=${encodeURIComponent(barcodeModalBarcode)}`)
                setBarcodeModalBarcode(null)
              }}>{tc('barcodeScanner.addProduct')}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Quick Sale ── */}
      {hasFeature('quick-sales') && <QuickSalesCart ref={cartRef} />}


      {/* ── Barcode scanner: product action modal (catch-all for other pages) ── */}
      {barcodeActionProduct && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'var(--backdrop)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}
          onClick={() => setBarcodeActionProduct(null)}
        >
          <div
            className="card"
            style={{ maxWidth: 340, width: '100%', display: 'flex', flexDirection: 'column', gap: 12 }}
            onClick={e => e.stopPropagation()}
          >
            <h3 style={{ margin: 0 }}>
              {[barcodeActionProduct.name, barcodeActionProduct.variant, barcodeActionProduct.variant_2].filter(Boolean).join(' · ')}
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {hasFeature('quick-sales') && (
                <button className="primary" onClick={() => {
                  cartRef.current?.addToCart(barcodeActionProduct!)
                  setBarcodeActionProduct(null)
                }}>Quick Sale</button>
              )}
              <button onClick={() => {
                setBarcodeFoundProduct(barcodeActionProduct)
                navigate('/products/new')
                setBarcodeActionProduct(null)
              }}>View Product</button>
              <button onClick={() => {
                navigate('/warehouse', { state: { scanProductId: barcodeActionProduct.id } })
                setBarcodeActionProduct(null)
              }}>Adjust Inventory</button>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button onClick={() => setBarcodeActionProduct(null)}>{tc('cancel')}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Barcode scanner: found product modal (shown when on /products/new) ── */}
      {barcodeFoundProduct && (() => {
        const pf = getTenantConfig(user?.tenantId).pages?.['new-product']?.fields ?? {}
        const btLabels = (user as any)?.businessTypeConfig?.labels ?? {}
        const labelProductCost: string = btLabels.productCostPerUnit || undefined
        return (
          <ProductDetailModal
            product={barcodeFoundProduct}
            onClose={() => setBarcodeFoundProduct(null)}
            pageFields={pf}
            labelProductCost={labelProductCost}
          />
        )
      })()}

      {/* ── Welcome modal ── */}
      {tiReady && showWelcomeModal && getTenantConfig(user?.tenantId).ui.showWelcomeModal && (() => {
        const linkStyle = { textDecoration: 'underline' } as const
        const messagePath = effectiveRole === 'super_admin' ? '/messages' : '/contact'
        const closeModal = () => { sessionStorage.setItem('welcomeClosed', '1'); setShowWelcomeModal(false) }
        const InfoBadge = () => (
          <span style={{
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: 16, height: 16, borderRadius: '50%', flexShrink: 0,
            background: 'var(--border, rgba(0,0,0,0.08))',
            border: '1px solid var(--border)',
            color: 'var(--text-secondary)', fontSize: 10, fontWeight: 700,
            verticalAlign: 'middle', lineHeight: 1,
          }}>i</span>
        )
        return (
          <div
            style={{ position: 'fixed', inset: 0, background: 'var(--backdrop)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}
            onClick={closeModal}
          >
            <div
              className="card"
              style={{ maxWidth: 480, width: '100%', display: 'flex', flexDirection: 'column', gap: 12 }}
              onClick={e => e.stopPropagation()}
            >
              <h3 style={{ margin: 0 }}>{ti('welcome.title')}</h3>
              <p style={{ margin: 0 }}>{ti('welcome.subtitle')}</p>
              <p style={{ margin: 0 }}>
                <Trans
                  i18nKey="welcome.p1"
                  ns="info"
                  components={{
                    customerLink: <Link to="/customers" onClick={closeModal} style={linkStyle} />,
                    productLink:  <Link to="/products/new?type=product" onClick={closeModal} style={linkStyle} />,
                    serviceLink:  <Link to="/products/new?type=service" onClick={closeModal} style={linkStyle} />,
                  }}
                />
              </p>
              <p style={{ margin: 0 }}>
                <Trans
                  i18nKey="welcome.p2"
                  ns="info"
                  components={{
                    infoIcon:    <InfoBadge />,
                    messageLink: <Link to={messagePath} onClick={closeModal} style={linkStyle} />,
                  }}
                />
              </p>
              <p style={{ margin: 0 }}>
                <Trans
                  i18nKey="welcome.p3"
                  ns="info"
                  components={{
                    settingsLink: <Link to="/settings" onClick={closeModal} style={linkStyle} />,
                  }}
                />
              </p>
              <p style={{ margin: 0 }}>
                <Trans
                  i18nKey="welcome.p4"
                  ns="info"
                  components={{
                    letUsKnowLink: <Link to={messagePath} onClick={closeModal} style={linkStyle} />,
                  }}
                />
              </p>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
                <button onClick={() => { localStorage.setItem('welcomeDismissed', '1'); setShowWelcomeModal(false) }}>
                  {ti('welcome.dontShowAgain')}
                </button>
                <button className="primary" onClick={closeModal}>
                  {ti('welcome.close')}
                </button>
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}




