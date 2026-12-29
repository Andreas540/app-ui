// src/components/WorkLogTab.tsx
// The Work log tab of the external employee page (db/125): what this person did for
// which customer on a day. Each task: customer, its project if the customer has
// projects (db/126), a free description, time (a
// start/stop clock or typed hours), billable or not, and a rate. A record of work
// done; nothing here reaches Time approval, payroll or salary.
//
// Server: netlify/functions/employee-work-log.mjs (the employee session cookie).
// Saved as you go: a choice at once, typed text when the field is left.

import { useEffect, useRef, useState } from 'react'
import { API_BASE } from '../lib/apiBase'

type Customer = { id: string; name: string }
type Project = { id: string; customer_id: string; name: string; code: string | null; status: 'open' | 'closed' }
type Entry = {
  id: string
  customer_id: string
  project_id: string | null
  description: string | null
  minutes: number
  billable: boolean
  rate: number | null
  /** Seconds the clock has run, when it is running (from the server at load) */
  running_seconds: number | null
  timer_started_at: string | null
  /** On an order (billed from the customer's Time report): read only here */
  billed: boolean
}

const STR = {
  en: {
    date: 'Date', today: 'Today', prev: 'Previous day', next: 'Next day',
    customer: 'Customer', chooseCustomer: 'Choose customer…', description: 'What was done',
    project: 'Project', noProject: 'No project', closed: 'closed', billed: 'Billed — no longer changes here',
    hours: 'Hours', start: 'Start', stop: 'Stop', running: 'Running',
    billable: 'Billable', rate: 'Rate / hour', amount: 'Amount',
    addTask: '+ Add task', remove: 'Remove', confirmRemove: 'Remove this task?',
    dayTotal: 'Day total', billableTotal: 'Billable',
    none: 'No tasks for this day yet.', loadFailed: 'Could not load the work log.',
    saveFailed: 'Could not save. Please try again.', hoursHint: 'e.g. 1.5 or 1:30',
    noCustomers: 'There are no customers to log work for.',
  },
  es: {
    date: 'Fecha', today: 'Hoy', prev: 'Día anterior', next: 'Día siguiente',
    customer: 'Cliente', chooseCustomer: 'Elige cliente…', description: 'Qué se hizo',
    project: 'Proyecto', noProject: 'Sin proyecto', closed: 'cerrado', billed: 'Facturada — ya no se cambia aquí',
    hours: 'Horas', start: 'Iniciar', stop: 'Detener', running: 'En curso',
    billable: 'Facturable', rate: 'Tarifa / hora', amount: 'Importe',
    addTask: '+ Añadir tarea', remove: 'Quitar', confirmRemove: '¿Quitar esta tarea?',
    dayTotal: 'Total del día', billableTotal: 'Facturable',
    none: 'Aún no hay tareas para este día.', loadFailed: 'No se pudo cargar el registro.',
    saveFailed: 'No se pudo guardar. Inténtalo de nuevo.', hoursHint: 'p. ej. 1.5 o 1:30',
    noCustomers: 'No hay clientes para registrar trabajo.',
  },
}

