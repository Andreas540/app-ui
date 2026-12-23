// netlify/functions/utils/branch-settings.mjs
//
// The one list of settings a branch may override (branch model, "Per-branch
// settings: one pattern"). Each setting is stored on tenants as the account value
// and on branches as an optional override with the same column names; NULL on the
// branch means "same as the whole business".
//
// Tenant Admin reads this list through tenant-admin?action=getBranches, so the page
// and the server never disagree on what is overridable. Account-only settings
// (currency, locale, invoice config, security) are simply not on it.
//
// Breaks were the pilot; theme, the default sort orders and the timezone followed.
// The order page comes next.

export const BRANCH_SETTINGS = {
  breaks: { columns: ['break_flexible_enabled', 'break_fixed_minutes'] },
  // The account's value is tenants.ui_config.theme.overrideSkin / overrideMode.
  theme: { columns: ['theme_skin', 'theme_mode'] },
  customerSort: { columns: ['default_customer_sort', 'customer_sort_use_custom'] },
  partnerSort: { columns: ['default_partner_sort', 'partner_sort_use_custom'] },
  timeApprovalSort: { columns: ['time_approval_sort', 'time_approval_sort_desc'] },
  // db/96. Resolved in the database by tz_for(tenant, branch), and on the server by
  // utils/scope.mjs tzInView for "today" on a screen.
  timezone: { columns: ['default_timezone'] },
}

export const BRANCH_SETTING_KEYS = Object.keys(BRANCH_SETTINGS)

/** Which settings a branches row overrides: ['breaks', ...]. */
export function overriddenSettings(branchRow) {
  return BRANCH_SETTING_KEYS.filter(key =>
    BRANCH_SETTINGS[key].columns.some(col => branchRow?.[col] != null))
}

// Must match ALL_SKINS and skinSupportedModes() in src/lib/theme.ts.
export const THEME_SKINS = ['default', 'vintage', 'pool', 'miami', 'jersey', 'fika', 'framayson']
const DARK_ONLY_SKINS = new Set(['miami', 'jersey', 'framayson'])
const LIGHT_ONLY_SKINS = new Set(['fika'])
// The colours a branch may be given for its records' stripes (db/121): every
// colour of THEME_PALETTES in src/lib/branchColors.ts, which keeps each branch to
// its own theme's. Keep in step.
export const BRANCH_COLORS = [
  '#3b82f6', '#5a6a9a', '#aab2d5', '#e6e9ef', '#5a6a90', '#8898b8',
  '#1a2440', '#3d6e74', '#a8956f', '#ede2cb', '#8c7a55', '#322a20',
  '#0e9dc4', '#4a7686', '#9fc0cd', '#e6f4fa', '#7fa8b8', '#4d7382',
  '#0c2b39', '#c1a367', '#9a8450', '#b0a68d', '#9aa690', '#f2f4ec',
  '#7d4a48', '#f2e3cc', '#a87c45', '#bda49a', '#f5efe8', '#8e2a57',
  '#2e2622', '#6f625a', '#b8a690', '#c9a7b2', '#c4a55a', '#8c7a4c',
  '#5d6f8c', '#a9b4c6', '#f4f6fa',
]

/** Is skin + mode a combination the app can show? */
export function validTheme(skin, mode) {
  if (!THEME_SKINS.includes(skin)) return false
  if (mode !== 'dark' && mode !== 'light') return false
  if (LIGHT_ONLY_SKINS.has(skin) && mode === 'dark') return false
  return !(DARK_ONLY_SKINS.has(skin) && mode === 'light')
}

/** Is this an IANA timezone name the runtime knows ('America/Chicago')? */
export function validTimezone(tz) {
  if (typeof tz !== 'string' || !tz.trim()) return false
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}

/**
 * The branches this user may view, for the branch selector: every branch of the
 * account for account admins (and for `all`, the SuperAdmin's account view) or
 * users with no access rows; otherwise the branches they are limited to.
 * Each carries its own theme and timezone (null = same as the whole business),
 * and whether this user is its branch admin.
 *
 * The browser decides from the selection which theme and timezone apply
 * (src/lib/theme.ts, src/contexts/LocaleContext.tsx).
 * The server never trusts the selection for access: utils/scope.mjs narrows to it
 * only within these same rules.
 *
 * Fails soft ([]) so a database without db/97 still logs everyone in.
 */
