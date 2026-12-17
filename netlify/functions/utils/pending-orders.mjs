// netlify/functions/utils/pending-orders.mjs
//
// Every product line not yet delivered, as { customer, product, due_date, qty } per
// customer, product and delivery due date (db/88; null = none set), sorted customer
// A–Z, product A–Z, due date earliest first. Callers that don't show the due date
// add the rows up per customer and product. Shared by the external
// employee page (employee-pending-orders.mjs) and the in-app Not delivered page
// (not-delivered.mjs), so both always show the same figures.

import { branchIn } from './scope.mjs'
//
// Pending per line = qty − delivered_qty (per-line delivery, db/39). Orders marked
// delivered count as nothing pending. A partly delivered order from before per-line
// tracking stores 0 on every line, so its order-level delivered_quantity is spread
// over the lines in turn, as orders-delivery.mjs does.
// Products: the same set as Supply chain → Not delivered (no services, materials,
// bundles/kits, refund/discount or "other" lines).

// ids: branches in view (in-app page); null = every branch (the employee page).
export async function loadPendingOrderRows(sql, TENANT_ID, ids = null) {
  const rows = await sql`
    WITH lines AS (
      SELECT
        o.id AS order_id,
        o.customer_id,
        o.due_date,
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
      WHERE o.tenant_id = ${TENANT_ID} AND ${branchIn(sql, ids, 'o.branch_id')}
        AND o.delivered = FALSE
    )
    SELECT
      COALESCE(c.name, '—') AS customer,
      p.name AS product,
      to_char(l.due_date, 'YYYY-MM-DD') AS due_date,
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
    GROUP BY c.name, p.name, l.due_date
    HAVING SUM(l.qty - l.delivered) > 0
    ORDER BY LOWER(COALESCE(c.name, '')), LOWER(p.name), l.due_date NULLS LAST
  `

  return rows.map(r => ({ customer: r.customer, product: r.product, due_date: r.due_date || null, qty: Number(r.qty) }))
}
