// netlify/functions/branch-move.mjs
// The move tool (branch model, .claude/docs/branch-model.md): move a customer or an
// employee to another branch, with when and what. Suppliers' records follow with
// the same shape.
//
// GET  ?entity=customer|employee&id=…    moves of this one, newest first
// GET  ?list=customers | employees | recent   for Tenant Admin → Branch moves
// POST { action: 'preview' | 'apply', entity: 'customer' | 'employee', id, to_branch,
//        when: 'all' | 'now' | 'date', from_date?, include_stock? }
// POST { action: 'cancel', move_id }    cancel a scheduled move
//
// The work is a database function, branch_move_customer (db/112) or
// branch_move_employee (db/114): one statement, so one transaction, which runs the
// branch checks itself and undoes everything if a move would leave records that
// belong together in different branches. The employee move also proves recorded
// hours and pay unchanged (db/113).
// A date after today (the account's timezone) is saved as scheduled and applied on
// that date by scheduled-branch-moves.mjs.
//
// Account Admins and SuperAdmins only.

import { resolveAuthz } from './utils/auth.mjs'
import { withErrorLogging } from './utils/with-error-logging.mjs'
import { logActivity } from './utils/activity-logger.mjs'
import { moveCall } from './utils/branch-move-call.mjs'

const ADMIN_ROLES = new Set(['tenant_admin', 'super_admin'])
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const ENTITIES = new Set(['customer', 'employee'])

