// netlify/functions/order-form.mjs
// Public endpoint — no app auth. Token-gated customer order form.
//
// GET  ?token=…        → { ok, customer_name, products: [{id, name, price_amount}] }
// POST { token, items: [{product_id, qty}], notes? } → { ok, order_no }

import crypto from 'crypto'

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return cors(204, {})
  if (event.httpMethod === 'GET')  return getForm(event)
  if (event.httpMethod === 'POST') return submitForm(event)
  return cors(405, { error: 'Method not allowed' })
}

// ── Token helpers (must match customer-link.mjs generator) ────────────────────

function base64urlEncode(bufOrStr) {
  const b = Buffer.isBuffer(bufOrStr) ? bufOrStr : Buffer.from(String(bufOrStr), 'utf8')
  return b.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

function base64urlDecodeToString(b64url) {
  const b64 = String(b64url).replace(/-/g, '+').replace(/_/g, '/')
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4))
  return Buffer.from(b64 + pad, 'base64').toString('utf8')
}

function safeEqual(a, b) {
  const aa = Buffer.from(String(a))
  const bb = Buffer.from(String(b))
  if (aa.length !== bb.length) return false
  return crypto.timingSafeEqual(aa, bb)
}

function verifyToken(token) {
  const secret = process.env.CUSTOMER_TOKEN_SECRET
  if (!secret) return { error: 'CUSTOMER_TOKEN_SECRET missing' }
  if (!token)  return { error: 'Missing token' }

  const parts = String(token).split('.')
  if (parts.length !== 2) return { error: 'Invalid token format' }

  const [payloadB64, sigB64] = parts
  let payloadStr = ''
  try { payloadStr = base64urlDecodeToString(payloadB64) } catch { return { error: 'Invalid token encoding' } }

  let payload
  try { payload = JSON.parse(payloadStr) } catch { return { error: 'Invalid token JSON' } }

  const expectedSig = base64urlEncode(
    crypto.createHmac('sha256', secret).update(payloadB64).digest()
  )
  if (!safeEqual(expectedSig, sigB64)) return { error: 'Invalid token signature' }

  const exp = Number(payload?.exp)
  if (!Number.isFinite(exp)) return { error: 'Invalid exp' }
  if (Math.floor(Date.now() / 1000) > exp) return { error: 'Token expired' }
  if (!payload?.tenant_id || !payload?.customer_id) return { error: 'Token missing fields' }

  return { tenantId: String(payload.tenant_id), customerId: String(payload.customer_id) }
}

// ── Link resolution: short DB ID (new) or legacy JWT (old) ───────────────────

async function resolveLink(sql, token) {
  if (!token) return { error: 'Missing token' }
  if (String(token).includes('.')) return verifyToken(token)
  const rows = await sql`
    SELECT tenant_id::text, customer_id::text FROM customer_links
    WHERE id = ${token} AND expires_at > now() LIMIT 1
  `
  if (!rows.length) return { error: 'Link expired or invalid' }
  return { tenantId: rows[0].tenant_id, customerId: rows[0].customer_id }
}

// ── GET /api/order-form?token=… ───────────────────────────────────────────────

