// netlify/functions/utils/user-features.mjs
// The features a person gets in an account: their own list narrowed to the
// account's, or the account's whole list when they have none of their own.
// Account Admin ('tenant-admin') follows the role, never the list: a regular user
// (tenant_user) never gets it, even with no list of their own (which used to hand
// them every account feature, Account Admin included).

export function effectiveFeaturesFor(tenantFeatures, userFeatures, role) {
  const account = Array.isArray(tenantFeatures) ? tenantFeatures : []
  const list = Array.isArray(userFeatures) ? userFeatures.filter(f => account.includes(f)) : account
  return role === 'tenant_admin' || role === 'super_admin' ? list : list.filter(f => f !== 'tenant-admin')
}

/**
 * Feature access per branch (db/111). A branch row may carry the person's own
 * features for that branch (user_branches.features); null = their account
 * features. Account Admins span every branch and keep their account features.
 *
 * withBranchFeatures: for login/verify. Gives each viewable branch its features
 * (null for everyone without own branch features: all branches = the account's) and the person's features overall: the union
 * over the branches they may view, so the menu shows a page they have in at least
 * one branch. With no branch of their own features, exactly the account features.
 */
export function withBranchFeatures({ branches, tenantFeatures, role, accountFeatures }) {
  const list = (branches || []).map(({ ownFeatures, ...b }) => ({ ...b, ownFeatures }))
  const strip = ({ ownFeatures, ...b }, features) => ({ ...b, features })
  if (role === 'tenant_admin' || role === 'super_admin' || !list.some(b => Array.isArray(b.ownFeatures))) {
    return { branches: list.map(b => strip(b, null)), features: accountFeatures }
  }
  // Every branch gets an explicit list here (its own, or the account's), so the
  // browser can narrow each page without knowing the account list.
  const out = list.map(b => strip(b, Array.isArray(b.ownFeatures) ? effectiveFeaturesFor(tenantFeatures, b.ownFeatures, role) : accountFeatures))
  const union = new Set()
  for (const b of out) for (const f of b.features) union.add(f)
  return { branches: out, features: [...union] }
}
