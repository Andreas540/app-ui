// src/pages/BranchAdmin.tsx
// Tenant Admin for a branch admin: someone set to Admin for a branch on the
// Branches tab who is not an account admin. Branch model step 3.
//
// Decided 2026-12-15: they see only the settings a branch can override, for their
// own branches: customer and partner sorting, breaks and the Time Approval sort.
// Everything account-wide stays with account admins, and so does branch access.
// The server enforces the same (tenant-admin.mjs, BRANCH_ADMIN_ACTIONS).

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import SortingSettings from '../components/SortingSettings'
import TenantAdminEmployeesTab from './TenantAdminEmployeesTab'
import { logPageView } from '../lib/api'
import { getViewableBranches } from '../lib/branchView'

type Tab = 'customer-settings' | 'partner-settings' | 'employees'

/** May view branches, administers at least one, and is not an account admin. */
export function isBranchAdminOnly(role: string | undefined): boolean {
  if (role === 'tenant_admin' || role === 'super_admin') return false
  return getViewableBranches().some(b => b.admin)
}

export default function BranchAdmin() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<Tab>('customer-settings')

  // Logged per tab, like TenantAdmin (App.tsx leaves /admin out of PAGE_ACTIONS).
  useEffect(() => {
    const id = setTimeout(() => logPageView(`page_view_tenant_admin_${tab.replace(/-/g, '_')}`), 300)
    return () => clearTimeout(id)
  }, [tab])

  const tabs: { id: Tab; label: string }[] = [
    { id: 'customer-settings', label: t('tenantAdmin.tabCustomerSettings') },
    { id: 'employees',         label: t('tenantAdmin.tabEmployees') },
    { id: 'partner-settings',  label: t('tenantAdmin.tabPartnerSettings') },
  ]

  return (
    <div className="page-wide">
      <div className="card" style={{ marginBottom: 20 }}>
        <h2 style={{ margin: 0 }}>{t('tenantAdmin.title')}</h2>
        <p className="helper" style={{ marginTop: 8, marginBottom: 0 }}>{t('tenantAdmin.branchAdmin.intro')}</p>
      </div>

      <div className="card">
        <select
          className="tenant-admin-tab-select"
          value={tab}
          onChange={e => setTab(e.target.value as Tab)}
          style={{ marginBottom: 20 }}
        >
          {tabs.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select>
        <div className="tenant-admin-tab-buttons" style={{ gap: 8, marginBottom: 20 }}>
          {tabs.map(x => (
            <button
              key={x.id}
              onClick={() => setTab(x.id)}
              className={tab === x.id ? 'primary' : ''}
              style={{ height: 36, minWidth: 0, fontSize: 14, padding: '0 4px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            >
              {x.label}
            </button>
          ))}
        </div>

        {tab === 'customer-settings' && (<>
          <h4 style={{ margin: '0 0 12px' }}>{t('tenantAdmin.tabCustomerSettings')}</h4>
          <SortingSettings key="customer" entity="customer" branchOnly />
        </>)}
        {tab === 'partner-settings' && (<>
          <h4 style={{ margin: '0 0 12px' }}>{t('tenantAdmin.tabPartnerSettings')}</h4>
          <SortingSettings key="partner" entity="partner" branchOnly />
        </>)}
        {tab === 'employees' && (<>
          <h4 style={{ margin: '0 0 12px' }}>{t('tenantAdmin.tabEmployees')}</h4>
          <TenantAdminEmployeesTab branchOnly />
        </>)}
      </div>
    </div>
  )
}
