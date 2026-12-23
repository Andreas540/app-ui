// netlify/functions/account-merge.mjs
// Merge one account into another as a branch of it (branch model; db/117). The
// only way a merge runs: a SuperAdmin on the Merge accounts screen picks the two
// accounts, reads the comparison, decides what it asks, and confirms by typing the
// merged-in account's name. Nothing is scheduled; nothing runs by itself.
//
// GET  ?action=accounts                      every account, and whether it was merged
// GET  ?action=preview&from=…&into=…         the comparison (account_merge_preview)
// GET  ?action=history                       merges done
// POST { action: 'merge', from, into, options, confirm_name }
//
// The merge is one database statement (account_merge, db/117): one transaction that
// proves every existing record of the receiving account unchanged, every merged-in
// record arrived with only its account changed, and the account and branch checks no
// worse; otherwise nothing is kept. SuperAdmin only.

import jwt from 'jsonwebtoken'
import { withErrorLogging } from './utils/with-error-logging.mjs'
import { logActivity } from './utils/activity-logger.mjs'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PREFIX_RE = /^[A-Z0-9]{1,3}$/

export const handler = withErrorLogging('account_merge', async (event) => {
  if (event.httpMethod === 'OPTIONS') return cors(204, {})
  const { neon } = await import('@neondatabase/serverless')
  const { DATABASE_URL } = process.env
  if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
  const sql = neon(DATABASE_URL)

  const userId = userIdFromToken(event)
  if (!userId) return cors(403, { error: 'Authentication required' })
  if (!(await isSuperAdmin(sql, userId))) return cors(403, { error: 'SuperAdmin access required' })

  if (event.httpMethod === 'GET') {
    const q = event.queryStringParameters || {}
    if (q.action === 'accounts') {
      const accounts = await sql`
        SELECT t.id, t.name, t.business_type, t.merged_into, m.name AS merged_into_name,
               (SELECT count(*)::int FROM branches b WHERE b.tenant_id = t.id) AS branches
          FROM tenants t LEFT JOIN tenants m ON m.id = t.merged_into
         ORDER BY lower(t.name)`
      return cors(200, { accounts })
    }
    if (q.action === 'preview') {
      if (!UUID_RE.test(q.from || '') || !UUID_RE.test(q.into || '')) return cors(400, { error: 'from and into required' })
      if (q.from === q.into) return cors(400, { error: 'Choose two different accounts' })
      try {
        const [r] = await sql`SELECT account_merge_preview(${q.from}::uuid, ${q.into}::uuid) AS p`
        return cors(200, { preview: { ...r.p,
          integrations: await integrations(sql, q.from, q.into),
          settings_diff: await settingsDiff(sql, q.from, q.into),
          carried: await carriedToBranch(sql, q.from, q.into),
          receiving_pinned: await receivingPinned(sql, q.from, q.into) } })
      } catch (e) {
        return cors(400, { error: String(e?.message || e) })
      }
    }
    if (q.action === 'history') {
      const merges = await sql`
        SELECT am.id, f.name AS from_name, i.name AS into_name, am.merged_at, am.merged_by_name, am.report
          FROM account_merges am
          JOIN tenants f ON f.id = am.from_tenant
          JOIN tenants i ON i.id = am.into_tenant
         ORDER BY am.merged_at DESC`
      return cors(200, { merges })
    }
    return cors(400, { error: 'Unknown action' })
  }

  if (event.httpMethod !== 'POST') return cors(405, { error: 'Method not allowed' })
  let body
  try { body = JSON.parse(event.body || '{}') } catch { return cors(400, { error: 'Invalid JSON' }) }
  if (body.action !== 'merge') return cors(400, { error: 'Unknown action' })
  const { from, into } = body
  if (!UUID_RE.test(from || '') || !UUID_RE.test(into || '') || from === into) return cors(400, { error: 'from and into required' })

  // The typed name must be the merged-in account's, exactly: the last deliberate step.
  const [acct] = await sql`SELECT name FROM tenants WHERE id = ${from}::uuid`
  if (!acct) return cors(404, { error: 'Account not found' })
  if (String(body.confirm_name ?? '') !== acct.name) return cors(400, { error: 'CONFIRM_NAME_MISMATCH' })

  // Only the options the screen offers, cleaned.
  const o = body.options || {}
  const cleanMap = (m, re) => {
    const out = {}
    for (const [k, v] of Object.entries(m || {})) {
      if (!UUID_RE.test(k)) continue
      const val = String(v ?? '').trim()
      if (re && val !== '' && !re.test(val.toUpperCase())) throw new Error('PREFIX_INVALID')
      out[k] = re ? val.toUpperCase() : val.slice(0, 100)
    }
    return out
  }
  let options
  try {
    options = {
      into_prefixes: cleanMap(o.into_prefixes, PREFIX_RE),
      from_prefixes: cleanMap(o.from_prefixes, PREFIX_RE),
      from_names: cleanMap(o.from_names, null),
      products: o.products === 'leave' ? 'leave' : 'move',
      code_suffix: cleanSuffix(o.code_suffix),
    }
  } catch (e) {
    return cors(400, { error: String(e.message) })
  }

  const [who] = await sql`SELECT name FROM users WHERE id = ${userId}::uuid`
  try {
    const [r] = await sql`
      SELECT account_merge(${from}::uuid, ${into}::uuid, ${JSON.stringify(options)}::jsonb,
                           ${userId}::uuid, ${who?.name ?? 'SuperAdmin'}) AS report`
    await logActivity({ sql, event, action: 'account_merge', success: true, userId, tenantId: into })
    return cors(200, { ok: true, report: r.report })
  } catch (e) {
    const msg = String(e?.message || e)
    await logActivity({ sql, event, action: 'account_merge', success: false, error: msg, userId, tenantId: into })
    return cors(409, { error: msg })
  }
})

