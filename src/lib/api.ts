// src/lib/api.ts


// ---- Core types ----
import { API_BASE } from './apiBase'
import { branchesForPage } from './branchView'

export type Person = { id: string; name: string; type?: 'Customer' | 'Partner'; customer_type?: 'BLV' | 'Partner'; branch_id?: string | null }
export type Product = { id: string; name: string; category?: 'product' | 'service' | 'material'; product_kind?: 'standard' | 'addon'; price_amount?: number | null; unit_tracking?: 'none' | 'on_promote' | 'serialized_intake'; variant?: string | null; sku?: string | null; barcode?: string | null; product_category?: string | null }

export type CoverageProduct = {
  id: string
  name: string
  cost: number | null
  price_amount: number | null
  coverage_duration_days: number | null
  coverage_ref: string | null
  coverage_issuer_type: 'manufacturer' | 'shop' | 'third_party' | null
  coverage_issuer_name: string | null
  coverage_doc_data: string | null
}

export type UnitCoverage = {
  id: number
  order_item_id: string | null
  coverage_product_id: string | null
  name: string
  issuer_type: 'manufacturer' | 'shop' | 'third_party'
  issuer_name: string | null
  coverage_ref: string | null
  start_date: string
  end_date: string
  is_active: boolean
  order_no: number | null
  customer_name: string | null
}

export type CoverageOrderLine = {
  order_item_id: string
  order_id: string
  order_no: number
  order_date: string
  customer_id: string | null
  customer_name: string | null
  coverage_product_id: string
  name: string
  coverage_duration_days: number | null
  coverage_ref: string | null
  coverage_issuer_type: string | null
  coverage_issuer_name: string | null
  qty: number
  bound_count: number
  is_customer_match: boolean
}

// Call your deployed site in dev; same-origin in prod
const base = API_BASE

// ---- Helper: Get auth headers ----
/** Records a page view for Stats & Logs. Fire-and-forget: a failure is ignored. */
export function logPageView(action: string): void {
  fetch(`${base}/api/log-activity`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify({ action }),
  }).catch(() => {})
}

export function getAuthHeaders(): HeadersInit {
  const token = localStorage.getItem('authToken')
  const activeTenant = localStorage.getItem('activeTenantId')
  const activeUser = localStorage.getItem('activeUserId')
  // The selection, narrowed to the branches where this person has the current
  // page (feature access per branch); 'none' when that leaves no branch.
  const branches = branchesForPage()

  return {
    'content-type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(activeTenant ? { 'X-Active-Tenant': activeTenant } : {}),
    ...(activeUser ? { 'X-Active-User': activeUser } : {}),
    ...(branches ? { 'X-Active-Branches': branches.length ? branches.join(',') : 'none' } : {}),
  }
}

// ---- Maintenance kick-out ----
const MAINTENANCE_PATH = '/maintenance.html'

function kickOutToMaintenance() {
  try {
    localStorage.removeItem('authToken')
    localStorage.removeItem('activeTenantId')
    sessionStorage.clear()
  } catch {
    // ignore storage errors
  }
  // Force navigation away from the running SPA
  window.location.replace(MAINTENANCE_PATH)
}

async function handleAuthFailure(res: Response) {
  // Backend returns 503 during maintenance - kick everyone out
  if (res.status === 503) {
    kickOutToMaintenance()
    throw new Error(`Auth blocked (status ${res.status})`)
  }
  // Session expired or unauthorized - redirect to login
  if (res.status === 401 || res.status === 403) {
    try {
      localStorage.removeItem('authToken')
      localStorage.removeItem('userData')
      localStorage.removeItem('activeTenantId')
    } catch { /* ignore */ }
    window.location.replace('/login')
    throw new Error(`Auth blocked (status ${res.status})`)
  }
}

async function apiFetch(input: RequestInfo | URL, init?: RequestInit) {
    
  const res = await fetch(input, init)
  await handleAuthFailure(res)
  return res
}

