// netlify/functions/labor-production.mjs

import { resolveAuthz } from './utils/auth.mjs'
import { branchForCreate, branchInView, branchesInView, branchIn } from './utils/scope.mjs'

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return cors(204, {})
  if (event.httpMethod === 'GET') return getLaborProduction(event)
  if (event.httpMethod === 'POST') return saveLaborProduction(event)
  if (event.httpMethod === 'DELETE') return deleteLaborProduction(event)
  return cors(405, { error: 'Method not allowed' })
}

/**
 * GET labor production data
 * Query params:
 *   - date: specific date (YYYY-MM-DD)
 *   - from: start date for range query
 *   - to: end date for range query
 */
async function getLaborProduction(event) {
  try {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })

    const sql = neon(DATABASE_URL)
    const authz = await resolveAuthz({ sql, event })
    if (authz.error) return cors(403, { error: authz.error })

    const TENANT_ID = authz.tenantId
    const params = new URLSearchParams(event.queryStringParameters || {})
    const date = params.get('date')
    // Either bound may be absent: a 'to' on its own means everything up to and
    // including that date. Normalised to null so the SQL guards below work.
    const from = params.get('from') || null
    const to = params.get('to') || null

    let rows = []
    const ids = await branchesInView(sql, authz, event) // ranges and calendar: branches in view

    if (date) {
      // A production day belongs to one branch: the one the page names
      // (?branch_id=, its Branch field), else the one in view, and only its rows
      // (the rows the save below rewrites). Several in view and none named: every
      // branch's, read-only until a branch is chosen.
      let dayBranch = null
      if (params.get('branch_id')) {
        const named = await branchForCreate(sql, authz, event, params.get('branch_id'))
        if (named.error) return cors(named.status, { error: named.error })
        dayBranch = named.branchId
      } else {
        dayBranch = await branchInView(sql, authz, event)
      }
      // Single date query
      rows = await sql`
        SELECT 
          lp.id,
          lp.date,
          lp.no_of_employees,
          lp.total_hours,
          lp.product_id,
          p.name as product_name,
          lp.qty_produced,
          lp.registered_by,
          lp.notes,
          lp.created_at,
          lp.updated_at
        FROM labor_production lp
        LEFT JOIN products p ON p.id = lp.product_id
        WHERE lp.tenant_id = ${TENANT_ID}
          AND lp.date = ${date}
          AND (${dayBranch}::uuid IS NULL OR lp.branch_id = ${dayBranch}::uuid)
        ORDER BY p.name
      `
    } else if (from || to) {
      // Date range query
      rows = await sql`
        SELECT 
          lp.id,
          lp.date,
          lp.no_of_employees,
          lp.total_hours,
          lp.product_id,
          p.name as product_name,
          lp.qty_produced,
          lp.registered_by,
          lp.notes,
          lp.created_at,
          lp.updated_at
        FROM labor_production lp
        LEFT JOIN products p ON p.id = lp.product_id
        WHERE lp.tenant_id = ${TENANT_ID} AND ${branchIn(sql, ids, 'lp.branch_id')}
          AND (${from}::date IS NULL OR lp.date >= ${from}::date)
          AND (${to}::date IS NULL OR lp.date <= ${to}::date)
        ORDER BY lp.date DESC, p.name
      `
    } else {
      // Get summary of all dates (for calendar color coding)
      rows = await sql`
        SELECT DISTINCT
          date,
          MAX(no_of_employees) as has_employees,
          MAX(total_hours) as has_hours,
          COUNT(DISTINCT product_id) as product_count
        FROM labor_production
        WHERE tenant_id = ${TENANT_ID} AND ${branchIn(sql, ids, 'branch_id')}
        GROUP BY date
        ORDER BY date DESC
      `
    }

    return cors(200, rows)
  } catch (e) {
    console.error(e)
    return cors(500, { error: String(e?.message || e) })
  }
}

/**
 * POST: Save labor production data for a date
 * Body: {
 *   date: "2025-01-15",
 *   no_of_employees: 5,
 *   total_hours: 40,
 *   products: [
 *     { product_id: "uuid", qty_produced: 1000 },
 *     { product_id: "uuid", qty_produced: 500 }
 *   ],
 *   notes: "Optional notes"
 * }
 */
