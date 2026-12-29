// netlify/functions/work-logs.mjs
//
// In the app: the work logged for a customer (db/125, from the Work log tab of the
// external employee page), for the customer's Time report. Read only.
//
//   GET ?customer_id=…&from=YYYY-MM-DD&to=YYYY-MM-DD   (from/to optional)
//   → { entries: [{ id, work_date, employee_name, project_id, project_name, description, minutes, running,
//                   billable, rate, order_id, order_ref }] }
// order_id: the order the task was billed on (db/128), else null.
// A running clock counts up to now. Only the branches in view.

import { resolveAuthz } from './utils/auth.mjs'
import { branchesInView, branchIn } from './utils/scope.mjs'
import { withErrorLogging } from './utils/with-error-logging.mjs'

const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)

export const handler = withErrorLogging('work-logs', async (event) => {
  if (event.httpMethod === 'OPTIONS') return cors(204, {})
  if (event.httpMethod !== 'GET') return cors(405, { error: 'Method not allowed' })

  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL } = process.env
  if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
  const sql = neon(DATABASE_URL)

  const authz = await resolveAuthz({ sql, event })
  if (authz.error) return cors(403, { error: authz.error })

  const q = event.queryStringParameters || {}
  if (!q.customer_id) return cors(400, { error: 'customer_id is required' })
  const from = isDate(q.from) ? q.from : null
  const to = isDate(q.to) ? q.to : null
  const ids = await branchesInView(sql, authz, event)

  const entries = await sql`
    SELECT w.id::text AS id, w.work_date::text AS work_date, e.name AS employee_name,
           w.project_id::text AS project_id, p.name AS project_name, p.code AS project_code,
           to_jsonb(w) ->> 'order_id' AS order_id,
           (SELECT order_ref(o.branch_id, o.order_no) FROM orders o WHERE o.id::text = to_jsonb(w) ->> 'order_id') AS order_ref,
           w.description, w.billable, w.rate::float8 AS rate,
           (w.timer_started_at IS NOT NULL) AS running,
           (w.minutes + CASE WHEN w.timer_started_at IS NULL THEN 0
              ELSE FLOOR(EXTRACT(EPOCH FROM (now() - w.timer_started_at)) / 60)::int END) AS minutes
      FROM work_logs w
      JOIN employees e ON e.id = w.employee_id
      LEFT JOIN projects p ON p.id = w.project_id
     WHERE w.tenant_id = ${authz.tenantId}::uuid
       AND w.customer_id = ${q.customer_id}::uuid
       AND ${branchIn(sql, ids, 'w.branch_id')}
       AND (${from}::date IS NULL OR w.work_date >= ${from}::date)
       AND (${to}::date IS NULL OR w.work_date <= ${to}::date)
     ORDER BY w.work_date DESC, w.created_at DESC
  `
  return cors(200, { entries })
})

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-active-tenant,x-active-branches',
    },
    body: status === 204 ? '' : JSON.stringify(body),
  }
}
