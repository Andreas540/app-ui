// netlify/functions/employee-work-log.mjs
//
// The Work log tab of the external employee page (db/125): the tasks a person did
// for customers on a day, each with a description, time (a start/stop clock or typed
// hours), billable or not, and a rate. A record of work done, not time entries:
// nothing here reaches Time approval, payroll or salary.
//
// Access: the employee_session cookie (or legacy token), the employee active and the
// Work log page on for them — checked on every request by getAuthContext. Only the
// employee's own tasks; customers of the employee's branch (all, without a branch).
//
//   GET  ?date=YYYY-MM-DD            → { today, customers, projects, entries, lastRates }
//   POST { action: 'create', work_date, customer_id, project_id?, description?, minutes?, billable?, rate?, start? }
//   POST { action: 'update', id, customer_id?, project_id?, description?, minutes?, billable?, rate? }
// A task's project is one of its customer's projects (db/126); another customer
// clears it.
//   POST { action: 'start' | 'stop' | 'delete', id }
// One clock at a time: starting a task's clock stops any other running one.

import { getAuthContext } from './utils/employee-auth.mjs'
import { withErrorLogging } from './utils/with-error-logging.mjs'
import { customerProjectId } from './utils/project.mjs'

const MAX_MINUTES = 24 * 60
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)

