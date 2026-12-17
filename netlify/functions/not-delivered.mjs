// netlify/functions/not-delivered.mjs
//
// The in-app Not delivered page (Supply chain menu): every product line not yet
// delivered, as { customer, product, qty }. Same figures as the external employee
// page's Pending orders tab (utils/pending-orders.mjs).
//
// App login only (resolveAuthz). Deliberately not getAuthContext: that prefers an
// employee_session cookie, so an admin who had opened an employee link in the same
// browser would be read as that employee.

import { resolveAuthz } from './utils/auth.mjs'
import { withErrorLogging } from './utils/with-error-logging.mjs'
import { loadPendingOrderRows } from './utils/pending-orders.mjs'
import { branchesInView } from './utils/scope.mjs'

export const handler = withErrorLogging('not_delivered', async (event) => {
  if (event.httpMethod === 'OPTIONS') return cors(204, {})
  if (event.httpMethod !== 'GET') return cors(405, { error: 'Method not allowed' })

  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL } = process.env
  if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
  const sql = neon(DATABASE_URL)

  const authz = await resolveAuthz({ sql, event })
  if (authz.error) return cors(403, { error: authz.error })

  const rows = await loadPendingOrderRows(sql, authz.tenantId, await branchesInView(sql, authz, event))
  return cors(200, { rows })
})

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-tenant-id,x-active-tenant',
    },
    body: JSON.stringify(body),
  }
}
