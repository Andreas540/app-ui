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
