// netlify/functions/customers.mjs
import { checkMaintenance } from './utils/maintenance.mjs'
import { resolveAuthz } from './utils/auth.mjs'
import { branchForCreate, branchInView, branchesInView, branchIn, customerVisibleIn } from './utils/scope.mjs'
import { storedCustomerType } from './utils/customer-type.mjs'

export async function handler(event) {
  // 🔴 FIRST LINE - before any other code
  const maintenanceCheck = checkMaintenance()
  if (maintenanceCheck) return maintenanceCheck

  if (event.httpMethod === 'OPTIONS') return cors(204, {});
  if (event.httpMethod === 'GET')     return listCustomers(event);
  if (event.httpMethod === 'POST')    return createCustomer(event);
  return cors(405, { error: 'Method not allowed' });
}

async function listCustomers(event) {
  try {
    const { neon } = await import('@neondatabase/serverless');
    const { DATABASE_URL } = process.env;
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' });

    const sql = neon(DATABASE_URL);

const authz = await resolveAuthz({ sql, event });
if (authz.error) {
  return cors(403, { error: authz.error });
}

const tenantId = authz.tenantId;
const userId = authz.actingUserId ?? authz.userId;

console.log('Loading customers for tenant:', tenantId);

    // The account's Quick Sales customer (the till's shared customer), whichever
    // branch it belongs to: Quick sales lists its orders of the branches in view,
    // and the till must find it rather than create another one per branch view.
    if (event.queryStringParameters?.quick_sales === '1') {
      const [qs] = await sql`
        SELECT id FROM customers
         WHERE tenant_id = ${tenantId} AND name = 'Quick Sales'
         ORDER BY created_at NULLS LAST, id LIMIT 1`;
      return cors(200, { id: qs?.id ?? null });
    }

    const q = (event.queryStringParameters?.q || '').trim();
    const like = q ? `%${q.toLowerCase()}%` : null;

    // Branches in view (null = all): their customers, plus customers who ordered
    // from them, with only their orders, payments and returns in the totals.
    const ids = await branchesInView(sql, authz, event);

    // Get customer list with their order/payment totals
    const rows = await sql`
      SELECT
        c.id,
        c.name,
        c.customer_type,
        c.branch_id,
        COALESCE(t.total_orders, 0)::numeric(12,2)          AS total_orders,
        COALESCE(t.total_payments, 0)::numeric(12,2)         AS total_payments,
        COALESCE(t.total_return_credits, 0)::numeric(12,2)   AS total_return_credits,
        (COALESCE(t.total_issued_store_credit, 0) - COALESCE(t.total_redeemed_store_credit, 0))::numeric(12,2) AS available_store_credit,
        (COALESCE(t.total_orders, 0) - COALESCE(t.total_payments, 0) - COALESCE(t.total_return_credits, 0))::numeric(12,2) AS owed_to_me,
        ts.sort_order,
        us.sort_order AS user_sort_order
      FROM customers c
      LEFT JOIN tenant_customer_sort ts
        ON ts.customer_id = c.id AND ts.tenant_id = ${tenantId}
      -- This user's own dragged order (db/89), layered on the company order above
      LEFT JOIN user_list_sort us
        ON us.item_id = c.id AND us.tenant_id = ${tenantId}
       AND us.user_id = ${userId}::uuid AND us.list_name = 'customers'
      LEFT JOIN LATERAL (
        SELECT
          (SELECT COALESCE(SUM(oi.qty * oi.unit_price), 0)
             FROM orders o
             JOIN order_items oi ON oi.order_id = o.id
            WHERE o.tenant_id = ${tenantId}
              AND o.customer_id = c.id
              AND ${branchIn(sql, ids, 'o.branch_id')}) AS total_orders,
          (SELECT COALESCE(SUM(p.amount), 0)
             FROM payments p
            WHERE p.tenant_id = ${tenantId}
              AND p.customer_id = c.id
              AND ${branchIn(sql, ids, 'p.branch_id')}) AS total_payments,
          (SELECT COALESCE(SUM(r.settlement_amount), 0)
             FROM returns r
            WHERE r.tenant_id = ${tenantId}
              AND r.customer_id = c.id
              AND ${branchIn(sql, ids, 'r.branch_id')}
              AND r.settlement_type = 'refund') AS total_return_credits,
          (SELECT COALESCE(SUM(r.settlement_amount), 0)
             FROM returns r
            WHERE r.tenant_id = ${tenantId}
              AND r.customer_id = c.id
              AND ${branchIn(sql, ids, 'r.branch_id')}
              AND r.settlement_type = 'store_credit') AS total_issued_store_credit,
          (SELECT COALESCE(SUM(p.amount), 0)
             FROM payments p
            WHERE p.tenant_id = ${tenantId}
              AND p.customer_id = c.id
              AND ${branchIn(sql, ids, 'p.branch_id')}
              AND p.payment_type = 'Store Credit') AS total_redeemed_store_credit
      ) t ON TRUE
      WHERE c.tenant_id = ${tenantId}
        AND ${customerVisibleIn(sql, ids, 'c')}
        AND NOT EXISTS (
          SELECT 1 FROM tenant_hidden_customers thc
          WHERE thc.tenant_id = ${tenantId} AND thc.customer_id = c.id
        )
        ${like ? sql`AND LOWER(c.name) LIKE ${like}` : sql``}
      ORDER BY c.name
    `;

    // Calculate global partner totals (not per-customer)
    const partnerTotals = await sql`
      SELECT
        (SELECT COALESCE(SUM(op.amount), 0)
           FROM order_partners op
           JOIN orders o ON o.id = op.order_id
          WHERE o.tenant_id = ${tenantId} AND ${branchIn(sql, ids, 'o.branch_id')}) AS total_owed_to_partners,
        (SELECT COALESCE(SUM(pp.amount), 0)
           FROM partner_payments pp
          WHERE pp.tenant_id = ${tenantId} AND ${branchIn(sql, ids, 'pp.branch_id')}) AS total_partner_payments,
        (SELECT COALESCE(SUM(rpa.amount_reversed), 0)
           FROM return_partner_adjustments rpa
           JOIN returns r ON r.id = rpa.return_id
          WHERE r.tenant_id = ${tenantId} AND ${branchIn(sql, ids, 'r.branch_id')}) AS total_partner_reversals
    `;

    const owedToPartners = Number(partnerTotals[0].total_owed_to_partners);
    const paidToPartners = Number(partnerTotals[0].total_partner_payments);
    const reversalsToPartners = Number(partnerTotals[0].total_partner_reversals);

    // Returned on every fetch so admin changes apply without the user re-logging in.
    // The branch in view's own defaults when it has them (db/98), else the account's.
    const branchId = await branchInView(sql, authz, event);
    const [s] = await sql`
      SELECT COALESCE(b.default_customer_sort, t.default_customer_sort) AS default_customer_sort,
             COALESCE(b.customer_sort_use_custom, t.customer_sort_use_custom) AS customer_sort_use_custom
        FROM tenants t
        LEFT JOIN branches b ON b.tenant_id = t.id AND b.id = ${branchId}::uuid
       WHERE t.id = ${tenantId}`
      .catch(() => sql`SELECT default_customer_sort, customer_sort_use_custom FROM tenants WHERE id = ${tenantId}`);
    // Whether this user has an order of their own (even if every row in it has since
    // been deleted or hidden, so nothing in `rows` carries user_sort_order).
    const [u] = await sql`
      SELECT EXISTS (SELECT 1 FROM user_list_sort
                      WHERE user_id = ${userId}::uuid AND tenant_id = ${tenantId}
                        AND list_name = 'customers') AS has_own`;

    return cors(200, {
      customers: rows,
      defaultSort: s?.default_customer_sort ?? 'name',
      useCustom:   s?.customer_sort_use_custom ?? false,
      hasUserOrder: u?.has_own === true,
      partner_totals: {
        owed: owedToPartners,
        paid: paidToPartners,
        reversals: reversalsToPartners,
        net: owedToPartners - paidToPartners - reversalsToPartners
      }
    });
  } catch (e) {
    console.error(e);
    return cors(500, { error: String(e?.message || e) });
  }
}

