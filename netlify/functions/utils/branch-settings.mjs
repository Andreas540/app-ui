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
// Breaks were the pilot; theme followed. Sort orders and the order page come next.

export const BRANCH_SETTINGS = {
  breaks: { columns: ['break_flexible_enabled', 'break_fixed_minutes'] },
  // The account's value is tenants.ui_config.theme.overrideSkin / overrideMode.
  theme: { columns: ['theme_skin', 'theme_mode'] },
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

/**
 * The user's home branch: the one branch they are limited to. null when they span
 * the account (account admins, no access rows, or several branches); their view
 * then follows the whole business's settings.
 *
 * Fails soft (null) so a database without db/97 still logs everyone in.
 */
export async function loadHomeBranch(sql, { tenantId, userId }) {
  if (!tenantId || !userId) return null
  const rows = await sql`
    SELECT b.id::text AS id, b.theme_skin, b.theme_mode
      FROM user_branches ub
      JOIN tenant_memberships tm ON tm.tenant_id = ub.tenant_id AND tm.user_id = ub.user_id
      JOIN branches b ON b.tenant_id = ub.tenant_id AND b.id = ub.branch_id
     WHERE ub.tenant_id = ${tenantId}::uuid AND ub.user_id = ${userId}::uuid
       AND tm.role NOT IN ('tenant_admin', 'super_admin')
  `.catch(() => [])
  return rows.length === 1 ? rows[0] : null
}

/**
 * The account's ui_config with the home branch's theme in place of the account's.
 * Theme resolution in src/lib/theme.ts then works unchanged: business type →
 * account → branch → the user's own choice.
 */
export function withBranchTheme(uiConfig, branch) {
  const cfg = uiConfig || {}
  if (!branch?.theme_skin) return cfg
  return {
    ...cfg,
    theme: { ...(cfg.theme || {}), overrideSkin: branch.theme_skin, overrideMode: branch.theme_mode },
  }
}