export const handler = withErrorLogging('branch_move', async (event) => {
  if (event.httpMethod === 'OPTIONS') return cors(204, {})
  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL } = process.env
  if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
  const sql = neon(DATABASE_URL)

  const authz = await resolveAuthz({ sql, event })
  if (authz.error) return cors(403, { error: authz.error })
  if (!ADMIN_ROLES.has(authz.role)) return cors(403, { error: 'Account admin access required' })
  const TENANT_ID = authz.tenantId

  if (event.httpMethod === 'GET') {
    const q = event.queryStringParameters || {}
    // Tenant Admin → Branch moves: every customer of the account with their branch
    // (all branches, whatever the selector shows), and the account's recent moves.
    if (q.list === 'customers') {
      const customers = await sql`
        SELECT c.id, c.name, c.branch_id, b.name AS branch_name
          FROM customers c LEFT JOIN branches b ON b.id = c.branch_id
         WHERE c.tenant_id = ${TENANT_ID}::uuid
         ORDER BY lower(c.name)`
      return cors(200, { customers })
    }
    if (q.list === 'employees') {
      const employees = await sql`
        SELECT e.id, e.name, e.active, e.branch_id, b.name AS branch_name
          FROM employees e LEFT JOIN branches b ON b.id = e.branch_id
         WHERE e.tenant_id = ${TENANT_ID}::uuid
         ORDER BY e.active DESC, lower(e.name)`
      return cors(200, { employees })
    }
    if (q.list === 'recent') {
      const moves = await sql`
        SELECT m.id, m.entity, m.mode, m.from_date::text AS from_date, m.status, m.error,
               m.created_by_name, m.created_at, fb.name AS from_branch_name, tb.name AS to_branch_name,
               COALESCE(c.name, e.name) AS entity_name
          FROM branch_moves m
          LEFT JOIN branches fb ON fb.id = m.from_branch
          LEFT JOIN branches tb ON tb.id = m.to_branch
          LEFT JOIN customers c ON m.entity = 'customer' AND c.id = m.entity_id
          LEFT JOIN employees e ON m.entity = 'employee' AND e.id = m.entity_id
         WHERE m.tenant_id = ${TENANT_ID}::uuid
         ORDER BY m.created_at DESC
         LIMIT 50`
      return cors(200, { moves })
    }
    if (!ENTITIES.has(q.entity) || !UUID_RE.test(q.id || '')) return cors(400, { error: 'entity and id required' })
    const moves = await sql`
      SELECT m.id, m.mode, m.from_date::text AS from_date, m.include_stock, m.status, m.counts, m.error,
             m.created_by_name, m.created_at, m.applied_at,
             fb.name AS from_branch_name, tb.name AS to_branch_name
        FROM branch_moves m
        LEFT JOIN branches fb ON fb.id = m.from_branch
        LEFT JOIN branches tb ON tb.id = m.to_branch
       WHERE m.tenant_id = ${TENANT_ID}::uuid AND m.entity = ${q.entity} AND m.entity_id = ${q.id}::uuid
       ORDER BY m.created_at DESC
       LIMIT 50`
    return cors(200, { moves })
  }

  if (event.httpMethod !== 'POST') return cors(405, { error: 'Method not allowed' })
  let body
  try { body = JSON.parse(event.body || '{}') } catch { return cors(400, { error: 'Invalid JSON' }) }

  if (body.action === 'cancel') {
    if (!UUID_RE.test(body.move_id || '')) return cors(400, { error: 'move_id required' })
    const rows = await sql`
      UPDATE branch_moves SET status = 'canceled'
       WHERE id = ${body.move_id}::uuid AND tenant_id = ${TENANT_ID}::uuid AND status = 'scheduled'
      RETURNING id`
    if (!rows.length) return cors(404, { error: 'No scheduled move to cancel' })
    return cors(200, { ok: true })
  }

  if (body.action !== 'preview' && body.action !== 'apply') return cors(400, { error: 'Unknown action' })
  if (!ENTITIES.has(body.entity)) return cors(400, { error: 'Only customers and employees can be moved so far' })
  const entity = body.entity
  if (!UUID_RE.test(body.id || '') || !UUID_RE.test(body.to_branch || '')) return cors(400, { error: 'id and to_branch required' })
  const when = body.when
  if (!['all', 'now', 'date'].includes(when)) return cors(400, { error: 'when must be all, now or date' })
  if (when === 'date' && !DATE_RE.test(body.from_date || '')) return cors(400, { error: 'from_date required' })
  const mode = when === 'now' ? 'none' : when
  const fromDate = when === 'date' ? body.from_date : null
  const stock = entity === 'customer' && body.include_stock === true && mode !== 'none'

  // "Today" in the account's timezone decides whether a date is in the future.
  const [{ today }] = await sql`
    SELECT (now() AT TIME ZONE tz_for(${TENANT_ID}::uuid, NULL))::date::text AS today`
  const scheduled = mode === 'date' && fromDate > today

  let counts
  try {
    const [r] = await sql`SELECT ${moveCall(sql, entity, TENANT_ID, body.id, body.to_branch, mode, fromDate, stock, false)} AS counts`
    counts = r.counts
  } catch (e) {
    return cors(400, { error: String(e?.message || e) })
  }
  if (body.action === 'preview') {
    // What stays: everything the customer has outside the receiving branch, less
    // what this choice moves, kind by kind, so both sides of the preview list the
    // same things.
    const [all] = await sql`SELECT ${moveCall(sql, entity, TENANT_ID, body.id, body.to_branch, 'all', null, false, false)} AS counts`
    const a = all.counts
    const staying = entity === 'employee' ? {
      time_entries: a.time_entries - counts.time_entries,
      hours: Number(a.hours) - Number(counts.hours),
      salary: Number(a.salary) - Number(counts.salary),
      salary_rows: a.salary_rows - counts.salary_rows,
    } : {
      orders: a.orders - counts.orders,
      orders_revenue: Number(a.orders_revenue) - Number(counts.orders_revenue),
      bookings: a.bookings - counts.bookings,
      returns: a.returns - counts.returns,
      payments_on_account: a.payments_on_account - counts.payments_on_account,
      payments_on_account_amount: Number(a.payments_on_account_amount) - Number(counts.payments_on_account_amount),
      invoices: a.invoices - counts.invoices,
      // Deliveries of orders that stay, plus those of moved orders when not moved.
      stock_rows: a.stock_rows - counts.stock_rows + (stock ? 0 : counts.stock_rows),
    }
    return cors(200, { counts, staying, scheduled, today })
  }

  const who = await sql`SELECT name FROM users WHERE id = ${authz.userId}::uuid`.catch(() => [])
  const byName = authz.role === 'super_admin' ? 'SuperAdmin' : (who[0]?.name ?? null)

  if (scheduled) {
    const [m] = await sql`
      INSERT INTO branch_moves (tenant_id, entity, entity_id, from_branch, to_branch, mode, from_date,
                                include_stock, status, counts, created_by, created_by_name)
      VALUES (${TENANT_ID}::uuid, ${entity}, ${body.id}::uuid, ${counts.from_branch}::uuid, ${body.to_branch}::uuid,
              ${mode}, ${fromDate}::date, ${stock}, 'scheduled', ${JSON.stringify(counts)}::jsonb,
              ${authz.userId}::uuid, ${byName})
      RETURNING id`
    await logActivity({ sql, event, action: 'branch_move_scheduled', success: true, tenantId: TENANT_ID })
    return cors(200, { ok: true, scheduled: true, move_id: m.id })
  }

  try {
    // One transaction: the move itself (which checks itself) and its log row.
    const [[applied]] = await sql.transaction([
      sql`SELECT ${moveCall(sql, entity, TENANT_ID, body.id, body.to_branch, mode, fromDate, stock, true)} AS counts`,
      sql`INSERT INTO branch_moves (tenant_id, entity, entity_id, from_branch, to_branch, mode, from_date,
                                    include_stock, status, counts, created_by, created_by_name, applied_at)
          VALUES (${TENANT_ID}::uuid, ${entity}, ${body.id}::uuid, ${counts.from_branch}::uuid, ${body.to_branch}::uuid,
                  ${mode}, ${fromDate}::date, ${stock}, 'done', ${JSON.stringify(counts)}::jsonb,
                  ${authz.userId}::uuid, ${byName}, now())`,
    ])
    await logActivity({ sql, event, action: 'branch_move', success: true, tenantId: TENANT_ID })
    return cors(200, { ok: true, scheduled: false, counts: applied.counts })
  } catch (e) {
    await logActivity({ sql, event, action: 'branch_move', success: false, error: String(e?.message || e), tenantId: TENANT_ID })
    return cors(409, { error: String(e?.message || e) })
  }
})

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-active-tenant,x-active-user,x-active-branches',
    },
    body: status === 204 ? '' : JSON.stringify(body),
  }
}
