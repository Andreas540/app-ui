import { AVAILABLE_FEATURES, type FeatureId } from './features'
import { NAV_ITEMS } from './navItems'

// Feature IDs excluded from the quick-access shortcut picker
// Note: tenant-admin and settings are NOT excluded — they are filtered by role in Settings.tsx
export const EXCLUDED_FROM_SHORTCUTS: FeatureId[] = []

export const DEFAULT_SHORTCUTS: FeatureId[] = []

// Maps each feature ID to its key in the 'navigation' i18n namespace
export const FEATURE_NAV_KEY: Record<string, string> = {
  'search':               'search',
  'dashboard':            'mainDashboard',
  'customers':            'customers',
  'orders':               'newOrder',
  'payments':             'newPayment',
  'partners':             'partners',
  'products':             'products',
  'price-checker':        'priceChecker',
  'invoices':             'createInvoice',
  'costs':                'newCost',
  'supply-chain':         'supplyDemand',
  'not-delivered':        'notDeliveredNav',
  'production':           'production',
  'warehouse':            'warehouse',
  'supplier-orders':      'newOrderSupplier',
  'supply-tracking':      'supplyTracking',
  'suppliers':            'suppliers',
  'employees':            'employees',
  'time-approval':        'timeApproval',
  'time-entry':           'timeEntry',
  'booking-dashboard':    'bookingDashboard',
  'bookings':             'bookingList',
  'booking-customers':    'bookingClients',
  'booking-payments':     'bookingPayments',

  'new-booking':          'newBooking',
  'quick-sales':          'quickSales',
  'reports':              'reportsSalesProfit',
  'customer-reports':     'reportsCustomers',
  'timeline-overview':    'reportsTimeline',
  'bizwiz':               'reportsBizWiz',
  'simulations':          'reportsSimulations',
  'tenant-admin':         'accountAdmin',
  'settings':             'settings',
  'contact':              'contact',
}

// ── Letter assignment ──────────────────────────────────────────────────────────
// Rules:
//   Multi-word  → initials of first two words, both caps   (e.g. "New Order"  → NO)
//   Single-word → first letter, caps                       (e.g. "Warehouse"  → W)
//   Duplicate   → first + second char of name              (e.g. "Payments" / "Products" → Pa / Pr)

export function buildLetterMap(items: Array<{ id: FeatureId; name: string }>): Map<FeatureId, string> {
  // Pass 1 — naive assignment
  const naive = items.map(({ name }) => {
    const words = name.split(' ').filter(w => /^[a-zA-Z]/.test(w))
    return words.length >= 2
      ? words[0][0].toUpperCase() + words[1][0].toUpperCase()
      : name[0].toUpperCase()
  })

  // Pass 2 — expand single-char duplicates to 2 chars
  const resolved = naive.map((letter, i) => {
    if (letter.length === 1 && naive.some((l, j) => j !== i && l === letter)) {
      return items[i].name[0].toUpperCase() + items[i].name[1].toLowerCase()
    }
    return letter
  })

  const map = new Map<FeatureId, string>()
  items.forEach(({ id }, i) => map.set(id, resolved[i]))
  return map
}

// Build the full shortcut list ordered by NAV_ITEMS position (same source as the nav menu)
const _navOrder = new Map(NAV_ITEMS.map((n, i) => [n.id, i]))
const _rawShortcuts = (
  Object.values(AVAILABLE_FEATURES) as Array<{ id: FeatureId; name: string; route: string; category: string }>
)
  .filter(f => !EXCLUDED_FROM_SHORTCUTS.includes(f.id))
  .sort((a, b) => (_navOrder.get(a.id) ?? 999) - (_navOrder.get(b.id) ?? 999))

const _letterMap = buildLetterMap(_rawShortcuts)

export const ALL_SHORTCUTS = _rawShortcuts.map(f => ({
  id:       f.id,
  label:    f.name,
  letter:   _letterMap.get(f.id) ?? f.name[0].toUpperCase(),
  route:    f.route,
  category: f.category,
}))

// Convenience lookup: given a feature ID, return the display letter
export function getShortcutLetter(featureId: FeatureId): string {
  return _letterMap.get(featureId) ?? featureId[0].toUpperCase()
}