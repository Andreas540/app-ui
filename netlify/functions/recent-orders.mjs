// Create this file: netlify/functions/recent-orders.mjs

import { resolveAuthz } from './utils/auth.mjs'
import { branchesInView, branchIn } from './utils/scope.mjs'

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return cors(204, {});
  if (event.httpMethod === 'GET') return getRecentOrders(event);
  return cors(405, { error: 'Method not allowed' });
}

async function getRecentOrders(event) {
  try {
    const { neon } = await import('@neondatabase/serverless');
    const { DATABASE_URL } = process.env;
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' });

    const sql = neon(DATABASE_URL);
    
    // Resolve tenant from JWT
    const authz = await resolveAuthz({ sql, event });
    const TENANT_ID = authz.tenantId;
    // Only the branches in view (null = all)
    const ids = await branchesInView(sql, authz, event);
    
    // Get filter from query parameters
    const filter = event.queryStringParameters?.filter;

    // The most recent orders across all customers
    const orders = await sql`
      SELECT
        o.id,
        o.order_no, order_ref(o.branch_id, o.order_no) AS order_ref,
        o.order_date,
        o.delivered,
        o.delivered_quantity,
        o.delivery_status,
        o.notes,
        c.name as customer_name,
        -- full order total
        COALESCE(SUM(oi.qty * oi.unit_price),0)::numeric(12,2) AS total,
        COALESCE((
          SELECT SUM(py.amount) FROM payments py
          WHERE py.order_id = o.id
             OR (o.booking_id IS NOT NULL AND py.booking_id = o.booking_id)
        ), 0)::numeric(12,2) AS paid_amount,
        COALESCE(
          json_agg(
            json_build_object('product_name', p.name, 'qty', oi.qty, 'unit_price', oi.unit_price)
            ORDER BY oi.id ASC
          ) FILTER (WHERE oi.id IS NOT NULL),
          '[]'::json
        ) AS items
      FROM orders o
      LEFT JOIN customers c ON c.id = o.customer_id
      LEFT JOIN order_items oi ON oi.order_id = o.id
      LEFT JOIN products p ON p.id = oi.product_id AND p.tenant_id = o.tenant_id
      WHERE o.tenant_id = ${TENANT_ID}
        AND ${branchIn(sql, ids, 'o.branch_id')}
        ${filter === 'not-delivered' ? sql`AND o.delivered = false` : sql``}
      GROUP BY
        o.id,
        o.order_no,
        o.order_date,
        o.delivered,
        o.delivered_quantity,
        o.delivery_status,
        o.notes,
        c.name
      ORDER BY o.order_no DESC, o.id DESC
      -- The card shows 30. The 31st only tells it that more exist, so it can offer
      -- the link to Search Orders.
      LIMIT 31
    `;

    return cors(200, { orders });
  } catch (e) {
    console.error(e);
    return cors(500, { error: String(e?.message || e) });
  }
}

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,OPTIONS',
      'access-control-allow-headers': 'content-type',
    },
    body: JSON.stringify(body),
  };
}