// ---- Bootstrap (customers + products without price) ----
export async function fetchBootstrap() {
  const res = await apiFetch(`${base}/api/bootstrap`, {
    method: 'GET',
    cache: 'no-store',
    headers: getAuthHeaders()
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Failed to load bootstrap data (status ${res.status}) ${text?.slice(0, 140)}`)
  }
  return (await res.json()) as {
    customers: Person[]
    products: Product[]
    partners?: Array<{ id: string; name: string }>
    suppliers?: Array<{ id: string; name: string }>
    ampHasTerminal?: boolean
  }
}

// ---- Orders API ----
export type NewOrderInput = {
  customer_id: string
  product_id: string
  qty: number
  unit_price: number // per-order-line price
  date: string // YYYY-MM-DD
  delivered?: boolean
  delivered_at?: string | null
  discount?: number
  notes?: string
  product_cost?: number
  shipping_cost?: number
  partner_splits?: Array<{ partner_id: string; amount: number }>
}

export async function createOrder(input: NewOrderInput) {
  const res = await apiFetch(`${base}/api/orders`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(input)
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Failed to save order (status ${res.status}) ${text?.slice(0, 140)}`)
  }
  return (await res.json()) as { ok: true; order_id: string; order_no: number }
}

// ---- Payment types (definitions live in paymentTypes.ts) ----
import type { PaymentType, PartnerPaymentType, SupplierPaymentType } from './paymentTypes'
export type { PaymentType, PartnerPaymentType, SupplierPaymentType }
export {
  PAYMENT_TYPES, PAYMENT_TYPES_SEK, PAYMENT_TYPES_COP,
  PARTNER_PAYMENT_TYPES, PARTNER_PAYMENT_TYPES_SEK, PARTNER_PAYMENT_TYPES_COP,
  SUPPLIER_PAYMENT_TYPES, SUPPLIER_PAYMENT_TYPES_SEK, SUPPLIER_PAYMENT_TYPES_COP,
  tPaymentType,
} from './paymentTypes'

// ---- Customer Payments API ----

export type NewPaymentInput = {
  customer_id: string
  payment_type: PaymentType
  amount: number
  payment_date: string
  notes?: string | null
  order_id?: string | null
  /** Payment on account only: one of the customer's branches (getPaymentBranchOptions). */
  branch_id?: string | null
}

/** The branches a payment on account from this customer may go to, and the default. */
export async function getPaymentBranchOptions(customerId: string) {
  const res = await apiFetch(`${base}/api/payments?action=branchOptions&customer_id=${encodeURIComponent(customerId)}`, {
    headers: getAuthHeaders(),
  })
  if (!res.ok) throw new Error(`Failed to load branches (status ${res.status})`)
  return (await res.json()) as { options: { id: string; name: string }[]; default: string | null; own: string | null }
}

export async function createPayment(input: NewPaymentInput) {
  const res = await apiFetch(`${base}/api/payments`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(input)
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Failed to save payment (status ${res.status}) ${text?.slice(0, 140)}`)
  }
  return (await res.json()) as { ok: true; id: string; branch_id?: string | null }
}

export async function listPayments(limit = 20) {
  const res = await apiFetch(`${base}/api/payments?limit=${encodeURIComponent(String(limit))}`, {
    cache: 'no-store',
    headers: getAuthHeaders()
  })
  if (!res.ok) throw new Error(`Failed to load payments (status ${res.status})`)
  return (await res.json()) as {
    payments: Array<{
      id: string
      payment_date: string
      payment_type: PaymentType
      amount: number
      customer_name: string
      customer_id: string
      notes?: string | null
    }>
  }
}

// ---- Partner Payments API ----

export type NewPartnerPaymentInput = {
  partner_id: string
  payment_type: PartnerPaymentType
  amount: number
  payment_date: string
  notes?: string | null
  order_id?: string | null
  /** The Branch field's choice; omitted = the order's branch, else the branch in view. */
  branch_id?: string | null
}

export async function createPartnerPayment(input: NewPartnerPaymentInput) {
  const res = await apiFetch(`${base}/api/partner-payment`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(input)
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Failed to save partner payment (status ${res.status}) ${text?.slice(0, 140)}`)
  }
  return (await res.json()) as { ok: true; id: string }
}

// ---- Supplier Payments API ----

