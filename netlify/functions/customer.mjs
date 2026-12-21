// netlify/functions/customer.mjs

import { resolveAuthz } from './utils/auth.mjs'
import { branchesInView, branchIn, customerVisibleIn } from './utils/scope.mjs'
import { storedCustomerType } from './utils/customer-type.mjs'

// ---------------------------------------------------------------------------
// Helper: any customer_type that isn't 'Partner' is a "direct" customer.
// Tenants can customize the stored label (e.g. 'BLV', 'Client', etc.)
// so we branch on what it's NOT rather than what it IS.
// ---------------------------------------------------------------------------
export function isDirectType(customer_type) {
  return !!customer_type && customer_type !== 'Partner'
}

import { withErrorLogging } from './utils/with-error-logging.mjs'

export const handler = withErrorLogging('customer', async (event) => {
  if (event.httpMethod === 'OPTIONS') return cors(204, {})
  if (event.httpMethod === 'GET')    return getCustomer(event)
  if (event.httpMethod === 'PUT')    return updateCustomer(event)
  return cors(405, { error: 'Method not allowed' })
})

async function getCustomer(event) {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })

    const id = (event.queryStringParameters?.id || '').trim()
    if (!id) return cors(400, { error: 'id required' })

    const sql = neon(DATABASE_URL)

    const authz = await resolveAuthz({ sql, event })
    if (authz.error) return cors(403, { error: authz.error })

    const TENANT_ID = authz.tenantId
    const USER_ID = authz.actingUserId ?? authz.userId

    await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivered_at DATE`

    // Branches in view (null = all): the customer must be visible to them (own, or
    // has ordered from them), and only their orders, payments and returns count.
    const ids = await branchesInView(sql, authz, event)

    const cust = await sql`
      SELECT c.id, c.name, c.customer_type, c.shipping_cost, c.company_name, c.phone, c.email,
             c.address1, c.address2, c.city, c.state, c.postal_code, c.country, c.sms_consent,
             c.branch_id
      FROM customers c
      WHERE c.tenant_id = ${TENANT_ID} AND c.id = ${id}
        AND ${customerVisibleIn(sql, ids, 'c')}
      LIMIT 1
    `
    if (cust.length === 0) return cors(404, { error: 'Not found' })
    const customer = cust[0]

    const totals = await sql`
      WITH o AS (
        SELECT SUM(oi.qty * oi.unit_price)::numeric(12,2) AS total_orders
        FROM orders o
        JOIN order_items oi ON oi.order_id = o.id
        WHERE o.tenant_id = ${TENANT_ID} AND o.customer_id = ${id}
          AND ${branchIn(sql, ids, 'o.branch_id')}
      ),
      p AS (
        SELECT SUM(amount)::numeric(12,2) AS total_payments
        FROM payments
        WHERE tenant_id = ${TENANT_ID} AND customer_id = ${id}
          AND ${branchIn(sql, ids, 'branch_id')}
      ),
      r AS (
        SELECT
          COALESCE(SUM(CASE WHEN settlement_type = 'refund' THEN settlement_amount ELSE 0 END),0)::numeric(12,2) AS total_refund_credits,
          COALESCE(SUM(CASE WHEN settlement_type = 'store_credit' THEN settlement_amount ELSE 0 END),0)::numeric(12,2) AS total_issued_store_credit
        FROM returns
        WHERE tenant_id = ${TENANT_ID} AND customer_id = ${id}
          AND ${branchIn(sql, ids, 'branch_id')}
          AND settlement_type IN ('refund', 'store_credit')
      ),
      sc_used AS (
        SELECT COALESCE(SUM(amount),0)::numeric(12,2) AS total_redeemed_store_credit
        FROM payments
        WHERE tenant_id = ${TENANT_ID} AND customer_id = ${id}
          AND ${branchIn(sql, ids, 'branch_id')}
          AND payment_type = 'Store Credit'
      ),
      dr AS (
        SELECT
          COALESCE(SUM(CASE WHEN o.delivered THEN ret.settlement_amount ELSE 0 END),0)::numeric(12,2) AS delivered_return_credits,
          COALESCE(SUM(CASE WHEN NOT o.delivered THEN ret.settlement_amount ELSE 0 END),0)::numeric(12,2) AS not_delivered_return_credits
        FROM returns ret
        JOIN orders o ON o.id = ret.order_id
        WHERE ret.tenant_id = ${TENANT_ID}
          AND ret.customer_id = ${id}
          AND ${branchIn(sql, ids, 'ret.branch_id')}
          AND ret.settlement_type = 'refund'
      )
      SELECT COALESCE(o.total_orders,0)                  AS total_orders,
             COALESCE(p.total_payments,0)                 AS total_payments,
             r.total_refund_credits                       AS total_return_credits,
             r.total_issued_store_credit,
             sc_used.total_redeemed_store_credit,
             (r.total_issued_store_credit - sc_used.total_redeemed_store_credit) AS available_store_credit,
             dr.delivered_return_credits,
             dr.not_delivered_return_credits,
             (COALESCE(o.total_orders,0) - COALESCE(p.total_payments,0) - r.total_refund_credits) AS owed_to_me
      FROM o, p, r, sc_used, dr
    `

    const orders = await sql`
      SELECT
        o.id,
        o.branch_id,
        o.order_no, order_ref(o.branch_id, o.order_no) AS order_ref,
        o.order_date,
        o.delivered,
        o.delivered_quantity,
        o.delivered_at,
        o.delivery_status,
        o.notes,
        COALESCE(SUM(oi.qty * oi.unit_price),0)::numeric(12,2) AS total,
        COALESCE(SUM(oi.qty),0)::numeric(10,2) AS total_qty,
        COALESCE(
          json_agg(
            json_build_object(
              'id', oi.id, 'product_name', p.name, 'qty', oi.qty, 'unit_price', oi.unit_price, 'delivered_qty', oi.delivered_qty,
              'qty_returned', COALESCE((SELECT SUM(ri.qty_returned) FROM return_items ri WHERE ri.order_item_id = oi.id), 0)
            )
            ORDER BY oi.id ASC
          ) FILTER (WHERE oi.id IS NOT NULL),
          '[]'::json
        ) AS items,
        pa.partner_amount,
        ret.return_count,
        ret.total_settled,
        ret.total_qty_returned,
        us.sort_order AS user_sort_order
      FROM orders o
      -- This user's own dragged order of this customer's orders (db/89)
      LEFT JOIN user_list_sort us
        ON us.item_id = o.id AND us.tenant_id = ${TENANT_ID}
       AND us.user_id = ${USER_ID}::uuid AND us.list_name = 'customer_orders'
      LEFT JOIN order_items oi ON oi.order_id = o.id
      LEFT JOIN products p ON p.id = oi.product_id AND p.tenant_id = o.tenant_id
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(op.amount),0)::numeric(12,2) AS partner_amount
        FROM order_partners op
        WHERE op.order_id = o.id
      ) pa ON true
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS return_count,
               COALESCE(SUM(r.settlement_amount),0)::numeric(12,2) AS total_settled,
               COALESCE((
                 SELECT SUM(ri.qty_returned) FROM return_items ri
                 JOIN returns r2 ON r2.id = ri.return_id
                 WHERE r2.order_id = o.id
               ), 0)::numeric AS total_qty_returned
        FROM returns r
        WHERE r.order_id = o.id AND r.tenant_id = ${TENANT_ID}
      ) ret ON true
      WHERE o.tenant_id = ${TENANT_ID}
        AND o.customer_id = ${id}
        AND ${branchIn(sql, ids, 'o.branch_id')}
      GROUP BY
        o.id,
        o.branch_id,
        o.order_no,
        o.order_date,
        o.delivered,
        o.delivered_quantity,
        o.delivered_at,
        o.delivery_status,
        o.notes,
        pa.partner_amount,
        ret.return_count,
        ret.total_settled,
        ret.total_qty_returned,
        us.sort_order
      ORDER BY o.order_date DESC, o.order_no DESC
    `

    const payments = await sql`
      SELECT p.id, p.payment_date, p.payment_type, p.amount, p.notes, p.created_at,
             p.order_id, o.order_no, order_ref(o.branch_id, o.order_no) AS order_ref, p.branch_id
      FROM payments p
      LEFT JOIN orders o ON o.id = p.order_id AND o.tenant_id = ${TENANT_ID}
      WHERE p.tenant_id = ${TENANT_ID} AND p.customer_id = ${id}
        AND ${branchIn(sql, ids, 'p.branch_id')}
      -- No limit: Show all payments, the per-order paid colours and the printout
      -- all need every payment (orders above are not limited either).
      ORDER BY p.payment_date DESC, p.created_at DESC
    `

    const providerRows = await sql`
      SELECT 1 FROM tenant_payment_providers
      WHERE tenant_id = ${TENANT_ID} AND enabled = true
        AND publishable_key IS NOT NULL AND secret_key IS NOT NULL
      LIMIT 1
    `.catch(() => [])
    const hasPaymentProvider = providerRows.length > 0

    const tokens = await sql`
      SELECT id, card_type, last_four, exp_date, created_at
      FROM customer_payment_tokens
      WHERE tenant_id = ${TENANT_ID} AND customer_id = ${id}
      ORDER BY created_at DESC
    `.catch(() => [])

    // Whether this user has dragged this customer's orders into an order of their own
    const hasUserOrder = orders.some(o => o.user_sort_order != null)

    return cors(200, { customer, totals: totals[0], orders, payments, hasPaymentProvider, tokens, hasUserOrder })
}

async function updateCustomer(event) {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })

    const body = JSON.parse(event.body || '{}')
    const {
      id, name, customer_type, shipping_cost, apply_to_history, effective_date, company_name,
      phone, email, sms_consent, address1, address2, city, state, postal_code, country
    } = body || {}

    if (!id)   return cors(400, { error: 'id is required' })
    if (!name || typeof name !== 'string') return cors(400, { error: 'name is required' })
    if (customer_type !== undefined && (!customer_type || typeof customer_type !== 'string')) {
      return cors(400, { error: 'customer_type must be a non-empty string' })
    }
    const sc = (shipping_cost === null || shipping_cost === undefined)
      ? null
      : Number(shipping_cost)
    if (shipping_cost !== undefined && shipping_cost !== null && !Number.isFinite(sc)) {
      return cors(400, { error: 'shipping_cost must be a number or null' })
    }

    const sql = neon(DATABASE_URL)
    const authz = await resolveAuthz({ sql, event })
    if (authz.error) return cors(403, { error: authz.error })

    const TENANT_ID = authz.tenantId
    // Partner, or the account's direct type (BLV where the account uses it)
    const storedType = customer_type !== undefined ? await storedCustomerType(sql, TENANT_ID, customer_type) : null

    // Get current shipping cost to check if it changed
    const current = await sql`
      SELECT shipping_cost
      FROM customers
      WHERE tenant_id = ${TENANT_ID} AND id = ${id}
      LIMIT 1
    `
    if (current.length === 0) return cors(404, { error: 'Customer not found' })

    // numeric comes back as text ("0.00"): compare as numbers, or every save looks like a change
    const currentShippingCost = current[0].shipping_cost === null ? null : Number(current[0].shipping_cost)
    const shippingCostChanged = sc !== currentShippingCost

    // Determine if we should update customers.shipping_cost immediately
    let shouldUpdateShippingCostNow = false;
    
    if (shippingCostChanged) {
      if (apply_to_history) {
        // Applying to all history = effective immediately
        shouldUpdateShippingCostNow = true;
      } else if (effective_date) {
        // Check if effective date is today or in the past
        const effectiveDateObj = new Date(effective_date + 'T00:00:00Z');
        const today = new Date();
        today.setUTCHours(0, 0, 0, 0);
        shouldUpdateShippingCostNow = effectiveDateObj <= today;
      } else {
        // No specific date = from next order = effective now
        shouldUpdateShippingCostNow = true;
      }
    }

    // Update customer record
    const res = await sql`
      UPDATE customers SET
        name = ${name},
        customer_type = COALESCE(${storedType}, customer_type),
        shipping_cost = CASE 
          WHEN ${shouldUpdateShippingCostNow} THEN ${sc}
          ELSE shipping_cost
        END,
        company_name = ${company_name ?? null},
        phone = ${phone ?? null},
        email = ${email ?? null},
        sms_consent = COALESCE(${sms_consent ?? null}::boolean, sms_consent),
        sms_consent_at = CASE WHEN ${sms_consent ?? null}::boolean IS TRUE AND NOT sms_consent THEN now() ELSE sms_consent_at END,
        address1 = ${address1 ?? null},
        address2 = ${address2 ?? null},
        city = ${city ?? null},
        state = ${state ?? null},
        postal_code = ${postal_code ?? null},
        country = ${country ?? null}
      WHERE tenant_id = ${TENANT_ID} AND id = ${id}
      RETURNING id
    `
    if (res.length === 0) return cors(404, { error: 'Not found' })

    // Handle shipping cost history if cost changed
    if (shippingCostChanged) {
      if (apply_to_history) {
        // Delete all previous history entries for this customer
        await sql`
          DELETE FROM shipping_cost_history
          WHERE tenant_id = ${TENANT_ID} AND customer_id = ${id}
        `
        // Insert single entry backdated to beginning - applies to all orders
        await sql`
          INSERT INTO shipping_cost_history (tenant_id, customer_id, shipping_cost, effective_from)
          VALUES (${TENANT_ID}, ${id}, ${sc}, '1970-01-01')
        `
      } else if (effective_date) {
        // Insert entry with specific date
        await sql`
          INSERT INTO shipping_cost_history (tenant_id, customer_id, shipping_cost, effective_from)
          VALUES (${TENANT_ID}, ${id}, ${sc}, ${effective_date})
        `
      } else {
        // Normal case: add new entry with current timestamp
        await sql`
          INSERT INTO shipping_cost_history (tenant_id, customer_id, shipping_cost, effective_from)
          VALUES (${TENANT_ID}, ${id}, ${sc}, NOW())
        `
      }
    }

    return cors(200, { 
      ok: true,
      applied_to_history: apply_to_history && shippingCostChanged
    })
}

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,PUT,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-tenant-id',
    },
    body: JSON.stringify(body),
  }
}










