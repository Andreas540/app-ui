// src/components/BranchSettingPicker.tsx
// "Whole business / <branch>" picker above a per-branch setting in Tenant Admin,
// with the "Same as whole business" tick once a branch is picked. Hidden while
// the account has one branch. Branch model step 3: one pattern for every setting
// on the registry (netlify/functions/utils/branch-settings.mjs).
//
// The caller owns loading and saving: on a new scope it reloads that scope's
// values; while `inherit` is ticked its inputs are disabled and show the whole
// business's values.

import { useTranslation } from 'react-i18next'
import type { Branch } from '../pages/TenantAdminBranchesTab'

export default function BranchSettingPicker({ branches, scope, onScope, inherit, onInherit }: {
  branches: Branch[]
  scope: string
  onScope: (branchId: string) => void
  inherit: boolean
  onInherit: (inherit: boolean) => void
}) {
  const { t } = useTranslation()
  if (branches.length < 2) return null
  return (
    <div className="branch-setting-picker">
      <select value={scope} onChange={e => onScope(e.target.value)} aria-label={t('tenantAdmin.branches.settingFor')}>
        <option value="">{t('tenantAdmin.branches.wholeBusiness')}</option>
        {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
      {scope && (
        <label className="branch-inherit">
          <input type="checkbox" checked={inherit} onChange={e => onInherit(e.target.checked)} />
          <span>{t('tenantAdmin.branches.sameAsWholeBusiness')}</span>
        </label>
      )}
    </div>
  )
}