export type NewSupplierPaymentInput = {
  supplier_id: string
  payment_type: SupplierPaymentType
  amount: number
  payment_date: string
  notes?: string | null
  order_id?: string | null
  /** The Branch field's choice; omitted = the supply order's branch, else the branch in view. */
  branch_id?: string | null
}

export async function createSupplierPayment(input: NewSupplierPaymentInput) {
  const res = await apiFetch(`${base}/api/supplier-payment`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(input)
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Failed to save supplier payment (status ${res.status}) ${text?.slice(0, 140)}`)
  }
  return (await res.json()) as { ok: true; id: string }
}

// ---- Customers (with totals/owed) ----
export type CustomerWithOwed = {
  id: string
  name: string
  customer_type?: 'BLV' | 'Partner'
  total_orders: number
  total_payments: number
  owed_to_partners?: number
  owed_to_me: number
  sort_order?: number | null
  /** This user's own position (db/89), when they have dragged the list */
  user_sort_order?: number | null
}

/** Base sort is always a real comparator; custom order is an overlay on top of it. */
export type ListSortSettings = { defaultSort: 'name' | 'owed'; useCustom: boolean; hasUserOrder?: boolean }

/** Save the calling user's own order of a list (every id, in order). db/89. */
export type UserSortList = 'customers' | 'partners' | 'customer_orders' | 'partner_orders'
/** Which customer's / partner's orders, for the per-page order lists */
export type UserSortScope = { customerId?: string; partnerId?: string }

export async function saveUserListOrder(list: UserSortList, ids: string[], scope: UserSortScope = {}) {
  const res = await apiFetch(`${base}/api/user-list-sort`, {
    method: 'POST',
    headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ list, ids, ...scope }),
  })
  if (!res.ok) {
    const d = await res.json().catch(() => ({}))
    throw new Error(d.error || `Failed to save order (status ${res.status})`)
  }
}

/** Drop the calling user's own order: back to the company order (for a customer's
 *  orders: back to date order). */
export async function resetUserListOrder(list: UserSortList, scope: UserSortScope = {}) {
  const res = await apiFetch(`${base}/api/user-list-sort`, {
    method: 'DELETE',
    headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ list, ...scope }),
  })
  if (!res.ok) {
    const d = await res.json().catch(() => ({}))
    throw new Error(d.error || `Failed to reset order (status ${res.status})`)
  }
}

export async function listCustomersWithOwed(q?: string) {
  const url = `${base}/api/customers` + (q ? `?q=${encodeURIComponent(q)}` : '')
  const res = await apiFetch(url, {
    cache: 'no-store',
    headers: getAuthHeaders()
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Failed to load customers (status ${res.status}) ${text?.slice(0, 140)}`)
  }
  return (await res.json()) as { customers: CustomerWithOwed[] } & Partial<ListSortSettings>
}

// ---- Partners (with totals) ----
export type PartnerWithOwed = {
  id: string
  name: string
  total_owed: number
  sort_order?: number | null
  user_sort_order?: number | null
}

export async function listPartnersWithOwed(q?: string) {
  const url = `${base}/api/partners` + (q ? `?q=${encodeURIComponent(q)}` : '')
  const res = await apiFetch(url, {
    cache: 'no-store',
    headers: getAuthHeaders()
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Failed to load partners (status ${res.status}) ${text?.slice(0, 140)}`)
  }
  return (await res.json()) as { partners: PartnerWithOwed[] } & Partial<ListSortSettings>
}

// ---- Create/Fetch/Update Customer ----
export type CustomerType = string

export type NewCustomerInput = {
  name: string
  customer_type: CustomerType
  shipping_cost?: number | null
  apply_to_history?: boolean
  company_name?: string | null
  phone?: string | null
  email?: string | null
  sms_consent?: boolean | null
  address1?: string | null
  address2?: string | null
  city?: string | null
  state?: string | null
  postal_code?: string | null
  country?: string | null
  /** The Branch field's choice (components/BranchField); omitted = the branch in view. */
  branch_id?: string | null
}

/** The account's Quick Sales customer, whichever branch it belongs to (null = none yet). */
export async function getQuickSalesCustomerId(): Promise<string | null> {
  const res = await apiFetch(`${base}/api/customers?quick_sales=1`, { cache: 'no-store', headers: getAuthHeaders() })
  if (!res.ok) throw new Error(`Failed to find Quick Sales customer (status ${res.status})`)
  const data = await res.json()
  return data.id ?? null
}

export async function createCustomer(input: NewCustomerInput) {
  const res = await apiFetch(`${base}/api/customers`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(input)
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Failed to create customer (status ${res.status}) ${text?.slice(0, 140)}`)
  }
  return (await res.json()) as { ok: true; id: string }
}