async function saveLaborProduction(event) {
  try {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })

    const sql = neon(DATABASE_URL)
    const authz = await resolveAuthz({ sql, event })
    if (authz.error) return cors(403, { error: authz.error })

    const TENANT_ID = authz.tenantId
    
    // Get actual user name from database
    let userName = 'Unknown'
    if (authz.userId) {
      const userRows = await sql`
        SELECT name FROM users WHERE id = ${authz.userId} LIMIT 1
      `
      if (userRows.length > 0 && userRows[0].name) {
        userName = userRows[0].name
      }
    }

    const body = JSON.parse(event.body || '{}')
    const { date, no_of_employees, total_hours, products, notes } = body

    // New production rows go to the form's branch, else the branch in view.
    const branch = await branchForCreate(sql, authz, event, body.branch_id)
    if (branch.error) return cors(branch.status, { error: branch.error })

    // Validation
    if (!date) {
      return cors(400, { error: 'date is required' })
    }

    // At least one of: no_of_employees, total_hours, or products must be provided
    if (no_of_employees == null && total_hours == null && (!products || products.length === 0)) {
      return cors(400, { error: 'At least one value must be provided' })
    }

    // Convert to numbers or null
    const numEmployees = no_of_employees != null ? parseInt(no_of_employees, 10) : null
    const numHours = total_hours != null ? Number(total_hours) : null

    // Validate numbers
    if (numEmployees != null && (!Number.isInteger(numEmployees) || numEmployees < 0)) {
      return cors(400, { error: 'no_of_employees must be a non-negative integer' })
    }
    if (numHours != null && (!Number.isFinite(numHours) || numHours < 0)) {
      return cors(400, { error: 'total_hours must be a non-negative number' })
    }

    // Load active BOMs for all submitted products in one query
    const submittedProductIds = (products || []).map(p => p.product_id).filter(Boolean)
    const activeBoms = submittedProductIds.length > 0 ? await sql`
      SELECT pb.id AS bom_id, pb.product_id,
        json_agg(json_build_object('input_product_id', bi.input_product_id, 'qty_per_unit', bi.qty_per_unit)) AS items
      FROM product_boms pb
      JOIN bom_items bi ON bi.bom_id = pb.id
      WHERE pb.tenant_id = ${TENANT_ID}
        AND pb.product_id = ANY(${submittedProductIds})
        AND pb.is_active = TRUE
      GROUP BY pb.id, pb.product_id
    ` : []
    const bomByProduct = Object.fromEntries(activeBoms.map(b => [b.product_id, b]))

    // Strategy: rows are identified by their UUID.
    // If the client sends an existing id → UPDATE that row.
    // If no id → INSERT a new row (new batch).
    // After saving, delete any rows for this date not in the submitted set.
    // The null-product case (hours-only day) is handled separately.

    const persistedRowIds = [] // UUIDs of rows written in this request

    if (products && products.length > 0) {
      for (const prod of products) {
        const { product_id, qty_produced } = prod

        if (!product_id) continue // skip empty product selections

        const qty = qty_produced != null ? Number(qty_produced) : null
        if (qty != null && (!Number.isFinite(qty) || qty < 0)) continue // skip invalid quantities

        let lpRow
        if (prod.id) {
          // Update an existing batch row
          const rows = await sql`
            UPDATE labor_production
            SET qty_produced    = ${qty},
                no_of_employees = ${numEmployees},
                total_hours     = ${numHours},
                notes           = ${notes || null}
            WHERE id = ${prod.id}
              AND tenant_id = ${TENANT_ID}
              AND branch_id IS NOT DISTINCT FROM ${branch.branchId}::uuid
              AND date = ${date}
            RETURNING id
          `
          lpRow = rows[0]
        }
        if (!lpRow) {
          // Insert a new batch row (also fallback if UPDATE matched nothing)
          const rows = await sql`
            INSERT INTO labor_production (
              tenant_id, branch_id, date, no_of_employees, total_hours,
              product_id, qty_produced, registered_by, notes
            )
            VALUES (
              ${TENANT_ID}, ${branch.branchId}, ${date}, ${numEmployees}, ${numHours},
              ${product_id}, ${qty}, ${userName}, ${notes || null}
            )
            RETURNING id
          `
          lpRow = rows[0]
        }
        if (!lpRow) continue
        persistedRowIds.push(lpRow.id)

        // BOM consumption: reverse previous 'C' rows for this production row,
        // then post fresh ones based on the current qty and active recipe.
        // consumption_overrides: { [input_product_id]: consumed_qty } — user-supplied override
        const consumptionOverrides = (typeof prod.consumption_overrides === 'object' && prod.consumption_overrides)
          ? prod.consumption_overrides
          : {}

        if (qty != null && qty > 0) {
          const bom = bomByProduct[product_id]
          if (bom) {
            // Reverse any existing 'C' rows tied to this production row
            await sql`
              DELETE FROM warehouse_deliveries
              WHERE source_production_id = ${lpRow.id}
                AND supplier_manual_delivered = 'C'
                AND tenant_id = ${TENANT_ID}
            `
            // Post new 'C' rows — one per material; use override qty if provided
            for (const item of bom.items) {
              const override = consumptionOverrides[item.input_product_id]
              const consumed = (override != null && Number.isFinite(Number(override)))
                ? Number(override)
                : qty * Number(item.qty_per_unit)
              await sql`
                INSERT INTO warehouse_deliveries (
                  tenant_id, date, supplier_manual_delivered, product, customer,
                  qty, product_id, source_production_id
                )
                SELECT
                  ${TENANT_ID},
                  ${date}::date,
                  'C',
                  mp.name,
                  NULL,
                  ${-consumed},
                  ${item.input_product_id},
                  ${lpRow.id}
                FROM products mp
                WHERE mp.id = ${item.input_product_id}
              `
            }
            // Store which bom version was used
            await sql`
              UPDATE labor_production SET bom_id = ${bom.bom_id} WHERE id = ${lpRow.id}
            `
          }
        }
      }

      // Delete rows for this date that weren't part of this save (removed batches + stale null rows).
      // NOT (id = ANY([])) is TRUE for all rows when array is empty → deletes everything (correct).
      const removed = await sql`
        DELETE FROM labor_production
        WHERE tenant_id = ${TENANT_ID}
          AND branch_id IS NOT DISTINCT FROM ${branch.branchId}::uuid
          AND date = ${date}
          AND NOT (id = ANY(${persistedRowIds}))
        RETURNING id
      `
      if (removed.length > 0) {
        const removedIds = removed.map(r => r.id)
        await sql`
          DELETE FROM warehouse_deliveries
          WHERE source_production_id = ANY(${removedIds})
            AND supplier_manual_delivered = 'C'
            AND tenant_id = ${TENANT_ID}
        `
      }

    } else if (numEmployees != null || numHours != null) {
      // Hours-only day: one null-product row. Try UPDATE first, INSERT if none exists.
      const updated = await sql`
        UPDATE labor_production
        SET no_of_employees = ${numEmployees},
            total_hours     = ${numHours},
            notes           = ${notes || null}
        WHERE tenant_id = ${TENANT_ID}
          AND branch_id IS NOT DISTINCT FROM ${branch.branchId}::uuid
          AND date      = ${date}
          AND product_id IS NULL
        RETURNING id
      `
      if (updated.length === 0) {
        await sql`
          INSERT INTO labor_production (
            tenant_id, branch_id, date, no_of_employees, total_hours,
            product_id, qty_produced, registered_by, notes
          )
          VALUES (
            ${TENANT_ID}, ${branch.branchId}, ${date}, ${numEmployees}, ${numHours},
            NULL, NULL, ${userName}, ${notes || null}
          )
        `
      }
      // Delete any product rows (switching from product-day to hours-only day)
      await sql`
        DELETE FROM labor_production
        WHERE tenant_id = ${TENANT_ID} AND date = ${date} AND product_id IS NOT NULL
          AND branch_id IS NOT DISTINCT FROM ${branch.branchId}::uuid
      `
    }

    return cors(200, { ok: true, date })
  } catch (e) {
    console.error(e)
    return cors(500, { error: String(e?.message || e) })
  }
}

