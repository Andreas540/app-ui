// netlify/functions/employee-pending-orders.mjs
//
// Pending orders for the external employee page (Pending orders tab): every
// product line not yet delivered, as { customer, product, qty } per customer and
// product. The page groups it by customer or by product.
//
// Access: the employee_session cookie (or legacy token), the employee active, and
// the Pending orders page on for them (Tenant Admin → Employees → Other, adjusted
// per employee) — checked on every request by getAuthContext. A logged-in app
// user of the tenant may read it too.
//
// The figures come from utils/pending-orders.mjs, shared with the in-app Not
// delivered page.

import { getAuthContext } from './utils/employee-auth.mjs'
import { loadPendingOrderRows } from './utils/pending-orders.mjs'

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return cors(204, {}, event)
  if (event.httpMethod !== 'GET') return cors(405, { error: 'Method not allowed' }, event)

  try {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' }, event)
    const sql = neon(DATABASE_URL)

    const ctx = await getAuthContext({ sql, event, page: 'pendingOrders' })
    if (ctx.error) return cors(403, { error: ctx.error }, event)
    const TENANT_ID = ctx.tenantId

    const rows = await loadPendingOrderRows(sql, TENANT_ID)

    // Which listings the business shows (Tenant Admin → Employees → Other →
    // Pending orders listings, ui_config.ui.pendingOrdersViews). Default both;
    // never neither.
    const cfg = await sql`SELECT ui_config FROM tenants WHERE id = ${TENANT_ID}::uuid LIMIT 1`.catch(() => [])
    const v = cfg[0]?.ui_config?.ui?.pendingOrdersViews || {}
    let views = { byCustomer: v.byCustomer !== false, byProduct: v.byProduct !== false }
    if (!views.byCustomer && !views.byProduct) views = { byCustomer: true, byProduct: true }

    return cors(200, {
      views,
      rows,
    }, event)
  } catch (e) {
    console.error('employee-pending-orders error:', e)
    return cors(500, { error: String(e?.message || e) }, event)
  }
}

// Same as the time-entry endpoints: the page sends its session cookie.
function cors(status, body, event) {
  const h = event?.headers || {}
  const origin = h.origin || h.Origin || ''
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': origin || 'https://data-entry-beta.netlify.app',
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-tenant-id,x-active-tenant,x-employee-token',
      'access-control-max-age': '86400',
    },
    body: JSON.stringify(body),
  }
}