export type OrderSummary = {
  id: string
  /** This user's own position (db/89), when they have dragged this customer's orders */
  user_sort_order?: number | null
  order_no: number
  order_date: string
  delivered: boolean
  total: number
  items?: Array<{ product_name: string | null; qty: number; unit_price: number }>
}

export type PaymentSummary = {
  id: string
  payment_date: string
  payment_type: PaymentType
  amount: number
}

export type CardToken = { id: string; card_type: string | null; last_four: string | null; exp_date: string | null; created_at: string }

export type CustomerDetail = {
  customer: {
    id: string
    name: string
    customer_type?: 'BLV' | 'Partner'
    shipping_cost?: number | null
    company_name?: string | null
    phone?: string | null
    email?: string | null
    sms_consent?: boolean | null
    address1?: string | null
    address2?: string | null
    city?: string | null
    state?: string | null
    postal_code?: string | null
    country?: string | null
  }
  totals: { total_orders: number; total_payments: number; owed_to_me: number }
  orders: OrderSummary[]
  payments: PaymentSummary[]
  hasPaymentProvider: boolean
  tokens?: CardToken[]
  /** This user has dragged this customer's orders into an order of their own */
  hasUserOrder?: boolean
}

export async function fetchCustomerDetail(id: string) {
  const res = await apiFetch(`${base}/api/customer?id=${encodeURIComponent(id)}`, {
    cache: 'no-store',
    headers: getAuthHeaders()
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Failed to load customer (status ${res.status}) ${text?.slice(0, 140)}`)
  }
  return (await res.json()) as CustomerDetail
}

export type UpdateCustomerInput = NewCustomerInput & { id: string; effective_date?: string }

export async function updateCustomer(input: UpdateCustomerInput) {
  const res = await apiFetch(`${base}/api/customer`, {
    method: 'PUT',
    headers: getAuthHeaders(),
    body: JSON.stringify(input)
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Failed to update customer (status ${res.status}) ${text?.slice(0, 140)}`)
  }
  return (await res.json()) as { ok: true }
}

// --- Product categories ---
export async function listProductCategories(type: 'category' | 'subcategory' | 'condition' | 'variant' | 'variant_2'): Promise<string[]> {
  const res = await apiFetch(`${base}/api/product-categories?type=${type}`, { headers: getAuthHeaders() })
  if (!res.ok) throw new Error('Failed to load product categories')
  const j = await res.json()
  return j.categories ?? []
}

export async function createProductCategory(type: 'category' | 'subcategory' | 'condition' | 'variant' | 'variant_2', name: string): Promise<void> {
  const res = await apiFetch(`${base}/api/product-categories`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify({ type, name }),
  })
  if (!res.ok) throw new Error('Failed to save category')
}

// --- Products ---
export async function createProduct(input: { name: string; cost: number; category?: 'product' | 'service' | 'material'; duration_minutes?: number | null; price_amount?: number | null; image_data?: string | null; product_category?: string | null; product_subcategory?: string | null; sku?: string | null; barcode?: string | null; variant?: string | null; variant_2?: string | null; unit_tracking?: 'none' | 'on_promote' | 'serialized_intake'; cost_method?: 'manual' | 'avg_3m' | 'avg_6m' | 'avg_12m' | 'last_purchase' }) {
  const res = await apiFetch(`${base}/api/product`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(input)
  })
  if (!res.ok) {
    let msg = `Failed to create product (status ${res.status})`
    try {
      const j = await res.json()
      if (j?.error) msg += `: ${j.error}`
    } catch {}
    throw new Error(msg)
  }
  return res.json() as Promise<{ product: { id: string; name: string; cost: number } }>
}

