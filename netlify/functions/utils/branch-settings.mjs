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
// Breaks are the pilot. Theme, sort orders and the order page follow the same shape.

export const BRANCH_SETTINGS = {
  breaks: { columns: ['break_flexible_enabled', 'break_fixed_minutes'] },
}

export const BRANCH_SETTING_KEYS = Object.keys(BRANCH_SETTINGS)

/** Which settings a branches row overrides: ['breaks', ...]. */
export function overriddenSettings(branchRow) {
  return BRANCH_SETTING_KEYS.filter(key =>
    BRANCH_SETTINGS[key].columns.some(col => branchRow?.[col] != null))
}
