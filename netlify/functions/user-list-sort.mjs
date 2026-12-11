// netlify/functions/user-list-sort.mjs
//
// The calling user's own order of a list (db/89), set by dragging rows on the
// Customers / Partners page while Custom sort is selected.
//
//   POST   { list, ids }  ids = the whole list in the new order. Replaces the user's
//                         order for that list. Ids not belonging to the tenant are
//                         dropped.
//   DELETE { list }       Back to the company order (Tenant Admin → Sorting).
//   list 'customer_orders' also needs { customerId }: one customer's orders on
//   their detail page; reset there means back to date order.
//
// Stored per acting user (an impersonating super admin edits the impersonated
// user's order, as everywhere else).

import { resolveAuthz } from './utils/auth.mjs'
import { withErrorLogging } from './utils/with-error-logging.mjs'

const LISTS = {
  customers: 'customers',
  partners: 'partners',
  // One customer's orders on their detail page; needs customerId. Rows of other
  // customers' orders are never touched.
  customer_orders: 'customer_orders',
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_IDS = 5000

export const handler = withErrorLogging('user_list_sort', async (event) => {
  if (event.httpMethod === 'OPTIONS') return cors(204, {})
  if (event.httpMethod !== 'POST' && event.httpMethod !== 'DELETE') return cors(405, { error: 'Method not allowed' })

  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL } = process.env
  if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
  const sql = neon(DATABASE_URL)

  const authz = await resolveAuthz({ sql, event })
  if (authz.error) return cors(403, { error: authz.error })
  const tenantId = authz.tenantId
  const userId = authz.actingUserId ?? authz.userId
  if (!tenantId || !userId) return cors(400, { error: 'No tenant selected' })

  const body = JSON.parse(event.body || '{}')
  const list = LISTS[body.list]
  if (!list) return cors(400, { error: 'Unknown list' })

  let customerId = null
  if (list === 'customer_orders') {
    customerId = typeof body.customerId === 'string' && UUID_RE.test(body.customerId) ? body.customerId : null
    if (!customerId) return cors(400, { error: 'customerId is required' })
  }

  if (event.httpMethod === 'DELETE') {
    if (customerId) {
      await sql`DELETE FROM user_list_sort
                 WHERE user_id = ${userId}::uuid AND tenant_id = ${tenantId}::uuid AND list_name = ${list}
                   AND item_id IN (SELECT id FROM orders WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${customerId}::uuid)`
    } else {
      await sql`DELETE FROM user_list_sort
                 WHERE user_id = ${userId}::uuid AND tenant_id = ${tenantId}::uuid AND list_name = ${list}`
    }
    return cors(200, { ok: true })
  }

  const ids = Array.isArray(body.ids) ? body.ids : null
  if (!ids || ids.length === 0) return cors(400, { error: 'ids must be a non-empty array' })
  if (ids.length > MAX_IDS) return cors(400, { error: 'Too many ids' })
  if (!ids.every(id => typeof id === 'string' && UUID_RE.test(id))) return cors(400, { error: 'Invalid id' })
  if (new Set(ids).size !== ids.length) return cors(400, { error: 'Duplicate id' })

  // Keep only ids of this tenant's customers/partners, in the order sent
  const owned = list === 'customers'
    ? await sql`SELECT id::text FROM customers WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${ids}::uuid[])`
    : list === 'partners'
    ? await sql`SELECT id::text FROM partners  WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${ids}::uuid[])`
    : await sql`SELECT id::text FROM orders    WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${customerId}::uuid AND id = ANY(${ids}::uuid[])`
  const ownedSet = new Set(owned.map(r => r.id))
  const ordered = ids.filter(id => ownedSet.has(id))
  const positions = ordered.map((_, i) => i + 1)

  // Replace in one transaction so a failure never leaves half an order
  await sql.transaction([
    customerId
      ? sql`DELETE FROM user_list_sort
             WHERE user_id = ${userId}::uuid AND tenant_id = ${tenantId}::uuid AND list_name = ${list}
               AND item_id IN (SELECT id FROM orders WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${customerId}::uuid)`
      : sql`DELETE FROM user_list_sort
             WHERE user_id = ${userId}::uuid AND tenant_id = ${tenantId}::uuid AND list_name = ${list}`,
    sql`INSERT INTO user_list_sort (user_id, tenant_id, list_name, item_id, sort_order)
        SELECT ${userId}::uuid, ${tenantId}::uuid, ${list}, x.id, x.pos
          FROM unnest(${ordered}::uuid[], ${positions}::int[]) AS x(id, pos)`,
  ])

  return cors(200, { ok: true, saved: ordered.length })
})

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'POST,DELETE,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-tenant-id,x-active-tenant,x-active-user',
    },
    body: JSON.stringify(body),
  }
}
