// src/pages/TenantAdminMovesTab.tsx
// Tenant Admin → Branch moves: move a customer to another branch (the move tool,
// db/112). A rare admin operation, so it lives here and not on the customer page.
// Shown to Account Admins and SuperAdmins once the account has two branches.
// Employees and suppliers join this tab later with the same panel.

import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { API_BASE } from '../lib/apiBase'
import BranchMovePanel from '../components/BranchMovePanel'

interface CustomerRow { id: string; name: string; branch_id: string | null; branch_name: string | null; active?: boolean }
interface SupplierRow { id: string; name: string; branches: { branch_id: string; branch_name: string }[] }
interface RecentMove {
  id: string; entity: string; entity_name: string | null; mode: 'all' | 'none' | 'date'; from_date: string | null
  status: string; error: string | null; created_by_name: string | null; created_at: string
  from_branch_name: string | null; to_branch_name: string | null
}

async function get(query: string) {
  const res = await fetch(`${API_BASE}/.netlify/functions/branch-move${query}`, { headers: getAuthHeaders() })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || String(res.status))
  return data
}

export default function TenantAdminMovesTab() {
  const { t } = useTranslation()
  const [entity, setEntity] = useState<'customer' | 'employee' | 'supplier'>('customer')
  const [customers, setCustomers] = useState<CustomerRow[]>([])
  const [employees, setEmployees] = useState<CustomerRow[]>([])
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([])
  const [fromBranch, setFromBranch] = useState('')
  const [recent, setRecent] = useState<RecentMove[]>([])
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [panelKey, setPanelKey] = useState(0)

  async function load() {
    const [c, e, sp, r] = await Promise.all([
      get('?list=customers').catch(() => ({})), get('?list=employees').catch(() => ({})),
      get('?list=suppliers').catch(() => ({})), get('?list=recent').catch(() => ({})),
    ])
    setSuppliers(sp.suppliers || [])
    setCustomers(c.customers || [])
    setEmployees(e.employees || [])
    setRecent(r.moves || [])
  }
  useEffect(() => { load() }, [])

  // Suppliers are shared: listed without a branch; the branch is chosen below.
  const list: CustomerRow[] = entity === 'supplier'
    ? suppliers.map(x => ({ id: x.id, name: x.name, branch_id: null, branch_name: null }))
    : entity === 'employee' ? employees : customers
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? list.filter(c => c.name.toLowerCase().includes(q)) : list
  }, [list, search])
  const selected = list.find(c => c.id === selectedId) ?? null

  return (
    <div className="branch-moves-tab">
      <p className="helper" style={{ marginTop: 0 }}>{t('branchMove.tabDesc')}</p>

      <div className="seg-bar" style={{ marginBottom: 12 }}>
        {(['customer', 'employee', 'supplier'] as const).map(k => (
          <button key={k} type="button" className={entity === k ? 'seg active' : 'seg'}
            onClick={() => { setEntity(k); setSelectedId(''); setSearch(''); setFromBranch('') }}>
            {t(`branchMove.${k}s`)}
          </button>
        ))}
      </div>

      <div className="branch-move__field" style={{ maxWidth: 620 }}>
        <span>{t(`branchMove.${entity}`)}</span>
        <input value={search} placeholder={t('branchMove.searchCustomer')} onChange={e => setSearch(e.target.value)} />
        <select value={selectedId} onChange={e => {
          setSelectedId(e.target.value); setPanelKey(k => k + 1)
          // A supplier with records in one branch only: that is the branch they move from.
          const sup = suppliers.find(x => x.id === e.target.value)
          setFromBranch(sup?.branches.length === 1 ? sup.branches[0].branch_id : '')
        }}>
          <option value="">{t(`branchMove.choose${entity[0].toUpperCase()}${entity.slice(1)}`, { count: matches.length })}</option>
          {matches.map(c => (
            <option key={c.id} value={c.id}>
              {c.name}{entity !== 'supplier' ? ` · ${c.branch_name ?? '—'}` : ''}{c.active === false ? ` (${t('branchMove.inactive')})` : ''}
            </option>
          ))}
        </select>
      </div>

      {entity === 'supplier' && selected && (() => {
        const sup = suppliers.find(x => x.id === selected.id)
        if (!sup || sup.branches.length === 0) return <p className="helper">{t('branchMove.supNothing')}</p>
        return (
          <div className="branch-move__field" style={{ maxWidth: 620, marginTop: 12 }}>
            <span>{t('branchMove.supFromLabel')}</span>
            <select value={fromBranch} onChange={e => { setFromBranch(e.target.value); setPanelKey(k => k + 1) }}>
              {sup.branches.length > 1 && <option value="">{t('branchView.choose')}</option>}
              {sup.branches.map(b => <option key={b.branch_id} value={b.branch_id}>{b.branch_name}</option>)}
            </select>
          </div>
        )
      })()}

      {selected && (entity !== 'supplier' || fromBranch) && (
        <div style={{ marginTop: 16 }}>
          <BranchMovePanel
            key={`${entity}-${panelKey}`}
            entity={entity}
            id={selected.id}
            name={selected.name}
            currentBranchId={entity === 'supplier' ? fromBranch : selected.branch_id}
            onClose={() => setSelectedId('')}
            onMoved={async () => { await load(); setPanelKey(k => k + 1) }}
          />
        </div>
      )}

      {recent.length > 0 && (
        <div className="branch-move__history" style={{ marginTop: 24, maxWidth: 620 }}>
          <strong>{t('branchMove.recent')}</strong>
          <ul>
            {recent.map(m => (
              <li key={m.id}>
                <b>{m.entity_name ?? '—'}</b>{' '}
                {t('branchMove.historyLine', {
                  date: m.created_at.slice(0, 10), from: m.from_branch_name ?? '—', to: m.to_branch_name ?? '—',
                  when: m.mode === 'date' ? m.from_date : t(`branchMove.mode_${m.mode}`), by: m.created_by_name ?? '—',
                })}
                {' '}<span className="helper">{t(`branchMove.status_${m.status}`)}</span>
                {m.error && <div className="branch-move__error">{m.error}</div>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
