// src/components/ProductionShortages.tsx
// Shortages section on the Production page: register a shortage (free text or a
// material from Recipes) and follow it through Ordered → Shipped → Received.
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { useCurrency } from '../lib/useCurrency'
import { formatShortMonthDayYear } from '../lib/time'
import { API_BASE } from '../lib/apiBase'
import { BranchField, useBranchChoice } from './BranchField'
import { branchErrorKey } from '../lib/branchView'

type Kind = 'misc' | 'material'
type Status = 'ordered' | 'shipped' | 'received'
const STATUSES: Status[] = ['ordered', 'shipped', 'received']

type Shortage = {
  id: string
  kind: Kind
  description: string | null
  material_id: string | null
  material_name: string | null
  qty: string | number | null
  status: Status | null
  created_at: string
}

type Material = { id: string; name: string }

const apiBase = () => (API_BASE)

// Same symbols and colours as supplier and customer orders: an open circle for
// ordered (supplier "pending"), ► for shipped, ✓ for received. Nothing ticked yet →
// the same circle in red, so shortages still needing action stand out.
function StatusIcon({ status, title }: { status: Status | null; title?: string }) {
  if (!status || status === 'ordered') {
    return (
      <span className="shortage-icon" title={title}>
        <span className={status ? 'shortage-icon__circle' : 'shortage-icon__circle shortage-icon__circle--open'} />
      </span>
    )
  }
  const symbol = status === 'received' ? '✓' : '►'
  const color = status === 'received' ? '#10b981' : '#3b82f6'
  return <span className="shortage-icon" style={{ color }} title={title}>{symbol}</span>
}

// Radio buttons that can also be unticked: clicking the ticked one clears it.
function StatusRadios({ name, value, onChange }: { name: string; value: Status | null; onChange: (s: Status | null) => void }) {
  const { t } = useTranslation()
  return (
    <div className="shortage-radios">
      {STATUSES.map(s => (
        <label key={s} className="shortage-radio">
          <input
            type="radio"
            name={name}
            checked={value === s}
            onChange={() => {}}
            onClick={() => onChange(value === s ? null : s)}
          />
          {t(`production.shortageStatus_${s}`)}
        </label>
      ))}
    </div>
  )
}

