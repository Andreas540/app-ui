// netlify/functions/projects.mjs
//
// A customer's projects (db/126). A project belongs to one customer and its branch;
// orders and work log tasks can be marked for it.
//
//   GET  ?customer_id=…   → { projects: [{ id, name, code, status, orders, tasks, minutes, pos }] }
//   POST { action: 'create', customer_id, name, code? }            → { ok, id }
//   POST { action: 'update', id, name?, code?, status? }           → { ok }
//   POST { action: 'delete', id }   only while nothing (order, task, PO) is marked for it → { ok } / 409 PROJECT_IN_USE
// Name clash for the same customer → 409 PROJECT_NAME_TAKEN. Only the branches in view.

import { resolveAuthz } from './utils/auth.mjs'
import { branchesInView, branchIn } from './utils/scope.mjs'
import { withErrorLogging } from './utils/with-error-logging.mjs'

export const handler = withErrorLogging('projects', async (event) => {
  if (event.httpMethod === 'OPTIONS') return cors(204, {})
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'POST') return cors(405, { error: 'Method not allowed' })

  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL } = process.env
  if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
  const sql = neon(DATABASE_URL)

  const authz = await resolveAuthz({ sql, event })
  if (authz.error) return cors(403, { error: authz.error })
  const TENANT_ID = authz.tenantId
  const ids = await branchesInView(sql, authz, event)

  if (event.httpMethod === 'GET') {
    const customerId = event.queryStringParameters?.customer_id
    if (!customerId) return cors(400, { error: 'customer_id is required' })
    const projects = await sql`
      SELECT p.id::text AS id, p.name, p.code, p.status,
             (SELECT count(*)::int FROM orders o WHERE o.project_id = p.id) AS orders,
             (SELECT count(*)::int FROM work_logs w WHERE w.project_id = p.id) AS tasks,
             (SELECT COALESCE(sum(w.minutes), 0)::int FROM work_logs w WHERE w.project_id = p.id) AS minutes,
             (SELECT count(*)::int FROM purchase_orders po WHERE po.project_id = p.id) AS pos
        FROM projects p
       WHERE p.tenant_id = ${TENANT_ID}::uuid AND p.customer_id = ${customerId}::uuid
         AND ${branchIn(sql, ids, 'p.branch_id')}
       ORDER BY (p.status = 'closed'), lower(p.name)`
    return cors(200, { projects })
  }

  const body = JSON.parse(event.body || '{}')
  const clean = v => (typeof v === 'string' ? v.trim() : '')
  const nameTaken = async (customerId, name, exceptId = null) => {
    const [x] = await sql`
      SELECT 1 FROM projects
       WHERE tenant_id = ${TENANT_ID}::uuid AND customer_id = ${customerId}::uuid
         AND lower(btrim(name)) = lower(${name}) AND (${exceptId}::uuid IS NULL OR id <> ${exceptId}::uuid)`
    return !!x
  }

  if (body.action === 'create') {
    const name = clean(body.name)
    if (!name) return cors(400, { error: 'name is required' })
    const [c] = await sql`
      SELECT id, branch_id FROM customers
       WHERE id = ${body.customer_id}::uuid AND tenant_id = ${TENANT_ID}::uuid AND ${branchIn(sql, ids, 'branch_id')}`
    if (!c) return cors(404, { error: 'Customer not found' })
    if (await nameTaken(c.id, name)) return cors(409, { error: 'PROJECT_NAME_TAKEN' })
    const [p] = await sql`
      INSERT INTO projects (tenant_id, branch_id, customer_id, name, code)
      VALUES (${TENANT_ID}::uuid, ${c.branch_id}, ${c.id}, ${name}, ${clean(body.code) || null})
      RETURNING id::text AS id`
    return cors(200, { ok: true, id: p.id })
  }

  // The project must be the account's, in a branch in view
  const [p] = await sql`
    SELECT id, customer_id FROM projects
     WHERE id = ${body.id}::uuid AND tenant_id = ${TENANT_ID}::uuid AND ${branchIn(sql, ids, 'branch_id')}`
  if (!p) return cors(404, { error: 'Project not found' })

  if (body.action === 'update') {
    if (body.name !== undefined) {
      const name = clean(body.name)
      if (!name) return cors(400, { error: 'name is required' })
      if (await nameTaken(p.customer_id, name, p.id)) return cors(409, { error: 'PROJECT_NAME_TAKEN' })
      await sql`UPDATE projects SET name = ${name}, updated_at = now() WHERE id = ${p.id}`
    }
    if (body.code !== undefined) {
      await sql`UPDATE projects SET code = ${clean(body.code) || null}, updated_at = now() WHERE id = ${p.id}`
    }
    if (body.status !== undefined) {
      if (body.status !== 'open' && body.status !== 'closed') return cors(400, { error: 'invalid status' })
      await sql`UPDATE projects SET status = ${body.status}, updated_at = now() WHERE id = ${p.id}`
    }
    return cors(200, { ok: true })
  }

  if (body.action === 'delete') {
    // Only an unused project; one with records is closed instead.
    const [use] = await sql`
      SELECT (SELECT count(*) FROM orders WHERE project_id = ${p.id})
           + (SELECT count(*) FROM work_logs WHERE project_id = ${p.id})
           + (SELECT count(*) FROM purchase_orders WHERE project_id = ${p.id}) AS n`
    if (Number(use.n) > 0) return cors(409, { error: 'PROJECT_IN_USE' })
    await sql`DELETE FROM projects WHERE id = ${p.id}`
    return cors(200, { ok: true })
  }

  return cors(400, { error: 'Unknown action' })
})

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-active-tenant,x-active-branches',
    },
    body: status === 204 ? '' : JSON.stringify(body),
  }
}