async function getForm(event) {
  try {
    const token = event.queryStringParameters?.token
    if (!token) return cors(401, { error: 'Missing token' })

    const { neon } = await import('@neondatabase/serverless')
    const sql = neon(process.env.DATABASE_URL)

    const verified = await resolveLink(sql, token)
    if (verified.error) return cors(401, { error: verified.error })

    // Ensure offers table exists
    await sql`
      CREATE TABLE IF NOT EXISTS customer_product_offers (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id   UUID NOT NULL,
        customer_id UUID NOT NULL,
        product_id  UUID NOT NULL,
        price_amount NUMERIC(12,2),
        is_available BOOLEAN NOT NULL DEFAULT true,
        created_at  TIMESTAMPTZ DEFAULT now(),
        updated_at  TIMESTAMPTZ DEFAULT now(),
        UNIQUE(tenant_id, customer_id, product_id)
      )
    `

    const [customerRows, rawProducts, tenantRows] = await Promise.all([
      sql`
        SELECT name FROM customers
        WHERE id        = ${verified.customerId}::uuid
          AND tenant_id = ${verified.tenantId}::uuid
        LIMIT 1
      `,
      sql`
        SELECT
          p.id,
          p.name,
          COALESCE(o.price_amount, p.price_amount)::float8 AS price_amount,
          COALESCE(o.is_available, true) AS is_available,
          (p.image_data IS NOT NULL AND p.image_data != '') AS has_image,
          EXTRACT(EPOCH FROM p.image_updated_at)::bigint AS image_version
        FROM products p
        LEFT JOIN customer_product_offers o
          ON  o.product_id   = p.id
          AND o.tenant_id    = p.tenant_id
          AND o.customer_id  = ${verified.customerId}::uuid
        WHERE p.tenant_id    = ${verified.tenantId}::uuid
          AND p.category     = 'product'
          AND p.price_amount IS NOT NULL
        ORDER BY p.name ASC
      `,
      sql`SELECT name, app_icon_192, default_language, default_currency FROM tenants WHERE id = ${verified.tenantId}::uuid LIMIT 1`,
    ])

    // Filter out products hidden for this customer
    const products = rawProducts.filter(p => p.is_available !== false)

    if (customerRows.length === 0) return cors(404, { error: 'Customer not found' })

    const tenant = tenantRows[0] ?? {}
    return cors(200, {
      ok: true,
      customer_name:   customerRows[0].name,
      tenant_name:     tenant.name             ?? '',
      tenant_icon:     tenant.app_icon_192     ?? null,
      tenant_language: tenant.default_language ?? null,
      tenant_currency: tenant.default_currency ?? null,
      products,
    })
  } catch (e) {
    console.error('order-form getForm error:', e)
    return cors(500, { error: String(e?.message || e) })
  }
}

// ── POST /api/order-form ──────────────────────────────────────────────────────