export default function ProductionShortages({ materials, timezone }: { materials: Material[]; timezone: string }) {
  const { t } = useTranslation()
  const { fmtNumber } = useCurrency()

  const [rows, setRows] = useState<Shortage[]>([])
  const [loading, setLoading] = useState(true)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const [kind, setKind] = useState<Kind>('misc')
  const [description, setDescription] = useState('')
  const [materialId, setMaterialId] = useState('')
  const [qty, setQty] = useState('')
  const [status, setStatus] = useState<Status | null>(null)
  const [saving, setSaving] = useState(false)
  // Branch field on a new shortage: empty and required with several branches in view
  const branch = useBranchChoice()
  const [formErr, setFormErr] = useState<string | null>(null)

  async function load() {
    try {
      const res = await fetch(`${apiBase()}/api/production-shortages`, { headers: getAuthHeaders() })
      if (res.ok) setRows((await res.json()).shortages ?? [])
    } catch (e) {
      console.error('Load shortages error:', e)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  async function save() {
    setFormErr(null)
    if (kind === 'misc' && !description.trim()) { setFormErr(t('production.shortageDescriptionRequired')); return }
    if (kind === 'material' && !materialId) { setFormErr(t('production.shortageMaterialRequired')); return }
    if (branch.missing) { setFormErr(t('branchView.required')); return }
    setSaving(true)
    try {
      const res = await fetch(`${apiBase()}/api/production-shortages`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          branch_id: branch.branchId ?? undefined,
          kind,
          description: kind === 'misc' ? description.trim() : null,
          material_id: kind === 'material' ? materialId : null,
          qty: qty === '' ? null : qty,
          status,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || t('production.shortageSaveFailed'))
      setDescription(''); setMaterialId(''); setQty(''); setStatus(null)
      await load()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const key = branchErrorKey(msg)
      setFormErr(key ? t(key) : msg)
    } finally {
      setSaving(false)
    }
  }

  async function patchStatus(id: string, next: Status | null) {
    const res = await fetch(`${apiBase()}/api/production-shortages?id=${id}`, {
      method: 'PATCH',
      headers: getAuthHeaders(),
      body: JSON.stringify({ status: next }),
    })
    if (!res.ok) throw new Error(t('production.shortageSaveFailed'))
  }

  async function changeRowStatus(id: string, next: Status | null) {
    const prev = rows
    setRows(rs => rs.map(r => (r.id === id ? { ...r, status: next } : r)))
    try {
      await patchStatus(id, next)
    } catch (e) {
      setRows(prev)
      alert(e instanceof Error ? e.message : String(e))
    }
  }

  async function deleteRow(id: string) {
    if (!window.confirm(t('production.shortageConfirmDelete'))) return
    try {
      const res = await fetch(`${apiBase()}/api/production-shortages?id=${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      })
      if (!res.ok) throw new Error(t('production.shortageDeleteFailed'))
      setRows(rs => rs.filter(r => r.id !== id))
      setExpandedId(null)
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e))
    }
  }

  const createdDate = (ts: string) =>
    formatShortMonthDayYear(new Date(ts).toLocaleDateString('en-CA', { timeZone: timezone }))

  const fmtQty = (q: Shortage['qty']) => {
    if (q === null || q === '') return ''
    const n = Number(q)
    return fmtNumber(n, Number.isInteger(n) ? 0 : 2)
  }

  return (
    <div style={{ marginTop: 12 }}>
      {branch.shown && <div style={{ marginTop: -12, marginBottom: 12 }}><BranchField choice={branch} /></div>}
      {/* Kind */}
      <div className="shortage-radios">
        {(['misc', 'material'] as const).map(k => (
          <label key={k} className="shortage-radio">
            <input type="radio" name="shortage-kind" checked={kind === k} onChange={() => { setKind(k); setFormErr(null) }} />
            {k === 'misc' ? t('production.shortageMisc') : t('production.shortageMaterials')}
          </label>
        ))}
      </div>

      {/* What + qty */}
      <div className="shortage-input-row">
        {kind === 'misc' ? (
          <input
            type="text"
            placeholder={t('production.shortageDescriptionPlaceholder')}
            value={description}
            onChange={e => setDescription(e.target.value)}
          />
        ) : (
          <select value={materialId} onChange={e => setMaterialId(e.target.value)}>
            <option value="">
              {materials.length ? t('production.shortageSelectMaterial') : t('production.shortageNoMaterials')}
            </option>
            {materials.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        )}
        <input
          type="number"
          min="0"
          step="0.01"
          inputMode="decimal"
          placeholder={t('production.shortageQtyPlaceholder')}
          value={qty}
          onChange={e => setQty(e.target.value)}
        />
      </div>

      {/* Status */}
      <StatusRadios name="shortage-new-status" value={status} onChange={setStatus} />

      {formErr && <p style={{ color: 'var(--color-error)', margin: '8px 0 0' }}>{formErr}</p>}

      <div style={{ marginTop: 12 }}>
        <button className="primary" onClick={save} disabled={saving}>
          {saving ? t('saving') : t('save')}
        </button>
      </div>

      {/* List, newest first */}
      <div className="shortage-list">
        {loading ? (
          <p className="helper">{t('loading')}</p>
        ) : rows.length === 0 ? (
          <p className="helper">{t('production.shortageNone')}</p>
        ) : rows.map(r => {
          const open = expandedId === r.id
          const name = r.kind === 'material' ? (r.material_name ?? '—') : r.description
          return (
            <div key={r.id} className="shortage-item">
              <div className="shortage-item__head" onClick={() => setExpandedId(open ? null : r.id)}>
                <StatusIcon status={r.status} title={t(r.status ? `production.shortageStatus_${r.status}` : 'production.shortageStatus_none')} />
                <span className="shortage-item__name">{name}</span>
                <span className="shortage-item__qty">{fmtQty(r.qty)}</span>
                <span className="helper shortage-item__date">{createdDate(r.created_at)}</span>
              </div>
              {open && (
                <div className="shortage-item__body">
                  <StatusRadios name={`shortage-status-${r.id}`} value={r.status} onChange={s => changeRowStatus(r.id, s)} />
                  <button type="button" className="helper link-btn shortage-item__delete" onClick={() => deleteRow(r.id)}>
                    {t('delete')}
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
