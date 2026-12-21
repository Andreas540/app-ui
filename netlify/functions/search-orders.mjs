// netlify/functions/search-orders.mjs
import { resolveAuthz } from './utils/auth.mjs'
import { branchesInView, branchIn } from './utils/scope.mjs'

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return cors(204, {});
  if (event.httpMethod === 'GET') return searchOrders(event);
  return cors(405, { error: 'Method not allowed' });
}

async function searchOrders(event) {
  try {
    const { neon } = await import('@neondatabase/serverless');
    const { DATABASE_URL } = process.env;
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' });

    const sql = neon(DATABASE_URL);

    const authz = await resolveAuthz({ sql, event });
    if (authz.error) return cors(403, { error: authz.error });
    const TENANT_ID = authz.tenantId;
    // Only the branches in view (null = all)
    const ids = await branchesInView(sql, authz, event);

    const params = event.queryStringParameters ?? {};
    const q          = params.q?.trim() || null;
    const fromDate   = params.from_date  || null;
    const toDate     = params.to_date    || null;
    const minAmount  = params.min_amount != null ? Number(params.min_amount) : null;
    const maxAmount  = params.max_amount != null ? Number(params.max_amount) : null;
    const productId  = params.product_id  || null;
    const customerId = params.customer_id || null;
    // 'delivered' or 'not_delivered'. Not delivered is the delivered flag being off,
    // so it includes partly delivered orders — the same set as the Dashboard
    // Orders card's "Not delivered" list.
    const delivery   = ['delivered', 'not_delivered'].includes(params.delivery) ? params.delivery : null;

    const hasSearch = q || fromDate || toDate || minAmount != null || maxAmount != null || productId || customerId || delivery;

    const orders = await sql`
      WITH order_totals AS (
        SELECT
          oi.order_id,
          COALESCE(SUM(oi.qty * oi.unit_price), 0)::numeric(12,2) AS total,
          string_agg(DISTINCT p.name, ', ' ORDER BY p.name) AS product_list
        FROM order_items oi
        LEFT JOIN products p ON p.id = oi.product_id AND p.tenant_id = ${TENANT_ID}
        GROUP BY oi.order_id
      )
      SELECT
        o.id,
        o.order_no, order_ref(o.branch_id, o.order_no) AS order_ref,
        o.branch_id,
        o.order_date::text,
        o.delivered,
        o.delivered_quantity,
        o.delivery_status,
        o.notes,
        c.id   AS customer_id,
        c.name AS customer_name,
        COALESCE(ot.total, 0)        AS total,
        COALESCE((
          SELECT SUM(py.amount) FROM payments py WHERE py.order_id = o.id
        ), 0)::numeric(12,2)         AS paid_amount,
        COALESCE(ot.product_list, '') AS product_list,
        (SELECT py.payment_type FROM payments py WHERE py.order_id = o.id ORDER BY py.id LIMIT 1) AS payment_type,
        -- Numbers this order had in other branches before a move (db/112): "was M115".
        (SELECT array_agg(order_ref(h.branch_id, h.order_no) ORDER BY h.created_at)
           FROM order_number_history h
          WHERE h.order_id = o.id AND h.kind = 'order' AND h.branch_id <> o.branch_id) AS previous_refs
      FROM orders o
      LEFT JOIN customers    c  ON c.id = o.customer_id
      LEFT JOIN order_totals ot ON ot.order_id = o.id
      WHERE o.tenant_id = ${TENANT_ID}
        AND ${branchIn(sql, ids, 'o.branch_id')}
        ${q ? sql`AND (
          c.name           ILIKE ${'%' + q + '%'} OR
          o.order_no::text ILIKE ${'%' + q + '%'} OR
          order_ref(o.branch_id, o.order_no) ILIKE ${'%' + q + '%'} OR
          ot.product_list  ILIKE ${'%' + q + '%'} OR
          EXISTS (SELECT 1 FROM order_number_history h
                   WHERE h.order_id = o.id AND h.kind = 'order' AND h.branch_id <> o.branch_id
                     AND (h.order_no::text ILIKE ${'%' + q + '%'}
                          OR order_ref(h.branch_id, h.order_no) ILIKE ${'%' + q + '%'}))
        )` : sql``}
        ${fromDate   ? sql`AND o.order_date >= ${fromDate}::date` : sql``}
        ${toDate     ? sql`AND o.order_date <= ${toDate}::date`   : sql``}
        ${minAmount != null ? sql`AND COALESCE(ot.total, 0) >= ${minAmount}` : sql``}
        ${maxAmount != null ? sql`AND COALESCE(ot.total, 0) <= ${maxAmount}` : sql``}
        ${productId  ? sql`AND EXISTS (
          SELECT 1 FROM order_items oi2
          WHERE oi2.order_id = o.id AND oi2.product_id = ${productId}::uuid
        )` : sql``}
        ${customerId ? sql`AND o.customer_id = ${customerId}::uuid` : sql``}
        ${delivery === 'delivered'     ? sql`AND o.delivered = true`  : sql``}
        ${delivery === 'not_delivered' ? sql`AND o.delivered = false` : sql``}
      ORDER BY o.order_date DESC, o.order_no DESC
      ${hasSearch ? sql`` : sql`LIMIT 50`}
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
      'access-control-allow-headers': 'content-type,authorization,x-tenant-id,x-active-tenant',
    },
    body: JSON.stringify(body),
  };
}
