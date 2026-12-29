// netlify/functions/orders.mjs

import { resolveAuthz } from './utils/auth.mjs'
import { branchForCreate, branchesInView, branchIn } from './utils/scope.mjs'
import { earlyRemovalEnabled, removableProductIds, syncOrderStock } from './utils/order-stock.mjs'
import { linkLinePo, validCustomerPoIds } from './utils/customer-po.mjs';
import { customerProjectId } from './utils/project.mjs';
import { setLineText } from './utils/line-text.mjs';

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return cors(204, {});
  if (event.httpMethod === 'GET')     return getOrders(event);
  if (event.httpMethod === 'POST')    return createOrder(event);
  return cors(405, { error: 'Method not allowed' });
}

async function getOrders(event) {
  try {
    const { neon } = await import('@neondatabase/serverless');
    const { DATABASE_URL } = process.env;
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' });

    const sql = neon(DATABASE_URL);

    const authz = await resolveAuthz({ sql, event });
    if (authz.error) return cors(403, { error: authz.error });

    const TENANT_ID = authz.tenantId;

    const customerId   = event.queryStringParameters?.customer_id  || null;
    const partnerId    = event.queryStringParameters?.partner_id   || null;
    const supplierId   = event.queryStringParameters?.supplier_id  || null;
    const includeItems = event.queryStringParameters?.include_items === 'true';

    if (!customerId && !partnerId && !supplierId) {
      return cors(400, { error: 'customer_id, partner_id, or supplier_id required' });
    }

    // Customer, partner and supplier order lists: only the branches in view (null = all)
    const ids = await branchesInView(sql, authz, event);

    // Return flat order-item list for coverage dropdown in NewOrder
    if (customerId && includeItems) {
      const rows = await sql`
        SELECT o.id AS order_id, o.order_no, order_ref(o.branch_id, o.order_no) AS order_ref, o.order_date::text AS order_date,
               oi.id AS order_item_id,
               COALESCE(p.name, s.name) AS product_name,
               p.product_kind
        FROM orders o
        JOIN order_items oi ON oi.order_id = o.id
        LEFT JOIN products p ON p.id = oi.product_id AND p.tenant_id = o.tenant_id
        LEFT JOIN services s ON s.id = oi.service_id
        WHERE o.tenant_id = ${TENANT_ID} AND o.customer_id = ${customerId}
          AND ${branchIn(sql, ids, 'o.branch_id')}
          AND oi.product_id IS NOT NULL
        ORDER BY o.order_date DESC, o.order_no DESC, oi.id
      `;
      return cors(200, { order_items: rows });
    }

    let orders;

    if (customerId) {
      orders = await sql`
        SELECT
          o.id,
          o.order_no, order_ref(o.branch_id, o.order_no) AS order_ref,
          o.order_date,
          o.delivered_at,
          COALESCE(SUM(oi.qty * oi.unit_price), 0)::numeric(12,2) AS amount,
          COALESCE(MAX(p.name), MAX(s.name), 'Service') AS product_name,
          COALESCE((
            SELECT SUM(py.amount) FROM payments py
            WHERE py.order_id = o.id
               OR (o.booking_id IS NOT NULL AND py.booking_id = o.booking_id)
          ), 0)::numeric(12,2) AS paid_amount,
          GREATEST(
            COALESCE(SUM(oi.qty * oi.unit_price), 0) -
            COALESCE((
              SELECT SUM(py.amount) FROM payments py
              WHERE py.order_id = o.id
                 OR (o.booking_id IS NOT NULL AND py.booking_id = o.booking_id)
            ), 0),
            0
          )::numeric(12,2) AS balance
        FROM orders o
        LEFT JOIN order_items oi ON oi.order_id = o.id
        LEFT JOIN products p ON p.id = oi.product_id AND p.tenant_id = o.tenant_id
        LEFT JOIN services s ON s.id = oi.service_id
        WHERE o.tenant_id = ${TENANT_ID}
          AND o.customer_id = ${customerId}
          AND ${branchIn(sql, ids, 'o.branch_id')}
        GROUP BY o.id, o.order_no, o.order_date, o.delivered_at
        ORDER BY o.order_date DESC, o.order_no DESC
      `;
    } else if (partnerId) {
      // Orders involving this partner — amount/balance relative to partner's share
      orders = await sql`
        SELECT
          o.id,
          o.order_no, order_ref(o.branch_id, o.order_no) AS order_ref,
          o.order_date,
          COALESCE(MAX(pr.name), MAX(s.name), 'Service') AS product_name,
          op.amount::numeric(12,2) AS amount,
          GREATEST(
            op.amount - COALESCE((
              SELECT SUM(pp.amount) FROM partner_payments pp
              WHERE pp.order_id = o.id
                AND pp.partner_id = ${partnerId}
                AND pp.tenant_id = ${TENANT_ID}
            ), 0),
            0
          )::numeric(12,2) AS balance
        FROM orders o
        JOIN order_partners op ON op.order_id = o.id AND op.partner_id = ${partnerId}
        LEFT JOIN order_items oi ON oi.order_id = o.id
        LEFT JOIN products pr ON pr.id = oi.product_id AND pr.tenant_id = o.tenant_id
        LEFT JOIN services s ON s.id = oi.service_id
        WHERE o.tenant_id = ${TENANT_ID}
          AND ${branchIn(sql, ids, 'o.branch_id')}
        GROUP BY o.id, o.order_no, o.order_date, op.amount
        ORDER BY o.order_date DESC, o.order_no DESC
      `;
    } else {
      // Supplier orders from orders_suppliers table
      orders = await sql`
        SELECT
          os.id,
          os.order_no, order_ref(os.branch_id, os.order_no, 'supply') AS order_ref,
          os.order_date,
          COALESCE(MAX(p.name), 'Supply order') AS product_name,
          COALESCE(SUM(ois.qty * ois.product_cost + ois.qty * ois.shipping_cost), 0)::numeric(12,2) AS amount,
          GREATEST(
            COALESCE(SUM(ois.qty * ois.product_cost + ois.qty * ois.shipping_cost), 0) -
            COALESCE((
              SELECT SUM(sp.amount) FROM supplier_payments sp
              WHERE sp.order_id = os.id
                AND sp.tenant_id = ${TENANT_ID}
            ), 0),
            0
          )::numeric(12,2) AS balance
        FROM orders_suppliers os
        LEFT JOIN order_items_suppliers ois ON ois.order_id = os.id
        LEFT JOIN products p ON p.id = ois.product_id
        WHERE os.tenant_id = ${TENANT_ID}
          AND os.supplier_id = ${supplierId}
          AND ${branchIn(sql, ids, 'os.branch_id')}
        GROUP BY os.id, os.order_no, os.order_date
        ORDER BY os.order_date DESC, os.order_no DESC
      `;
    }

    return cors(200, { orders });
  } catch (e) {
    console.error('getOrders error:', e);
    return cors(500, { error: String(e?.message || e) });
  }
}

