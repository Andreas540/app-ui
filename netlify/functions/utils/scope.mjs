// netlify/functions/utils/scope.mjs
//
// The one place that decides WHOSE data a request may touch: which account, and
// which branches inside it. Branch model step 1 (.claude/docs/branch-model.md),
// and the shared helper the tenant-isolation plan calls withTenant().
//
// New code should filter through this instead of writing `tenant_id = ...` by hand:
//
//   const scope = await resolveScope({ sql, event })
//   if (scope.error) return cors(scope.status, { error: scope.error })
//   const rows = await sql`SELECT ... FROM orders o WHERE ${scopeFilter(sql, scope, 'o')}`
//
// Inserts take the account from scope.tenantId, and (once branches are live) the
// branch from the form, never from a default.
//
// Branch access comes from user_branches (db/95). Account admins, and users with no
// rows there, span every branch: branchIds is null and scopeFilter adds only the
// account filter. Until someone is given branch rows, every query written with it
// returns exactly what it returns today.

import { resolveAuthz } from './auth.mjs'
import { effectiveFeaturesFor } from './user-features.mjs'
import { ENDPOINT_FEATURES, endpointOf } from './endpoint-features.mjs'

/**
 * Whose branch access applies. A SuperAdmin acting as a chosen user of the account
 * (impersonation) sees exactly what that user sees: that user's membership role and
 * branch rows decide. Acting as the account without a chosen user spans every branch.
 */
export function accessOf(authz) {
  const acting = authz.actingUserId && authz.actingUserId !== authz.userId
  return {
    tenantId: authz.tenantId,
    userId: authz.actingUserId || authz.userId,
    role: authz.role,
    asMember: authz.mode === 'super_admin_impersonating' && !!acting,
  }
}

/** Roles that span the whole account whatever user_branches says. */
const ACCOUNT_ROLES = new Set(['tenant_admin', 'super_admin'])

/**
 * The branches a user is limited to, or null for every branch.
 *
 * A failed read (db/95 not applied yet) means no rows, which is every branch:
 * the same answer as before branch access existed.
 */
