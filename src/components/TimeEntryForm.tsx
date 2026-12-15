// src/components/TimeEntryForm.tsx
// The time entry form as an inline panel, for Time Reporting (Tenant Admin >
// Employees > Other > Combined). Opens inside an employee's card: empty to add a
// shift, or prefilled under an entry to edit it. Same rules and break builder as the
// Time Entry page, which keeps its own copy until the older layouts are retired.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { clockMinutes, isOvernight, formatLongDate } from '../lib/time'
import { DateInput } from './DateInput'
import { TimeField, parseTime } from './TimeField'
import { API_BASE } from '../lib/apiBase'

/** Which break options this tenant offers (db/76), as break-config.mjs reports them. */
export type BreakOptions = { flexible: boolean; fixed: number[] }

/** The fields of a stored entry the form needs to prefill. */
export type EditableEntry = {
  id: string
  work_date: string
  start_time: string | null
  end_time: string | null
  notes: string | null
}

type BreakRow = {
  id: string
  break_start: string | null
  break_end: string | null
  duration_minutes: number | null
}

type DraftBreak = {
  key: number
  mode: 'add' | 'remove'
  /** 'custom', a fixed length as a string, or — when removing — a stored break's id. */
  option: string
  minutes: string
}

const CONTROL_H = 44

function apiBase() {
  return API_BASE
}

function freshDraftRows(): DraftBreak[] {
  return [{ key: Date.now(), mode: 'add', option: '', minutes: '' }]
}

/** An open break deducts nothing until it is closed, as in the database. */
function breakRowMinutes(b: BreakRow): number {
  if (b.duration_minutes !== null) return Number(b.duration_minutes) || 0
  return clockMinutes(b.break_start, b.break_end) ?? 0
}

function formatHoursMinutes(decimalHours: number): string {
  const totalMinutes = Math.round(decimalHours * 60)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) return `${minutes} min`
  if (minutes === 0) return `${hours} hrs`
  return `${hours} hrs ${minutes} min`
}

/**
 * `entry` set = editing that shift: the date is fixed, because a save is keyed on
 * employee + date and a new date would create a second shift instead of moving it.
 * Without it the form adds one, and picking a date that already has a shift loads
 * that shift, as on the Time Entry page.
 *
 * `onDone(changed)` closes the panel; `changed` says whether anything was stored.
 */