async function submitForm(event) {
  try {
    const body  = JSON.parse(event.body || '{}')
    const items = Array.isArray(body.items) ? body.items : []
    const validItems = items.filter(i => i?.product_id && Number.isInteger(Number(i.qty)) && Number(i.qty) > 0)
    if (validItems.length === 0) return cors(400, { error: 'No valid items' })

    const { neon } = await import('@neondatabase/serverless')
    const sql = neon(process.env.DATABASE_URL)

    const verified = await resolveLink(sql, body.token)
    if (verified.error) return cors(401, { error: verified.error })

    // Verify customer belongs to tenant
    const customerRows = await sql`
      SELECT id, name, email, branch_id FROM customers
      WHERE id        = ${verified.customerId}::uuid
        AND tenant_id = ${verified.tenantId}::uuid
      LIMIT 1
    `
    if (customerRows.length === 0) return cors(404, { error: 'Customer not found' })
    const customerName = customerRows[0].name
    // An order from the customer's personal form goes to the customer's own branch
    // (decided 2026-12-15, .claude/docs/branch-model.md).
    const branchId = customerRows[0].branch_id

    const tzRows = await sql`SELECT tz_for(${verified.tenantId}::uuid, ${branchId}::uuid) AS tz`.catch(() => [])
    const tz    = tzRows[0]?.tz || 'UTC'
    const today = new Date().toLocaleString('en-CA', { timeZone: tz }).slice(0, 10)
    const notes = body.notes ? `From customer: ${String(body.notes).trim()}` : null

    // Create order header
    const hdr = await sql`
      -- order_no: the branch's next number, assigned by the database (db/104)
      INSERT INTO orders (tenant_id, branch_id, customer_id, order_date, delivered, delivered_quantity, notes)
      VALUES (
        ${verified.tenantId}::uuid,
        ${branchId}::uuid,
        ${verified.customerId}::uuid,
        ${today},
        false,
        0,
        ${notes}
      )
      RETURNING id, order_no, order_ref(branch_id, order_no) AS order_ref
    `
    const orderId = hdr[0].id
    const orderNo = Number(hdr[0].order_no)
    const orderRef = hdr[0].order_ref ?? String(orderNo)

    // Insert order items — look up price_amount from products for each
    for (const item of validItems) {
      const productId = String(item.product_id)
      const qty       = Math.max(1, Math.floor(Number(item.qty)))

      const productRows = await sql`
        SELECT price_amount::float8 AS price_amount
        FROM products
        WHERE id        = ${productId}::uuid
          AND tenant_id = ${verified.tenantId}::uuid
          AND category  = 'product'
          AND price_amount IS NOT NULL
        LIMIT 1
      `
      if (productRows.length === 0) continue // skip unknown/invalid products

      const unitPrice = Number(productRows[0].price_amount)

      await sql`
        INSERT INTO order_items (order_id, product_id, qty, unit_price, cost)
        VALUES (
          ${orderId},
          ${productId}::uuid,
          ${qty},
          ${unitPrice},
          (SELECT cost FROM products WHERE id = ${productId}::uuid AND tenant_id = ${verified.tenantId}::uuid)
        )
      `
    }

    // Log external event (fire and forget)
    sql`
      INSERT INTO external_events (tenant_id, event_type, customer_name, extra)
      VALUES (${verified.tenantId}::uuid, 'order', ${customerName}, ${JSON.stringify({ order_no: orderNo, order_ref: orderRef, order_id: orderId, customer_id: verified.customerId })}::jsonb)
    `.catch(err => console.error('external_events insert failed:', err))

    // Sum from order_items (already inserted)
    const totalRows = await sql`
      SELECT COALESCE(SUM(qty * unit_price), 0)::numeric AS total FROM order_items WHERE order_id = ${orderId}
    `
    const orderValue = Number(totalRows[0]?.total || 0)

    // Check for active payment provider
    if (orderValue > 0) {
      const stripeRows = await sql`
        SELECT secret_key FROM tenant_payment_providers
        WHERE tenant_id = ${verified.tenantId}::uuid AND provider = 'stripe' AND enabled = true
          AND publishable_key IS NOT NULL AND secret_key IS NOT NULL
        LIMIT 1
      `.catch(() => [])

      if (stripeRows.length) {
        const Stripe  = (await import('stripe')).default
        const stripe  = new Stripe(stripeRows[0].secret_key)
        const appBase = `https://${event.headers['x-forwarded-host'] || event.headers.host}`

        const session = await stripe.checkout.sessions.create({
          mode: 'payment',
          customer_creation: 'always',
          line_items: [{
            price_data: {
              currency:     'usd',
              product_data: { name: `Order #${orderRef}` },
              unit_amount:  Math.round(orderValue * 100),
            },
            quantity: 1,
          }],
          ...(customerRows[0].email ? { customer_email: customerRows[0].email } : {}),
          metadata: { type: 'order', order_id: orderId, tenant_id: verified.tenantId },
          success_url: `${appBase}/order-paid/${orderId}?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url:  `${appBase}/order-form/${body.token}`,
        })

        await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS checkout_session_id text`.catch(() => {})
        await sql`UPDATE orders SET checkout_session_id = ${session.id} WHERE id = ${orderId}`.catch(() => {})

        return cors(200, { checkout_url: session.url, order_id: orderId, order_no: orderNo, order_ref: orderRef })
      }
    }

    return cors(201, { ok: true, order_no: orderNo, order_ref: orderRef, order_id: orderId })
  } catch (e) {
    console.error('order-form submitForm error:', e)
    return cors(500, { error: String(e?.message || e) })
  }
}

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type',
    },
    body: status === 204 ? '' : JSON.stringify(body),
  }
}
