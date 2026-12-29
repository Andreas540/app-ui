// src/components/ProjectField.tsx
// The "Project" field of New order and Edit order (db/126): the order is for one of
// the customer's projects, or none. Shown only when the customer has an open project
// or the order already has one, and the account has not hidden it (Page
// configurations > New / Edit order).

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { API_BASE } from '../lib/apiBase'

export type CustomerProject = { id: string; name: string; code: string | null; status: 'open' | 'closed' }

/** The customer's projects (open and closed; the field offers open ones). */
export function useCustomerProjects(customerId: string | null | undefined): CustomerProject[] {
  const [projects, setProjects] = useState<CustomerProject[]>([])
  useEffect(() => {
    if (!customerId) { setProjects([]); return }
    let alive = true
    fetch(`${API_BASE}/api/projects?customer_id=${customerId}`, { headers: getAuthHeaders() })
      .then(r => r.ok ? r.json() : { projects: [] })
      .then(d => { if (alive) setProjects(d.projects ?? []) })
      .catch(() => { if (alive) setProjects([]) })
    return () => { alive = false }
  }, [customerId])
  return projects
}

export const projectLabel = (p: { name: string; code: string | null }) => p.code ? `${p.code} · ${p.name}` : p.name

export function ProjectField({ projects, value, onChange, height, flush = false }: {
  projects: CustomerProject[]
  value: string | null
  onChange: (id: string | null) => void
  height?: number
  /** No top margin (inside a layout that spaces its fields) */
  flush?: boolean
}) {
  const { t } = useTranslation()
  const offered = projects.filter(p => p.status === 'open' || p.id === value)
  if (offered.length === 0) return null
  return (
    <div style={flush ? undefined : { marginTop: 12 }}>
      <label>{t('projects.field')}</label>
      <select value={value ?? ''} onChange={e => onChange(e.target.value || null)} style={height ? { height } : undefined}>
        <option value="">{t('projects.none')}</option>
        {offered.map(p => (
          <option key={p.id} value={p.id}>
            {projectLabel(p)}{p.status === 'closed' ? ` (${t('projects.closed')})` : ''}
          </option>
        ))}
      </select>
    </div>
  )
}