export type ProductWithCost = { id: string; name: string; cost: number | null; input_goods_cost?: number | string | null; category?: 'product' | 'service' | 'material'; product_kind?: 'standard' | 'addon'; external_service_id?: string | null; duration_minutes?: number | null; price_amount?: number | null; has_image?: boolean; product_category?: string | null; product_subcategory?: string | null; sku?: string | null; barcode?: string | null; variant?: string | null; variant_2?: string | null; unit_tracking?: 'none' | 'on_promote' | 'serialized_intake'; cost_method?: 'manual' | 'avg_3m' | 'avg_6m' | 'avg_12m' | 'last_purchase' }

export async function listProducts(): Promise<{ products: ProductWithCost[] }> {
  const r = await apiFetch(`${base}/api/product`, {
    method: 'GET',
    headers: getAuthHeaders()
  })
  if (!r.ok) throw new Error(`Failed to load products (${r.status})`)
  return r.json()
}

export async function updateProduct(input: {
  id: string
  name?: string
  cost?: number
  apply_to_history?: boolean
  effective_date?: string
  duration_minutes?: number | null
  price_amount?: number | null
  image_data?: string | null
  product_category?: string | null
  product_subcategory?: string | null
  sku?: string | null
  barcode?: string | null
  variant?: string | null
  variant_2?: string | null
  unit_tracking?: 'none' | 'on_promote' | 'serialized_intake'
}): Promise<{ product: ProductWithCost; applied_to_history?: boolean }> {
  const r = await apiFetch(`${base}/api/product`, {
    method: 'PUT',
    headers: getAuthHeaders(),
    body: JSON.stringify(input)
  })
  if (!r.ok) {
    let msg = `Failed to update product (status ${r.status})`
    try {
      const j = await r.json()
      if (j?.error) msg += `: ${j.error}`
    } catch {}
    throw new Error(msg)
  }
  return r.json()
}

// --- Employee Salary ---
export interface EmployeeSalaryUpdate {
  employee_id: string
  salary: number
  apply_to_history?: boolean
  effective_date?: string
}

// ---- Costs ----
export async function getCostCategories(type: 'B' | 'P') {
  const res = await apiFetch(`${base}/api/cost/categories?type=${type}`, {
    headers: getAuthHeaders()
  })
  if (!res.ok) throw new Error('Failed to fetch cost categories')
  return res.json()
}

export async function getCostTypes(category: string) {
  const res = await apiFetch(`${base}/api/cost/types?category=${encodeURIComponent(category)}`, {
    headers: getAuthHeaders()
  })
  if (!res.ok) throw new Error('Failed to fetch cost types')
  return res.json()
}

export async function createCost(costData: {
  business_private: 'B' | 'P'
  cost_category: string
  cost_type: string
  cost: string
  amount: number
  cost_date?: string
  start_date?: string
  end_date?: string | null
  recur_kind?: 'monthly' | 'weekly' | 'yearly'
  recur_interval?: number
  /** The Branch field's choice; omitted = the branch in view. */
  branch_id?: string | null
}) {
  const res = await apiFetch(`${base}/api/cost`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(costData)
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Failed to create cost' }))
    throw new Error(err.error || err.message || 'Failed to create cost')
  }
  return res.json()
}

export async function getExistingCosts(businessPrivate: 'B' | 'P', year?: number, month?: number) {
  const p = new URLSearchParams({ type: businessPrivate })
  if (year)  p.set('year',  String(year))
  if (month) p.set('month', String(month))
  const response = await apiFetch(`${base}/api/cost/existing?${p}`, {
    headers: getAuthHeaders()
  })
  if (!response.ok) {
    const error = await response.json()
    throw new Error(error.error || 'Failed to fetch existing costs')
  }
  return response.json()
}