// The suffix for clashing employee codes and PO numbers: 1-5 letters or digits, or none (the default applies).
function cleanSuffix(v) {
  const val = String(v ?? '').trim().toUpperCase()
  if (val !== '' && !/^[A-Z0-9]{1,5}$/.test(val)) throw new Error('SUFFIX_INVALID')
  return val
}

function userIdFromToken(event) {
  try {
    const h = event.headers?.authorization || event.headers?.Authorization
    if (!h) return null
    const token = h.replace(/^Bearer\s+/i, '')
    const { JWT_SECRET } = process.env
    if (!token || !JWT_SECRET) return null
    return jwt.verify(token, JWT_SECRET).userId || null
  } catch {
    return null
  }
}

async function isSuperAdmin(sql, userId) {
  const list = String(process.env.SUPER_ADMIN_EMAILS || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
  if (!list.length) return false
  const [u] = await sql`SELECT email FROM users WHERE id = ${userId}::uuid`
  return !!u && list.includes(String(u.email).toLowerCase())
}

// What each merged-in branch keeps as its own settings, by the same rules as
// account_merge step c) (db/117): a value the branch already has is kept; else the
// old account's value where it differs from the receiving account's (and is a pair
// branches allow). Keep in step with db/117 if those rules change.
async function carriedToBranch(sql, from, into) {
  const [t] = await sql`
    SELECT row_to_json(f) AS f, row_to_json(i) AS i FROM tenants f, tenants i
     WHERE f.id = ${from}::uuid AND i.id = ${into}::uuid`
  if (!t) return {}
  const { f, i } = t
  const branches = await sql`SELECT * FROM branches WHERE tenant_id = ${from}::uuid ORDER BY created_at`
  const differ = (a, b) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)
  const fTheme = f.ui_config?.theme, iTheme = i.ui_config?.theme
  const SORTS = ['name', 'owed'], APPROVAL = ['name', 'code', 'salary', 'role', 'recent']
  const breaks = (flex, fixed) => `breaks: flexible ${flex ? 'on' : 'off'}, fixed ${fixed?.length ? fixed.join(', ') + ' min' : 'none'}`
  const sort = (label, s, desc) => `${label}: ${s}${desc ? ' (descending)' : ''}`
  const out = {}
  for (const b of branches) {
    const kept = []
    if (b.theme_skin) kept.push(`theme: ${b.theme_skin} (${b.theme_mode})`)
    else if (differ(fTheme, iTheme) && fTheme?.overrideSkin && ['dark', 'light'].includes(fTheme?.overrideMode)) kept.push(`theme: ${fTheme.overrideSkin} (${fTheme.overrideMode})`)
    const tz = b.default_timezone || (differ(f.default_timezone, i.default_timezone) ? f.default_timezone : null)
    if (tz) kept.push(`time zone: ${tz}`)
    if (b.break_flexible_enabled != null || b.break_fixed_minutes != null) kept.push(breaks(b.break_flexible_enabled, b.break_fixed_minutes))
    else if (differ([f.break_flexible_enabled, f.break_fixed_minutes], [i.break_flexible_enabled, i.break_fixed_minutes])
             && f.break_flexible_enabled != null && f.break_fixed_minutes != null) kept.push(breaks(f.break_flexible_enabled, f.break_fixed_minutes))
    if (b.default_customer_sort) kept.push(sort('customer sort', b.default_customer_sort, false))
    else if (differ([f.default_customer_sort, f.customer_sort_use_custom], [i.default_customer_sort, i.customer_sort_use_custom])
             && SORTS.includes(f.default_customer_sort) && f.customer_sort_use_custom != null)
      kept.push(sort('customer sort', f.default_customer_sort + (f.customer_sort_use_custom ? ', custom order first' : ''), false))
    if (b.default_partner_sort) kept.push(sort('partner sort', b.default_partner_sort, false))
    else if (differ([f.default_partner_sort, f.partner_sort_use_custom], [i.default_partner_sort, i.partner_sort_use_custom])
             && SORTS.includes(f.default_partner_sort) && f.partner_sort_use_custom != null)
      kept.push(sort('partner sort', f.default_partner_sort + (f.partner_sort_use_custom ? ', custom order first' : ''), false))
    if (b.time_approval_sort) kept.push(sort('time approval sort', b.time_approval_sort, b.time_approval_sort_desc))
    else if (differ([f.time_approval_sort, f.time_approval_sort_desc], [i.time_approval_sort, i.time_approval_sort_desc])
             && APPROVAL.includes(f.time_approval_sort) && f.time_approval_sort_desc != null)
      kept.push(sort('time approval sort', f.time_approval_sort, f.time_approval_sort_desc))
    out[b.id] = kept
  }
  return out
}

