// netlify/functions/utils/endpoint-features.mjs
//
// Feature access per branch (db/111): which pages an endpoint serves, so a person
// who has a page in only some of their branches gets that page's data from those
// branches only (utils/scope.mjs loadBranchIds). The browser narrows each page the
// same way (src/lib/branchView.ts); this is the server's own check.
//
// Only endpoints that belong to one area are listed. Shared endpoints (customers,
// orders, payments, partners, suppliers, search, the booking dashboard, ...) serve
// many pages and keep the person's branch access only. Features are ids from
// src/lib/features.ts. An endpoint missing a page here hides that page's data in a
// branch where the person has only that page, never shows more.
//
// Applies only to people with features of their own on some branch; for everyone
// else (every user today) nothing narrows.

export const ENDPOINT_FEATURES = {
  'cash-transactions':     ['cash-management', 'cash-overview'],
  'employees':             ['employees', 'time-approval', 'time-entry'],
  'time-entries':          ['time-entry', 'time-approval'],
  'labor-production':      ['production'],
  'production-shortages':  ['production'],
  'warehouse-inventory':   ['warehouse'],
  'supply-chain-overview': ['supply-chain'],
  'supply-chain-analyze':  ['supply-chain'],
  'demand-by-product':     ['supply-chain'],
  'not-delivered':         ['not-delivered'],
  'rps':                   ['dashboard', 'reports', 'simulations'],
  'customer-reports':      ['customer-reports'],
  'timeline-overview':     ['timeline-overview'],
  'sim-factors':           ['simulations'],
  'ai-assistant':          ['bizwiz'],
  'get-bookings':          ['bookings'],
  'get-booking-customers': ['booking-customers'],
  'get-booking-payments':  ['booking-payments', 'booking-dashboard'],
}

/** The endpoint a request is for: /api/<name>... or /.netlify/functions/<name>... */
export function endpointOf(event) {
  const p = String(event?.path || event?.rawUrl || '')
  const m = p.match(/\/(?:api|\.netlify\/functions)\/([a-z0-9-]+)/)
  return m ? m[1] : null
}
