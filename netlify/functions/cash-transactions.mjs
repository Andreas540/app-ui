// netlify/functions/cash-transactions.mjs
// GET  ?user_id=UUID&from=YYYY-MM-DD&to=YYYY-MM-DD
//        → { users, transactions, ingoing_balance, remittances_before, history }
// POST { user_id, transaction_date, transaction_type, amount, comment }  → { ok, id }
// PUT  { id, transaction_date, transaction_type, amount, comment }       → { ok }
// DELETE { id }  → { ok }
//
// Every POST, PUT and DELETE writes a cash_transaction_log row (db/82) in the same
// statement as the change, recording who, when, and the entry before and after.
//
// Rights, held here as well as on the pages:
// - change: admins (tenant_admin, super_admin) anyone's entries, others their own;
// - read: admins and Cash Overview users everyone's, others their own.

import { resolveAuthz } from './utils/auth.mjs'
import { branchForCreate, branchesInView, branchIn } from './utils/scope.mjs'
import { withErrorLogging } from './utils/with-error-logging.mjs'

const TYPES = ['cash_pickup', 'salary', 'expense', 'remittance']

export const handler = withErrorLogging('cash-transactions', async (event) => {
  if (event.httpMethod === 'OPTIONS') return cors(204, {})
  if (event.httpMethod === 'GET')    return getTransactions(event)
  if (event.httpMethod === 'POST')   return createTransaction(event)
  if (event.httpMethod === 'PUT')    return updateTransaction(event)
  if (event.httpMethod === 'DELETE') return deleteTransaction(event)
  return cors(405, { error: 'Method not allowed' })
})

/**
 * The rights to apply: a SuperAdmin impersonating a tenant user gets exactly that
 * user's role and features, so impersonation shows and allows what the user can.
 * With no user selected ("admin view") the SuperAdmin keeps full rights. The log
 * still uses authz (who() records "SuperAdmin (as Anna)").
 */
async function rightsOf(sql, authz) {
  if (authz.mode !== 'super_admin_impersonating' || !authz.actingUserId || authz.actingUserId === authz.userId) {
    return authz
  }
  const m = await sql`
    SELECT role, features FROM tenant_memberships
    WHERE user_id = ${authz.actingUserId}::uuid AND tenant_id = ${authz.tenantId}::uuid
    LIMIT 1
  `
  if (!m.length) return authz
  return { ...authz, role: m[0].role, userFeatures: m[0].features ?? null }
}

function isAdmin(authz) {
  return authz.role === 'tenant_admin' || authz.role === 'super_admin'
}

/**
 * Whether this user may read other users' entries: admins, and anyone with Cash
 * Overview, which shows every user by design. Features as the login computes them:
 * the user's own list narrowed to the tenant's, or the tenant's when the user has
 * no list of their own.
 */
function canReadAll(authz) {
  if (isAdmin(authz)) return true
  const tenant = Array.isArray(authz.tenantFeatures) ? authz.tenantFeatures : []
  const effective = Array.isArray(authz.userFeatures)
    ? authz.userFeatures.filter(f => tenant.includes(f))
    : tenant
  return effective.includes('cash-overview')
}

/** Who the change is recorded as: the selected user when a SuperAdmin acts as one. */
function actorId(authz) {
  return authz.actingUserId || authz.userId || null
}

/** The fields of a body that describe an entry, checked. Returns { error } or { entry }. */
function readEntry(body) {
  const { transaction_date, transaction_type, amount, comment } = body
  if (!transaction_date || !transaction_type || amount === undefined || amount === null) {
    return { error: 'Missing required fields' }
  }
  if (!TYPES.includes(transaction_type)) return { error: 'Invalid transaction_type' }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(transaction_date)) return { error: 'Invalid transaction_date' }
  const n = Number(amount)
  if (!Number.isFinite(n) || n === 0) return { error: 'Invalid amount' }
  return { entry: { transaction_date, transaction_type, amount: n, comment: comment ? String(comment) : null } }
}

