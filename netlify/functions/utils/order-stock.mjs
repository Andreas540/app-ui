// netlify/functions/utils/order-stock.mjs
// "Removed from inventory" on customer orders (db/85, order_items.stock_removed).
//
// Rule, per order line: stock is reduced by the whole qty when the line is ticked,
// otherwise by its delivered qty. A ticked line is never committed. Only for tenants
// with ui_config.inventoryEarlyRemoval = true, and only for stock-counted products:
// not services, input goods, add-ons or serialized units (their stock is unit status).
//
// The delivery trigger (handle_order_item_delivered_qty) writes 'D' rows from
// delivered_qty only, and order edits delete and re-insert lines, so the ticked effect
// cannot live in a separate row. Instead every path that writes order lines or
// delivered qty calls syncOrderStock afterwards for the products that are, or were,
// ticked: it sets that product's 'D' row for the order to what the rule says. A row
// is only rewritten when the amount differs, so delivery dates are kept.

export async function earlyRemovalEnabled(sql, tenantId) {
  const r = await sql`
    SELECT (ui_config ->> 'inventoryEarlyRemoval') = 'true' AS on
    FROM tenants WHERE id = ${tenantId}::uuid LIMIT 1
  `
  return r[0]?.on === true
}

/** The ids among productIds that can be ticked: products counted in stock by 'D' rows. */
export async function removableProductIds(sql, tenantId, productIds) {
  const ids = [...new Set(productIds.filter(Boolean).map(String))]
  if (!ids.length) return new Set()
  const rows = await sql`
    SELECT id::text AS id FROM products
    WHERE tenant_id = ${tenantId}::uuid
      AND id = ANY(${ids}::uuid[])
      AND COALESCE(category, 'product') NOT IN ('service', 'material')
      AND COALESCE(product_kind, 'standard') = 'standard'
      AND COALESCE(unit_tracking, 'none') <> 'serialized_intake'
      AND lower(trim(name)) <> 'refund/discount'
  `
  return new Set(rows.map(r => r.id))
}

/** Products with a ticked line on this order. */
export async function tickedProductIds(sql, orderId) {
  const rows = await sql`
    SELECT DISTINCT product_id::text AS id FROM order_items
    WHERE order_id = ${orderId}::uuid AND stock_removed AND product_id IS NOT NULL
  `
  return rows.map(r => r.id)
}

/**
 * Sets the 'D' row of each given product on this order to what the rule says.
 * Pass every product that is ticked now or was ticked before the change.
 */
export async function syncOrderStock(sql, orderId, productIds) {
  const ids = [...new Set(productIds.filter(Boolean).map(String))]
  if (!ids.length) return
  const rows = await sql`
    SELECT p.id::text AS product_id,
      COALESCE((
        SELECT SUM(CASE WHEN oi.stock_removed AND oi.qty > 0 THEN oi.qty
                        ELSE GREATEST(oi.delivered_qty, 0) END)
        FROM order_items oi
        WHERE oi.order_id = ${orderId}::uuid AND oi.product_id = p.id
      ), 0)::numeric AS target,
      COALESCE((
        SELECT -SUM(wd.qty) FROM warehouse_deliveries wd
        WHERE wd.order_id = ${orderId}::uuid AND wd.product_id = p.id
          AND wd.supplier_manual_delivered = 'D'
      ), 0)::numeric AS booked
    FROM products p
    WHERE p.id = ANY(${ids}::uuid[])
      AND COALESCE(p.unit_tracking, 'none') <> 'serialized_intake'
  `
  for (const r of rows) {
    const target = Number(r.target)
    if (Math.abs(target - Number(r.booked)) < 1e-9) continue
    await sql`
      DELETE FROM warehouse_deliveries
      WHERE order_id = ${orderId}::uuid AND product_id = ${r.product_id}::uuid
        AND supplier_manual_delivered = 'D'
    `
    if (target > 0) {
      await sql`
        INSERT INTO warehouse_deliveries
          (tenant_id, date, supplier_manual_delivered, product, customer, qty, order_id, product_id)
        SELECT o.tenant_id,
               (CURRENT_TIMESTAMP AT TIME ZONE COALESCE(t.default_timezone, 'UTC'))::date,
               'D', p.name, c.name, ${-target}, o.id, p.id
        FROM orders o
        JOIN tenants t   ON t.id = o.tenant_id
        JOIN customers c ON c.id = o.customer_id
        JOIN products p  ON p.id = ${r.product_id}::uuid
        WHERE o.id = ${orderId}::uuid
      `
    }
  }
}