/** "1.5", "1,5" or "1:30" → minutes; '' → 0; anything else → null. */
function parseHours(s: string): number | null {
  const v = s.trim()
  if (!v) return 0
  const hm = v.match(/^(\d{1,2}):([0-5]\d)$/)
  if (hm) return Number(hm[1]) * 60 + Number(hm[2])
  const n = Number(v.replace(',', '.'))
  return Number.isFinite(n) && n >= 0 && n <= 24 ? Math.round(n * 60) : null
}
const fmtHours = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`
const fmtClock = (sec: number) => {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}
const addDays = (ymd: string, n: number) => {
  const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

async function call(method: 'GET' | 'POST', query = '', body?: object) {
  const res = await fetch(`${API_BASE}/api/employee-work-log${query}`, {
    // The employee session cookie; never a cached answer (as the page's other calls)
    method, credentials: 'include', cache: 'no-store',
    headers: { 'cache-control': 'no-store', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || String(res.status))
  return data
}

export default function WorkLogTab({ lang }: { lang: 'en' | 'es' }) {
  const t = STR[lang] ?? STR.en
  const [today, setToday] = useState<string | null>(null)
  const [date, setDate] = useState<string | null>(null)
  const [customers, setCustomers] = useState<Customer[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [entries, setEntries] = useState<Entry[]>([])
  const [lastRates, setLastRates] = useState<Record<string, number>>({})
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  // A task being added: shown at once, saved when its customer is chosen
  const [draft, setDraft] = useState(false)
  // Local clock for running timers: where each one started, by this browser's clock
  const startedRef = useRef<Record<string, number>>({})
  const [, tick] = useState(0)

  async function load(d: string | null = date) {
    try {
      const data = await call('GET', d ? `?date=${d}` : '')
      setToday(data.today); setDate(data.date)
      setCustomers(data.customers ?? [])
      setProjects(data.projects ?? [])
      setLastRates(data.lastRates ?? {})
      const list: Entry[] = data.entries ?? []
      const now = Date.now()
      startedRef.current = {}
      for (const e of list) if (e.timer_started_at && e.running_seconds != null) startedRef.current[e.id] = now - e.running_seconds * 1000
      setEntries(list)
      setFailed(false)
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { load(null) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Tick once a second while a clock runs
  const anyRunning = entries.some(e => e.timer_started_at)
  useEffect(() => {
    if (!anyRunning) return
    const id = window.setInterval(() => tick(n => n + 1), 1000)
    return () => window.clearInterval(id)
  }, [anyRunning])

  async function act(body: object) {
    try { await call('POST', '', body) } catch { alert(t.saveFailed) }
    await load()
  }

  if (loading) return <p className="helper">…</p>
  if (failed) return <p style={{ color: 'var(--color-error)' }}>{t.loadFailed}</p>
  if (!date) return null

  const runningSeconds = (e: Entry) => e.timer_started_at && startedRef.current[e.id] != null
    ? Math.max(0, Math.floor((Date.now() - startedRef.current[e.id]) / 1000)) : 0
  const minutesNow = (e: Entry) => e.minutes + Math.floor(runningSeconds(e) / 60)
  const totalMin = entries.reduce((s, e) => s + minutesNow(e), 0)
  const billableMin = entries.filter(e => e.billable).reduce((s, e) => s + minutesNow(e), 0)
  const billableAmount = entries.filter(e => e.billable && e.rate != null).reduce((s, e) => s + (minutesNow(e) / 60) * (e.rate ?? 0), 0)
  const money = (n: number) => n.toFixed(2)
  const customerName = (id: string) => customers.find(c => c.id === id)?.name ?? '—'

  return (
    <div className="worklog">
      {/* Day */}
      <div className="worklog__day">
        <button type="button" aria-label={t.prev} onClick={() => load(addDays(date, -1))}>‹</button>
        <input type="date" value={date} aria-label={t.date} onChange={e => e.target.value && load(e.target.value)} />
        <button type="button" aria-label={t.next} onClick={() => load(addDays(date, 1))}>›</button>
        {today && date !== today && <button type="button" onClick={() => load(today)}>{t.today}</button>}
      </div>

      {customers.length === 0 && <p className="helper">{t.noCustomers}</p>}
      {entries.length === 0 && !draft && customers.length > 0 && <p className="helper">{t.none}</p>}

      {entries.map(e => (
        <TaskCard key={e.id} e={e} t={t} customers={customers}
          projects={projects.filter(p => p.customer_id === e.customer_id && (p.status === 'open' || p.id === e.project_id))}
          runningSeconds={runningSeconds(e)} minutesNow={minutesNow(e)}
          onChange={patch => act({ action: 'update', id: e.id, ...patch })}
          onStart={() => act({ action: 'start', id: e.id })}
          onStop={() => act({ action: 'stop', id: e.id })}
          onRemove={() => { if (confirm(t.confirmRemove)) act({ action: 'delete', id: e.id }) }}
          money={money} customerName={customerName}
        />
      ))}

      {draft && (
        <div className="worklog__task">
          <label>{t.customer}</label>
          <select autoFocus defaultValue="" onChange={e => {
            const customer_id = e.target.value
            if (!customer_id) return
            setDraft(false)
            act({ action: 'create', work_date: date, customer_id, rate: lastRates[customer_id] ?? null })
          }}>
            <option value="">{t.chooseCustomer}</option>
            {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button type="button" className="link-btn helper" style={{ marginTop: 8 }} onClick={() => setDraft(false)}>{t.remove}</button>
        </div>
      )}

      {customers.length > 0 && !draft && (
        <button type="button" className="primary worklog__add" onClick={() => setDraft(true)}>{t.addTask}</button>
      )}

      {entries.length > 0 && (
        <div className="worklog__totals">
          <span>{t.dayTotal}: <b>{fmtHours(totalMin)}</b></span>
          <span>{t.billableTotal}: <b>{fmtHours(billableMin)}</b>{billableAmount > 0 ? <> · <b>{money(billableAmount)}</b></> : null}</span>
        </div>
      )}
    </div>
  )
}

function TaskCard({ e, t, customers, projects, runningSeconds, minutesNow, onChange, onStart, onStop, onRemove, money }: {
  e: Entry
  t: typeof STR.en
  customers: Customer[]
  /** The task's customer's projects that can be chosen */
  projects: Project[]
  runningSeconds: number
  minutesNow: number
  onChange: (patch: object) => void
  onStart: () => void
  onStop: () => void
  onRemove: () => void
  money: (n: number) => string
  customerName: (id: string) => string
}) {
  const running = !!e.timer_started_at
  const [desc, setDesc] = useState(e.description ?? '')
  const [hours, setHours] = useState(fmtHours(e.minutes))
  const [rate, setRate] = useState(e.rate != null ? String(e.rate) : '')
  useEffect(() => { setHours(fmtHours(e.minutes)) }, [e.minutes])
  const amount = e.billable && e.rate != null ? (minutesNow / 60) * e.rate : null

  return (
    <div className={`worklog__task${running ? ' worklog__task--running' : ''}`}>
      {e.billed && <p className="helper worklog__billed">{t.billed}</p>}
      <fieldset className="worklog__fields" disabled={e.billed}>
      <div className="worklog__row">
        <div style={{ flex: 1, minWidth: 0 }}>
          <label>{t.customer}</label>
          <select value={e.customer_id} onChange={ev => onChange({ customer_id: ev.target.value })}>
            {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
      </div>
      {projects.length > 0 && (
        <>
          <label style={{ marginTop: 8 }}>{t.project}</label>
          <select value={e.project_id ?? ''} onChange={ev => onChange({ project_id: ev.target.value || null })}>
            <option value="">{t.noProject}</option>
            {projects.map(p => (
              <option key={p.id} value={p.id}>
                {p.code ? `${p.code} · ` : ''}{p.name}{p.status === 'closed' ? ` (${t.closed})` : ''}
              </option>
            ))}
          </select>
        </>
      )}
      <label style={{ marginTop: 8 }}>{t.description}</label>
      <textarea rows={2} value={desc} onChange={ev => setDesc(ev.target.value)}
        onBlur={() => { if (desc !== (e.description ?? '')) onChange({ description: desc }) }} />

      <div className="worklog__row" style={{ marginTop: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <label>{t.hours}</label>
          {running ? (
            <div className="worklog__clock" aria-live="polite">{t.running} {fmtClock(e.minutes * 60 + runningSeconds)}</div>
          ) : (
            <input inputMode="decimal" value={hours} placeholder={t.hoursHint} onChange={ev => setHours(ev.target.value)}
              onBlur={() => {
                const m = parseHours(hours)
                if (m === null) { setHours(fmtHours(e.minutes)); return }
                if (m !== e.minutes) onChange({ minutes: m })
                else setHours(fmtHours(e.minutes))
              }} />
          )}
        </div>
        <button type="button" className={running ? 'worklog__stop' : 'primary'} onClick={running ? onStop : onStart}>
          {running ? t.stop : t.start}
        </button>
      </div>

      <div className="worklog__row" style={{ marginTop: 8 }}>
        <label className="worklog__check">
          <input type="checkbox" checked={e.billable} onChange={ev => onChange({ billable: ev.target.checked })} />
          {t.billable}
        </label>
        <div style={{ flex: 1, minWidth: 0 }}>
          <label>{t.rate}</label>
          <input inputMode="decimal" value={rate} onChange={ev => setRate(ev.target.value)}
            onBlur={() => {
              const v = rate.trim().replace(',', '.')
              const n = v === '' ? null : Number(v)
              if (n !== null && (!Number.isFinite(n) || n < 0)) { setRate(e.rate != null ? String(e.rate) : ''); return }
              if (n !== e.rate) onChange({ rate: n })
            }} />
        </div>
      </div>

      <div className="worklog__foot">
        {amount != null ? <span className="helper">{t.amount}: <b>{money(amount)}</b></span> : <span />}
        {!e.billed && <button type="button" className="link-btn helper" onClick={onRemove}>{t.remove}</button>}
      </div>
      </fieldset>
    </div>
  )
}