async function getTransactions(event) {
  try {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
    const sql = neon(DATABASE_URL)

    const authz = await resolveAuthz({ sql, event })
    if (authz.error) return cors(403, { error: authz.error })
    const rights = await rightsOf(sql, authz)
    const TENANT_ID = authz.tenantId

    // Ensure table exists (idempotent)
    await sql`
      CREATE TABLE IF NOT EXISTS cash_transactions (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        user_id          UUID NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
        transaction_date DATE NOT NULL,
        transaction_type TEXT NOT NULL,
        amount           NUMERIC(12,2) NOT NULL,
        comment          TEXT,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `.catch(() => {})

    const { user_id, from, to } = event.queryStringParameters || {}
    if (!from || !to) return cors(400, { error: 'from and to are required' })
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      return cors(400, { error: 'Invalid date format' })
    }

    // Someone limited to their own entries asks for themselves, or is refused.
    const readAll = canReadAll(rights)
    const self = actorId(authz)

    // user_id='all' or absent → aggregate all users for this tenant
    const targetUserId = (user_id && user_id !== 'all') ? user_id : null
    if (!readAll && targetUserId !== self) {
      return cors(403, { error: 'You can only view your own transactions' })
    }

    // Rights of the person behind the page (the impersonated user too), from Tenant
    // Admin → Cash: edit & delete their own entries (db/84), and look back at
    // earlier weeks (db/90).
    const rightsRow = self ? await sql`
      SELECT can_edit_cash, can_view_earlier_cash FROM tenant_memberships
      WHERE user_id = ${self}::uuid AND tenant_id = ${TENANT_ID}::uuid LIMIT 1
    ` : []
    const can_edit_own = rightsRow[0]?.can_edit_cash !== false
    const can_view_earlier = readAll || rightsRow[0]?.can_view_earlier_cash === true

    // Without "Earlier weeks" only this week and last week are readable. Last
    // week's Monday is at most 13 days back; 15 leaves room for any timezone.
    if (!can_view_earlier) {
      const limit = new Date(Date.now() - 15 * 86400000).toISOString().slice(0, 10)
      if (from < limit) return cors(403, { error: 'Earlier weeks are not enabled for you' })
    }

    // Users eligible to report cash transactions for this tenant. Only themselves
    // for someone limited to their own entries: the page reads this list to decide
    // whether they may register, so it still finds them in it.
    const users = await sql`
      SELECT u.id, u.name
      FROM users u
      JOIN tenant_memberships tm ON tm.user_id = u.id
      WHERE tm.tenant_id = ${TENANT_ID}::uuid
        AND tm.can_report_cash = true
        AND (${readAll} OR u.id = ${self}::uuid)
      ORDER BY u.name
    `

    if (targetUserId) {
      const userCheck = await sql`
        SELECT 1 FROM tenant_memberships
        WHERE user_id = ${targetUserId}::uuid AND tenant_id = ${TENANT_ID}::uuid
        LIMIT 1
      `
      if (!userCheck.length) {
        // An admin asking for someone outside the tenant — typically a SuperAdmin,
        // whose own id the page starts on while impersonating. Answer with the
        // user list and nothing else, so the page can switch to the first user in
        // it instead of showing empty dropdowns.
        if (readAll) {
          return cors(200, { users, transactions: [], ingoing_balance: 0, remittances_before: 0, history: [], can_view_earlier })
        }
        return cors(403, { error: 'User not in tenant' })
      }
    }

    // Entries, balances and change history of the branches in view. Who may report
    // cash (the user list) stays account-wide.
    const ids = await branchesInView(sql, authz, event)

    const transactions = targetUserId
      ? await sql`
          SELECT ct.id, ct.user_id::text AS user_id, ct.transaction_date::text, ct.transaction_type, ct.amount::float8, ct.comment,
                 NULL::text AS user_name, ct.branch_id,
                 cr.by AS created_by, cr.as_name AS created_as, cr.at AS created_logged_at,
                 up.by AS updated_by, up.as_name AS updated_as, up.at AS updated_at
          FROM cash_transactions ct
          ${trail(sql)}
          WHERE ct.tenant_id        = ${TENANT_ID}::uuid AND ${branchIn(sql, ids, 'ct.branch_id')}
            AND ct.user_id          = ${targetUserId}::uuid
            AND ct.transaction_date >= ${from}::date
            AND ct.transaction_date <= ${to}::date
          ORDER BY ct.transaction_date DESC, ct.created_at DESC
        `
      : await sql`
          SELECT ct.id, ct.user_id::text AS user_id, ct.transaction_date::text, ct.transaction_type, ct.amount::float8, ct.comment, u.name AS user_name, ct.branch_id,
                 cr.by AS created_by, cr.as_name AS created_as, cr.at AS created_logged_at,
                 up.by AS updated_by, up.as_name AS updated_as, up.at AS updated_at
          FROM cash_transactions ct
          JOIN users u ON u.id = ct.user_id
          ${trail(sql)}
          WHERE ct.tenant_id        = ${TENANT_ID}::uuid AND ${branchIn(sql, ids, 'ct.branch_id')}
            AND ct.transaction_date >= ${from}::date
            AND ct.transaction_date <= ${to}::date
          ORDER BY ct.transaction_date DESC, ct.created_at DESC
        `

    // Ingoing balance excludes remittances (they are tracked separately)
    const balRows = targetUserId
      ? await sql`
          SELECT COALESCE(SUM(amount), 0)::float8 AS ingoing_balance
          FROM cash_transactions
          WHERE tenant_id = ${TENANT_ID}::uuid AND user_id = ${targetUserId}::uuid AND ${branchIn(sql, ids, 'branch_id')}
            AND transaction_date < ${from}::date
            AND transaction_type != 'remittance'
        `
      : await sql`
          SELECT COALESCE(SUM(amount), 0)::float8 AS ingoing_balance
          FROM cash_transactions
          WHERE tenant_id = ${TENANT_ID}::uuid AND ${branchIn(sql, ids, 'branch_id')} AND transaction_date < ${from}::date
            AND transaction_type != 'remittance'
        `

    // All remittances before the period (for ingoing surplus calculation)
    const remitRows = targetUserId
      ? await sql`
          SELECT COALESCE(SUM(amount), 0)::float8 AS remittances_before
          FROM cash_transactions
          WHERE tenant_id = ${TENANT_ID}::uuid AND user_id = ${targetUserId}::uuid AND ${branchIn(sql, ids, 'branch_id')}
            AND transaction_date < ${from}::date
            AND transaction_type = 'remittance'
        `
      : await sql`
          SELECT COALESCE(SUM(amount), 0)::float8 AS remittances_before
          FROM cash_transactions
          WHERE tenant_id = ${TENANT_ID}::uuid AND ${branchIn(sql, ids, 'branch_id')} AND transaction_date < ${from}::date
            AND transaction_type = 'remittance'
        `

    // Changes to entries dated in the period, newest first: additions, edits and
    // deletions, including entries that no longer exist. An edit that moved an
    // entry into or out of the period matches on either side.
    // Only for those who may edit: admins, and users ticked under Tenant Admin → Cash
    // "Edit & delete". Others get none, so the log is not readable by asking directly.
    const history = !(isAdmin(rights) || can_edit_own) ? [] : await sql`
      SELECT l.id, l.transaction_id, l.action, l.changed_at,
             COALESCE(l.changed_by_name, u.name) AS changed_by,
             COALESCE(ua.name, l.acting_as_name) AS acting_as,
             l.before, l.after
      FROM cash_transaction_log l
      LEFT JOIN users u  ON u.id  = l.changed_by_user_id
      LEFT JOIN users ua ON ua.id = l.acting_as_user_id
      WHERE l.tenant_id = ${TENANT_ID}::uuid AND ${branchIn(sql, ids, 'l.branch_id')}
        AND (
          (l.after  ->> 'transaction_date') BETWEEN ${from} AND ${to}
          OR (l.before ->> 'transaction_date') BETWEEN ${from} AND ${to}
        )
        AND (
          ${targetUserId}::text IS NULL
          OR l.after  ->> 'user_id' = ${targetUserId}::text
          OR l.before ->> 'user_id' = ${targetUserId}::text
        )
      ORDER BY l.changed_at DESC
      LIMIT 300
    `


    // The "Added by / Edited by" line comes from the same log: same rule as history.
    const seesLog = isAdmin(rights) || can_edit_own
    const txOut = seesLog ? transactions : transactions.map(tx => ({
      ...tx, created_by: null, created_as: null, created_logged_at: null,
      updated_by: null, updated_as: null, updated_at: null,
    }))

    return cors(200, {
      users,
      can_edit_own,
      can_view_earlier,
      transactions: txOut,
      ingoing_balance:    balRows[0].ingoing_balance,
      remittances_before: remitRows[0].remittances_before,
      history,
    })
  } catch (e) {
    console.error('cash-transactions GET error:', e)
    return cors(500, { error: String(e?.message || e) })
  }
}

