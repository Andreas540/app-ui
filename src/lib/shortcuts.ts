import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { AVAILABLE_FEATURES, type FeatureId } from './features'
import { NAV_ITEMS } from './navItems'
import { getAuthHeaders } from './api'
import { API_BASE } from './apiBase'
import { getViewableBranches } from './branchView'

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

// ── Which shortcuts a person has ──────────────────────────────────────────────
// One rule for the top bar and App Settings, so both show the same list. role is
// the effective role (the impersonated user's when a SuperAdmin acts as one).
export function shortcutAvailable(id: string, hasFeature: (id: any) => boolean, role: string | undefined): boolean {
  if (!ALL_SHORTCUTS.some(s => s.id === id)) return false
  // Admin follows the menu: account admins, and branch admins (their branch's Admin page)
  if (id === 'tenant-admin') return role === 'tenant_admin' || role === 'super_admin' || getViewableBranches().some(b => b.admin)
  if (id === 'settings' || id === 'contact') return true
  return role === 'super_admin' || hasFeature(id)
}

/** Letters from the menu names in the current language, the same everywhere. */
export function useShortcutLetters(): Map<string, { label: string; letter: string }> {
  const { t } = useTranslation('navigation')
  return useMemo(() => {
    const withNames = ALL_SHORTCUTS.map(s => ({ ...s, name: t(FEATURE_NAV_KEY[s.id] ?? s.id, { defaultValue: s.label }) }))
    const letterMap = buildLetterMap(withNames as any)
    return new Map(withNames.map(s => [s.id as string, { label: s.name, letter: letterMap.get(s.id as any) ?? s.letter }]))
  }, [t])
}

// ── Stored per user and account on the server (db/119) ────────────────────────
// Follows the person to every device. The browser's old list (localStorage
// 'userSettings', from before db/119) is offered once, when the server has none.

export const SHORTCUTS_EVENT = 'shortcuts-change'

function legacyShortcuts(): string[] {
  try { return JSON.parse(localStorage.getItem('userSettings') || '{}').selectedShortcuts || [] } catch { return [] }
}

export async function loadShortcuts(): Promise<string[]> {
  try {
    const res = await fetch(`${API_BASE}/api/user-shortcuts`, { cache: 'no-store', headers: getAuthHeaders() })
    // Server unavailable (or db/119 not run yet): this browser's list, as before
    if (!res.ok) return legacyShortcuts()
    const data = await res.json()
    if (Array.isArray(data.shortcuts)) return data.shortcuts
    // Never saved for this person in this account: carry the browser's old list over,
    // unless a SuperAdmin is acting as someone (that list is the SuperAdmin's browser's).
    const old = localStorage.getItem('activeUserId') ? [] : legacyShortcuts().filter(id => ALL_SHORTCUTS.some(s => s.id === id)).slice(0, 4)
    if (old.length) await saveShortcuts(old, false).catch(() => {})
    return old
  } catch {
    return legacyShortcuts()
  }
}

export async function saveShortcuts(list: string[], announce = true): Promise<string[]> {
  const res = await fetch(`${API_BASE}/api/user-shortcuts`, {
    method: 'PUT', headers: getAuthHeaders(), body: JSON.stringify({ shortcuts: list }),
  })
  if (!res.ok) throw new Error(`status ${res.status}`)
  const data = await res.json()
  if (announce) window.dispatchEvent(new CustomEvent(SHORTCUTS_EVENT, { detail: data.shortcuts }))
  return data.shortcuts
}