/**
 * DELETE: Remove labor production data for a specific date
 * Query params: date (YYYY-MM-DD)
 */
async function deleteLaborProduction(event) {
  try {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })

    const sql = neon(DATABASE_URL)
    const authz = await resolveAuthz({ sql, event })
    if (authz.error) return cors(403, { error: authz.error })

    const TENANT_ID = authz.tenantId
    const params = new URLSearchParams(event.queryStringParameters || {})
    const date = params.get('date')

    if (!date) {
      return cors(400, { error: 'date parameter is required' })
    }

    // One branch's day: the branch named (?branch_id=), else the branch in view.
    const branch = await branchForCreate(sql, authz, event, params.get('branch_id'))
    if (branch.error) return cors(branch.status, { error: branch.error })

    const deleted = await sql`
      DELETE FROM labor_production
      WHERE tenant_id = ${TENANT_ID} AND date = ${date}
        AND branch_id IS NOT DISTINCT FROM ${branch.branchId}::uuid
      RETURNING id
    `
    if (deleted.length > 0) {
      const deletedIds = deleted.map(r => r.id)
      await sql`
        DELETE FROM warehouse_deliveries
        WHERE source_production_id = ANY(${deletedIds})
          AND supplier_manual_delivered = 'C'
          AND tenant_id = ${TENANT_ID}
      `
    }

    return cors(200, { ok: true, deleted: date })
  } catch (e) {
    console.error(e)
    return cors(500, { error: String(e?.message || e) })
  }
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