export async function loadBranchIds(sql, { tenantId, userId, role, asMember = false }, event = null) {
  if (asMember && tenantId && userId) {
    const [m] = await sql`
      SELECT role FROM tenant_memberships WHERE tenant_id = ${tenantId}::uuid AND user_id = ${userId}::uuid LIMIT 1
    `.catch(() => [])
    if (m) role = m.role
  }
  if (ACCOUNT_ROLES.has(role) || !userId) return null
  const rows = await sql`
    SELECT ub.branch_id, ub.features AS own, tm.features AS mine, t.features AS account
      FROM user_branches ub
      LEFT JOIN tenant_memberships tm ON tm.tenant_id = ub.tenant_id AND tm.user_id = ub.user_id
      LEFT JOIN tenants t ON t.id = ub.tenant_id
     WHERE ub.tenant_id = ${tenantId}::uuid AND ub.user_id = ${userId}::uuid
  `.catch(() => sql`
    SELECT branch_id FROM user_branches
     WHERE tenant_id = ${tenantId}::uuid AND user_id = ${userId}::uuid
  `.catch(() => [])) // before db/111: branch access only
  if (!rows.length) return null
  const ids = rows.map(r => String(r.branch_id))

  // Feature access per branch (db/111): an endpoint that serves one area returns
  // data only from the branches where this person has one of its pages. Only for
  // someone with features of their own on a branch; otherwise every branch has the
  // same (account) features and nothing narrows.
  const pages = ENDPOINT_FEATURES[endpointOf(event)]
  if (!pages || !rows.some(r => Array.isArray(r.own))) return ids
  return rows
    .filter(r => effectiveFeaturesFor(r.account, Array.isArray(r.own) ? r.own : r.mine, role)
      .some(f => pages.includes(f)))
    .map(r => String(r.branch_id))
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The branch selector's choice (X-Active-Branches: comma-separated ids), narrowed
 * to what the user may see. It can only narrow, never widen: ids outside the
 * user's access are dropped, and if nothing is left the user's own access stands.
 * Ids of another account's branches match no rows, because scopeFilter always
 * filters on the account too.
 */
export function narrowToSelection(branchIds, event) {
  const h = event?.headers || {}
  const raw = h['x-active-branches'] || h['X-Active-Branches'] || ''
  // 'none': the page is not one the person has in any selected branch (feature
  // access per branch, src/lib/branchView.ts branchesForPage).
  if (String(raw).trim() === 'none') return []
  const picked = [...new Set(String(raw).split(',').map(x => x.trim()).filter(x => UUID_RE.test(x)))]
  if (picked.length === 0) return branchIds
  const allowed = branchIds === null ? picked : picked.filter(id => branchIds.includes(id))
  return allowed.length ? allowed : branchIds
}

/**
 * The one branch in view, or null when the request spans several. Per-branch
 * settings (sort defaults, timezone, ...) apply only for a single branch: one
 * picked in the branch selector, the only branch the user may see, or the
 * account's only branch. The last is the browser's rule too (lib/branchView.ts
 * getSingleViewedBranch): with one branch, its values are everyone's.
 */
export async function branchInView(sql, authz, event) {
  if (!authz?.tenantId) return null
  const access = await loadBranchIds(sql, accessOf(authz), event)
  const ids = narrowToSelection(access, event)
  if (ids) return ids.length === 1 ? ids[0] : null
  // Every branch: in view as one only if the account has just one.
  const only = await sql`
    SELECT id::text AS id FROM branches WHERE tenant_id = ${authz.tenantId}::uuid LIMIT 2
  `.catch(() => [])
  return only.length === 1 ? only[0].id : null
}

/**
 * The branch a new record with no parent goes to (orders, customers, employees,
 * costs, ...). Records with a parent take the parent's branch in the database
 * (db/102) and need no call.
 *
 *   1. The branch the form names, if the user may see it.
 *   2. Otherwise the branch in view: the account's only branch, the one picked in
 *      the selector, or the user's only branch.
 *   3. Otherwise refuse. With several branches in view the form shows a Branch
 *      field, so reaching this means a create path that does not send one yet;
 *      an error says so instead of guessing a branch.
 *
 * Returns { branchId } or { error, status }. branchId is null only for an account
 * with no branch at all, which inserts as before (the database leaves it empty).
 */
export async function branchForCreate(sql, authz, event, given) {
  if (!authz?.tenantId) return { error: 'No tenant selected', status: 400 }
  const named = given == null || given === '' ? null : String(given)
  if (named) {
    if (!UUID_RE.test(named)) return { error: 'BRANCH_NOT_ALLOWED', status: 400 }
    const [b] = await sql`
      SELECT id::text AS id FROM branches
       WHERE id = ${named}::uuid AND tenant_id = ${authz.tenantId}::uuid`
    const access = await loadBranchIds(sql, accessOf(authz), event)
    if (!b || (access && !access.includes(b.id))) return { error: 'BRANCH_NOT_ALLOWED', status: 403 }
    return { branchId: b.id }
  }
  const inView = await branchInView(sql, authz, event)
  if (inView) return { branchId: inView }
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM branches WHERE tenant_id = ${authz.tenantId}::uuid`
  if (n === 0) return { branchId: null }
  return { error: 'BRANCH_REQUIRED', status: 400 }
}

/** Tables whose rows a new record may take its branch from (branchFromParent). */
const PARENT_TABLES = new Set(['orders', 'orders_suppliers', 'customers'])

/**
 * The branch for a record that may hang off a parent the database trigger does not
 * know (a partner payment for an order, a supplier payment for a supply order):
 * the parent's branch when a parent is given, else branchForCreate. The parent
 * must belong to the account. Same return shape as branchForCreate.
 */
export async function branchFromParent(sql, authz, event, given, table, parentId) {
  if (!parentId) return branchForCreate(sql, authz, event, given)
  if (!PARENT_TABLES.has(table)) throw new Error(`branchFromParent: table "${table}" not allowed`)
  if (!UUID_RE.test(String(parentId))) return { error: 'Invalid parent id', status: 400 }
  const [p] = await sql`
    SELECT branch_id::text AS branch_id FROM ${sql.unsafe(table)}
     WHERE id = ${String(parentId)}::uuid AND tenant_id = ${authz.tenantId}::uuid`
  if (!p) return { error: 'Not found', status: 404 }
  return { branchId: p.branch_id }
}

/**
 * The branches a payment on account (no order) from this customer may go to: the
 * customer's own branch, plus every branch the customer has ordered from, limited
 * to the branches the user may see. Own branch first, then by name.
 * Decided 2026-12-15 (Andreas), .claude/docs/branch-model.md.
 *
 * Returns { options: [{ id, name }], ownId, defaultId } or { error, status }.
 * defaultId: the branch in view if it is an option, else the customer's own if it
 * is one, else the only option, else null (the form must ask).
 */
export async function customerPaymentBranches(sql, authz, event, customerId) {
  if (!authz?.tenantId) return { error: 'No tenant selected', status: 400 }
  if (!customerId || !UUID_RE.test(String(customerId))) return { error: 'customer_id required', status: 400 }
  const [c] = await sql`
    SELECT branch_id::text AS branch_id FROM customers
     WHERE id = ${String(customerId)}::uuid AND tenant_id = ${authz.tenantId}::uuid`
  if (!c) return { error: 'Customer not found', status: 404 }
  const rows = await sql`
    SELECT b.id::text AS id, b.name
      FROM branches b
     WHERE b.tenant_id = ${authz.tenantId}::uuid
       AND (b.id = ${c.branch_id}::uuid
            OR EXISTS (SELECT 1 FROM orders o
                        WHERE o.tenant_id = b.tenant_id AND o.branch_id = b.id
                          AND o.customer_id = ${String(customerId)}::uuid))
     ORDER BY (b.id = ${c.branch_id}::uuid) DESC, b.name`
  const access = await loadBranchIds(sql, accessOf(authz), event)
  const options = access ? rows.filter(r => access.includes(r.id)) : rows
  const ids = options.map(o => o.id)
  const inView = await branchInView(sql, authz, event)
  const defaultId = ids.includes(inView) ? inView
    : ids.includes(c.branch_id) ? c.branch_id
    : ids.length === 1 ? ids[0]
    : null
  return { options, ownId: c.branch_id, defaultId }
}

/**
 * The branch for a payment on account (no order; a payment for an order takes the
 * order's branch in the database, db/102). The form's choice if it is one of the
 * customer's branches, else the default above, else refuse.
 */
export async function branchForCustomerPayment(sql, authz, event, customerId, given) {
  const r = await customerPaymentBranches(sql, authz, event, customerId)
  if (r.error) return r
  const named = given == null || given === '' ? null : String(given)
  if (named) {
    return r.options.some(o => o.id === named) ? { branchId: named } : { error: 'BRANCH_NOT_ALLOWED', status: 403 }
  }
  if (r.defaultId) return { branchId: r.defaultId }
  if (r.options.length === 0) {
    // No branch at all (none on the account): insert as before. Otherwise none of
    // this customer's branches is one the user may see.
    return r.ownId ? { error: 'BRANCH_NOT_ALLOWED', status: 403 } : { branchId: null }
  }
  return { error: 'BRANCH_REQUIRED', status: 400 }
}

/**
 * The timezone of what the user is looking at, for "today" on a screen: the branch
 * in view's own zone if it has one, else the account's (several branches in view
 * use the account's). Records carry their own branch, so a query about one record
 * should use tz_for(tenant_id, branch_id) on that row instead.
 */
export async function tzInView(sql, authz, event) {
  const branchId = await branchInView(sql, authz, event)
  const [r] = await sql`SELECT tz_for(${authz.tenantId}::uuid, ${branchId}::uuid) AS tz`
  return r?.tz || 'UTC'
}

/** Table aliases and column names that may be interpolated raw. */
const IDENT_RE = /^[a-z_][a-z0-9_]*$/
const COLUMN_RE = /^([a-z_][a-z0-9_]*\.)?[a-z_][a-z0-9_]*$/

/**
 * The branches in view for a read: the selector's choice within the user's
 * access, or null for every branch. The same answer resolveScope gives, for
 * handlers that resolve authz themselves.
 */
export async function branchesInView(sql, authz, event) {
  const access = await loadBranchIds(sql, accessOf(authz), event)
  return narrowToSelection(access, event)
}

/**
 * A WHERE fragment: the column is one of the branches in view (TRUE for every
 * branch, FALSE for none). col: 'branch_id' or 'alias.branch_id'.
 */
export function branchIn(sql, ids, col = 'branch_id') {
  if (!COLUMN_RE.test(col)) throw new Error(`branchIn: bad column "${col}"`)
  if (ids == null) return sql`TRUE`
  if (!Array.isArray(ids) || ids.length === 0) return sql`FALSE`
  return sql`${sql.unsafe(col)} = ANY(${ids}::uuid[])`
}

/**
 * A WHERE fragment for customers: the branches in view see their own customers,
 * plus another branch's customers once those have ordered from them (decided
 * 2026-12-15, .claude/docs/branch-model.md). TRUE for every branch.
 */
export function customerVisibleIn(sql, ids, alias = 'c') {
  if (!IDENT_RE.test(alias)) throw new Error(`customerVisibleIn: bad alias "${alias}"`)
  if (ids == null) return sql`TRUE`
  if (!Array.isArray(ids) || ids.length === 0) return sql`FALSE`
  const a = col => sql.unsafe(`${alias}.${col}`)
  return sql`(${a('branch_id')} = ANY(${ids}::uuid[])
              OR EXISTS (SELECT 1 FROM orders vo
                          WHERE vo.tenant_id = ${a('tenant_id')} AND vo.customer_id = ${a('id')}
                            AND vo.branch_id = ANY(${ids}::uuid[])))`
}

/**
 * A WHERE fragment for employees: the branches in view see their own employees,
 * plus another branch's employees who have shifts in them (the same rule as
 * customerVisibleIn). TRUE for every branch.
 */
export function employeeVisibleIn(sql, ids, alias = 'e') {
  if (!IDENT_RE.test(alias)) throw new Error(`employeeVisibleIn: bad alias "${alias}"`)
  if (ids == null) return sql`TRUE`
  if (!Array.isArray(ids) || ids.length === 0) return sql`FALSE`
  const a = col => sql.unsafe(`${alias}.${col}`)
  return sql`(${a('branch_id')} = ANY(${ids}::uuid[])
              OR EXISTS (SELECT 1 FROM time_entries vt
                          WHERE vt.tenant_id = ${a('tenant_id')} AND vt.employee_id = ${a('id')}
                            AND vt.branch_id = ANY(${ids}::uuid[])))`
}

/**
 * Resolve the request's scope from the session, never from the request body.
 *
 * Returns { authz, tenantId, branchIds } or { error, status }.
 * branchIds: null = every branch of the account; an array = only those branches
 * (the user's access, narrowed to the branch selector's choice).
 * Requests with no account selected (SuperAdmin global mode) are refused: a scoped
 * query without an account has no meaning.
 */
export async function resolveScope({ sql, event }) {
  const authz = await resolveAuthz({ sql, event })
  if (authz.error) return { error: authz.error, status: 403 }
  if (!authz.tenantId) return { error: 'No tenant selected', status: 400 }
  // A SuperAdmin acting as a tenant user sees exactly that user's branches (accessOf).
  const access = await loadBranchIds(sql, accessOf(authz), event)
  const branchIds = narrowToSelection(access, event)
  return { authz, tenantId: authz.tenantId, branchIds }
}

/**
 * The WHERE fragment for a branch-scoped table: account always, branch when the
 * user is limited to some branches.
 *
 *   scopeFilter(sql, scope, 'o')  ->  o.tenant_id = $1 [AND o.branch_id = ANY($2)]
 *
 * alias: the table alias in the query ('' for an unaliased single table).
 * opts.branch: false for an account-level table (products, suppliers, ...) that has
 *   no branch_id; only the account filter is applied.
 */
export function scopeFilter(sql, scope, alias = '', { branch = true } = {}) {
  if (!scope?.tenantId) throw new Error('scopeFilter: scope has no tenantId')
  if (alias && !IDENT_RE.test(alias)) throw new Error(`scopeFilter: bad alias "${alias}"`)
  const col = name => sql.unsafe(alias ? `${alias}.${name}` : name)

  const tenant = sql`${col('tenant_id')} = ${scope.tenantId}::uuid`
  if (!branch || scope.branchIds == null) return tenant
  if (!Array.isArray(scope.branchIds) || scope.branchIds.length === 0) {
    // Limited to no branch at all: match nothing rather than everything
    return sql`${tenant} AND FALSE`
  }
  return sql`${tenant} AND ${col('branch_id')} = ANY(${scope.branchIds}::uuid[])`
}

/**
 * The account's first branch (the original one, by creation time). For rows the
 * database requires a branch on but that do not really belong to one: the shared
 * partner sort and hide lists, a support message sent while viewing several
 * branches, and records synced from an outside system with no branch of its own.
 * Without it the database refuses such rows as soon as an account has a second
 * branch (branch_default_from_account, db/93). null for an account with none.
 */
export async function firstBranchId(sql, tenantId) {
  const [b] = await sql`
    SELECT id::text AS id FROM branches WHERE tenant_id = ${tenantId}::uuid
     ORDER BY created_at, id LIMIT 1`
  return b?.id ?? null
}
