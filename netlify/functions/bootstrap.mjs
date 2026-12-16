// netlify/functions/bootstrap.mjs

import { checkMaintenance } from './utils/maintenance.mjs'
import { resolveAuthz } from './utils/auth.mjs'
import { branchesInView, customerVisibleIn } from './utils/scope.mjs'

export async function handler(event) {
  // 🔴 FIRST LINE - before any other code
  const maintenanceCheck = checkMaintenance()
  if (maintenanceCheck) return maintenanceCheck

  // CORS + preflight
  if (event.httpMethod === 'OPTIONS') return cors(204, {});
  if (event.httpMethod !== 'GET')    return cors(405, { error: 'Method not allowed' });

  try {
    const { neon } = await import('@neondatabase/serverless');
    const { DATABASE_URL } = process.env;
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' });

    const sql = neon(DATABASE_URL);

    const authz = await resolveAuthz({ sql, event });
    
    console.log('🔵 Bootstrap authz result:', {
      mode: authz.mode,
      role: authz.role,
      tenantId: authz.tenantId,
      error: authz.error
    })

    // SuperAdmin in global mode (no tenant) - return empty bootstrap
    if (authz.role === 'super_admin' && !authz.tenantId) {
      console.log('🟢 SuperAdmin global mode - returning empty bootstrap')
      return cors(200, { 
        customers: [], 
        products: [], 
        partners: [], 
        suppliers: [] 
      });
    }

    // Error handling (after SuperAdmin check)
    if (authz.error) {
      console.log('🔴 Auth error:', authz.error)
      return cors(403, { error: authz.error });
    }

    // Need a tenant to proceed
    if (!authz.tenantId) {
      console.log('🔴 No tenant ID')
      return cors(403, { error: 'No tenant access' });
    }

    const TENANT_ID = authz.tenantId;
    console.log('🟢 Loading bootstrap for tenant:', TENANT_ID)

    // Customers: we need customer_type here (NOT the old 'type'), and the branch
    // (create forms pre-fill their Branch field with it).
    await sql`ALTER TABLE customers ADD COLUMN IF NOT EXISTS branch_id UUID`.catch(() => {})
    // Pick lists show the customers of the branches in view: their own, plus
    // customers who have ordered from them (all branches: every customer).
    const branchIds = await branchesInView(sql, authz, event);
    const customers = await sql`
      SELECT c.id, c.name, c.customer_type, c.branch_id
      FROM customers c
      WHERE c.tenant_id = ${TENANT_ID}
        AND ${customerVisibleIn(sql, branchIds, 'c')}
        AND NOT EXISTS (
          SELECT 1 FROM tenant_hidden_customers thc
          WHERE thc.tenant_id = ${TENANT_ID} AND thc.customer_id = c.id
        )
      ORDER BY c.name
    `;

    // Ensure hidden-products table exists before querying it
    await sql`
      CREATE TABLE IF NOT EXISTS tenant_hidden_products (
        tenant_id  UUID NOT NULL,
        product_id UUID NOT NULL,
        PRIMARY KEY (tenant_id, product_id)
      )
    `.catch(() => {})
    await sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS barcode TEXT`.catch(() => {})

    // Products (no unit_price here) — hidden products are excluded
    const products = await sql`
      SELECT id, name, category, product_kind, price_amount::float8 AS price_amount, unit_tracking, duration_minutes, variant, variant_2, sku, barcode, product_category
      FROM products
      WHERE tenant_id = ${TENANT_ID}
        AND NOT EXISTS (
          SELECT 1 FROM tenant_hidden_products thp
          WHERE thp.tenant_id = ${TENANT_ID} AND thp.product_id = id
        )
      ORDER BY name
    `;

    // Ensure hidden-partners table exists before querying it
    await sql`
      CREATE TABLE IF NOT EXISTS tenant_hidden_partners (
        tenant_id  UUID NOT NULL,
        partner_id UUID NOT NULL,
        PRIMARY KEY (tenant_id, partner_id)
      )
    `.catch(() => {})

    // Partners come from the dedicated partners table — hidden partners are excluded
    const partners = await sql`
      SELECT id, name
      FROM partners
      WHERE tenant_id = ${TENANT_ID}
        AND NOT EXISTS (
          SELECT 1 FROM tenant_hidden_partners thp
          WHERE thp.tenant_id = ${TENANT_ID} AND thp.partner_id = id
        )
      ORDER BY name
    `;

    // Suppliers come from the dedicated suppliers table
    const suppliers = await sql`
      SELECT id, name
      FROM suppliers
      WHERE tenant_id = ${TENANT_ID}
      ORDER BY name
    `;

    // Check if this tenant has AMP configured with a PAX device serial
    const terminalRows = await sql`
      SELECT 1 FROM tenant_payment_providers
      WHERE tenant_id = ${TENANT_ID}::uuid AND provider = 'amp' AND enabled = true
        AND publishable_key IS NOT NULL AND secret_key IS NOT NULL AND device_serial IS NOT NULL
      LIMIT 1
    `.catch(() => [])
    const ampHasTerminal = terminalRows.length > 0

    console.log('🟢 Bootstrap loaded:', {
      customers: customers.length,
      products: products.length,
      partners: partners.length,
      suppliers: suppliers.length,
      ampHasTerminal
    })

    return cors(200, { customers, products, partners, suppliers, ampHasTerminal });
  } catch (e) {
    console.error('🔴 Bootstrap error:', e);    
    return cors(500, { error: String(e?.message || e) });
  }
}

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-tenant-id,x-active-tenant',
    },
    body: JSON.stringify(body),
  };
}