async function createCustomer(event) {
  try {
    const { neon } = await import('@neondatabase/serverless');
    const { DATABASE_URL } = process.env;
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' });

    const sql = neon(DATABASE_URL);

const authz = await resolveAuthz({ sql, event });
if (authz.error) {
  return cors(403, { error: authz.error });
}

const tenantId = authz.tenantId;

console.log('Creating customer for tenant:', tenantId);

    const body = JSON.parse(event.body || '{}');

    const {
      name,
      customer_type,
      shipping_cost,
      company_name,
      phone,
      email,
      address1,
      address2,
      city,
      state,
      postal_code,
      country,
    } = body || {};

    if (!name || typeof name !== 'string') {
      return cors(400, { error: 'name is required' });
    }
    if (!customer_type || typeof customer_type !== 'string') {
      return cors(400, { error: 'customer_type is required' });
    }

    let ship = null;
    if (shipping_cost !== undefined && shipping_cost !== null) {
      const n = Number(shipping_cost);
      if (!Number.isFinite(n) || n < 0) {
        return cors(400, { error: 'shipping_cost must be a non-negative number (or omitted)' });
      }
      ship = n;
    }

    // The customer's branch: the form's Branch field, else the branch in view.
    const branch = await branchForCreate(sql, authz, event, body.branch_id);
    if (branch.error) return cors(branch.status, { error: branch.error });

    const ins = await sql`
      INSERT INTO customers (
        tenant_id, branch_id, name, customer_type, shipping_cost, company_name,
        phone, email, address1, address2, city, state, postal_code, country
      ) VALUES (
        ${tenantId}, ${branch.branchId}, ${name.trim()}, ${await storedCustomerType(sql, tenantId, customer_type)}, ${ship}, ${company_name ?? null},
        ${phone ?? null}, ${email ?? null}, ${address1 ?? null}, ${address2 ?? null},
        ${city ?? null}, ${state ?? null}, ${postal_code ?? null}, ${country ?? null}
      )
      RETURNING id
    `;

    const customerId = ins[0].id;

    // Seed shipping cost history at "now" (matching product.mjs pattern)
    if (ship !== null) {
      await sql`
        INSERT INTO shipping_cost_history (tenant_id, customer_id, shipping_cost, effective_from)
        VALUES (${tenantId}, ${customerId}, ${ship}, NOW())
      `;
    }

    return cors(200, { ok: true, id: customerId });
  } catch (e) {
    console.error(e);
    return cors(500, { error: String(e?.message || e) });
  }
}

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-tenant-id',
    },
    body: JSON.stringify(body),
  };
}