// Every account setting (ui_config, invoice_config) whose stored value differs,
// one row per setting with both values, so the screen can show them side by side.
// Theme is left out: it is carried to the merged branch (db/117).
async function settingsDiff(sql, from, into) {
  const [row] = await sql`
    SELECT f.ui_config AS fu, i.ui_config AS iu, f.invoice_config AS fi, i.invoice_config AS ii
      FROM tenants f, tenants i WHERE f.id = ${from}::uuid AND i.id = ${into}::uuid`
  if (!row) return []
  const obj = v => { if (typeof v === 'string') { try { return JSON.parse(v) } catch { return v } } return v }
  const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v)
  const out = []
  const walk = (a, b, path) => {
    if (plain(a) && plain(b) || (plain(a) && b == null) || (a == null && plain(b))) {
      for (const k of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
        if (!path && k === 'theme') continue
        walk(a?.[k], b?.[k], path ? `${path}.${k}` : k)
      }
    } else if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) {
      out.push({ path, from: a ?? null, into: b ?? null })
    }
  }
  walk(obj(row.fu) || {}, obj(row.iu) || {}, '')
  walk(obj(row.fi) || {}, obj(row.ii) || {}, 'invoice')
  return out
}

// Payment providers (Stripe, AMP) and booking connections (SimplyBook) set up in
// each account. They are account-level and stay where they are: after a merge the
// receiving account's setup serves every branch (Andreas, 2026-12-22). The tables
// are created on first use, so a missing one reads as none.
const PROVIDER_NAMES = { stripe: 'Stripe', amp: 'AMP', simplybook: 'SimplyBook' }
async function integrations(sql, from, into) {
  const [pay, book] = await Promise.all([
    sql`SELECT tenant_id::text AS t, provider FROM tenant_payment_providers
         WHERE tenant_id IN (${from}::uuid, ${into}::uuid) AND enabled`.catch(() => []),
    sql`SELECT tenant_id::text AS t, provider FROM provider_connections
         WHERE tenant_id IN (${from}::uuid, ${into}::uuid) AND connection_status = 'connected'`.catch(() => []),
  ])
  const names = id => [...new Set([...pay, ...book].filter(r => r.t === id).map(r => PROVIDER_NAMES[r.provider] || r.provider))]
  return { from: names(from), into: names(into) }
}

// Regular users only in the receiving account with no branch chosen (= every
// branch). The merge makes them members of the receiving branches, so the merged
// ones stay hidden from them (db/117 step e, receiving_only_pinned). Keep in step.
async function receivingPinned(sql, from, into) {
  const rows = await sql`
    SELECT u.name FROM tenant_memberships rm JOIN users u ON u.id = rm.user_id
     WHERE rm.tenant_id = ${into}::uuid AND rm.role NOT IN ('tenant_admin', 'super_admin')
       AND NOT EXISTS (SELECT 1 FROM tenant_memberships om WHERE om.tenant_id = ${from}::uuid AND om.user_id = rm.user_id)
       AND NOT EXISTS (SELECT 1 FROM user_branches rb WHERE rb.tenant_id = ${into}::uuid AND rb.user_id = rm.user_id)
     ORDER BY u.name`
  return rows.map(r => r.name)
}

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-active-tenant',
    },
    body: status === 204 ? '' : JSON.stringify(body),
  }
}
