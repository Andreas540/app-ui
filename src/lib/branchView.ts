// src/lib/branchView.ts
// The branch selector's state: which of the account's branches the user is looking
// at — all of them, some, or one. Branch model step 3.
//
// The branches a user may view come from login/verify (userData.branches, built by
// netlify/functions/utils/branch-settings.mjs loadViewableBranches). The choice is
// remembered per account and per person (the impersonated user when a SuperAdmin
// acts as one), so it never leaks between identities on one browser.
//
// The choice travels to the server as X-Active-Branches (lib/api.ts
// getAuthHeaders). The server only ever narrows to it, within the user's access
// (utils/scope.mjs narrowToSelection). It also decides the theme and timezone:
// exactly one branch in view uses that branch's own, several use the account's
// (lib/theme.ts, contexts/LocaleContext.tsx).

export interface ViewableBranch {
  id: string
  name: string
  theme: { skin: string; mode: 'dark' | 'light' } | null
  /** IANA zone, or null = same as the whole business. */
  timezone?: string | null
  /** This user is the branch's admin (not set for account admins). */
  admin?: boolean
}

/**
 * Pages whose data follows the branch selector. Every other page shows all
 * branches, and says so while a narrower selection is active (BranchBar).
 * Add a page here once its queries filter by the branches in view. Route
 * patterns as in App.tsx (':id' matches one segment).
 *
 * The customer side (2026-12-16): Customers, a customer's page, and the customer,
 * order and payment pick lists of New Order, Payments and New Booking.
 * Search (2026-12-16): every tab (customers, customer orders, supply orders and
 * POs, costs; products are shared), and the lists built on the same searches:
 * Quick sales and Supply tracking; and the pages whose lists use them: New supply
 * order (its order list and PO pick list) and New cost (its list of costs).
 * Reports (2026-12-17): Reports, Customer reports, Timeline, BizWiz and
 * Simulations (per-branch copies of the report views, db/109).
 * Stock (2026-12-17): Warehouse, Supply chain and Not delivered. A branch's stock
 * is its own stock rows (product_stock_for, db/110); committed and on order are
 * its own orders and supply orders.
 * People and cash (2026-12-17): Employees (own branch, plus anyone with shifts
 * there), time entry and approval (shifts by their branch), Production (days and
 * shortages) and Cash (entries, balances, history). Employee links: unchanged.
 * Partners, suppliers, bookings (2026-12-17): partners and suppliers are shared
 * records, listed in every branch; what is owed, their orders and payments are the
 * branches in view. Bookings by their branch; a booking's client list = clients with
 * bookings there. Messages are a person's own support messages (nothing per branch).
 * The Dashboard: every card now reads branch-aware endpoints.
 */
export const BRANCH_AWARE_PATHS: string[] = [
  '/customers', '/customers/:id', '/orders/new', '/payments', '/bookings/new',
  '/search', '/supply-tracking', '/pos/quick-sales', '/supplier-orders/new', '/costs/new',
  '/reports', '/reports/customers', '/reports/timeline', '/reports/bizwiz', '/reports/simulations',
  '/warehouse', '/supply-chain', '/not-delivered',
  '/employees', '/time-entry', '/time-approval', '/labor-production', '/cash/money-in-out', '/cash/overview',
  '/', '/partners', '/partners/new', '/partners/:id', '/partners/:id/edit',
  '/suppliers', '/suppliers/new', '/suppliers/:id', '/suppliers/:id/edit',
  '/bookings', '/bookings/list', '/bookings/:id', '/bookings/clients', '/bookings/payments', '/messages',
]

export const BRANCH_VIEW_EVENT = 'branch-view-change'

function userData(): any {
  try { return JSON.parse(localStorage.getItem('userData') || 'null') } catch { return null }
}

/** A save refused for its branch (server: branchForCreate), as a message to show. */
export function branchErrorKey(message: string | undefined): string | null {
  if (!message) return null
  if (message.includes('BRANCH_REQUIRED')) return 'branchView.required'
  if (message.includes('BRANCH_NOT_ALLOWED')) return 'branchView.notAllowed'
  return null
}

export function getViewableBranches(): ViewableBranch[] {
  const b = userData()?.branches
  return Array.isArray(b) ? b : []
}

function storageKey(): string | null {
  const u = userData()
  if (!u?.tenantId) return null
  return `branch-view:${u.tenantId}:${u.impersonatingUser?.id ?? u.id}`
}

/**
 * The selected branches, or null for all the user may view. A stored choice is
 * re-checked against the current list, so a branch the user lost access to, or a
 * deleted one, simply drops out.
 */
export function getSelectedBranchIds(): string[] | null {
  const key = storageKey()
  if (!key) return null
  const viewable = getViewableBranches().map(b => b.id)
  let stored: unknown = null
  try { stored = JSON.parse(localStorage.getItem(key) || 'null') } catch {}
  if (!Array.isArray(stored)) return null
  const picked = viewable.filter(id => stored.includes(id))
  if (picked.length === 0 || picked.length === viewable.length) return null
  return picked
}

export function setSelectedBranchIds(ids: string[] | null) {
  const key = storageKey()
  if (!key) return
  try {
    const viewable = getViewableBranches().map(b => b.id)
    const picked = ids ? viewable.filter(id => ids.includes(id)) : []
    if (picked.length === 0 || picked.length === viewable.length) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(picked))
  } catch {}
  window.dispatchEvent(new Event(BRANCH_VIEW_EVENT))
}

/**
 * The one branch in view, when there is exactly one: one picked in the selector,
 * or the only branch the user may view at all. null when looking at several.
 */
export function getSingleViewedBranch(): ViewableBranch | null {
  const viewable = getViewableBranches()
  const sel = getSelectedBranchIds()
  if (sel?.length === 1) return viewable.find(b => b.id === sel[0]) ?? null
  if (!sel && viewable.length === 1) return viewable[0]
  return null
}
