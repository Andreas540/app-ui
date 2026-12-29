// netlify/functions/purchase-orders.mjs

import { resolveAuthz } from './utils/auth.mjs'
import { branchesInView, branchIn } from './utils/scope.mjs'
import { branchForCreate } from './utils/scope.mjs'
import { withErrorLogging } from './utils/with-error-logging.mjs'
import { customerProjectId } from './utils/project.mjs'
import { deriveSupplierOrderStatus } from './utils/supplier-order-status.mjs'

export const handler = withErrorLogging('purchase-orders', async (event) => {
  if (event.httpMethod === 'OPTIONS') return cors(204, {})
  if (event.httpMethod === 'GET') {
    const action = event.queryStringParameters?.action
    if (action === 'get_doc') return getDoc(event)
    return list(event)
  }
  if (event.httpMethod === 'POST')   return create(event)
  if (event.httpMethod === 'PUT')    return update(event)
  if (event.httpMethod === 'DELETE') return remove(event)
  return cors(405, { error: 'Method not allowed' })
})

async function migrate(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS purchase_orders (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id     UUID NOT NULL,
      po_number     TEXT NOT NULL,
      po_type       TEXT NOT NULL DEFAULT 'outbound',
      supplier_id   UUID,
      issue_date    DATE NOT NULL,
      exp_date      DATE,
      notes         TEXT,
      total_amount  NUMERIC,
      doc_data      TEXT,
      doc_name      TEXT,
      created_at    TIMESTAMPTZ DEFAULT now()
    )
  `.catch(() => {})
  // PO numbers are unique per account for supplier POs and per customer for customer
  // POs (db/124, which replaced the account-wide index). Not recreated here: it would
  // put the old index back after db/124 removed it.
  await sql`
    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      po_id       UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      product_id  UUID,
      qty         NUMERIC,
      unit_price  NUMERIC,
      created_at  TIMESTAMPTZ DEFAULT now()
    )
  `.catch(() => {})
  // Link supplier order lines to POs
  await sql`ALTER TABLE order_items_suppliers ADD COLUMN IF NOT EXISTS purchase_order_id UUID REFERENCES purchase_orders(id) ON DELETE SET NULL`.catch(() => {})
  // Match level for PO line items: 'exact' = specific variant, 'product' = any variant of same product name
  await sql`ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS match_mode VARCHAR(20) NOT NULL DEFAULT 'exact'`.catch(() => {})
}

async function list(event) {
  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL } = process.env
  if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
  const sql = neon(DATABASE_URL)
  await migrate(sql)
  const authz = await resolveAuthz({ sql, event })
  if (authz.error) return cors(403, { error: authz.error })

  const supplierId = event.queryStringParameters?.supplier_id
  // Only the branches in view (null = all)
  const ids = await branchesInView(sql, authz, event)
  // Customer POs (db/124) have their own list; without po_type, supplier POs as before.
  if (event.queryStringParameters?.po_type === 'inbound') {
    return listInbound(sql, authz, ids, event.queryStringParameters?.customer_id || null)
  }

  const pos = await sql`
    SELECT
      po.id, po.po_number, po.po_type, po.supplier_id, s.name AS supplier_name,
      po.issue_date, po.exp_date,
      po.notes, po.total_amount, po.doc_name, po.created_at,
      COALESCE(
        po.total_amount - (
          SELECT COALESCE(SUM(ois.qty * ois.product_cost), 0)
          FROM order_items_suppliers ois
          WHERE ois.purchase_order_id = po.id
        ),
        po.total_amount
      ) AS remaining_amount,
      COALESCE(
        json_agg(
          json_build_object(
            'id',         poi.id,
            'product_id', poi.product_id,
            'product_name', p.name,
            'variant',    p.variant,
            'variant_2',  p.variant_2,
            'match_mode', poi.match_mode,
            'qty',        poi.qty,
            'unit_price', poi.unit_price,
            'item_total', poi.qty * poi.unit_price,
            'consumed', (
              CASE WHEN poi.match_mode = 'product' THEN (
                SELECT COALESCE(SUM(ois2.qty * ois2.product_cost), 0)
                FROM order_items_suppliers ois2
                JOIN products p_link ON p_link.id = ois2.product_id
                WHERE ois2.purchase_order_id = po.id
                  AND p_link.name = p.name
              )
              ELSE (
                SELECT COALESCE(SUM(ois2.qty * ois2.product_cost), 0)
                FROM order_items_suppliers ois2
                WHERE ois2.purchase_order_id = po.id
                  AND ois2.product_id = poi.product_id
              )
              END
            )
          ) ORDER BY poi.created_at
        ) FILTER (WHERE poi.id IS NOT NULL),
        '[]'::json
      ) AS items,
      (
        SELECT COALESCE(json_agg(ord_row ORDER BY ord_row.order_date DESC), '[]'::json)
        FROM (
          SELECT
            os.id,
            os.order_no, order_ref(os.branch_id, os.order_no, 'supply') AS order_ref,
            os.order_date::text,
            os.delivered,
            os.in_customs,
            os.received,
            -- Each line of the order once (product cost + shipping, as on Supplier detail)
            COALESCE((
              SELECT SUM(t.qty * t.product_cost + t.qty * COALESCE(t.shipping_cost, 0))
              FROM order_items_suppliers t WHERE t.order_id = os.id
            ), 0)::numeric(12,2) AS total,
            COALESCE((
              SELECT SUM(sp.amount) FROM supplier_payments sp
              WHERE sp.order_id = os.id AND sp.tenant_id = po.tenant_id
            ), 0)::numeric(12,2) AS paid_amount,
            (
              SELECT string_agg(label, ', ' ORDER BY label)
              FROM (
                SELECT DISTINCT CONCAT_WS(' · ',
                  p2.name,
                  NULLIF(p2.variant, ''),
                  NULLIF(p2.variant_2, '')
                ) AS label
                FROM order_items_suppliers ois3
                JOIN products p2 ON p2.id = ois3.product_id
                WHERE ois3.order_id = os.id
              ) pl
            ) AS products,
            -- Stage quantities over the whole order, for derived_status below
            (SELECT json_build_object(
                      'qty',        COALESCE(SUM(q.qty), 0),
                      'shipped',    COALESCE(SUM(q.qty_shipped), 0),
                      'in_customs', COALESCE(SUM(q.qty_in_customs), 0),
                      'received',   COALESCE(SUM(q.qty_received), 0))
               FROM order_items_suppliers q WHERE q.order_id = os.id) AS stage_qty
          FROM orders_suppliers os
          -- Supply orders with at least one line from this PO, each listed once
          WHERE os.tenant_id = po.tenant_id
            AND os.id IN (SELECT ois.order_id FROM order_items_suppliers ois WHERE ois.purchase_order_id = po.id)
        ) ord_row
      ) AS linked_orders
    FROM purchase_orders po
    LEFT JOIN suppliers s ON s.id = po.supplier_id AND s.tenant_id = po.tenant_id
    LEFT JOIN purchase_order_items poi ON poi.po_id = po.id
    LEFT JOIN products p ON p.id = poi.product_id AND p.tenant_id = po.tenant_id
    WHERE po.tenant_id = ${authz.tenantId}
      AND ${branchIn(sql, ids, 'po.branch_id')}
      AND po.po_type = 'outbound'
      ${supplierId ? sql`AND po.supplier_id = ${supplierId}` : sql``}
    GROUP BY po.id, s.name
    ORDER BY po.created_at DESC
  `
  // Each linked supply order's status from its line quantities, as on Supplier detail
  for (const po of pos) {
    po.linked_orders = (po.linked_orders ?? []).map(({ stage_qty, ...so }) => ({
      ...so, derived_status: deriveSupplierOrderStatus(stage_qty ?? {}),
    }))
  }
  return cors(200, { purchase_orders: pos })
}

// Purchase orders FROM customers (po_type 'inbound', db/124). "Used" is what order
// lines tied to the PO come to (qty x price), the way supplier POs count supply
// order lines. Same shape as the supplier list, so the same modal shows both.
async function listInbound(sql, authz, ids, customerId) {
  const pos = await sql`
    SELECT
      po.id, po.po_number, po.po_type, po.customer_id, c.name AS customer_name,
      po.project_id, pr.name AS project_name, pr.code AS project_code,
      po.issue_date, po.exp_date,
      po.notes, po.total_amount, po.doc_name, po.created_at,
      COALESCE(
        po.total_amount - (
          SELECT COALESCE(SUM(oi.qty * oi.unit_price), 0)
          FROM order_items oi WHERE oi.purchase_order_id = po.id
        ),
        po.total_amount
      ) AS remaining_amount,
      COALESCE(
        json_agg(
          json_build_object(
            'id',         poi.id,
            'product_id', poi.product_id,
            'product_name', p.name,
            'variant',    p.variant,
            'variant_2',  p.variant_2,
            'match_mode', poi.match_mode,
            'qty',        poi.qty,
            'unit_price', poi.unit_price,
            'item_total', poi.qty * poi.unit_price,
            'consumed', (
              CASE WHEN poi.match_mode = 'product' THEN (
                SELECT COALESCE(SUM(oi2.qty * oi2.unit_price), 0)
                FROM order_items oi2
                JOIN products p_link ON p_link.id = oi2.product_id
                WHERE oi2.purchase_order_id = po.id AND p_link.name = p.name
              )
              ELSE (
                SELECT COALESCE(SUM(oi2.qty * oi2.unit_price), 0)
                FROM order_items oi2
                WHERE oi2.purchase_order_id = po.id AND oi2.product_id = poi.product_id
              )
              END
            )
          ) ORDER BY poi.created_at
        ) FILTER (WHERE poi.id IS NOT NULL),
        '[]'::json
      ) AS items,
      (
        SELECT COALESCE(json_agg(ord_row ORDER BY ord_row.order_date DESC), '[]'::json)
        FROM (
          SELECT
            o.id,
            o.order_no, order_ref(o.branch_id, o.order_no) AS order_ref,
            o.order_date::text,
            o.delivered,
            COALESCE((SELECT SUM(t.qty * t.unit_price) FROM order_items t WHERE t.order_id = o.id), 0)::numeric(12,2) AS total,
            COALESCE((SELECT SUM(pm.amount) FROM payments pm WHERE pm.order_id = o.id AND pm.tenant_id = po.tenant_id), 0)::numeric(12,2) AS paid_amount,
            (
              SELECT string_agg(label, ', ' ORDER BY label)
              FROM (
                SELECT DISTINCT CONCAT_WS(' · ', p2.name, NULLIF(p2.variant, ''), NULLIF(p2.variant_2, '')) AS label
                FROM order_items oi3 JOIN products p2 ON p2.id = oi3.product_id
                WHERE oi3.order_id = o.id
              ) pl
            ) AS products
          FROM orders o
          -- Orders with at least one line on this PO, each listed once
          WHERE o.tenant_id = po.tenant_id
            AND o.id IN (SELECT oi.order_id FROM order_items oi WHERE oi.purchase_order_id = po.id)
        ) ord_row
      ) AS linked_orders
    FROM purchase_orders po
    LEFT JOIN customers c ON c.id = po.customer_id AND c.tenant_id = po.tenant_id
    LEFT JOIN projects pr ON pr.id = po.project_id
    LEFT JOIN purchase_order_items poi ON poi.po_id = po.id
    LEFT JOIN products p ON p.id = poi.product_id AND p.tenant_id = po.tenant_id
    WHERE po.tenant_id = ${authz.tenantId}
      AND po.po_type = 'inbound'
      AND ${branchIn(sql, ids, 'po.branch_id')}
      ${customerId ? sql`AND po.customer_id = ${customerId}::uuid` : sql``}
    GROUP BY po.id, c.name, pr.name, pr.code
    ORDER BY po.created_at DESC
  `
  return cors(200, { purchase_orders: pos })
}

async function getDoc(event) {
  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL } = process.env
  if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
  const sql = neon(DATABASE_URL)
  const authz = await resolveAuthz({ sql, event })
  if (authz.error) return cors(403, { error: authz.error })

  const id = event.queryStringParameters?.id
  if (!id) return cors(400, { error: 'id required' })

  const rows = await sql`
    SELECT doc_data, doc_name
    FROM purchase_orders
    WHERE id = ${id}::uuid
      AND tenant_id = ${authz.tenantId}::uuid
    LIMIT 1
  `
  if (rows.length === 0) return cors(404, { error: 'PO not found' })
  if (!rows[0].doc_data) return cors(404, { error: 'No document attached' })

  return cors(200, { doc_data: rows[0].doc_data, doc_name: rows[0].doc_name })
}

async function create(event) {
  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL } = process.env
  if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
  const sql = neon(DATABASE_URL)
  await migrate(sql)
  const authz = await resolveAuthz({ sql, event })
  if (authz.error) return cors(403, { error: authz.error })

  const body = JSON.parse(event.body || '{}')
  const { supplier_id, customer_id, po_number, issue_date, exp_date, notes, total_amount, doc_data, doc_name, items } = body
  // A PO from a customer (db/124), or one to a supplier as before.
  const inbound = body.po_type === 'inbound'

  if (!po_number?.trim()) return cors(400, { error: 'po_number is required' })
  if (!issue_date)         return cors(400, { error: 'issue_date is required' })

  // Add columns if they don't exist yet (for tenants that already have the table)
  await sql`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS doc_data TEXT`.catch(() => {})
  await sql`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS doc_name TEXT`.catch(() => {})

  // The PO's branch. A customer's PO is that customer's branch's, so it follows the
  // customer (and moves with them); a supplier PO: the form's, else the branch in view.
  let branchId
  if (inbound) {
    if (!customer_id) return cors(400, { error: 'customer_id is required' })
    const [c] = await sql`SELECT branch_id FROM customers WHERE id = ${customer_id}::uuid AND tenant_id = ${authz.tenantId}::uuid`
    if (!c) return cors(404, { error: 'Customer not found' })
    branchId = c.branch_id
  } else {
    const branch = await branchForCreate(sql, authz, event, body.branch_id)
    if (branch.error) return cors(branch.status, { error: branch.error })
    branchId = branch.branchId
  }

  // A customer PO may be for one of the customer's projects (db/127)
  const projectId = inbound ? await customerProjectId(sql, authz.tenantId, customer_id, body.project_id) : null

  const [po] = await sql`
    INSERT INTO purchase_orders (tenant_id, branch_id, po_number, po_type, supplier_id, customer_id, issue_date, exp_date, notes, total_amount, doc_data, doc_name, project_id)
    VALUES (
      ${authz.tenantId},
      ${branchId},
      ${po_number.trim()},
      ${inbound ? 'inbound' : 'outbound'},
      ${inbound ? null : (supplier_id || null)},
      ${inbound ? customer_id : null},
      ${issue_date},
      ${exp_date || null},
      ${notes?.trim() || null},
      ${total_amount != null ? Number(total_amount) : null},
      ${doc_data || null},
      ${doc_name || null},
      ${projectId}
    )
    RETURNING id, po_number
  `.catch(e => {
    if (e?.code === '23505') return [{ duplicate: true }]
    throw e
  })
  if (po.duplicate) return cors(409, { error: 'PO_NUMBER_TAKEN' })

  if (Array.isArray(items) && items.length > 0) {
    for (const item of items) {
      await sql`
        INSERT INTO purchase_order_items (po_id, product_id, qty, unit_price, match_mode)
        VALUES (
          ${po.id},
          ${item.product_id || null},
          ${item.qty != null ? Number(item.qty) : null},
          ${item.unit_price != null ? Number(item.unit_price) : null},
          ${item.match_mode || 'exact'}
        )
      `
    }
  }

  return cors(201, { id: po.id, po_number: po.po_number })
}

async function update(event) {
  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL } = process.env
  if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
  const sql = neon(DATABASE_URL)
  await migrate(sql)
  const authz = await resolveAuthz({ sql, event })
  if (authz.error) return cors(403, { error: authz.error })

  const body = JSON.parse(event.body || '{}')
  const { id, po_number, issue_date, exp_date, notes, total_amount, items } = body

  if (!id) return cors(400, { error: 'id is required' })
  if (!po_number?.trim()) return cors(400, { error: 'po_number is required' })
  if (!issue_date) return cors(400, { error: 'issue_date is required' })

  // The PO must be this account's: its lines are replaced below by PO id alone.
  const own = await sql`SELECT customer_id::text AS customer_id, po_type FROM purchase_orders WHERE id = ${id}::uuid AND tenant_id = ${authz.tenantId}::uuid`
  if (own.length === 0) return cors(404, { error: 'PO not found' })

  // A customer PO's project (db/127), when sent. Refused while lines of orders for
  // another project (or none) are on the PO: they would no longer belong on it.
  let newProject
  if (own[0].po_type === 'inbound' && Object.prototype.hasOwnProperty.call(body, 'project_id')) {
    newProject = await customerProjectId(sql, authz.tenantId, own[0].customer_id, body.project_id)
    if (newProject) {
      const [x] = await sql`
        SELECT count(*)::int AS n FROM order_items oi JOIN orders o ON o.id = oi.order_id
         WHERE oi.purchase_order_id = ${id}::uuid AND o.project_id IS DISTINCT FROM ${newProject}::uuid`
      if (x.n > 0) return cors(409, { error: 'PO_PROJECT_CONFLICT' })
    }
  }

  try {
    await sql`
      UPDATE purchase_orders SET
        po_number    = ${po_number.trim()},
        issue_date   = ${issue_date},
        exp_date     = ${exp_date || null},
        notes        = ${notes?.trim() || null},
        total_amount = ${total_amount != null ? Number(total_amount) : null}
      WHERE id = ${id} AND tenant_id = ${authz.tenantId}
    `
  } catch (e) {
    if (e?.code === '23505') return cors(409, { error: 'PO_NUMBER_TAKEN' })
    throw e
  }
  if (newProject !== undefined) {
    await sql`UPDATE purchase_orders SET project_id = ${newProject} WHERE id = ${id}::uuid`
  }

  // Replace items: delete existing, re-insert
  await sql`DELETE FROM purchase_order_items WHERE po_id = ${id}`
  if (Array.isArray(items) && items.length > 0) {
    for (const item of items) {
      await sql`
        INSERT INTO purchase_order_items (po_id, product_id, qty, unit_price, match_mode)
        VALUES (
          ${id},
          ${item.product_id || null},
          ${item.qty != null ? Number(item.qty) : null},
          ${item.unit_price != null ? Number(item.unit_price) : null},
          ${item.match_mode || 'exact'}
        )
      `
    }
  }

  return cors(200, { ok: true })
}

async function remove(event) {
  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL } = process.env
  if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
  const sql = neon(DATABASE_URL)
  const authz = await resolveAuthz({ sql, event })
  if (authz.error) return cors(403, { error: authz.error })

  const { id } = JSON.parse(event.body || '{}')
  if (!id) return cors(400, { error: 'id is required' })

  await sql`DELETE FROM purchase_orders WHERE id = ${id} AND tenant_id = ${authz.tenantId}`
  return cors(200, { ok: true })
}

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-tenant-id',
    },
    body: JSON.stringify(body),
  }
}
