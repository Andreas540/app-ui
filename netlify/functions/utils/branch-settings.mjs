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
export const THEME_SKINS = ['default', 'vintage', 'pool', 'miami', 'jersey']
const DARK_ONLY_SKINS = new Set(['miami', 'jersey'])

/** Is skin + mode a combination the app can show? */
export function validTheme(skin, mode) {
  if (!THEME_SKINS.includes(skin)) return false
  if (mode !== 'dark' && mode !== 'light') return false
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
 * Each carries its own theme and timezone (null = same as the whole business).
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
  const rows = await sql`
    SELECT b.id::text AS id, b.name, b.theme_skin, b.theme_mode, b.default_timezone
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
  `.catch(() => [])
  return rows.map(r => ({
    id: r.id,
    name: r.name,
    theme: r.theme_skin ? { skin: r.theme_skin, mode: r.theme_mode } : null,
    timezone: r.default_timezone || null,
  }))
}
