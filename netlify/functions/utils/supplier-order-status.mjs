// One supply order's delivery status, from its lines' stage quantities summed over
// the order (order_items_suppliers: qty, qty_shipped, qty_in_customs, qty_received).
// The Supplier detail page, the supply order search and the supply order modal all
// use this, so an order shows the same symbol everywhere.
//
// Only an order with all its quantity in a single stage gets that stage; a mix of
// stages is 'mixed', some received and nothing elsewhere is 'partial'.
// Deliberately does not read the order-level flags (orders_suppliers.delivered /
// in_customs / received): those are on/off for the whole order and miss partly
// shipped or partly received orders.
export function deriveSupplierOrderStatus({ qty, shipped, in_customs, received }) {
  const tq = Number(qty) || 0
  const tr = Number(received) || 0
  const tc = Number(in_customs) || 0
  const ts = Number(shipped) || 0
  if (tq === 0)                      return 'pending'
  if (tr >= tq)                      return 'received'
  if (tr > 0 && (ts > 0 || tc > 0)) return 'mixed'
  if (ts > 0 && tc > 0)             return 'mixed'
  if (tr > 0)                        return 'partial'
  if (tc > 0)                        return 'in_customs'
  if (ts > 0)                        return 'shipped'
  return 'pending'
}

export const SUPPLIER_ORDER_STATUSES = ['pending', 'shipped', 'in_customs', 'partial', 'mixed', 'received']
