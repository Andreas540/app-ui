import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'

interface CashReporter { id: string; name: string; can_report_cash: boolean; can_edit_cash: boolean; can_view_earlier_cash: boolean; is_admin: boolean }

function apiBase() { return import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : '' }

export default function TenantAdminCashTab() {
  const { t } = useTranslation()
  const [users, setUsers]     = useState<CashReporter[]>([])
  const [checked, setChecked] = useState<Set<string>>(new Set())
  // May edit and delete their own entries. Admins always may, so theirs is fixed.
  const [editors, setEditors] = useState<Set<string>>(new Set())
  // May look back at earlier weeks of their own entries. Admins always may.
  const [earlier, setEarlier] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [saving, setSaving]   = useState(false)
  const [saved, setSaved]     = useState(false)

  useEffect(() => {
    fetch(`${apiBase()}/.netlify/functions/tenant-admin?action=getCashReporters`, { headers: getAuthHeaders() })
      .then(r => r.json())
      .then(data => {
        const list: CashReporter[] = data.users ?? []
        setUsers(list)
        setChecked(new Set(list.filter(u => u.can_report_cash).map(u => u.id)))
        setEditors(new Set(list.filter(u => u.can_edit_cash !== false).map(u => u.id)))
        setEarlier(new Set(list.filter(u => u.can_view_earlier_cash === true).map(u => u.id)))
      })
      .finally(() => setLoading(false))
  }, [])

  function toggleEditor(id: string) {
    setEditors(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
    setSaved(false)
  }

  function toggleEarlier(id: string) {
    setEarlier(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
    setSaved(false)
  }

  function toggle(id: string) {
    setChecked(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
    setSaved(false)
  }

  async function save() {
    setSaving(true)
    try {
      await fetch(`${apiBase()}/.netlify/functions/tenant-admin`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        // Admins are always saved as editors, so the flag is right if they lose the role.
        body: JSON.stringify({
          action: 'setCashReporters',
          userIds: [...checked],
          editorIds: users.filter(u => u.is_admin || editors.has(u.id)).map(u => u.id),
          earlierIds: users.filter(u => u.is_admin || earlier.has(u.id)).map(u => u.id),
        }),
      })
      setSaved(true)
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <div style={{ color: 'var(--muted)', fontSize: 14 }}>{t('loading')}</div>

  return (
    <div>
      <p style={{ marginTop: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
        {t('tenantAdmin.cash.desc')}
      </p>

      {users.length === 0 ? (
        <p style={{ fontSize: 14, color: 'var(--muted)' }}>{t('tenantAdmin.cash.noUsers')}</p>
      ) : (
        <div className="cash-rights">
          <div className="cash-rights__head">
            <span />
            <span>{t('tenantAdmin.cash.colRegister')}</span>
            <span>{t('tenantAdmin.cash.colEdit')}</span>
            <span>{t('tenantAdmin.cash.colEarlier')}</span>
          </div>
          {users.map(u => (
            <div key={u.id} className="cash-rights__row">
              <span>{u.name}</span>
              <input
                type="checkbox"
                aria-label={`${u.name}: ${t('tenantAdmin.cash.colRegister')}`}
                checked={checked.has(u.id)}
                onChange={() => toggle(u.id)}
              />
              <input
                type="checkbox"
                aria-label={`${u.name}: ${t('tenantAdmin.cash.colEdit')}`}
                title={u.is_admin ? t('tenantAdmin.cash.adminAlwaysEdits') : undefined}
                checked={u.is_admin || editors.has(u.id)}
                disabled={u.is_admin}
                onChange={() => toggleEditor(u.id)}
              />
              <input
                type="checkbox"
                aria-label={`${u.name}: ${t('tenantAdmin.cash.colEarlier')}`}
                title={u.is_admin ? t('tenantAdmin.cash.adminAlwaysEarlier') : undefined}
                checked={u.is_admin || earlier.has(u.id)}
                disabled={u.is_admin}
                onChange={() => toggleEarlier(u.id)}
              />
            </div>
          ))}
        </div>
      )}

      <button
        className="primary"
        onClick={save}
        disabled={saving || users.length === 0}
        style={{ height: 36, padding: '0 20px', fontSize: 14 }}
      >
        {saved ? t('tenantAdmin.cash.saved') : saving ? t('saving') : t('save')}
      </button>
    </div>
  )
}
