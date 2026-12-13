// A supply order's delivery status, as the server derives it from the lines' stage
// quantities (netlify/functions/utils/supplier-order-status.mjs), and how it looks:
// the symbols and colours of the order list on Supplier detail.
export type SupplierOrderStatus = 'pending' | 'shipped' | 'in_customs' | 'partial' | 'mixed' | 'received'

export const SUPPLIER_STATUS_ORDER: SupplierOrderStatus[] = ['pending', 'shipped', 'in_customs', 'partial', 'mixed', 'received']

/** icon is empty for pending, as on Supplier detail; key is the i18n label. */
export const SUPPLIER_STATUS_LOOK: Record<SupplierOrderStatus, { icon: string; color: string; key: string }> = {
  pending:    { icon: '',  color: '#d1d5db', key: 'suppliers.stagePending' },
  shipped:    { icon: '►', color: '#3b82f6', key: 'suppliers.stageShipped' },
  in_customs: { icon: '◑', color: '#f97316', key: 'suppliers.stageInCustoms' },
  partial:    { icon: '◐', color: '#f59e0b', key: 'suppliers.statusPartial' },
  mixed:      { icon: '⊕', color: '#8b5cf6', key: 'suppliers.statusMixed' },
  received:   { icon: '✓', color: '#10b981', key: 'suppliers.stageReceived' },
}

export function supplierStatusLook(s: string | null | undefined) {
  return SUPPLIER_STATUS_LOOK[(s ?? 'pending') as SupplierOrderStatus] ?? SUPPLIER_STATUS_LOOK.pending
}