async function createOrder(event) {
  try {
    const { neon } = await import('@neondatabase/serverless');
const { DATABASE_URL } = process.env;
if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' });

const sql = neon(DATABASE_URL);

const authz = await resolveAuthz({ sql, event });
if (authz.error) return cors(403, { error: authz.error });

const TENANT_ID = authz.tenantId;


    const body = JSON.parse(event.body || '{}');
    const {
      customer_id, date, delivered, delivered_at, due_date, discount,
      notes, product_cost, shipping_cost, partner_splits, exclude_from_revenue
    } = body || {};

    // Normalise to items array (supports both multi-item and legacy single-item)
    const rawItems = Array.isArray(body.items) && body.items.length > 0
      ? body.items
      : [{ product_id: body.product_id, qty: body.qty, unit_price: body.unit_price }];

    if (!customer_id || !date) {
      return cors(400, { error: 'Missing fields: customer_id, date' });
    }

    // The order's branch: the form's Branch field, else the branch in view.
    const branch = await branchForCreate(sql, authz, event, body.branch_id);
    if (branch.error) return cors(branch.status, { error: branch.error });

    // Validate each item
    const validatedItems = [];
    for (const item of rawItems) {
      const qtyNum = Number(item.qty);
      const unitPriceNum = Number(item.unit_price);
      if (!item.product_id || !(qtyNum > 0) || !Number.isFinite(unitPriceNum)) {
        return cors(400, { error: 'Each item needs product_id, qty > 0, and a numeric unit_price' });
      }
      const prodRows = await sql`
        SELECT name, unit_tracking FROM products WHERE id = ${item.product_id} AND tenant_id = ${TENANT_ID} LIMIT 1
      `;
      if (prodRows.length === 0) return cors(400, { error: `Invalid product_id: ${item.product_id}` });
      const isRefund = (prodRows[0].name || '').trim().toLowerCase() === 'refund/discount';
      if (isRefund && !(unitPriceNum < 0)) return cors(400, { error: 'Refund/Discount requires unit_price < 0' });
      if (!isRefund && !(unitPriceNum > 0)) return cors(400, { error: 'unit_price must be > 0' });
      const unitId = item.unit_id ? Number(item.unit_id) : null
      validatedItems.push({
        product_id: item.product_id,
        qtyNum,
        unitPriceNum,
        unitId,
        covers_product_id: item.covers_product_id ?? null,
        covers_order_item_id: item.covers_order_item_id ?? null,
        unit_identifier: item.unit_identifier?.trim() || null,
        wantsRemoval: item.stock_removed === true,
        purchase_order_id: item.purchase_order_id || null,
        line_text: item.line_text || null,
      });
    }

    // Billing work log tasks (db/128, the customer's Time report): the tasks become
    // this order's lines and are marked billed with it. Refused before anything is
    // saved unless every task is this customer's, billable, not billed, clock stopped.
    const workLogIds = Array.isArray(body.work_log_ids) ? [...new Set(body.work_log_ids.map(String))] : [];
    if (workLogIds.length) {
      const [chk] = await sql`
        SELECT count(*)::int AS n FROM work_logs
         WHERE tenant_id = ${TENANT_ID}::uuid AND customer_id = ${customer_id}::uuid AND id = ANY(${workLogIds}::uuid[])
           AND billable AND order_id IS NULL AND timer_started_at IS NULL`;
      if (chk.n !== workLogIds.length) return cors(409, { error: 'WORK_LOG_NOT_BILLABLE' });
    }

    // "Removed from inventory" (db/85): only when the tenant enabled it, the order is
    // not delivered (delivery covers it), and the product is counted in stock.
    const removable = (!delivered && validatedItems.some(i => i.wantsRemoval) && await earlyRemovalEnabled(sql, TENANT_ID))
      ? await removableProductIds(sql, TENANT_ID, validatedItems.map(i => i.product_id))
      : new Set();
    for (const i of validatedItems) i.stockRemoved = i.wantsRemoval && removable.has(String(i.product_id));

    const totalQty = validatedItems.reduce((s, i) => s + i.qtyNum, 0);

    // Convert cost fields to numbers or null
    let productCostNum = null;
    let shippingCostNum = null;
    if (product_cost !== undefined && product_cost !== null) {
      const parsed = Number(product_cost);
      if (Number.isFinite(parsed)) productCostNum = parsed;
    }
    if (shipping_cost !== undefined && shipping_cost !== null) {
      const parsed = Number(shipping_cost);
      if (Number.isFinite(parsed)) shippingCostNum = parsed;
    }

    const deliveredQty = delivered ? totalQty : 0;

    const hdr = await sql`
      INSERT INTO orders (
        tenant_id, branch_id, customer_id, order_date,
        delivered, delivered_quantity, delivered_at, due_date,
        discount, notes, product_cost, shipping_cost, exclude_from_revenue
      )
      VALUES (
        ${TENANT_ID}, ${branch.branchId}, ${customer_id}, ${date},
        ${!!delivered}, ${deliveredQty}, ${delivered ? (delivered_at || null) : null}, ${due_date || null},
        ${discount ?? 0}, ${notes || null}, ${productCostNum}, ${shippingCostNum},
        ${exclude_from_revenue === true}
      )
      -- order_no: the branch's next number, assigned by the database (db/104)
      RETURNING id, order_no, order_ref(branch_id, order_no) AS order_ref
    `;
    const orderId = hdr[0].id;
    // The customer's project this order is for (db/126): a separate update, so orders
    // without one never touch the column.
    const projectId = await customerProjectId(sql, TENANT_ID, customer_id, body.project_id);
    if (projectId) await sql`UPDATE orders SET project_id = ${projectId}::uuid WHERE id = ${orderId}`;
    const orderNo = Number(hdr[0].order_no);
    const orderRef = hdr[0].order_ref ?? String(orderNo);

    // Insert all line items.
    // delivered_qty is set here (not via a later UPDATE) so the trigger on
    // order_items.delivered_qty doesn't fire — the manual warehouse_deliveries
    // insert below already handles inventory when delivered=true.
    // Lines going against one of this customer's purchase orders (db/124)
    const poOk = await validCustomerPoIds(sql, TENANT_ID, customer_id, validatedItems, projectId);
    for (const item of validatedItems) {
      const [oi] = await sql`
        INSERT INTO order_items (order_id, product_id, qty, unit_price, cost, unit_id, covers_product_id, covers_order_item_id, unit_identifier, delivered_qty, stock_removed)
        VALUES (
          ${orderId}, ${item.product_id}, ${item.qtyNum}, ${item.unitPriceNum},
          (SELECT cost FROM products WHERE id = ${item.product_id} AND tenant_id = ${TENANT_ID}),
          ${item.unitId ?? null},
          ${item.covers_product_id ?? null},
          ${item.covers_order_item_id ?? null},
          ${item.unit_identifier ?? null},
          ${delivered ? item.qtyNum : 0},
          ${item.stockRemoved}
        )
        RETURNING id
      `;
      if (item.purchase_order_id && poOk.has(String(item.purchase_order_id))) await linkLinePo(sql, oi.id, item.purchase_order_id);
      if (item.line_text) await setLineText(sql, oi.id, item.line_text);
      // Claim the unit: set it Listed with this order_item_id
      if (item.unitId) {
        await sql`
          UPDATE inventory_units
          SET listing_status = 'Listed', order_item_id = ${oi.id}, updated_at = now()
          WHERE id = ${item.unitId} AND tenant_id = ${TENANT_ID}
            AND listing_status = 'Inventory'
        `
      }
    }


    // Partner splits (insert only finite, non-zero)
    if (Array.isArray(partner_splits) && partner_splits.length) {
      await sql`ALTER TABLE order_partners ADD COLUMN IF NOT EXISTS share_mode TEXT`.catch(() => {})
      await sql`ALTER TABLE order_partners ADD COLUMN IF NOT EXISTS share_value NUMERIC`.catch(() => {})
      for (const s of partner_splits) {
        const pid = s?.partner_id?.trim?.();
        const amt = Number(s?.amount);
        if (!pid || !Number.isFinite(amt) || amt === 0) continue;

        // Ensure partner belongs to tenant
        const exists = await sql`
          SELECT 1 FROM partners
          WHERE id = ${pid} AND tenant_id = ${TENANT_ID}
          LIMIT 1
        `;
        if (exists.length === 0) continue;
        await sql`
          INSERT INTO order_partners (order_id, partner_id, amount, share_mode, share_value)
          VALUES (${orderId}, ${pid}, ${amt}, ${s.share_mode ?? null}, ${s.share_value ?? null})
        `;
      }
    }

    // SPECIAL CASE: Blanco customers owe Tony $0.50 per item
const BLANCO_CUSTOMER_IDS = [
  'f4bfabe7-62cb-4e08-b98a-b3faed93278f',  // Original Blanco ups
  '9f5b9939-e35f-435f-93aa-0ed5be64b2a1'   // Second Blanco customer
];
const TONY_PARTNER_ID = '1e77e4ee-5745-4de6-be8f-b7a75b86df95';

if (BLANCO_CUSTOMER_IDS.includes(customer_id)) {
  const blancoDebtToTony = totalQty * 0.50;
  
  // Check if Tony partner record already exists for this order
  const existingTony = await sql`
    SELECT id, amount FROM order_partners
    WHERE order_id = ${orderId} AND partner_id = ${TONY_PARTNER_ID}
    LIMIT 1
  `;
  
  if (existingTony.length > 0) {
    // Update existing record (in case Tony is also in partner_splits)
    await sql`
      UPDATE order_partners
      SET from_customer_amount = ${blancoDebtToTony}
      WHERE order_id = ${orderId} AND partner_id = ${TONY_PARTNER_ID}
    `;
  } else {
    // Insert new record (tenant owes 0, customer owes 0.50/item)
    await sql`
      INSERT INTO order_partners (order_id, partner_id, amount, from_customer_amount)
      VALUES (${orderId}, ${TONY_PARTNER_ID}, 0, ${blancoDebtToTony})
    `;
  }
}

    // If delivered=true, insert warehouse_deliveries per item
    // (trigger won't fire because order_items didn't exist when order was inserted)
    if (delivered) {
      for (const item of validatedItems) {
        await sql`
          INSERT INTO warehouse_deliveries (
            tenant_id, date, supplier_manual_delivered, product, customer,
            qty, order_id, product_id
          )
          SELECT
            ${TENANT_ID},
            (CURRENT_TIMESTAMP AT TIME ZONE tz_for(${TENANT_ID}::uuid, (SELECT branch_id FROM orders WHERE id = ${orderId}::uuid)))::date,
            'D',
            p.name,
            c.name,
            ${-item.qtyNum},
            ${orderId},
            ${item.product_id}
          FROM products p
          JOIN customers c ON c.id = ${customer_id}
          JOIN tenants  t ON t.id = ${TENANT_ID}
          WHERE p.id = ${item.product_id}
        `;
      }
    }

    await syncOrderStock(sql, orderId, validatedItems.filter(i => i.stockRemoved).map(i => i.product_id));

    // The billed tasks (checked above). Only those still unbilled, so two clicks
    // never mark a task on two orders.
    if (workLogIds.length) {
      await sql`UPDATE work_logs SET order_id = ${orderId}, updated_at = now()
                 WHERE tenant_id = ${TENANT_ID}::uuid AND id = ANY(${workLogIds}::uuid[]) AND order_id IS NULL`;
    }

    return cors(201, { ok: true, order_no: orderNo, order_ref: orderRef, order_id: orderId });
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