async function createTransaction(event) {
  try {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
    const sql = neon(DATABASE_URL)

    const authz = await resolveAuthz({ sql, event })
    if (authz.error) return cors(403, { error: authz.error })
    const rights = await rightsOf(sql, authz)
    const TENANT_ID = authz.tenantId

    const body = JSON.parse(event.body || '{}')
    const { user_id } = body
    if (!user_id) return cors(400, { error: 'Missing required fields' })
    const { error, entry } = readEntry(body)
    if (error) return cors(400, { error })

    const actor = actorId(authz)
    if (!isAdmin(rights) && user_id !== actor) {
      return cors(403, { error: 'You can only register your own transactions' })
    }

    const userCheck = await sql`
      SELECT 1 FROM tenant_memberships
      WHERE user_id = ${user_id}::uuid AND tenant_id = ${TENANT_ID}::uuid
        AND can_report_cash = true
      LIMIT 1
    `
    if (!userCheck.length) return cors(403, { error: 'User not authorised to report cash' })

    // The entry's branch: the form's, else the branch in view.
    const branch = await branchForCreate(sql, authz, event, body.branch_id)
    if (branch.error) return cors(branch.status, { error: branch.error })

    // One statement, so the entry and its log row are stored together or not at all.
    const row = await sql`
      WITH ins AS (
        INSERT INTO cash_transactions (tenant_id, branch_id, user_id, transaction_date, transaction_type, amount, comment)
        VALUES (
          ${TENANT_ID}::uuid,
          ${branch.branchId}::uuid,
          ${user_id}::uuid,
          ${entry.transaction_date}::date,
          ${entry.transaction_type},
          ${entry.amount},
          ${entry.comment}
        )
        RETURNING *
      )
      INSERT INTO cash_transaction_log (tenant_id, branch_id, transaction_id, action, changed_by_user_id, changed_by_name, acting_as_user_id, acting_as_name, before, after)
      SELECT ins.tenant_id, ins.branch_id, ins.id, 'create', ${who(sql, authz)},
             NULL, ${snapshot(sql, 'ins')}
      FROM ins
      RETURNING transaction_id AS id
    `

    return cors(201, { ok: true, id: row[0].id })
  } catch (e) {
    console.error('cash-transactions POST error:', e)
    return cors(500, { error: String(e?.message || e) })
  }
}

