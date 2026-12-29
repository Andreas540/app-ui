// src/lib/orderFormFields.ts
// The fields of New order and Edit order that can be hidden, set in Page
// configurations (SuperAdmin > Business types for the default, Tenant Admin > UI
// Settings for the account). One config, 'customer-order', for both pages.
// Missing or true = shown.

import { getTenantConfig } from './tenantConfig'

export const ORDER_FORM_PAGE_ID = 'customer-order'

export const ORDER_FORM_FIELDS = [
  { key: 'price_last_time', labelKey: 'orders.priceLastTime' }, // New order only
  { key: 'unit_identifier', labelKey: 'orders.unitIdentifier' },
  { key: 'due_date',        labelKey: 'orders.dueDate' },
  { key: 'project',         labelKey: 'projects.field' },   // shown only when the customer has a project
] as const

export function orderFormFieldDefaults(): Record<string, boolean> {
  return Object.fromEntries(ORDER_FORM_FIELDS.map(f => [f.key, true]))
}

/** Which of the hideable fields the account shows. */
export function orderFormShown(tenantId: string | null | undefined): Record<(typeof ORDER_FORM_FIELDS)[number]['key'], boolean> {
  const fields = getTenantConfig(tenantId).pages?.[ORDER_FORM_PAGE_ID]?.fields ?? {}
  return {
    price_last_time: fields.price_last_time !== false,
    unit_identifier: fields.unit_identifier !== false,
    due_date: fields.due_date !== false,
    project: fields.project !== false,
  }
}
