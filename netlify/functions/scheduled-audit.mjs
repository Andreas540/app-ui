// netlify/functions/scheduled-audit.mjs
// Nightly consistency audit (branch model step 4, .claude/docs/branch-model.md).
// Runs every check in the database function audit_checks() (db/107): the
// cross-account checks and the branch checks. Read only.
//
// Silent when everything is clean. When a check finds rows, or a check itself
// fails (bad_rows -1, e.g. a renamed column), it emails the SuperAdmins
// (SUPER_ADMIN_EMAILS) through Resend, the same sender the app uses for messages.
// Run by hand any time: SELECT * FROM audit_checks() WHERE bad_rows <> 0;

import { withErrorLogging } from './utils/with-error-logging.mjs'

export const handler = withErrorLogging('scheduled_audit', async () => {
  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL, RESEND_API_KEY, SUPER_ADMIN_EMAILS } = process.env
  if (!DATABASE_URL) return { statusCode: 500, body: 'DATABASE_URL missing' }
  const sql = neon(DATABASE_URL)

  const rows = await sql`SELECT area, check_name, bad_rows, error FROM audit_checks()`
  const problems = rows.filter(r => Number(r.bad_rows) !== 0)
  console.log(`audit: ${rows.length} checks, ${problems.length} with problems`)
  if (problems.length === 0) return { statusCode: 200, body: `audit clean (${rows.length} checks)` }

  for (const p of problems) console.warn('audit problem:', p.area, p.check_name, p.bad_rows, p.error ?? '')

  const to = String(SUPER_ADMIN_EMAILS || '').split(',').map(e => e.trim()).filter(Boolean)
  if (!RESEND_API_KEY || to.length === 0) {
    console.warn('audit: problems found but RESEND_API_KEY or SUPER_ADMIN_EMAILS not set; email skipped')
    return { statusCode: 200, body: `audit: ${problems.length} problems (not emailed)` }
  }

  const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
  const line = p => Number(p.bad_rows) < 0
    ? `<li><b>${esc(p.check_name)}</b> (${esc(p.area)}): the check itself failed: ${esc(p.error)}</li>`
    : `<li><b>${esc(p.check_name)}</b> (${esc(p.area)}): ${Number(p.bad_rows)} row(s)</li>`
  const html = `<p>The nightly audit found ${problems.length} problem(s) out of ${rows.length} checks.</p>
<ul>${problems.map(line).join('')}</ul>
<p>Details in the Neon console: <code>SELECT * FROM audit_checks() WHERE bad_rows &lt;&gt; 0;</code></p>`

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: 'Nightly audit <messages@biznizoptimizer.com>',
      to,
      subject: `Nightly audit: ${problems.length} problem(s)`,
      html,
    }),
  })
  if (!res.ok) console.error('audit: email failed', res.status, await res.text().catch(() => ''))
  return { statusCode: 200, body: `audit: ${problems.length} problems, emailed` }
})