async function deleteTransaction(event) {
  try {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
    const sql = neon(DATABASE_URL)

    const authz = await resolveAuthz({ sql, event })
    if (authz.error) return cors(403, { error: authz.error })
    const rights = await rightsOf(sql, authz)
    const TENANT_ID = authz.tenantId

    const body = JSON.parse(event.body || '{}')
    const { id } = body
    if (!id) return cors(400, { error: 'id required' })

    const actor = actorId(authz)
    const denied = await checkRights(sql, rights, TENANT_ID, id, actor)
    if (denied) return denied

    await sql`
      WITH del AS (
        DELETE FROM cash_transactions
        WHERE id = ${id}::uuid AND tenant_id = ${TENANT_ID}::uuid
        RETURNING *
      )
      INSERT INTO cash_transaction_log (tenant_id, branch_id, transaction_id, action, changed_by_user_id, changed_by_name, acting_as_user_id, acting_as_name, before, after)
      SELECT del.tenant_id, del.branch_id, del.id, 'delete', ${who(sql, authz)},
             ${snapshot(sql, 'del')}, NULL
      FROM del
    `

    return cors(200, { ok: true })
  } catch (e) {
    console.error('cash-transactions DELETE error:', e)
    return cors(500, { error: String(e?.message || e) })
  }
}

async function updateTransaction(event) {
  try {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })
    const sql = neon(DATABASE_URL)

    const authz = await resolveAuthz({ sql, event })
    if (authz.error) return cors(403, { error: authz.error })
    const rights = await rightsOf(sql, authz)
    const TENANT_ID = authz.tenantId

    const body = JSON.parse(event.body || '{}')
    const { id } = body
    if (!id) return cors(400, { error: 'id required' })
    const { error, entry } = readEntry(body)
    if (error) return cors(400, { error })

    const actor = actorId(authz)
    const denied = await checkRights(sql, rights, TENANT_ID, id, actor)
    if (denied) return denied

    // old is read from the statement's starting snapshot, so it holds the entry as
    // it was before upd changes it. A save that changes nothing writes no log row.
    await sql`
      WITH old AS (
        SELECT * FROM cash_transactions
        WHERE id = ${id}::uuid AND tenant_id = ${TENANT_ID}::uuid
      ),
      upd AS (
        UPDATE cash_transactions SET
          transaction_date = ${entry.transaction_date}::date,
          transaction_type = ${entry.transaction_type},
          amount           = ${entry.amount},
          comment          = ${entry.comment}
        WHERE id = ${id}::uuid AND tenant_id = ${TENANT_ID}::uuid
        RETURNING *
      )
      INSERT INTO cash_transaction_log (tenant_id, branch_id, transaction_id, action, changed_by_user_id, changed_by_name, acting_as_user_id, acting_as_name, before, after)
      SELECT upd.tenant_id, upd.branch_id, upd.id, 'update', ${who(sql, authz)},
             ${snapshot(sql, 'old')}, ${snapshot(sql, 'upd')}
      FROM upd JOIN old ON old.id = upd.id
      WHERE (old.transaction_date, old.transaction_type, old.amount, old.comment)
            IS DISTINCT FROM (upd.transaction_date, upd.transaction_type, upd.amount, upd.comment)
    `

    return cors(200, { ok: true })
  } catch (e) {
    console.error('cash-transactions PUT error:', e)
    return cors(500, { error: String(e?.message || e) })
  }
}

