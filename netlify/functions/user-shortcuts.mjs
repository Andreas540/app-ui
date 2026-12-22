// netlify/functions/user-shortcuts.mjs
//
// The calling user's quick-access shortcuts in the current account (db/119), so
// they follow the person to every device.
//
//   GET                  { shortcuts: [...] }, or { shortcuts: null } when never saved
//   PUT { shortcuts }    replaces the list (feature ids, at most 4, in order)
//
// Stored per acting user: an impersonating SuperAdmin reads and edits the
// impersonated user's list, as everywhere else.

import { resolveAuthz } from './utils/auth.mjs'
import { withErrorLogging } from './utils/with-error-logging.mjs'

const ID_RE = /^[a-z][a-z-]{0,39}$/
const MAX = 4

export const handler = withErrorLogging('user_shortcuts', async (event) => {
  if (event.httpMethod === 'OPTIONS') return cors(204, {})
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'PUT') return cors(405, { error: 'Method not allowed' })

  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL } = process.env
  if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
  const sql = neon(DATABASE_URL)

  const authz = await resolveAuthz({ sql, event })
  if (authz.error) return cors(403, { error: authz.error })
  const tenantId = authz.tenantId
  const userId = authz.actingUserId ?? authz.userId
  if (!tenantId || !userId) return cors(400, { error: 'No tenant selected' })

  if (event.httpMethod === 'GET') {
    const [row] = await sql`
      SELECT shortcuts FROM user_shortcuts WHERE user_id = ${userId}::uuid AND tenant_id = ${tenantId}::uuid`
    return cors(200, { shortcuts: row ? row.shortcuts : null })
  }

  let body
  try { body = JSON.parse(event.body || '{}') } catch { return cors(400, { error: 'Invalid JSON' }) }
  const list = body.shortcuts
  if (!Array.isArray(list) || list.length > MAX || !list.every(id => typeof id === 'string' && ID_RE.test(id))) {
    return cors(400, { error: 'shortcuts must be a list of at most 4 page ids' })
  }
  const clean = [...new Set(list)]
  await sql`
    INSERT INTO user_shortcuts (user_id, tenant_id, shortcuts, updated_at)
    VALUES (${userId}::uuid, ${tenantId}::uuid, ${JSON.stringify(clean)}::jsonb, now())
    ON CONFLICT (user_id, tenant_id) DO UPDATE SET shortcuts = EXCLUDED.shortcuts, updated_at = now()`
  return cors(200, { ok: true, shortcuts: clean })
})

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,PUT,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-tenant-id,x-active-tenant,x-active-user',
    },
    body: status === 204 ? '' : JSON.stringify(body),
  }
}
