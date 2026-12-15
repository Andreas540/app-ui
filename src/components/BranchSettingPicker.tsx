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
// branchOnly: a branch admin's view. No "Whole business" option, and shown even
// with one branch, so they always see which branch they are changing.

import { useTranslation } from 'react-i18next'
import type { Branch } from '../pages/TenantAdminBranchesTab'

/**
 * Shown with two or more branches; with one, only if a branch admin gave it values
 * of its own, so an account admin can still see and clear them. Always for a
 * branch admin (branchOnly).
 */
export function showBranchPicker(branches: Branch[], branchOnly = false): boolean {
  if (branchOnly) return branches.length > 0
  return branches.length > 1 || branches.some(b => b.overrides?.length > 0)
}

export default function BranchSettingPicker({ branches, scope, onScope, inherit, onInherit, branchOnly = false }: {
  branches: Branch[]
  scope: string
  onScope: (branchId: string) => void
  inherit: boolean
  onInherit: (inherit: boolean) => void
  branchOnly?: boolean
}) {
  const { t } = useTranslation()
  if (!showBranchPicker(branches, branchOnly)) return null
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