export function TimeEntryForm({ employeeId, entry, defaultDate, breakOptions, onDone }: {
  employeeId: string
  entry?: EditableEntry
  defaultDate: string
  breakOptions: BreakOptions | null
  onDone: (changed: boolean) => void
}) {
  const { t } = useTranslation()
  const editing = Boolean(entry)

  const [workDate, setWorkDate] = useState(entry ? String(entry.work_date).slice(0, 10) : defaultDate)
  const [startTime, setStartTime] = useState(entry ? (entry.start_time || '') : '08:00')
  const [endTime, setEndTime] = useState(entry ? (entry.end_time || '') : '17:00')
  const [endNextDay, setEndNextDay] = useState(entry ? isOvernight(entry.start_time, entry.end_time) : false)
  const [notes, setNotes] = useState(entry?.notes || '')
  const [dayBreaks, setDayBreaks] = useState<BreakRow[]>([])
  const [draftBreaks, setDraftBreaks] = useState<DraftBreak[]>(freshDraftRows)
  const [busy, setBusy] = useState(false)

  // Drops a response for a date that is no longer the one in the form.
  const dayRequestRef = useRef(0)
  // Set once the times or note are typed in after a date change, so the stored
  // shift arriving late does not overwrite what was just entered.
  const touchedRef = useRef(false)
  // Set while the fields hold another date's stored shift, so picking a date with
  // no shift resets them to 08:00-17:00 instead of carrying that shift over.
  const prefilledRef = useRef(false)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [])

  useEffect(() => {
    if (!workDate) return
    const token = ++dayRequestRef.current
    touchedRef.current = false
    loadDayBreaks(token)
    if (!editing) loadDayEntry(token)
    // Pending break rows belong to the date they were built for.
    setDraftBreaks(freshDraftRows())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workDate])

  function dayQuery() {
    return `employee_id=${encodeURIComponent(employeeId)}&from=${encodeURIComponent(workDate)}&to=${encodeURIComponent(workDate)}`
  }

  async function loadDayBreaks(token: number) {
    try {
      const res = await fetch(`${apiBase()}/api/time-entry-breaks?${dayQuery()}`, { headers: getAuthHeaders() })
      if (!res.ok) throw new Error(String(res.status))
      const rows = await res.json()
      if (token === dayRequestRef.current) setDayBreaks(rows)
    } catch (e) {
      console.error('Failed to load breaks:', e)
      if (token === dayRequestRef.current) setDayBreaks([])
    }
  }

  /**
   * A date with no shift leaves what was typed alone (the form is creating one), but
   * resets another date's stored shift to 08:00-17:00.
   */
  async function loadDayEntry(token: number) {
    try {
      const res = await fetch(`${apiBase()}/api/time-entries?${dayQuery()}`, { headers: getAuthHeaders() })
      if (!res.ok) throw new Error(String(res.status))
      const rows: EditableEntry[] = await res.json()
      if (token !== dayRequestRef.current || touchedRef.current) return
      if (rows.length === 0) {
        if (prefilledRef.current) {
          prefilledRef.current = false
          setStartTime('08:00'); setEndTime('17:00'); setEndNextDay(false); setNotes('')
        }
        return
      }
      prefilledRef.current = true
      setStartTime(rows[0].start_time || '')
      setEndTime(rows[0].end_time || '')
      setEndNextDay(isOvernight(rows[0].start_time, rows[0].end_time))
      setNotes(rows[0].notes || '')
    } catch (e) {
      console.error('Failed to load the entry for that date:', e)
    }
  }

  function draftMinutes(row: DraftBreak): number {
    if (row.mode === 'remove') {
      const found = dayBreaks.find(b => b.id === row.option)
      return found ? breakRowMinutes(found) : 0
    }
    const n = Number(row.minutes)
    return Number.isInteger(n) && n > 0 && n <= 720 ? n : 0
  }

  const breakBuilderAvailable = !!breakOptions && (breakOptions.flexible || breakOptions.fixed.length > 0)

  const preview = useMemo(() => {
    // Of the times as read, so a half-typed '83' does not preview as a shift.
    const clocked = clockMinutes(parseTime(startTime), parseTime(endTime))
    const stored = dayBreaks.reduce((sum, b) => sum + breakRowMinutes(b), 0)
    const added = draftBreaks.filter(r => r.mode === 'add').reduce((s, r) => s + draftMinutes(r), 0)
    const removed = draftBreaks.filter(r => r.mode === 'remove').reduce((s, r) => s + draftMinutes(r), 0)
    const breaks = Math.max(stored + added - removed, 0)
    return { clocked, breaks, worked: clocked === null ? null : Math.max(clocked - breaks, 0) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startTime, endTime, dayBreaks, draftBreaks])

  async function applyDraftBreaks(timeEntryId: string): Promise<string[]> {
    if (!breakBuilderAvailable || !timeEntryId) return []
    const errors: string[] = []
    for (const row of draftBreaks.filter(r => r.mode === 'remove' && r.option)) {
      try {
        const res = await fetch(`${apiBase()}/api/time-entry-breaks?id=${encodeURIComponent(row.option)}`, {
          method: 'DELETE', headers: getAuthHeaders(),
        })
        if (!res.ok) errors.push((await res.json().catch(() => ({}))).error || String(res.status))
      } catch (e: unknown) { errors.push(e instanceof Error ? e.message : String(e)) }
    }
    for (const row of draftBreaks.filter(r => r.mode === 'add')) {
      const minutes = draftMinutes(row)
      if (minutes <= 0) continue
      try {
        const res = await fetch(`${apiBase()}/api/time-entry-breaks`, {
          method: 'POST',
          headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'duration', time_entry_id: timeEntryId, minutes }),
        })
        if (!res.ok) errors.push((await res.json().catch(() => ({}))).error || String(res.status))
      } catch (e: unknown) { errors.push(e instanceof Error ? e.message : String(e)) }
    }
    return errors
  }

  async function handleSave() {
    if (!workDate) { alert(t('timeEntry.selectDate')); return }
    if (!startTime || !endTime) { alert(t('timeEntry.enterTimes')); return }
    // Read again here: the field normalises on blur, but Save can be tapped while
    // the cursor is still in it.
    const start = parseTime(startTime)
    const end = parseTime(endTime)
    if (!start || !end) { alert(t('timeEntry.invalidTime')); return }
    if (start === end) { alert(t('timeEntry.sameStartEnd')); return }
    if (!endNextDay && isOvernight(start, end)) { alert(t('timeEntry.endBeforeStart')); return }
    if (endNextDay && !isOvernight(start, end)) { alert(t('timeEntry.nextDayInvalid')); return }
    if (draftBreaks.some(r => r.mode === 'add' && r.option && draftMinutes(r) <= 0)) {
      alert(t('timeEntry.breakMinutesInvalid'))
      return
    }

    setBusy(true)
    try {
      const res = await fetch(`${apiBase()}/api/time-entries`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({
          employee_id: employeeId,
          work_date: workDate,
          start_time: start,
          end_time: end,
          notes: notes.trim() || null,
        }),
      })
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.error || t('timeEntry.saveFailed'))
      }
      const result = await res.json()
      const breakErrors = await applyDraftBreaks(result.id)
      // The times are stored by now, so a break failure is reported, not thrown.
      if (breakErrors.length > 0) alert(t('timeEntry.breakSaveFailed', { error: breakErrors[0] }))
      onDone(true)
    } catch (e: any) {
      alert(e?.message || t('timeEntry.saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete() {
    if (!entry || !confirm(t('timeEntry.confirmDelete'))) return
    setBusy(true)
    try {
      const res = await fetch(`${apiBase()}/api/time-entries?id=${encodeURIComponent(entry.id)}`, {
        method: 'DELETE', headers: getAuthHeaders(),
      })
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.error || t('timeEntry.deleteFailed'))
      }
      onDone(true)
    } catch (e: any) {
      alert(e?.message || t('timeEntry.deleteFailed'))
    } finally {
      setBusy(false)
    }
  }

  function describeBreak(b: BreakRow): string {
    const mins = breakRowMinutes(b)
    if (b.duration_minutes !== null) return `${mins} min (${t('timeEntry.breakEnteredTag')})`
    if (!b.break_end) return `${t('timeEntry.breakRunningTag')} ${b.break_start ?? ''}`
    return `${mins} min (${b.break_start}–${b.break_end})`
  }

  const patchRow = (key: number, patch: Partial<DraftBreak>) =>
    setDraftBreaks(rows => rows.map(r => (r.key === key ? { ...r, ...patch } : r)))

  return (
    <div ref={panelRef} className="inline-entry-form">
      <div className="row row-2col-mobile">
        <div>
          <label>{t('date')}</label>
          {editing ? (
            <div className="inline-entry-form__fixed">{formatLongDate(workDate)}</div>
          ) : (
            <DateInput value={workDate} onChange={v => setWorkDate(v)} style={{ height: CONTROL_H, width: '100%' }} />
          )}
        </div>
        <div>
          <label>{t('timeEntry.clockedTime')}</label>
          <div className="inline-entry-form__fixed" style={{ fontWeight: 600 }}>
            {preview.clocked === null ? '—' : formatHoursMinutes(preview.clocked / 60)}
          </div>
        </div>
      </div>

      {preview.clocked !== null && preview.breaks > 0 && (
        <div style={{ marginTop: 10, fontSize: 13, color: 'var(--text-secondary)' }}>
          <span>{t('timeApproval.clocked')} {formatHoursMinutes(preview.clocked / 60)}</span>
          <span style={{ margin: '0 8px' }}>•</span>
          <span>{t('timeApproval.breaks')} −{formatHoursMinutes(preview.breaks / 60)}</span>
          <span style={{ margin: '0 8px' }}>•</span>
          <span style={{ fontWeight: 600, color: 'var(--text)' }}>
            {t('timeApproval.worked')} {formatHoursMinutes((preview.worked ?? 0) / 60)}
          </span>
        </div>
      )}

      <div style={{ marginTop: 12, display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 12 }}>
        <TimeField
          label={t('timeEntry.startTime')} value={startTime} placeholder="08:00"
          onChange={v => { touchedRef.current = true; setStartTime(v) }}
        />
        <div>
          <TimeField
            label={t('timeEntry.endTime')} value={endTime} placeholder="17:00"
            onChange={v => { touchedRef.current = true; setEndTime(v) }}
          />
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, cursor: 'pointer' }}>
            <input type="checkbox" checked={endNextDay} onChange={e => setEndNextDay(e.target.checked)} />
            {t('timeEntry.nextDay')}
          </label>
        </div>
      </div>

      {breakBuilderAvailable && (
        <div style={{ marginTop: 16 }}>
          <label>{t('timeEntry.breaksHeading')}</label>
          <div style={{ display: 'grid', gap: 8 }}>
            {draftBreaks.map(row => {
              const removable = dayBreaks.filter(
                b => b.id === row.option || !draftBreaks.some(r => r.key !== row.key && r.option === b.id)
              )
              const customSelected = row.mode === 'add' && row.option === 'custom'
              return (
                <div key={row.key} className="break-row">
                  <div className="break-row__head">
                    <div className="seg-bar">
                      {(['add', 'remove'] as const).map(mode => (
                        <button
                          key={mode}
                          type="button"
                          className={row.mode === mode ? 'seg seg--sm active' : 'seg seg--sm'}
                          onClick={() => patchRow(row.key, { mode, option: '', minutes: '' })}
                        >
                          {mode === 'add' ? t('timeEntry.breakAdd') : t('timeEntry.breakRemove')}
                        </button>
                      ))}
                    </div>
                    {draftBreaks.length > 1 && (
                      <button
                        type="button"
                        className="helper link-btn"
                        onClick={() => setDraftBreaks(rows => rows.filter(r => r.key !== row.key))}
                      >
                        – {t('timeEntry.breakDropRow')}
                      </button>
                    )}
                  </div>
                  <div className="break-row__fields">
                    <select
                      value={row.option}
                      onChange={e => {
                        const option = e.target.value
                        patchRow(row.key, {
                          option,
                          minutes: row.mode === 'add' && option !== 'custom' && option !== '' ? option : '',
                        })
                      }}
                      style={{ height: CONTROL_H }}
                    >
                      {row.mode === 'add' ? (
                        <>
                          <option value="">—</option>
                          {breakOptions!.fixed.map(m => <option key={m} value={String(m)}>{m} min</option>)}
                          {breakOptions!.flexible && <option value="custom">{t('timeEntry.breakCustom')}</option>}
                        </>
                      ) : removable.length === 0 ? (
                        <option value="">{t('timeEntry.breakNoneOnDay')}</option>
                      ) : (
                        <>
                          <option value="">{t('timeEntry.breakPickExisting')}</option>
                          {removable.map(b => <option key={b.id} value={b.id}>{describeBreak(b)}</option>)}
                        </>
                      )}
                    </select>
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder={t('timeEntry.breakMinPlaceholder')}
                      value={row.mode === 'remove' ? String(draftMinutes(row) || '') : row.minutes}
                      disabled={!customSelected}
                      onChange={e => patchRow(row.key, { minutes: e.target.value.replace(/\D/g, '').slice(0, 3) })}
                      style={{ height: CONTROL_H, boxSizing: 'border-box', opacity: customSelected ? 1 : 0.5 }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
          <div style={{ marginTop: 6 }}>
            <button
              type="button"
              className="helper link-btn"
              onClick={() => setDraftBreaks(rows => [...rows, { key: Date.now() + rows.length, mode: 'add', option: '', minutes: '' }])}
            >
              + {t('timeEntry.breakAddAnother')}
            </button>
          </div>
        </div>
      )}

      <div style={{ marginTop: 12 }}>
        <label>{t('notesOptional')}</label>
        <input
          type="text"
          placeholder={t('timeEntry.notesPlaceholder')}
          value={notes}
          onChange={e => { touchedRef.current = true; setNotes(e.target.value) }}
          style={{ height: CONTROL_H, width: '100%' }}
        />
      </div>

      <div className="inline-entry-form__actions">
        <button className="primary" onClick={handleSave} disabled={busy}>{t('save')}</button>
        <button onClick={() => onDone(false)} disabled={busy}>{t('cancel')}</button>
        {editing && (
          <button className="inline-entry-form__delete" onClick={handleDelete} disabled={busy}>
            {t('delete')}
          </button>
        )}
      </div>
    </div>
  )
}