export async function loadViewableBranches(sql, { tenantId, userId, all = false }) {
  if (!tenantId) return []
  const rows = await viewableRows(sql, { tenantId, userId, all, withFeatures: true })
    .catch(() => viewableRows(sql, { tenantId, userId, all, withFeatures: false })) // before db/111
    .catch(() => [])
  return rows.map(r => ({
    id: r.id,
    name: r.name,
    theme: r.theme_skin ? { skin: r.theme_skin, mode: r.theme_mode } : null,
    timezone: r.default_timezone || null,
    color: r.stripe_color || null,
    employeeSuffix: r.employee_code_suffix || null,
    // This user is that branch's admin (user_branches role 'admin'). Account
    // admins are not marked: they administer everything anyway.
    admin: r.is_admin === true,
    // This person's own features in that branch (db/111), null = their account
    // features. Turned into effective features by withBranchFeatures (user-features.mjs).
    ownFeatures: Array.isArray(r.own_features) ? r.own_features : null,
  }))
}

function viewableRows(sql, { tenantId, userId, all, withFeatures }) {
  const own = withFeatures
    ? sql`(SELECT ub.features FROM user_branches ub
            WHERE ub.tenant_id = b.tenant_id AND ub.user_id = ${userId}::uuid AND ub.branch_id = b.id)`
    : sql`NULL::jsonb`
  return sql`
    SELECT b.id::text AS id, b.name, b.theme_skin, b.theme_mode, b.default_timezone,
           to_jsonb(b) ->> 'stripe_color' AS stripe_color, -- db/121; NULL before it runs
           to_jsonb(b) ->> 'employee_code_suffix' AS employee_code_suffix, -- db/122
           ${own} AS own_features,
           EXISTS (SELECT 1 FROM user_branches ub
                    WHERE ub.tenant_id = b.tenant_id AND ub.user_id = ${userId}::uuid
                      AND ub.branch_id = b.id AND ub.role = 'admin') AS is_admin
      FROM branches b
     WHERE b.tenant_id = ${tenantId}::uuid
       AND (
         ${all}
         OR EXISTS (SELECT 1 FROM tenant_memberships tm
                     WHERE tm.tenant_id = b.tenant_id AND tm.user_id = ${userId}::uuid
                       AND tm.role IN ('tenant_admin', 'super_admin'))
         OR NOT EXISTS (SELECT 1 FROM user_branches ub
                         WHERE ub.tenant_id = b.tenant_id AND ub.user_id = ${userId}::uuid)
         OR EXISTS (SELECT 1 FROM user_branches ub
                     WHERE ub.tenant_id = b.tenant_id AND ub.user_id = ${userId}::uuid
                       AND ub.branch_id = b.id)
       )
     ORDER BY b.created_at, b.name
  `
}

/**
 * A branch admin: a user with role 'admin' on a branch (user_branches) who is not an
 * account admin. In Tenant Admin they may only read and save their own branch's
 * values of the settings on the registry, through these actions, each naming a
 * branch_id they administer. Everything account-wide stays with account admins.
 * Decided 2026-12-15: no branch access management for them yet.
 */
export const BRANCH_ADMIN_ACTIONS = {
  GET: new Set(['getBranches', 'getCustomerSorting', 'getPartnerSorting', 'getTimeApprovalSort', 'getBreakSettings']),
  POST: new Set(['saveCustomerSorting', 'savePartnerSorting', 'saveTimeApprovalSort', 'saveBreakSettings']),
}

/**
 * Does the account have two or more branches? Only then do branch values exist:
 * with one branch there is one set of values, the account's (Andreas, 2026-12-15).
 * Saves are redirected to the account and db/100 cleared leftovers, so every read
 * of a setting can keep using branch-else-account unchanged.
 */
export async function hasSeveralBranches(sql, tenantId) {
  const rows = await sql`SELECT 1 FROM branches WHERE tenant_id = ${tenantId}::uuid LIMIT 2`.catch(() => [])
  return rows.length > 1
}

/**
 * The branch a per-branch page is being edited for (order page db/99, booking page
 * and service hours db/101): the one named, if it is this account's, else the
 * account's only branch. null when the account has several and none was named,
 * or a foreign id was given.
 */
export async function resolvePageBranch(sql, tenantId, given) {
  const named = given ? String(given) : null
  const rows = await sql`
    SELECT id::text AS id FROM branches
     WHERE tenant_id = ${tenantId}::uuid AND (${named}::uuid IS NULL OR id = ${named}::uuid)
     ORDER BY created_at LIMIT 2`
  if (named) return rows[0]?.id ?? null
  return rows.length === 1 ? rows[0].id : null
}

/** Saves that may carry a branch_id for a branch's own value (the registry). */
export const BRANCH_VALUE_SAVES = new Set([
  'saveBreakSettings', 'saveCustomerSorting', 'savePartnerSorting', 'saveTimeApprovalSort',
])

/** The branches this user administers ([] = none, or db/95 missing). */
export async function loadAdminBranchIds(sql, { tenantId, userId }) {
  if (!tenantId || !userId) return []
  const rows = await sql`
    SELECT branch_id::text AS id FROM user_branches
     WHERE tenant_id = ${tenantId}::uuid AND user_id = ${userId}::uuid AND role = 'admin'
  `.catch(() => [])
  return rows.map(r => r.id)
}