export async function updateCost(
  costId: number | string,
  costType: 'recurring' | 'non-recurring',
  costData: {
    business_private: 'B' | 'P'
    cost_category: string
    cost_type: string
    cost: string
    amount: number
    cost_date?: string
    start_date?: string
    end_date?: string | null
    recur_kind?: 'monthly' | 'weekly' | 'yearly'
    recur_interval?: number
  }
) {
  const url = `${base}/api/cost?id=${costId}&type=${costType}`

  console.log('=== API UPDATE COST ===')
  console.log('Constructed URL:', url)
  console.log('costId:', costId, 'type:', typeof costId)
  console.log('costType:', costType)

  const response = await apiFetch(url, {
    method: 'PUT',
    headers: getAuthHeaders(),
    body: JSON.stringify(costData)
  })

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to update cost' }))
    console.error('Update cost failed:', error)
    throw new Error(error.error || 'Failed to update cost')
  }
  return response.json()
}

export async function deleteCost(costId: number | string, costType: 'recurring' | 'non-recurring') {
  const response = await apiFetch(`${base}/api/cost?id=${costId}&type=${costType}`, {
    method: 'DELETE',
    headers: getAuthHeaders()
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to delete cost' }))
    throw new Error(error.error || 'Failed to delete cost')
  }
  return response.json()
}

// ── Coverage products ──────────────────────────────────────────────────────────

export async function listCoverageProducts(): Promise<{ coverage_products: CoverageProduct[] }> {
  const r = await apiFetch(`${base}/.netlify/functions/addon-products`, { headers: getAuthHeaders() })
  if (!r.ok) throw new Error(`Failed to load coverage products (${r.status})`)
  return r.json()
}

export async function createCoverageProduct(input: Omit<CoverageProduct, 'id'>): Promise<{ coverage_product: CoverageProduct }> {
  const r = await apiFetch(`${base}/.netlify/functions/addon-products`, {
    method: 'POST', headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Failed to create') }
  return r.json()
}

export async function updateCoverageProduct(input: Partial<CoverageProduct> & { id: string }): Promise<{ coverage_product: CoverageProduct }> {
  const r = await apiFetch(`${base}/.netlify/functions/addon-products`, {
    method: 'PUT', headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Failed to update') }
  return r.json()
}

// ── Unit coverage attachments ──────────────────────────────────────────────────

export async function listUnitCoverage(unitId: number): Promise<{ coverages: UnitCoverage[] }> {
  const r = await apiFetch(`${base}/.netlify/functions/unit-coverage?unit_id=${unitId}`, { headers: getAuthHeaders() })
  if (!r.ok) throw new Error(`Failed to load coverage (${r.status})`)
  return r.json()
}

export async function getAvailableCoverageLines(unitId: number, tenantWide = false): Promise<{
  unit_delivered_at: string | null
  customer_id: string | null
  lines: CoverageOrderLine[]
}> {
  const url = `${base}/.netlify/functions/unit-coverage?available_for_unit=${unitId}${tenantWide ? '&tenant_wide=1' : ''}`
  const r = await apiFetch(url, { headers: getAuthHeaders() })
  if (!r.ok) throw new Error(`Failed to load coverage lines (${r.status})`)
  return r.json()
}

export async function createUnitCoverage(input: {
  unit_id: number
  order_item_id?: string | null
  coverage_product_id?: string | null
  name: string
  issuer_type: string
  issuer_name?: string | null
  coverage_ref?: string | null
  start_date: string
  end_date: string
}): Promise<{ coverage: UnitCoverage }> {
  const r = await apiFetch(`${base}/.netlify/functions/unit-coverage`, {
    method: 'POST', headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Failed to create') }
  return r.json()
}

export async function updateUnitCoverage(input: { id: number; name?: string; start_date?: string; end_date?: string }): Promise<{ coverage: UnitCoverage }> {
  const r = await apiFetch(`${base}/.netlify/functions/unit-coverage`, {
    method: 'PUT', headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Failed to update') }
  return r.json()
}

export async function deleteUnitCoverage(id: number): Promise<void> {
  const r = await apiFetch(`${base}/.netlify/functions/unit-coverage?id=${id}`, {
    method: 'DELETE', headers: getAuthHeaders(),
  })
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Failed to delete') }
}
