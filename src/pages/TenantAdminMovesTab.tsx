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
  const [entity, setEntity] = useState<'customer' | 'employee'>('customer')
  const [customers, setCustomers] = useState<CustomerRow[]>([])
  const [employees, setEmployees] = useState<CustomerRow[]>([])
  const [recent, setRecent] = useState<RecentMove[]>([])
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [panelKey, setPanelKey] = useState(0)

  async function load() {
    const [c, e, r] = await Promise.all([
      get('?list=customers').catch(() => ({})), get('?list=employees').catch(() => ({})), get('?list=recent').catch(() => ({})),
    ])
    setCustomers(c.customers || [])
    setEmployees(e.employees || [])
    setRecent(r.moves || [])
  }
  useEffect(() => { load() }, [])

  const list = entity === 'employee' ? employees : customers
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? list.filter(c => c.name.toLowerCase().includes(q)) : list
  }, [list, search])
  const selected = list.find(c => c.id === selectedId) ?? null

  return (
    <div className="branch-moves-tab">
      <p className="helper" style={{ marginTop: 0 }}>{t('branchMove.tabDesc')}</p>

      <div className="seg-bar" style={{ marginBottom: 12 }}>
        {(['customer', 'employee'] as const).map(k => (
          <button key={k} type="button" className={entity === k ? 'seg active' : 'seg'}
            onClick={() => { setEntity(k); setSelectedId(''); setSearch('') }}>
            {t(k === 'customer' ? 'branchMove.customers' : 'branchMove.employees')}
          </button>
        ))}
      </div>

      <div className="branch-move__field" style={{ maxWidth: 620 }}>
        <span>{t(entity === 'customer' ? 'branchMove.customer' : 'branchMove.employee')}</span>
        <input value={search} placeholder={t('branchMove.searchCustomer')} onChange={e => setSearch(e.target.value)} />
        <select value={selectedId} onChange={e => { setSelectedId(e.target.value); setPanelKey(k => k + 1) }}>
          <option value="">{t(entity === 'customer' ? 'branchMove.chooseCustomer' : 'branchMove.chooseEmployee', { count: matches.length })}</option>
          {matches.map(c => (
            <option key={c.id} value={c.id}>
              {c.name} · {c.branch_name ?? '—'}{c.active === false ? ` (${t('branchMove.inactive')})` : ''}
            </option>
          ))}
        </select>
      </div>

      {selected && (
        <div style={{ marginTop: 16 }}>
          <BranchMovePanel
            key={`${entity}-${panelKey}`}
            entity={entity}
            id={selected.id}
            name={selected.name}
            currentBranchId={selected.branch_id}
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
