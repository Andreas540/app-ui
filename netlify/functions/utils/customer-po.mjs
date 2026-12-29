// netlify/functions/utils/customer-po.mjs
// Order lines tied to a customer's purchase order (db/124: order_items.purchase_order_id).
// A line may only go against a PO from the same account and the order's own customer,
// and a PO for a project (db/127) only takes lines of orders for that project.

/** The PO ids from the lines that are this customer's own POs. */
export async function validCustomerPoIds(sql, tenantId, customerId, lines, projectId = null) {
  const wanted = [...new Set(lines.map(l => l.purchase_order_id).filter(Boolean).map(String))]
  if (wanted.length === 0 || !customerId) return new Set()
  const rows = await sql`
    SELECT id::text AS id FROM purchase_orders
     WHERE tenant_id = ${tenantId}::uuid AND po_type = 'inbound'
       AND customer_id = ${customerId}::uuid AND id = ANY(${wanted}::uuid[])
       AND (project_id IS NULL OR project_id = ${projectId}::uuid)
  `
  return new Set(rows.map(r => r.id))
}

/** Tie one saved line to its PO (a separate update, so orders without POs never touch the column). */
export async function linkLinePo(sql, orderItemId, poId) {
  if (!orderItemId || !poId) return
  await sql`UPDATE order_items SET purchase_order_id = ${poId}::uuid WHERE id = ${orderItemId}::uuid`
}
