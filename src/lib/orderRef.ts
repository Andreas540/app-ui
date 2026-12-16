// src/lib/orderRef.ts
// An order number as people see it: the branch's prefix in front (M12; supply
// orders SM3), or the plain number when the branch has none, as before.
// The server computes it (SQL order_ref(), db/105) and sends it as order_ref
// next to order_no; sorting and saving keep using the plain order_no.

export function orderRef(o: { order_ref?: string | null; order_no?: number | string | null } | null | undefined): string {
  if (!o) return ''
  if (o.order_ref) return o.order_ref
  return o.order_no != null ? String(o.order_no) : ''
}
