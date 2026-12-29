// src/components/CustomerProjectsModal.tsx
// Customer page > Projects (db/126): the customer's projects. Add, rename, give a
// code, close or reopen; remove only while nothing is marked for it (otherwise close
// it). Orders and work log tasks are marked for a project where they are entered.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Modal from './Modal'
import { getAuthHeaders } from '../lib/api'
import { API_BASE } from '../lib/apiBase'

type Project = { id: string; name: string; code: string | null; status: 'open' | 'closed'; orders: number; tasks: number; minutes: number; pos: number }

const fmtHours = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`

async function post(body: object): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(`${API_BASE}/api/projects`, {
    method: 'POST',
    headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  return { ok: res.ok, error: data.error }
}

export default function CustomerProjectsModal({ isOpen, onClose, customerId, customerName }: {
  isOpen: boolean; onClose: () => void; customerId: string; customerName: string
}) {
  const { t } = useTranslation()
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editCode, setEditCode] = useState('')
  const [busy, setBusy] = useState(false)

  async function load() {
    try {
      const r = await fetch(`${API_BASE}/api/projects?customer_id=${customerId}`, { headers: getAuthHeaders() })
      if (!r.ok) throw new Error()
      setProjects((await r.json()).projects ?? []); setFailed(false)
    } catch { setFailed(true) }
  }
  useEffect(() => { if (isOpen) load() }, [isOpen, customerId]) // eslint-disable-line react-hooks/exhaustive-deps

  function explain(error?: string) {
    alert(error === 'PROJECT_NAME_TAKEN' ? t('projects.nameTaken')
      : error === 'PROJECT_IN_USE' ? t('projects.inUse')
      : t('projects.saveFailed'))
  }
  async function run(body: object, after?: () => void) {
    setBusy(true)
    const r = await post(body)
    setBusy(false)
    if (!r.ok) { explain(r.error); return }
    after?.()
    await load()
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`${t('projects.title')} — ${customerName}`}>
      <div className="projects__add">
        <div style={{ flex: 2, minWidth: 0 }}>
          <label>{t('projects.name')}</label>
          <input value={name} onChange={e => setName(e.target.value)} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <label>{t('projects.code')}</label>
          <input value={code} onChange={e => setCode(e.target.value)} />
        </div>
        <button type="button" className="primary" disabled={busy || !name.trim()}
          onClick={() => run({ action: 'create', customer_id: customerId, name, code }, () => { setName(''); setCode('') })}>
          {t('projects.add')}
        </button>
      </div>

      {failed ? <p style={{ color: 'var(--color-error)' }}>{t('projects.loadFailed')}</p>
        : projects === null ? <p className="helper">{t('loading')}</p>
        : projects.length === 0 ? <p className="helper">{t('projects.none_yet')}</p>
        : (
          <div className="projects__list">
            {projects.map(p => {
              const used = p.orders + p.tasks + p.pos > 0
              return (
                <div key={p.id} className={`projects__item${p.status === 'closed' ? ' projects__item--closed' : ''}`}>
                  {editing === p.id ? (
                    <div className="projects__add">
                      <div style={{ flex: 2, minWidth: 0 }}>
                        <label>{t('projects.name')}</label>
                        <input value={editName} autoFocus onChange={e => setEditName(e.target.value)} />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <label>{t('projects.code')}</label>
                        <input value={editCode} onChange={e => setEditCode(e.target.value)} />
                      </div>
                      <button type="button" className="primary" disabled={busy || !editName.trim()}
                        onClick={() => run({ action: 'update', id: p.id, name: editName, code: editCode }, () => setEditing(null))}>
                        {t('save')}
                      </button>
                      <button type="button" disabled={busy} onClick={() => setEditing(null)}>{t('cancel')}</button>
                    </div>
                  ) : (
                    <>
                      <div className="projects__head">
                        <b>{p.code ? `${p.code} · ` : ''}{p.name}</b>
                        {p.status === 'closed' && <span className="helper"> · {t('projects.closed')}</span>}
                      </div>
                      <div className="helper">
                        {t('projects.usage', { orders: p.orders, pos: p.pos, tasks: p.tasks, hours: fmtHours(p.minutes) })}
                      </div>
                      <div className="projects__actions">
                        <button type="button" className="link-btn" disabled={busy}
                          onClick={() => { setEditing(p.id); setEditName(p.name); setEditCode(p.code ?? '') }}>
                          {t('edit')}
                        </button>
                        <button type="button" className="link-btn" disabled={busy}
                          onClick={() => run({ action: 'update', id: p.id, status: p.status === 'open' ? 'closed' : 'open' })}>
                          {p.status === 'open' ? t('projects.close') : t('projects.reopen')}
                        </button>
                        {!used && (
                          <button type="button" className="link-btn" disabled={busy}
                            onClick={() => { if (confirm(t('projects.confirmRemove', { name: p.name }))) run({ action: 'delete', id: p.id }) }}>
                            {t('projects.remove')}
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        )}
      <p className="helper" style={{ marginTop: 12 }}>{t('projects.help')}</p>
    </Modal>
  )
}
