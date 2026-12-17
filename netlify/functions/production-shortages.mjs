// netlify/functions/production-shortages.mjs
// Shortages registered on the Production page (table from db/81).
// GET               — all shortages for the tenant, newest first
// POST              — create { kind, description?, material_id?, qty?, status? }
// PATCH ?id=        — set { status } (null | ordered | shipped | received)
// DELETE ?id=       — remove a shortage

import { resolveAuthz } from './utils/auth.mjs'
import { branchForCreate, branchesInView, branchIn } from './utils/scope.mjs'
import { withErrorLogging } from './utils/with-error-logging.mjs'

const STATUSES = ['ordered', 'shipped', 'received']

export const handler = withErrorLogging('production-shortages', async (event) => {
  if (event.httpMethod === 'OPTIONS') return cors(204, {})

  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL } = process.env
  if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
  const sql = neon(DATABASE_URL)
  const authz = await resolveAuthz({ sql, event })
  if (authz.error) return cors(403, { error: authz.error })
  const TENANT_ID = authz.tenantId

  if (event.httpMethod === 'GET')   return list(sql, TENANT_ID, await branchesInView(sql, authz, event))
  if (event.httpMethod === 'POST')  return create(sql, TENANT_ID, authz, event)
  if (event.httpMethod === 'PATCH') return setStatus(sql, TENANT_ID, event)
  if (event.httpMethod === 'DELETE') return remove(sql, TENANT_ID, event)
  return cors(405, { error: 'Method not allowed' })
})

async function list(sql, TENANT_ID, ids) { // ids: branches in view, null = all
  const rows = await sql`
    SELECT s.id, s.kind, s.description, s.material_id, p.name AS material_name,
           s.qty, s.status, s.created_at
    FROM production_shortages s
    LEFT JOIN products p ON p.id = s.material_id AND p.tenant_id = s.tenant_id
    WHERE s.tenant_id = ${TENANT_ID} AND ${branchIn(sql, ids, 's.branch_id')}
    ORDER BY s.created_at DESC
  `
  return cors(200, { shortages: rows })
}

async function create(sql, TENANT_ID, authz, event) {
  const body = parseBody(event)
  const kind = body.kind
  if (kind !== 'misc' && kind !== 'material') return cors(400, { error: 'kind must be misc or material' })

  let qty = null
  if (body.qty !== null && body.qty !== undefined && body.qty !== '') {
    qty = Number(body.qty)
    if (!Number.isFinite(qty) || qty < 0) return cors(400, { error: 'qty must be a non-negative number' })
    qty = Math.round(qty * 100) / 100
  }

  let description = null
  let materialId = null
  if (kind === 'misc') {
    description = String(body.description ?? '').trim()
    if (!description) return cors(400, { error: 'description required' })
  } else {
    materialId = body.material_id
    if (!materialId) return cors(400, { error: 'material_id required' })
    const [mat] = await sql`
      SELECT id FROM products
      WHERE id = ${materialId} AND tenant_id = ${TENANT_ID} AND category = 'material'
    `
    if (!mat) return cors(400, { error: 'Unknown material' })
  }

  const status = body.status ?? null
  if (status !== null && !STATUSES.includes(status)) return cors(400, { error: 'Invalid status' })

  // The shortage's branch: the form's, else the branch in view.
  const branch = await branchForCreate(sql, authz, event, body.branch_id)
  if (branch.error) return cors(branch.status, { error: branch.error })

  const createdBy = authz.userId || null
  const [row] = await sql`
    INSERT INTO production_shortages (tenant_id, branch_id, kind, description, material_id, qty, status, created_by)
    VALUES (${TENANT_ID}, ${branch.branchId}, ${kind}, ${description}, ${materialId}, ${qty}, ${status}, ${createdBy})
    RETURNING id
  `
  return cors(200, { ok: true, id: row.id })
}

async function setStatus(sql, TENANT_ID, event) {
  const id = event.queryStringParameters?.id
  if (!id) return cors(400, { error: 'id required' })
  const body = parseBody(event)
  const status = body.status ?? null
  if (status !== null && !STATUSES.includes(status)) return cors(400, { error: 'Invalid status' })

  const rows = await sql`
    UPDATE production_shortages
    SET status = ${status}, updated_at = now()
    WHERE id = ${id} AND tenant_id = ${TENANT_ID}
    RETURNING id
  `
  if (!rows.length) return cors(404, { error: 'Not found' })
  return cors(200, { ok: true })
}

async function remove(sql, TENANT_ID, event) {
  const id = event.queryStringParameters?.id
  if (!id) return cors(400, { error: 'id required' })
  const rows = await sql`
    DELETE FROM production_shortages WHERE id = ${id} AND tenant_id = ${TENANT_ID} RETURNING id
  `
  if (!rows.length) return cors(404, { error: 'Not found' })
  return cors(200, { ok: true })
}

function parseBody(event) {
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body || '', 'base64').toString('utf8')
    : event.body
  return JSON.parse(raw || '{}')
}

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-tenant-id',
    },
    body: status === 204 ? '' : JSON.stringify(body),
  }
}