export const handler = withErrorLogging('employee-work-log', async (event) => {
  if (event.httpMethod === 'OPTIONS') return cors(204, {}, event)
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'POST') return cors(405, { error: 'Method not allowed' }, event)

  try {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' }, event)
    const sql = neon(DATABASE_URL)

    const ctx = await getAuthContext({ sql, event, page: 'workLog' })
    if (ctx.error) return cors(403, { error: ctx.error }, event)
    if (ctx.mode !== 'employee') return cors(403, { error: 'Open this page from the employee link' }, event)
    const TENANT_ID = ctx.tenantId
    const EMPLOYEE_ID = ctx.employeeId

    const [emp] = await sql`SELECT branch_id FROM employees WHERE id = ${EMPLOYEE_ID}::uuid AND tenant_id = ${TENANT_ID}::uuid`
    const empBranch = emp?.branch_id ?? null

    // A customer this person may log work for: the account's, in their branch.
    const customerOk = async (customerId) => {
      if (!customerId) return null
      const [c] = await sql`
        SELECT id, branch_id FROM customers
         WHERE id = ${customerId}::uuid AND tenant_id = ${TENANT_ID}::uuid
           AND (${empBranch}::uuid IS NULL OR branch_id = ${empBranch}::uuid)`
      return c ?? null
    }
    const cleanMinutes = v => {
      const n = Math.round(Number(v))
      return Number.isFinite(n) && n >= 0 && n <= MAX_MINUTES ? n : null
    }
    const cleanRate = v => {
      if (v === null || v === undefined || v === '') return null
      const n = Number(v)
      return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined
    }
    // Stop a running clock: the elapsed whole minutes are added (at least 1).
    const stopRunning = async (exceptId = null) => {
      await sql`
        UPDATE work_logs
           SET minutes = LEAST(${MAX_MINUTES}, minutes + GREATEST(1, ROUND(EXTRACT(EPOCH FROM (now() - timer_started_at)) / 60)::int)),
               timer_started_at = NULL, updated_at = now()
         WHERE tenant_id = ${TENANT_ID}::uuid AND employee_id = ${EMPLOYEE_ID}::uuid
           AND timer_started_at IS NOT NULL
           AND (${exceptId}::uuid IS NULL OR id <> ${exceptId}::uuid)`
    }

    if (event.httpMethod === 'GET') {
      const [{ today }] = await sql`SELECT (now() AT TIME ZONE ${ctx.timezone || 'UTC'})::date::text AS today`
      const date = isDate(event.queryStringParameters?.date) ? event.queryStringParameters.date : today
      const [customers, projects, entries, rates] = await Promise.all([
        sql`
          SELECT c.id::text AS id, c.name FROM customers c
           WHERE c.tenant_id = ${TENANT_ID}::uuid
             AND (${empBranch}::uuid IS NULL OR c.branch_id = ${empBranch}::uuid)
             AND NOT EXISTS (SELECT 1 FROM tenant_hidden_customers h WHERE h.tenant_id = c.tenant_id AND h.customer_id = c.id)
           ORDER BY lower(c.name)`,
        // The projects of those customers: open ones, and closed ones on this day's tasks
        sql`
          SELECT p.id::text AS id, p.customer_id::text AS customer_id, p.name, p.code, p.status
            FROM projects p
            JOIN customers c ON c.id = p.customer_id AND c.tenant_id = p.tenant_id
           WHERE p.tenant_id = ${TENANT_ID}::uuid
             AND (${empBranch}::uuid IS NULL OR c.branch_id = ${empBranch}::uuid)
             AND (p.status = 'open' OR EXISTS (SELECT 1 FROM work_logs w WHERE w.project_id = p.id
                    AND w.employee_id = ${EMPLOYEE_ID}::uuid AND w.work_date = ${date}::date))
           ORDER BY lower(p.name)`,
        sql`
          SELECT w.id::text AS id, w.customer_id::text AS customer_id, w.project_id::text AS project_id, w.description, w.minutes,
                 w.timer_started_at, w.billable, w.rate::float8 AS rate,
                 EXTRACT(EPOCH FROM (now() - w.timer_started_at))::int AS running_seconds,
                 (to_jsonb(w) ->> 'order_id') IS NOT NULL AS billed
            FROM work_logs w
           WHERE w.tenant_id = ${TENANT_ID}::uuid AND w.employee_id = ${EMPLOYEE_ID}::uuid AND w.work_date = ${date}::date
           ORDER BY w.created_at`,
        // The rate this person last used per customer, to start a new task with.
        sql`
          SELECT DISTINCT ON (customer_id) customer_id::text AS customer_id, rate::float8 AS rate
            FROM work_logs
           WHERE tenant_id = ${TENANT_ID}::uuid AND employee_id = ${EMPLOYEE_ID}::uuid AND rate IS NOT NULL
           ORDER BY customer_id, created_at DESC`,
      ])
      return cors(200, {
        today, date, customers, projects, entries,
        lastRates: Object.fromEntries(rates.map(r => [r.customer_id, r.rate])),
      }, event)
    }

    const body = JSON.parse(event.body || '{}')
    const action = body.action
    // The task must be this person's own
    const ownTask = async (id) => {
      if (!id) return null
      const [w] = await sql`SELECT id, work_date, customer_id, to_jsonb(work_logs) ->> 'order_id' AS order_id FROM work_logs WHERE id = ${id}::uuid AND tenant_id = ${TENANT_ID}::uuid AND employee_id = ${EMPLOYEE_ID}::uuid`
      return w ?? null
    }

    if (action === 'create') {
      if (!isDate(body.work_date)) return cors(400, { error: 'work_date is required' }, event)
      const c = await customerOk(body.customer_id)
      if (!c) return cors(400, { error: 'CUSTOMER_REQUIRED' }, event)
      const minutes = body.minutes === undefined ? 0 : cleanMinutes(body.minutes)
      if (minutes === null) return cors(400, { error: 'invalid minutes' }, event)
      const rate = cleanRate(body.rate)
      if (rate === undefined) return cors(400, { error: 'invalid rate' }, event)
      const projectId = await customerProjectId(sql, TENANT_ID, c.id, body.project_id)
      if (body.start === true) await stopRunning()
      const [w] = await sql`
        INSERT INTO work_logs (tenant_id, branch_id, employee_id, customer_id, project_id, work_date, description, minutes, timer_started_at, billable, rate)
        VALUES (${TENANT_ID}::uuid, ${c.branch_id}, ${EMPLOYEE_ID}::uuid, ${c.id}, ${projectId}, ${body.work_date}::date,
                ${String(body.description ?? '').trim() || null}, ${minutes},
                ${body.start === true ? sql`now()` : null}, ${body.billable !== false}, ${rate})
        RETURNING id::text AS id`
      return cors(200, { ok: true, id: w.id }, event)
    }

    const task = await ownTask(body.id)
    if (!task) return cors(404, { error: 'Task not found' }, event)
    // A billed task (db/128) is on an order: it no longer changes here.
    if (task.order_id) return cors(409, { error: 'TASK_BILLED' }, event)

    if (action === 'update') {
      const sets = []
      if (body.customer_id !== undefined) {
        const c = await customerOk(body.customer_id)
        if (!c) return cors(400, { error: 'CUSTOMER_REQUIRED' }, event)
        // A project of the old customer does not come along
        const keep = await customerProjectId(sql, TENANT_ID, c.id, body.project_id !== undefined ? body.project_id : null)
        await sql`UPDATE work_logs SET customer_id = ${c.id}, branch_id = ${c.branch_id}, project_id = ${keep}, updated_at = now() WHERE id = ${task.id}`
        sets.push('customer')
      } else if (body.project_id !== undefined) {
        const projectId = await customerProjectId(sql, TENANT_ID, task.customer_id, body.project_id)
        await sql`UPDATE work_logs SET project_id = ${projectId}, updated_at = now() WHERE id = ${task.id}`
      }
      if (body.description !== undefined) {
        await sql`UPDATE work_logs SET description = ${String(body.description ?? '').trim() || null}, updated_at = now() WHERE id = ${task.id}`
      }
      if (body.minutes !== undefined) {
        const minutes = cleanMinutes(body.minutes)
        if (minutes === null) return cors(400, { error: 'invalid minutes' }, event)
        // Typed time replaces the clock's: a running clock is stopped without adding.
        await sql`UPDATE work_logs SET minutes = ${minutes}, timer_started_at = NULL, updated_at = now() WHERE id = ${task.id}`
      }
      if (body.billable !== undefined) {
        await sql`UPDATE work_logs SET billable = ${body.billable === true}, updated_at = now() WHERE id = ${task.id}`
      }
      if (body.rate !== undefined) {
        const rate = cleanRate(body.rate)
        if (rate === undefined) return cors(400, { error: 'invalid rate' }, event)
        await sql`UPDATE work_logs SET rate = ${rate}, updated_at = now() WHERE id = ${task.id}`
      }
      return cors(200, { ok: true }, event)
    }
    if (action === 'start') {
      await stopRunning(task.id)
      await sql`UPDATE work_logs SET timer_started_at = COALESCE(timer_started_at, now()), updated_at = now() WHERE id = ${task.id}`
      return cors(200, { ok: true }, event)
    }
    if (action === 'stop') {
      await sql`
        UPDATE work_logs
           SET minutes = LEAST(${MAX_MINUTES}, minutes + GREATEST(1, ROUND(EXTRACT(EPOCH FROM (now() - timer_started_at)) / 60)::int)),
               timer_started_at = NULL, updated_at = now()
         WHERE id = ${task.id} AND timer_started_at IS NOT NULL`
      return cors(200, { ok: true }, event)
    }
    if (action === 'delete') {
      await sql`DELETE FROM work_logs WHERE id = ${task.id}`
      return cors(200, { ok: true }, event)
    }
    return cors(400, { error: 'Unknown action' }, event)
  } catch (e) {
    console.error('employee-work-log error:', e)
    return cors(500, { error: String(e?.message || e) }, event)
  }
})

// Same as the other employee-page endpoints: the page sends its session cookie.
function cors(status, body, event) {
  const h = event?.headers || {}
  const origin = h.origin || h.Origin || ''
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': origin || 'https://data-entry-beta.netlify.app',
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-tenant-id,x-active-tenant,x-employee-token',
      'access-control-max-age': '86400',
    },
    body: status === 204 ? '' : JSON.stringify(body),
  }
}
