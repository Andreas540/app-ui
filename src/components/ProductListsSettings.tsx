// src/components/ProductListsSettings.tsx
// Tenant Admin → Product settings → Categories & variants. Rename or delete the
// values offered on the product form. A rename also renames every product that
// uses the value; a value still in use cannot be deleted (tenant-admin.mjs).

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { API_BASE } from '../lib/apiBase'

type ListType = 'category' | 'subcategory' | 'variant' | 'variant_2'
interface Value { type: ListType; name: string; products: number }

const TYPES: ListType[] = ['category', 'subcategory', 'variant', 'variant_2']
const url = `${API_BASE}/.netlify/functions/tenant-admin`

export default function ProductListsSettings() {
  const { t } = useTranslation()
  const [values, setValues] = useState<Value[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<{ type: ListType; name: string } | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function load() {
    try {
      const res = await fetch(`${url}?action=getProductLists`, { headers: getAuthHeaders() })
      const data = await res.json().catch(() => ({}))
      setFailed(!res.ok)
      setValues(Array.isArray(data.values) ? data.values : [])
    } catch { setFailed(true) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  async function post(body: object) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    return { ok: res.ok, data }
  }

  async function rename(v: Value) {
    const to = draft.trim()
    if (!to || to === v.name) { setEditing(null); return }
    setBusy(true)
    const { ok, data } = await post({ action: 'renameProductListValue', type: v.type, from: v.name, to })
    setBusy(false)
    if (!ok) { alert(data.error === 'NAME_TAKEN' ? t('tenantAdmin.productLists.nameTaken') : t('tenantAdmin.employees.saveFailed')); return }
    setEditing(null)
    load()
  }

  async function remove(v: Value) {
    if (!confirm(t('tenantAdmin.productLists.confirmDelete', { name: v.name }))) return
    setBusy(true)
    const { ok, data } = await post({ action: 'deleteProductListValue', type: v.type, name: v.name })
    setBusy(false)
    if (!ok) { alert(data.error === 'IN_USE' ? t('tenantAdmin.productLists.inUse', { count: data.products }) : t('tenantAdmin.employees.saveFailed')); return }
    load()
  }

  if (loading) return <div className="helper">{t('loading')}</div>
  // Never "None yet" for a list that could not be read.
  if (failed) return <div className="helper">{t('tenantAdmin.productLists.loadFailed')}</div>

  return (
    <div>
      <p className="helper" style={{ marginTop: 0 }}>{t('tenantAdmin.productLists.desc')}</p>
      {TYPES.map(type => {
        const list = values.filter(v => v.type === type)
        return (
          <div key={type} className="product-list">
            <h4 className="product-list__title">{t(`tenantAdmin.productLists.type_${type}`)}</h4>
            {list.length === 0 && <div className="helper">{t('tenantAdmin.productLists.none')}</div>}
            {list.map(v => {
              const isEditing = editing?.type === v.type && editing.name === v.name
              return (
                <div key={v.name} className="product-list__row">
                  {isEditing ? (
                    <input
                      value={draft}
                      autoFocus
                      maxLength={100}
                      onChange={e => setDraft(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') rename(v); if (e.key === 'Escape') setEditing(null) }}
                    />
                  ) : (
                    <span className="product-list__name">{v.name}</span>
                  )}
                  <span className="helper">{t('tenantAdmin.productLists.productCount', { count: v.products })}</span>
                  {isEditing ? (<>
                    <button className="primary" disabled={busy} onClick={() => rename(v)}>{t('save')}</button>
                    <button disabled={busy} onClick={() => setEditing(null)}>{t('cancel')}</button>
                  </>) : (<>
                    <button disabled={busy} onClick={() => { setEditing({ type: v.type, name: v.name }); setDraft(v.name) }}>
                      {t('tenantAdmin.productLists.rename')}
                    </button>
                    <button disabled={busy || v.products > 0} title={v.products > 0 ? t('tenantAdmin.productLists.inUse', { count: v.products }) : undefined} onClick={() => remove(v)}>
                      {t('delete')}
                    </button>
                  </>)}
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