/**
 * 404 when the entry is not in this tenant, 403 when a non-admin tries to change
 * someone else's or is not allowed to edit (tenant_memberships.can_edit_cash).
 * null when the change may go ahead.
 */
async function checkRights(sql, authz, tenantId, id, actor) {
  const rows = await sql`
    SELECT user_id::text AS user_id FROM cash_transactions
    WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid
    LIMIT 1
  `
  if (!rows.length) return cors(404, { error: 'Transaction not found' })
  if (isAdmin(authz)) return null
  if (rows[0].user_id !== actor) {
    return cors(403, { error: 'You can only change your own transactions' })
  }
  // Tenant Admin → Cash: users not ticked under "can edit" may only add entries.
  const m = await sql`
    SELECT can_edit_cash FROM tenant_memberships
    WHERE user_id = ${actor}::uuid AND tenant_id = ${tenantId}::uuid LIMIT 1
  `
  if (m[0]?.can_edit_cash === false) {
    return cors(403, { error: 'You are not allowed to edit or delete cash transactions' })
  }
  return null
}

/**
 * The four "who" columns of a log row: the real person, and the tenant user they
 * were acting as when a SuperAdmin impersonates one ("SuperAdmin (as Anna)"). The
 * login records actions as the impersonated user; the log records the real person
 * as well, since an audit trail that names Anna for a SuperAdmin's edit misleads.
 *
 * The stored name is what is shown (as it was at the time, which is what an audit
 * trail should say); the live name only fills in for rows stored without one.
 */
function who(sql, authz) {
  const real = authz.userId || null
  const asUser = authz.mode === 'super_admin_impersonating' && authz.actingUserId && authz.actingUserId !== real
    ? authz.actingUserId
    : null
  return sql`
    ${real}::uuid,
    -- A SuperAdmin is shown by role, not by name: "SuperAdmin (as Anna)". The id
    -- above still says exactly who it was.
    ${authz.role === 'super_admin' ? sql`'SuperAdmin'` : sql`(SELECT name FROM users WHERE id = ${real}::uuid)`},
    ${asUser}::uuid,
    (SELECT name FROM users WHERE id = ${asUser}::uuid)`
}

/** The logged shape of an entry, from the row alias in a statement (ins, del, old, upd). */
function snapshot(sql, alias) {
  const a = sql.unsafe(alias)
  return sql`jsonb_build_object(
    'user_id',          ${a}.user_id::text,
    'transaction_date', ${a}.transaction_date::text,
    'transaction_type', ${a}.transaction_type,
    'amount',           ${a}.amount::float8,
    'comment',          ${a}.comment
  )`
}

/**
 * Joins for who added an entry (its 'create' log row) and who last edited it.
 * Expects the transactions aliased as ct; adds cr and up. Live names first, the
 * snapshot when the user no longer exists.
 */
function trail(sql) {
  return sql`
    LEFT JOIN LATERAL (
      SELECT COALESCE(l.changed_by_name, u.name) AS by, COALESCE(ua.name, l.acting_as_name) AS as_name,
             l.changed_at AS at
      FROM cash_transaction_log l
      LEFT JOIN users u  ON u.id  = l.changed_by_user_id
      LEFT JOIN users ua ON ua.id = l.acting_as_user_id
      WHERE l.tenant_id = ct.tenant_id AND l.transaction_id = ct.id AND l.action = 'create'
      ORDER BY l.changed_at LIMIT 1
    ) cr ON true
    LEFT JOIN LATERAL (
      SELECT COALESCE(l.changed_by_name, u.name) AS by, COALESCE(ua.name, l.acting_as_name) AS as_name,
             l.changed_at AS at
      FROM cash_transaction_log l
      LEFT JOIN users u  ON u.id  = l.changed_by_user_id
      LEFT JOIN users ua ON ua.id = l.acting_as_user_id
      WHERE l.tenant_id = ct.tenant_id AND l.transaction_id = ct.id AND l.action = 'update'
      ORDER BY l.changed_at DESC LIMIT 1
    ) up ON true
  `
}

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-tenant-id,x-active-tenant',
    },
    body: status === 204 ? '' : JSON.stringify(body),
  }
}
