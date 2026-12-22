// src/components/BranchSettingPicker.tsx
// "Whole business / <branch>" picker above a per-branch setting in Tenant Admin,
// with the "Same as whole business" tick once a branch is picked. Hidden while
// the account has one branch. Branch model step 3: one pattern for every setting
// on the registry (netlify/functions/utils/branch-settings.mjs).
//
// The caller owns loading and saving: on a new scope it reloads that scope's
// values; while `inherit` is ticked its inputs are disabled and show the whole
// business's values.
//
// branchOnly: a branch admin's view. No "Whole business" option.

import { useTranslation } from 'react-i18next'
import type { Branch } from '../pages/TenantAdminBranchesTab'

/**
 * Shown only with two or more branches. With one there is one set of values, the
 * account's, for account and branch admins alike (Andreas, 2026-12-15; the server
 * saves to the account then, see tenant-admin.mjs).
 */
// several: the account has several branches (a branch admin may see only one of them).
export function showBranchPicker(branches: Branch[], several: boolean = branches.length > 1): boolean {
  return several && branches.length > 0
}

export default function BranchSettingPicker({ branches, several, scope, onScope, inherit, onInherit, branchOnly = false }: {
  branches: Branch[]
  several?: boolean
  scope: string
  onScope: (branchId: string) => void
  inherit: boolean
  onInherit: (inherit: boolean) => void
  branchOnly?: boolean
}) {
  const { t } = useTranslation()
  if (!showBranchPicker(branches, several)) return null
  return (
    <div className="branch-setting-picker">
      {branchOnly && branches.length === 1 ? (
        <strong>{branches[0].name}</strong>
      ) : (
        <select value={scope} onChange={e => onScope(e.target.value)} aria-label={t('tenantAdmin.branches.settingFor')}>
          {!branchOnly && <option value="">{t('tenantAdmin.branches.wholeBusiness')}</option>}
          {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      )}
      {scope && (
        <label className="branch-inherit">
          <input type="checkbox" checked={inherit} onChange={e => onInherit(e.target.checked)} />
          <span>{t('tenantAdmin.branches.sameAsWholeBusiness')}</span>
        </label>
      )}
    </div>
  )
}
