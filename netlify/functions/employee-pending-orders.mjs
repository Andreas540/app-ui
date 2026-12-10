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
// Pending per line = qty − delivered_qty (per-line delivery, db/39). Orders marked
// delivered count as nothing pending. A partly delivered order from before per-line
// tracking stores 0 on every line, so its order-level delivered_quantity is spread
// over the lines in turn, as orders-delivery.mjs does.
// Products: the same set as Supply chain → Not delivered (no services, materials,
// bundles/kits, refund/discount or "other" lines).

import { getAuthContext } from './utils/employee-auth.mjs'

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

    const rows = await sql`
      WITH lines AS (
        SELECT
          o.id AS order_id,
          o.customer_id,
          oi.product_id,
          oi.qty,
          CASE
            WHEN o.delivered THEN oi.qty
            -- Partly delivered before per-line tracking: spread the order figure
            WHEN o.delivered_quantity > 0
                 AND NOT EXISTS (SELECT 1 FROM order_items x WHERE x.order_id = o.id AND x.delivered_qty > 0)
              THEN LEAST(oi.qty, GREATEST(0, o.delivered_quantity - COALESCE(SUM(oi.qty) OVER (
                     PARTITION BY o.id ORDER BY oi.id
                     ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)))
            ELSE LEAST(oi.delivered_qty, oi.qty)
          END AS delivered
        FROM orders o
        JOIN order_items oi ON oi.order_id = o.id
        WHERE o.tenant_id = ${TENANT_ID}
          AND o.delivered = FALSE
      )
      SELECT
        COALESCE(c.name, '—') AS customer,
        p.name AS product,
        SUM(l.qty - l.delivered) AS qty
      FROM lines l
      JOIN products p ON p.id = l.product_id
      LEFT JOIN customers c ON c.id = l.customer_id
      WHERE l.qty > l.delivered
        AND p.category NOT IN ('service', 'material')
        AND (p.product_kind IS NULL OR p.product_kind = 'standard')
        AND LOWER(p.name) NOT LIKE '%refund%'
        AND LOWER(p.name) NOT LIKE '%discount%'
        AND LOWER(p.name) NOT LIKE '%other product%'
        AND LOWER(p.name) NOT LIKE '%other service%'
      GROUP BY c.name, p.name
      HAVING SUM(l.qty - l.delivered) > 0
      ORDER BY LOWER(COALESCE(c.name, '')), LOWER(p.name)
    `

    // Which listings the business shows (Tenant Admin → Employees → Other →
    // Pending orders listings, ui_config.ui.pendingOrdersViews). Default both;
    // never neither.
    const cfg = await sql`SELECT ui_config FROM tenants WHERE id = ${TENANT_ID}::uuid LIMIT 1`.catch(() => [])
    const v = cfg[0]?.ui_config?.ui?.pendingOrdersViews || {}
    let views = { byCustomer: v.byCustomer !== false, byProduct: v.byProduct !== false }
    if (!views.byCustomer && !views.byProduct) views = { byCustomer: true, byProduct: true }

    return cors(200, {
      views,
      rows: rows.map(r => ({ customer: r.customer, product: r.product, qty: Number(r.qty) })),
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
