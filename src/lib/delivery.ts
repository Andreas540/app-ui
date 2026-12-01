// src/lib/delivery.ts
// The one place that turns a customer order's delivery status into the ✓ / ◐ / ○
// symbol, its colour and its label. The status itself comes from the database
// (orders.delivery_status: delivered when the delivered flag is set, partial when
// some quantity is delivered, otherwise not_delivered).
//
// Used by the Dashboard Orders card and Search Orders. Other pages still draw their
// own copy (OrderDetailModal, CustomerDetail, TimelineOverviewPage) and can move here.
import type { TFunction } from 'i18next'

export type DeliveryStatus = 'not_delivered' | 'partial' | 'delivered'

type DeliveryFields = {
  delivery_status?: string | null
  delivered?: boolean | null
  delivered_quantity?: number | string | null
  total_qty?: number | string | null
  qty?: number | string | null
}

export function deliveryStatusOf(order: DeliveryFields): DeliveryStatus {
  if (order.delivery_status === 'delivered' || order.delivery_status === 'partial' || order.delivery_status === 'not_delivered') {
    return order.delivery_status
  }
  const deliveredQty = Number(order.delivered_quantity ?? 0)
  const totalQty = Number(order.total_qty ?? order.qty ?? 0)
  if (totalQty > 0) {
    if (deliveredQty <= 0) return 'not_delivered'
    return deliveredQty >= totalQty ? 'delivered' : 'partial'
  }
  // Quantities missing: fall back to the delivered flag.
  return order.delivered ? 'delivered' : 'not_delivered'
}

export function deliveryVisual(order: DeliveryFields, t: TFunction) {
  const status = deliveryStatusOf(order)
  const deliveredQty = Number(order.delivered_quantity ?? 0)
  const totalQty = Number(order.total_qty ?? order.qty ?? 0)
  const counts = { delivered: deliveredQty, total: totalQty }

  if (status === 'delivered') {
    return {
      status, symbol: '✓', color: '#10b981',
      label: totalQty ? t('delivery.deliveredInFullQty', counts) : t('delivery.deliveredInFull'),
    }
  }
  if (status === 'partial') {
    return {
      status, symbol: '◐', color: '#f59e0b',
      label: totalQty ? t('delivery.partiallyDeliveredQty', counts) : t('delivery.partiallyDelivered'),
    }
  }
  return { status, symbol: '○', color: '#d1d5db', label: t('delivery.notDelivered') }
}
