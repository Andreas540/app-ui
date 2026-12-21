// netlify/functions/search-supplier-orders.mjs
//
// Search supply orders (orders_suppliers), for the Supply Orders tab of the Search
// Orders card (Search page → Supply Orders, and New Order (S)).
//
//   GET ?q=&from_date=&to_date=&min_amount=&max_amount=&supplier_id=&product_id=&status=
//   q matches order #, supplier, product names, notes and tracking number. status is one of
//   pending | shipped | in_customs | partial | mixed | received, derived from the
//   lines' stage quantities exactly as on Supplier detail (utils/supplier-order-status).
//   No filter at all → the latest 50 orders.
//   items=1 adds each order's product lines (name, variants, qty and stage qtys), for
//   the Supply tracking page.
//
// Total = qty × (product cost + shipping cost), as on Supplier detail; paid comes
// from supplier_payments.

import { resolveAuthz } from './utils/auth.mjs'
import { branchesInView, branchIn } from './utils/scope.mjs'
import { withErrorLogging } from './utils/with-error-logging.mjs'
import { deriveSupplierOrderStatus, SUPPLIER_ORDER_STATUSES } from './utils/supplier-order-status.mjs'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export const handler = withErrorLogging('search_supplier_orders', async (event) => {
  if (event.httpMethod === 'OPTIONS') return cors(204, {})
  if (event.httpMethod !== 'GET') return cors(405, { error: 'Method not allowed' })

  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL } = process.env
  if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
  const sql = neon(DATABASE_URL)

  const authz = await resolveAuthz({ sql, event })
  if (authz.error) return cors(403, { error: authz.error })
  const TENANT_ID = authz.tenantId

  const p = event.queryStringParameters ?? {}
  const q          = p.q?.trim() || null
  const fromDate   = DATE_RE.test(p.from_date ?? '') ? p.from_date : null
  const toDate     = DATE_RE.test(p.to_date ?? '')   ? p.to_date   : null
  const num        = v => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null)
  const minAmount  = num(p.min_amount)
  const maxAmount  = num(p.max_amount)
  const supplierId = UUID_RE.test(p.supplier_id ?? '') ? p.supplier_id : null
  const productId  = UUID_RE.test(p.product_id ?? '')  ? p.product_id  : null
  const status     = SUPPLIER_ORDER_STATUSES.includes(p.status) ? p.status : null

  // Only the branches in view (null = all)
  const ids = await branchesInView(sql, authz, event)

  const hasSearch = q || fromDate || toDate || minAmount != null || maxAmount != null || supplierId || productId || status

  const orders = await sql`
    WITH totals AS (
      SELECT ois.order_id,
             COALESCE(SUM(ois.qty * ois.product_cost + ois.qty * COALESCE(ois.shipping_cost, 0)), 0)::numeric(12,2) AS total,
             string_agg(DISTINCT p.name, ', ' ORDER BY p.name) AS product_list,
             COALESCE(SUM(ois.qty), 0)            AS agg_qty,
             COALESCE(SUM(ois.qty_shipped), 0)    AS agg_shipped,
             COALESCE(SUM(ois.qty_in_customs), 0) AS agg_in_customs,
             COALESCE(SUM(ois.qty_received), 0)   AS agg_received
        FROM order_items_suppliers ois
        LEFT JOIN products p ON p.id = ois.product_id
       WHERE ois.tenant_id = ${TENANT_ID}
       GROUP BY ois.order_id
    ),
    paid AS (
      SELECT order_id, COALESCE(SUM(amount), 0)::numeric(12,2) AS paid_amount
        FROM supplier_payments
       WHERE tenant_id = ${TENANT_ID} AND order_id IS NOT NULL
       GROUP BY order_id
    )
    SELECT
      os.id,
      os.order_no, order_ref(os.branch_id, os.order_no, 'supply') AS order_ref,
      -- Numbers it had in other branches before a move (db/115): "was SD12".
      (SELECT array_agg(order_ref(h.branch_id, h.order_no, 'supply') ORDER BY h.created_at)
         FROM order_number_history h
        WHERE h.order_id = os.id AND h.kind = 'supply' AND h.branch_id <> os.branch_id) AS previous_refs,
      os.branch_id,
      os.order_date::text,
      os.delivered,
      os.in_customs,
      os.received,
      os.notes,
      os.delivery_date::text,
      os.in_customs_date::text,
      os.received_date::text,
      os.est_delivery_date::text,
      os.tracking_number,
      s.id   AS supplier_id,
      s.name AS supplier_name,
      COALESCE(t.total, 0)          AS total,
      COALESCE(pd.paid_amount, 0)   AS paid_amount,
      COALESCE(t.product_list, '')  AS product_list,
      COALESCE(t.agg_qty, 0) AS agg_qty, COALESCE(t.agg_shipped, 0) AS agg_shipped,
      COALESCE(t.agg_in_customs, 0) AS agg_in_customs, COALESCE(t.agg_received, 0) AS agg_received
    FROM orders_suppliers os
    LEFT JOIN suppliers s ON s.id = os.supplier_id
    LEFT JOIN totals t    ON t.order_id = os.id
    LEFT JOIN paid pd     ON pd.order_id = os.id
    WHERE os.tenant_id = ${TENANT_ID}
      AND ${branchIn(sql, ids, 'os.branch_id')}
      ${q ? sql`AND (
        s.name            ILIKE ${'%' + q + '%'} OR
        os.order_no::text ILIKE ${'%' + q + '%'} OR
        order_ref(os.branch_id, os.order_no, 'supply') ILIKE ${'%' + q + '%'} OR
        EXISTS (SELECT 1 FROM order_number_history h
                 WHERE h.order_id = os.id AND h.kind = 'supply' AND h.branch_id <> os.branch_id
                   AND (h.order_no::text ILIKE ${'%' + q + '%'}
                        OR order_ref(h.branch_id, h.order_no, 'supply') ILIKE ${'%' + q + '%'})) OR
        t.product_list    ILIKE ${'%' + q + '%'} OR
        os.notes          ILIKE ${'%' + q + '%'} OR
        os.tracking_number ILIKE ${'%' + q + '%'}
      )` : sql``}
      ${fromDate   ? sql`AND os.order_date >= ${fromDate}::date` : sql``}
      ${toDate     ? sql`AND os.order_date <= ${toDate}::date`   : sql``}
      ${minAmount != null ? sql`AND COALESCE(t.total, 0) >= ${minAmount}` : sql``}
      ${maxAmount != null ? sql`AND COALESCE(t.total, 0) <= ${maxAmount}` : sql``}
      ${supplierId ? sql`AND os.supplier_id = ${supplierId}::uuid` : sql``}
      ${productId  ? sql`AND EXISTS (
        SELECT 1 FROM order_items_suppliers x
         WHERE x.order_id = os.id AND x.tenant_id = ${TENANT_ID} AND x.product_id = ${productId}::uuid
      )` : sql``}
    ORDER BY os.order_date DESC NULLS LAST, os.order_no DESC
    ${hasSearch ? sql`LIMIT 1000` : sql`LIMIT 50`}
  `

  // Status is derived per order in JS (shared with Supplier detail), then filtered.
  // A status filter counts as a search, so the 1000 above are all candidates.
  const out = orders
    .map(({ agg_qty, agg_shipped, agg_in_customs, agg_received, ...o }) => ({
      ...o,
      derived_status: deriveSupplierOrderStatus({
        qty: agg_qty, shipped: agg_shipped, in_customs: agg_in_customs, received: agg_received,
      }),
    }))
    .filter(o => !status || o.derived_status === status)

  if (p.items === '1' && out.length) {
    const ids = out.map(o => o.id)
    const lines = await sql`
      SELECT ois.id, ois.order_id::text AS order_id, ois.product_id,
             p.name AS product_name, p.variant, p.variant_2,
             COALESCE(ois.qty, 0)::float8          AS qty,
             COALESCE(ois.qty_shipped, 0)::float8    AS qty_shipped,
             COALESCE(ois.qty_in_customs, 0)::float8 AS qty_in_customs,
             COALESCE(ois.qty_received, 0)::float8 AS qty_received
        FROM order_items_suppliers ois
        LEFT JOIN products p ON p.id = ois.product_id
       WHERE ois.tenant_id = ${TENANT_ID} AND ois.order_id = ANY(${ids}::uuid[])
       ORDER BY ois.created_at
    `
    const byOrder = {}
    for (const l of lines) (byOrder[l.order_id] ??= []).push(l)
    for (const o of out) o.items = byOrder[o.id] ?? []
  }

  return cors(200, { orders: out })
})

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-tenant-id,x-active-tenant,x-active-user',
    },
    body: JSON.stringify(body),
  }
}
