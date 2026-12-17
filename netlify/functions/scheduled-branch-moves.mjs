// netlify/functions/scheduled-branch-moves.mjs
// Applies moves scheduled for a future date (branch-move.mjs, db/112) once that
// date has come in the account's timezone. Hourly, so a move dated tomorrow takes
// effect shortly after midnight local time. Each move is its own transaction
// (branch_move_customer checks itself); a failed one is marked 'failed' with the
// reason and left for an admin, never retried silently.

import { withErrorLogging } from './utils/with-error-logging.mjs'
import { moveCall } from './utils/branch-move-call.mjs'

export const handler = withErrorLogging('scheduled_branch_moves', async () => {
  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL } = process.env
  if (!DATABASE_URL) return { statusCode: 500, body: 'DATABASE_URL missing' }
  const sql = neon(DATABASE_URL)

  const due = await sql`
    SELECT id, tenant_id, entity, entity_id, to_branch, mode, from_date::text AS from_date, include_stock
      FROM branch_moves
     WHERE status = 'scheduled'
       AND from_date <= (now() AT TIME ZONE tz_for(tenant_id, NULL))::date
     ORDER BY from_date, created_at`
  let done = 0, failed = 0
  for (const m of due) {
    if (m.entity !== 'customer' && m.entity !== 'employee') continue
    try {
      await sql.transaction([
        sql`SELECT ${moveCall(sql, m.entity, m.tenant_id, m.entity_id, m.to_branch, m.mode, m.from_date, m.include_stock, true)}`,
        sql`UPDATE branch_moves SET status = 'done', applied_at = now()
             WHERE id = ${m.id}::uuid AND status = 'scheduled'`,
      ])
      done++
    } catch (e) {
      failed++
      await sql`UPDATE branch_moves SET status = 'failed', error = ${String(e?.message || e)}
                 WHERE id = ${m.id}::uuid AND status = 'scheduled'`
      console.error('scheduled move failed:', m.id, e?.message || e)
    }
  }
  console.log(`branch moves: ${due.length} due, ${done} done, ${failed} failed`)
  return { statusCode: 200, body: `branch moves: ${done} done, ${failed} failed` }
})
