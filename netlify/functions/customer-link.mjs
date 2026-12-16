// netlify/functions/customer-link.mjs
// POST: app auth required — creates a short share link for a customer-specific page.
import crypto from 'crypto'
import { resolveAuthz } from './utils/auth.mjs'
import { branchForCreate } from './utils/scope.mjs'
import { storedCustomerType } from './utils/customer-type.mjs'

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return cors(204, {}, event)
  if (event.httpMethod === 'POST') return createLink(event)
  return cors(405, { error: 'Method not allowed' }, event)
}

// ── Short link helpers ────────────────────────────────────────────────────────

function generateShortId() {
  return crypto.randomBytes(7).toString('base64url') // 10 URL-safe chars
}

async function storeLink(sql, { tenantId, customerId, type, lang }) {
  const id = generateShortId()
  await sql`
    INSERT INTO customer_links (id, tenant_id, customer_id, type, lang)
    VALUES (${id}, ${tenantId}::uuid, ${customerId}::uuid, ${type}, ${lang || null})
  `
  return id
}

// ── POST /api/customer-link ───────────────────────────────────────────────────

async function createLink(event) {
  try {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' }, event)

    const sql = neon(DATABASE_URL)

    const authz = await resolveAuthz({ sql, event })
    if (authz.error) return cors(403, { error: authz.error }, event)
    const TENANT_ID = String(authz.tenantId)

    const body = JSON.parse(event.body || '{}')

    // ── Build base URL ────────────────────────────────────────────────────
    const host    = event?.headers?.host
    const proto   = String(event?.headers?.['x-forwarded-proto'] || 'https').split(',')[0].trim()
    const baseUrl = process.env.SITE_URL
      ? String(process.env.SITE_URL).replace(/\/$/, '')
      : host ? `${proto}://${host}` : process.env.URL ? String(process.env.URL) : ''
    if (!baseUrl) return cors(500, { error: 'Could not determine baseUrl' }, event)

    const lang = body.lang ? String(body.lang) : ''

    // ── If customer_id provided, generate link for existing customer ──────
    if (body.customer_id) {
      const rows = await sql`
        SELECT id, name FROM customers
        WHERE id = ${String(body.customer_id)}::uuid AND tenant_id = ${TENANT_ID}::uuid
        LIMIT 1
      `
      if (rows.length === 0) return cors(404, { error: 'Customer not found' }, event)
      const existing = rows[0]

      if (body.type === 'order') {
        const id = await storeLink(sql, { tenantId: TENANT_ID, customerId: existing.id, type: 'order', lang })
        const qs = lang ? `?lang=${encodeURIComponent(lang)}` : ''
        const url = `${baseUrl}/order-form/${id}${qs}`
        return cors(200, { ok: true, url, customer_id: existing.id, name: existing.name }, event)
      }

      if (body.type === 'booking') {
        // The booking link of the customer's own branch (db/101)
        const tenantRows = await sql`
          SELECT br.booking_slug FROM customers c JOIN branches br ON br.id = c.branch_id
           WHERE c.id = ${existing.id}::uuid AND c.tenant_id = ${TENANT_ID}::uuid LIMIT 1`
        const slug = tenantRows[0]?.booking_slug
        if (!slug) return cors(400, { error: 'Booking page URL not configured. Set it in Account Admin → Booking.' }, event)
        const id = await storeLink(sql, { tenantId: TENANT_ID, customerId: existing.id, type: 'booking', lang })
        const url = `${baseUrl}/book/${slug}?customer_token=${id}`
        return cors(200, { ok: true, url, customer_id: existing.id, name: existing.name }, event)
      }

      // default → customer info form
      const id = await storeLink(sql, { tenantId: TENANT_ID, customerId: existing.id, type: 'info', lang })
      const queryParts = [lang ? `lang=${encodeURIComponent(lang)}` : '', 'type=update'].filter(Boolean)
      const url = `${baseUrl}/customer-form/${id}?${queryParts.join('&')}`
      return cors(200, { ok: true, url, customer_id: existing.id, name: existing.name }, event)
    }

    // ── Otherwise create a new customer ───────────────────────────────────
    // Its branch: the form's Branch field, else the branch in view.
    const branch = await branchForCreate(sql, authz, event, body.branch_id)
    if (branch.error) return cors(branch.status, { error: branch.error }, event)

    let name        = body.name         ? String(body.name).trim()         : ''
    let companyName = body.company_name ? String(body.company_name).trim() : ''

    if (!name || !companyName) {
      const [{ count }] = await sql`
        SELECT COUNT(*)::int AS count FROM customers WHERE tenant_id = ${TENANT_ID}::uuid
      `
      const tempName = `Customer #${count + 1}`
      if (!name)        name        = tempName
      if (!companyName) companyName = tempName
    }

    // Partner, or the account's direct type (BLV where the account uses it)
    const customerType = await storedCustomerType(sql, TENANT_ID, body.customer_type)
    const shippingCost = body.shipping_cost != null ? Number(body.shipping_cost) : 0
    const phone      = body.phone       ? String(body.phone).trim()       : null
    const address1   = body.address1    ? String(body.address1).trim()    : null
    const address2   = body.address2    ? String(body.address2).trim()    : null
    const city       = body.city        ? String(body.city).trim()        : null
    const state      = body.state       ? String(body.state).trim()       : null
    const postalCode = body.postal_code ? String(body.postal_code).trim() : null
    const country    = body.country     ? String(body.country).trim()     : null

    const [customer] = await sql`
      INSERT INTO customers (
        tenant_id, branch_id, name, customer_type, shipping_cost,
        company_name, phone, address1, address2,
        city, state, postal_code, country
      ) VALUES (
        ${TENANT_ID}::uuid, ${branch.branchId}::uuid, ${name}, ${customerType}, ${shippingCost},
        ${companyName}, ${phone}, ${address1}, ${address2},
        ${city}, ${state}, ${postalCode}, ${country}
      )
      RETURNING id
    `

    const id = await storeLink(sql, { tenantId: TENANT_ID, customerId: customer.id, type: 'info', lang })
    const url = `${baseUrl}/customer-form/${id}${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`

    return cors(200, { ok: true, url, customer_id: customer.id, name }, event)
  } catch (e) {
    console.error('customer-link createLink error:', e)
    return cors(500, { error: String(e?.message || e) }, event)
  }
}

function cors(status, body, _event) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-tenant-id,x-active-tenant',
    },
    body: JSON.stringify(body),
  }
}
