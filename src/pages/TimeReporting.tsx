// src/pages/TimeReporting.tsx
// Time Approval and Time Entry as one list: Tenant Admin > Employees > Other >
// Combined. Served at /time-approval. Each employee's card approves, edits and adds
// shifts in place, with the entry form (TimeEntryForm) opening inside the card.
// Built beside the two older layouts so they can be compared; when this one is
// kept, TimeApproval, TimeEntry's app mode and TimeApprovalEntryPage can go.
import { useEffect, useState, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { useCurrency } from '../lib/useCurrency'
import {
  formatLongDate, formatDate, formatMonthYear, todayYMD,
  addDaysYMD, addMonthsYMD, weekStartYMD, weekEndYMD, monthStartYMD, monthEndYMD,
  clockMinutes, formatShiftEnd,
} from '../lib/time'
import { useLocale } from '../contexts/LocaleContext'
import { DateInput } from '../components/DateInput'
import { RefreshIcon } from '../components/RefreshIcon'
import { TimeEntryForm, type BreakOptions } from '../components/TimeEntryForm'
import { API_BASE } from '../lib/apiBase'

type PeriodMode = 'day' | 'week' | 'month' | 'custom'
const PERIOD_MODES: PeriodMode[] = ['day', 'week', 'month', 'custom']
const WEEKS_BACK = 13
const MONTHS_BACK = 13

type TimeEntry = {
  id: string
  employee_id: string
  employee_name: string
  work_date: string
  start_time: string
  end_time: string
  total_hours: number | null
  /** Unpaid break minutes, already deducted from total_hours by the database. */
  break_minutes: number | null
  salary: number | null
  approved: boolean
  approved_by: string | null
  approved_at: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

type Employee = {
  id: string
  name: string
  employee_code: string | null
  job_title: string | null
  hour_salary: number | string | null
}

/** Sort keys (db/80); the tenant default is set in Tenant Admin > Employees > Other. */
type ApprovalSort = 'name' | 'code' | 'salary' | 'role' | 'recent'
const APPROVAL_SORTS: ApprovalSort[] = ['name', 'code', 'salary', 'role', 'recent']

/**
 * What the list is showing. The filter fields are a draft: Search copies them here
 * and resets the fields to the default, so the next search starts clean while these
 * results stay on screen and editable. Saves and approvals reload this, not the draft.
 */
type AppliedSearch = {
  employeeId: string
  role: string
  mode: PeriodMode
  from: string        // '' = open start
  to: string
  /** How the period reads in the Showing line: "This week", "October 2026", … */
  periodLabel: string
}

/** Which form is open: adding for an employee, or editing one entry. One at a time. */
type FormTarget = { employeeId: string; entryId: string | null }

function apiBase() {
  return API_BASE
}

type Stats = {
  clockedHours: number
  breakMinutes: number
  totalHours: number
  totalEarnings: number
  approvedHours: number
  approvedEarnings: number
  pendingHours: number
  pendingCount: number
}

/**
 * The Summary figures for a set of entries: the whole search, or one employee's
 * card. Only breaks on entries that contributed hours count, and the clock span is
 * measured rather than worked + breaks (see TimeApproval for why).
 */
function computeStats(entries: TimeEntry[]): Stats {
  const totalHours = entries.reduce((sum, e) => sum + (e.total_hours || 0), 0)
  const approved = entries.filter(e => e.approved)
  const approvedHours = approved.reduce((sum, e) => sum + (e.total_hours || 0), 0)
  return {
    clockedHours: entries.reduce((sum, e) => sum + (clockMinutes(e.start_time, e.end_time) ?? 0), 0) / 60,
    breakMinutes: entries.reduce((sum, e) => sum + (e.total_hours === null ? 0 : (Number(e.break_minutes) || 0)), 0),
    totalHours,
    totalEarnings: entries.reduce((sum, e) => sum + (e.salary || 0), 0),
    approvedHours,
    approvedEarnings: approved.reduce((sum, e) => sum + (e.salary || 0), 0),
    pendingHours: totalHours - approvedHours,
    pendingCount: entries.length - approved.length,
  }
}

/** Compact duration for the entry rows: 8h 45m, 9h, 30m. */
function formatShort(totalMinutes: number): string {
  const m = Math.round(totalMinutes)
  const h = Math.floor(m / 60)
  const r = m % 60
  if (h === 0) return `${r}m`
  return r === 0 ? `${h}h` : `${h}h ${r}m`
}

function formatHoursMinutes(decimalHours: number): string {
  const totalMinutes = Math.round(decimalHours * 60)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) return `${minutes} min`
  if (minutes === 0) return `${hours} hrs`
  return `${hours} hrs ${minutes} min`
}

export default function TimeReporting() {
  const { t } = useTranslation()
  const { fmtMoney } = useCurrency()
  const { timezone } = useLocale()

  const [timeEntries, setTimeEntries] = useState<TimeEntry[]>([])
  const [employees, setEmployees] = useState<Employee[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)

  const [selectedEmployeeId, setSelectedEmployeeId] = useState('all')
  const [selectedRole, setSelectedRole] = useState('all')
  const [showApproved, setShowApproved] = useState(false)
  const [periodMode, setPeriodMode] = useState<PeriodMode>('week')
  const [selectedDay, setSelectedDay] = useState('')
  const [selectedWeek, setSelectedWeek] = useState('')   // Monday of the chosen week
  const [selectedMonth, setSelectedMonth] = useState('') // 1st of the chosen month
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  // Advisory here; the approve endpoint enforces it.
  const [excludedEmployeeIds, setExcludedEmployeeIds] = useState<Set<string>>(new Set())
  const [sortBy, setSortBy] = useState<ApprovalSort>('name')
  const [sortDesc, setSortDesc] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [breakOptions, setBreakOptions] = useState<BreakOptions | null>(null)
  const [formTarget, setFormTarget] = useState<FormTarget | null>(null)
  const [summaryOpen, setSummaryOpen] = useState(true)
  const [applied, setApplied] = useState<AppliedSearch>(() => defaultSearch())
  // Search scrolls the Summary to the top once the results are in, so the list
  // fills the screen below it rather than the filters that were just used.
  const summaryRef = useRef<HTMLDivElement>(null)
  const scrollAfterLoadRef = useRef(false)

  const today = todayYMD(timezone)

  const weekOptions = useMemo(() => {
    const thisWeek = weekStartYMD(today)
    return Array.from({ length: WEEKS_BACK }, (_, i) => addDaysYMD(thisWeek, -7 * i))
  }, [today])

  const monthOptions = useMemo(() => {
    const thisMonth = monthStartYMD(today)
    return Array.from({ length: MONTHS_BACK }, (_, i) => addMonthsYMD(thisMonth, -i))
  }, [today])

  /** The window a fixed period selects (Custom excluded). */
  function periodRange(mode: Exclude<PeriodMode, 'custom'>): { from: string; to: string } {
    if (mode === 'day') { const d = selectedDay || today; return { from: d, to: d } }
    if (mode === 'month') { const from = selectedMonth || monthStartYMD(today); return { from, to: monthEndYMD(from) } }
    const from = selectedWeek || weekStartYMD(today)
    return { from, to: weekEndYMD(from) }
  }

  // The range the filter fields currently describe (applied only on Search).
  const { rangeFrom, rangeTo } = useMemo(() => {
    if (periodMode !== 'custom') {
      const r = periodRange(periodMode)
      return { rangeFrom: r.from, rangeTo: r.to }
    }
    // A To on its own: everything up to it ('' sends no 'from'). A From on its own:
    // that date onwards. Entered backwards: read as the range they meant.
    if (!customFrom) return { rangeFrom: '', rangeTo: customTo || today }
    let from = customFrom
    let to = customTo || today
    if (from > to) [from, to] = [to, from]
    return { rangeFrom: from, rangeTo: to }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodMode, selectedDay, selectedWeek, selectedMonth, customFrom, customTo, today])

  function changePeriodMode(mode: PeriodMode) {
    // Custom starts from the period that was showing, so switching does not jump to
    // an empty or open-ended range.
    if (mode === 'custom' && periodMode !== 'custom') {
      const r = periodRange(periodMode)
      setCustomFrom(r.from)
      setCustomTo(r.to)
    }
    setPeriodMode(mode)
  }

  /** All employees, all roles, this week. Uses todayYMD directly: runs before `today`'s render. */
  function defaultSearch(): AppliedSearch {
    const from = weekStartYMD(todayYMD(timezone))
    return {
      employeeId: 'all', role: 'all', mode: 'week', from, to: weekEndYMD(from),
      periodLabel: t('timeEntry.thisWeek'),
    }
  }

  function draftPeriodLabel(): string {
    if (periodMode === 'day') return formatLongDate(rangeFrom)
    if (periodMode === 'month') return formatMonthYear(rangeFrom)
    if (periodMode === 'week') {
      const i = weekOptions.indexOf(rangeFrom)
      if (i === 0) return t('timeEntry.thisWeek')
      if (i === 1) return t('timeEntry.lastWeek')
    }
    return `${rangeFrom ? formatDate(rangeFrom) : '…'} – ${formatDate(rangeTo)}`
  }

  function resetFilters() {
    setSelectedEmployeeId('all')
    setSelectedRole('all')
    setPeriodMode('week')
    setSelectedDay('')
    setSelectedWeek('')
    setSelectedMonth('')
    setCustomFrom('')
    setCustomTo('')
  }

  function handleSearch() {
    setApplied({
      employeeId: selectedEmployeeId, role: selectedRole, mode: periodMode,
      from: rangeFrom, to: rangeTo, periodLabel: draftPeriodLabel(),
    })
    setFormTarget(null)
    resetFilters()
    scrollAfterLoadRef.current = true
  }


  useEffect(() => {
    loadEmployees()
    loadMyExclusions()
    loadDefaultSort()
  }, [])

  // Break options are the employee's branch's (branch model step 3), so they are
  // read for the employee whose time is being entered, when the form opens.
  const formEmployeeId = formTarget?.employeeId ?? null
  useEffect(() => {
    if (formEmployeeId) loadBreakOptions(formEmployeeId)
  }, [formEmployeeId])

  useEffect(() => {
    loadTimeEntries()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied])

  async function loadDefaultSort() {
    try {
      const res = await fetch(`${apiBase()}/api/time-entries?approval_sort=true`, { headers: getAuthHeaders() })
      if (!res.ok) return
      const data = await res.json()
      if (APPROVAL_SORTS.includes(data.sort)) setSortBy(data.sort)
      setSortDesc(data.desc === true)
    } catch { /* stays on name, ascending */ }
  }

  async function loadMyExclusions() {
    try {
      const res = await fetch(`${apiBase()}/api/time-entries?my_exclusions=true`, { headers: getAuthHeaders() })
      if (!res.ok) return
      const data = await res.json()
      setExcludedEmployeeIds(new Set(Array.isArray(data.employee_ids) ? data.employee_ids : []))
    } catch { /* approve calls are refused server-side */ }
  }

  async function loadBreakOptions(employeeId: string) {
    try {
      setBreakOptions(null)
      const res = await fetch(`${apiBase()}/api/time-entry-breaks?config=1&employee_id=${encodeURIComponent(employeeId)}`, { headers: getAuthHeaders() })
      if (!res.ok) throw new Error(String(res.status))
      setBreakOptions(await res.json())
    } catch (e) {
      // Times still save without this; the form just offers no break entry.
      console.error('Failed to load break options:', e)
      setBreakOptions({ flexible: false, fixed: [] })
    }
  }

  async function loadEmployees() {
    try {
      const res = await fetch(`${apiBase()}/api/employees?active=true`, { headers: getAuthHeaders() })
      if (!res.ok) throw new Error('Failed to load employees')
      setEmployees(await res.json())
    } catch (e) {
      console.error('Failed to load employees:', e)
    }
  }

  async function loadTimeEntries() {
    try {
      setLoading(true)
      setErr(null)
      const qs = new URLSearchParams()
      if (applied.from) qs.set('from', applied.from)
      if (applied.to) qs.set('to', applied.to)
      if (applied.employeeId !== 'all') qs.set('employee_id', applied.employeeId)
      const res = await fetch(`${apiBase()}/api/time-entries?${qs.toString()}`, { headers: getAuthHeaders() })
      if (!res.ok) throw new Error('Failed to load time entries')
      setTimeEntries(await res.json())
      setSelectedIds(new Set())
    } catch (e: any) {
      setErr(e?.message || String(e))
    } finally {
      setLoading(false)
      if (scrollAfterLoadRef.current) {
        scrollAfterLoadRef.current = false
        // After the new list has rendered, so there is height to scroll into.
        requestAnimationFrame(() => summaryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
      }
    }
  }

  async function postApproval(id: string, approved: boolean) {
    const res = await fetch(`${apiBase()}/api/time-entries-approve`, {
      method: 'POST',
      headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify(approved ? { id, approved: true } : { id, approved: false, approved_by: null }),
    })
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}))
      throw new Error(errData.error || t('timeApproval.approvalFailed'))
    }
  }

  async function handleApprove(entryId: string) {
    try {
      await postApproval(entryId, true)
      if (formTarget?.entryId === entryId) setFormTarget(null)
      await loadTimeEntries()
    } catch (e: any) {
      alert(e?.message || t('timeApproval.approvalFailed'))
    }
  }

  async function handleUnapprove(entryId: string) {
    if (!confirm(t('timeApproval.confirmUnapprove'))) return
    try {
      await postApproval(entryId, false)
      await loadTimeEntries()
    } catch (e: any) {
      alert(e?.message || t('timeApproval.approvalFailed'))
    }
  }

  async function handleBulkApprove() {
    if (selectedIds.size === 0) { alert(t('timeApproval.selectEntries')); return }
    if (!confirm(t('timeApproval.confirmBulk', { count: selectedIds.size }))) return
    try {
      for (const id of selectedIds) await postApproval(id, true)
      alert(t('timeApproval.bulkSuccess', { count: selectedIds.size }))
    } catch (e: any) {
      alert(e?.message || t('timeApproval.bulkFailed'))
    }
    setFormTarget(null)
    await loadTimeEntries()
  }

  function toggleSelection(id: string) {
    const next = new Set(selectedIds)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelectedIds(next)
  }

  function toggleSelectAll() {
    if (selectedIds.size === pendingEntries.length) setSelectedIds(new Set())
    else setSelectedIds(new Set(pendingEntries.map(e => e.id)))
  }

  function toggleForm(target: FormTarget) {
    setFormTarget(cur =>
      cur && cur.employeeId === target.employeeId && cur.entryId === target.entryId ? null : target)
  }

  function handleFormDone(changed: boolean) {
    setFormTarget(null)
    if (changed) loadTimeEntries()
  }

  /** The date a new shift starts on: the day shown, or today kept inside the period. */
  const addDefaultDate = useMemo(() => {
    if (applied.mode === 'day') return applied.from
    if (applied.to && today > applied.to) return applied.to
    if (applied.from && today < applied.from) return applied.from
    return today
  }, [applied, today])

  const availableRoles = useMemo(() => {
    const set = new Set<string>()
    for (const e of employees) if (e.job_title) set.add(e.job_title)
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [employees])

  const jobTitleById = useMemo(() => {
    const m = new Map<string, string | null>()
    for (const e of employees) m.set(e.id, e.job_title)
    return m
  }, [employees])

  // The role filter is applied once, here; the list, totals and select-all all read it.
  const roleScopedEntries = useMemo(() => (
    applied.role === 'all'
      ? timeEntries
      : timeEntries.filter(e => jobTitleById.get(e.employee_id) === applied.role)
  ), [timeEntries, applied.role, jobTitleById])

  const displayedEntries = useMemo(
    () => (showApproved ? roleScopedEntries : roleScopedEntries.filter(e => !e.approved)),
    [roleScopedEntries, showApproved],
  )

  const employeesForRole = useMemo(() => (
    selectedRole === 'all' ? employees : employees.filter(e => e.job_title === selectedRole)
  ), [employees, selectedRole])

  const entriesByEmployee = useMemo(() => {
    const grouped = new Map<string, TimeEntry[]>()
    for (const entry of displayedEntries) {
      if (!grouped.has(entry.employee_id)) grouped.set(entry.employee_id, [])
      grouped.get(entry.employee_id)!.push(entry)
    }
    // A chosen employee always gets a card, so a shift can be added for them in a
    // period where they have none.
    if (applied.employeeId !== 'all' && !grouped.has(applied.employeeId)) grouped.set(applied.employeeId, [])

    const byId = new Map(employees.map(e => [e.id, e]))
    const nameOf = (id: string) => grouped.get(id)?.[0]?.employee_name || byId.get(id)?.name || ''
    const text = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

    // Nulls last whichever way the arrow points.
    const valueOf = (id: string): string | number | null => {
      const e = byId.get(id)
      switch (sortBy) {
        case 'code':   return e?.employee_code?.trim() || null
        case 'role':   return e?.job_title?.trim() || null
        case 'salary': {
          const n = e?.hour_salary == null ? NaN : Number(e.hour_salary)
          return Number.isFinite(n) ? n : null
        }
        // Latest shift shown; the default arrow puts the most recent first.
        case 'recent': {
          const latest = (grouped.get(id) || []).reduce((m, x) => {
            const key = `${String(x.work_date).slice(0, 10)} ${x.start_time || '00:00'}`
            return key > m ? key : m
          }, '')
          return latest || null
        }
        default: return nameOf(id)
      }
    }

    const ids = Array.from(grouped.keys()).sort((a, b) => {
      const va = valueOf(a), vb = valueOf(b)
      if (va === null && vb !== null) return 1
      if (vb === null && va !== null) return -1
      let cmp = 0
      if (va !== null && vb !== null) {
        cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : text(String(va), String(vb))
        if (sortBy === 'recent') cmp = -cmp
        if (sortDesc) cmp = -cmp
      }
      return cmp !== 0 ? cmp : text(nameOf(a), nameOf(b))
    })

    return new Map(ids.map(id => [id, grouped.get(id)!]))
  }, [displayedEntries, employees, sortBy, sortDesc, applied.employeeId])

  const stats = useMemo(() => computeStats(roleScopedEntries), [roleScopedEntries])

  // Employees whose own Summary is open in their card. Kept across reloads, so a
  // save or approval updates the figures in place instead of folding them away.
  const [openSummaries, setOpenSummaries] = useState<Set<string>>(new Set())
  function toggleSummary(employeeId: string) {
    setOpenSummaries(cur => {
      const next = new Set(cur)
      if (next.has(employeeId)) next.delete(employeeId)
      else next.add(employeeId)
      return next
    })
  }

  // The searched period for the employee summaries: its name, plus the dates when
  // the name is not already a date ("This week · Nov 30 – Dec 6").
  const appliedPeriodText = applied.mode === 'week' || applied.mode === 'month'
    ? `${applied.periodLabel} · ${formatDate(applied.from)} – ${formatDate(applied.to)}`
    : applied.periodLabel

  /** The Summary grid, for the whole search or one employee. */
  function renderStats(st: Stats) {
    return (
      <div className="stats-grid">
        <div>
          <div className="helper">{t('timeEntry.pendingApproval')}</div>
          <div className="stats-grid__value" style={{ color: '#fbbf24' }}>{st.pendingCount}</div>
        </div>
        <div>
          <div className="helper">{t('timeApproval.pendingHours')}</div>
          <div className="stats-grid__value" style={{ color: '#fbbf24' }}>{formatHoursMinutes(st.pendingHours)}</div>
        </div>
        <div>
          <div className="helper">{t('timeEntry.approvedHours')}</div>
          <div className="stats-grid__value" style={{ color: '#22c55e' }}>{formatHoursMinutes(st.approvedHours)}</div>
        </div>
        <div>
          <div className="helper">{t('timeApproval.approvedEarnings')}</div>
          <div className="stats-grid__value" style={{ color: '#22c55e' }}>{fmtMoney(st.approvedEarnings)}</div>
        </div>
        {st.breakMinutes > 0 && (
          <div>
            <div className="helper">{t('timeEntry.clockedTime')}</div>
            <div className="stats-grid__value">{formatHoursMinutes(st.clockedHours)}</div>
          </div>
        )}
        {st.breakMinutes > 0 && (
          <div>
            <div className="helper">{t('timeEntry.breaks')}</div>
            <div className="stats-grid__value" style={{ color: 'var(--text-secondary)' }}>
              −{formatHoursMinutes(st.breakMinutes / 60)}
            </div>
          </div>
        )}
        <div>
          <div className="helper">{t('timeEntry.hoursWorked')}</div>
          <div className="stats-grid__value">{formatHoursMinutes(st.totalHours)}</div>
        </div>
        <div>
          <div className="helper">{t('timeEntry.totalEarnings')}</div>
          <div className="stats-grid__value">{fmtMoney(st.totalEarnings)}</div>
        </div>
      </div>
    )
  }

  // Excludes entries this approver is blocked from, so bulk approve cannot fail partway.
  const pendingEntries = roleScopedEntries.filter(e => !e.approved && !excludedEmployeeIds.has(e.employee_id))

  if (loading && timeEntries.length === 0 && employees.length === 0) {
    return <div className="card page-normal"><p>{t('loading')}</p></div>
  }
  if (err) return <div className="card page-normal"><p style={{ color: 'var(--color-error)' }}>{t('error')}: {err}</p></div>

  const CONTROL_H = 44

  return (
    <div className="card page-normal" style={{ position: 'relative' }}>
      <div style={{ position: 'absolute', top: 16, right: 16, zIndex: 10 }}>
        <button
          onClick={() => loadTimeEntries()}
          style={{
            width: 40, height: 40, padding: 0, border: '2px solid transparent', borderRadius: 8,
            cursor: 'pointer', background: 'transparent', color: 'var(--text)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
          title={t('refresh')}
          aria-label={t('refresh')}
        >
          <RefreshIcon />
        </button>
      </div>

      <h3>{t('timeReporting.title')}</h3>

      {/* Filters */}
      <div style={{ marginTop: 16 }}>
        <div className="row row-2col-mobile">
          <div>
            <label>{t('employee')}</label>
            <select
              value={selectedEmployeeId}
              onChange={e => {
                const id = e.target.value
                setSelectedEmployeeId(id)
                if (id === 'all') setSelectedRole('all')
                else setSelectedRole(jobTitleById.get(id) || 'all')
              }}
              style={{ height: CONTROL_H, width: '100%' }}
            >
              <option value="all">{t('timeApproval.allEmployees')}</option>
              {employeesForRole.map(emp => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} {emp.employee_code ? `(${emp.employee_code})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label>{t('employees.role')}</label>
            <select
              value={selectedRole}
              onChange={e => {
                const role = e.target.value
                setSelectedRole(role)
                if (role !== 'all' && selectedEmployeeId !== 'all' && jobTitleById.get(selectedEmployeeId) !== role) {
                  setSelectedEmployeeId('all')
                }
              }}
              style={{ height: CONTROL_H, width: '100%' }}
            >
              <option value="all">{t('timeApproval.allRoles')}</option>
              {availableRoles.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
        </div>

        {/* Period type and its picker, half each. */}
        <div className="period-filter">
          <select
            value={periodMode}
            onChange={e => changePeriodMode(e.target.value as PeriodMode)}
            aria-label={t('timeReporting.period')}
          >
            {PERIOD_MODES.map(m => <option key={m} value={m}>{t(`period.${m}`)}</option>)}
          </select>
          {periodMode === 'day' && (
            <DateInput value={selectedDay || today} onChange={v => setSelectedDay(v)} style={{ height: CONTROL_H, width: '100%' }} />
          )}
          {periodMode === 'week' && (
            <select value={selectedWeek || weekStartYMD(today)} onChange={e => setSelectedWeek(e.target.value)}>
              {weekOptions.map((w, i) => (
                <option key={w} value={w}>
                  {i === 0 ? t('timeEntry.thisWeek')
                    : i === 1 ? t('timeEntry.lastWeek')
                    : `${formatDate(w)} – ${formatDate(weekEndYMD(w))}`}
                </option>
              ))}
            </select>
          )}
          {periodMode === 'month' && (
            <select value={selectedMonth || monthStartYMD(today)} onChange={e => setSelectedMonth(e.target.value)}>
              {monthOptions.map(m => <option key={m} value={m}>{formatMonthYear(m)}</option>)}
            </select>
          )}
        </div>

        {periodMode === 'custom' && (
          <div className="period-filter__custom">
            <DateInput
              value={customFrom}
              onChange={v => setCustomFrom(v)}
              placeholder={t('period.from')}
              style={{ height: CONTROL_H, width: '100%', minWidth: 0 }}
            />
            <span className="helper">–</span>
            <DateInput
              value={customTo}
              onChange={v => setCustomTo(v)}
              placeholder={t('period.to')}
              style={{ height: CONTROL_H, width: '100%', minWidth: 0 }}
            />
          </div>
        )}
        <button className="primary" onClick={handleSearch} style={{ height: CONTROL_H, width: '100%', marginTop: 12 }}>
          {t('timeReporting.showEmployees')}
        </button>
      </div>

      {/* Summary, open by default; the arrow folds it away */}
      <div className="expand-block" ref={summaryRef}>
        <div className="expand-block__toggle" onClick={() => setSummaryOpen(v => !v)}>
          <span className="expand-block__icon">{summaryOpen ? '▼' : '▶'}</span>
          {t('timeReporting.summary')}
        </div>
        {summaryOpen && (
        <div className="expand-block__body">
        {/* What the search below the filters returned; the fields are already reset. */}
        <div className="search-applied">
          {t('timeReporting.showing')}{' '}
          <strong>
            {[
              applied.employeeId === 'all'
                ? t('timeApproval.allEmployees')
                : (employees.find(e => e.id === applied.employeeId)?.name ?? ''),
              applied.role !== 'all' ? applied.role : null,
              applied.periodLabel,
            ].filter(Boolean).join(' · ')}
          </strong>
        </div>
        {renderStats(stats)}
        </div>
        )}
      </div>

      {/* Select all | Show approved | Sort */}
      <div className="approval-controls" style={{ marginTop: 16 }}>
        {pendingEntries.length > 0 && (
          <div style={{
            padding: 12, background: 'rgba(255,255,255,0.03)', borderRadius: 8,
            display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8,
          }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={selectedIds.size === pendingEntries.length && pendingEntries.length > 0}
                onChange={toggleSelectAll}
                style={{ width: 18, height: 18 }}
              />
              <span>
                {selectedIds.size === 0 ? t('timeApproval.selectAll') : `${selectedIds.size} ${t('timeApproval.selected')}`}
              </span>
            </label>
            {selectedIds.size > 0 && (
              <button className="primary" onClick={handleBulkApprove} style={{ height: 32, padding: '0 12px', fontSize: 12 }}>
                {t('timeApproval.approveSelected')} ({selectedIds.size})
              </button>
            )}
          </div>
        )}

        <div style={{
          padding: 12, background: 'rgba(255,255,255,0.03)', borderRadius: 8, display: 'flex', alignItems: 'center',
          ...(pendingEntries.length === 0 ? { gridColumn: 'span 2' } : {}),
        }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={showApproved}
              onChange={e => setShowApproved(e.target.checked)}
              style={{ width: 18, height: 18 }}
            />
            <span>{t('timeApproval.showApproved')}</span>
          </label>
        </div>

        <div className="approval-controls__sort">
          <select value={sortBy} onChange={e => setSortBy(e.target.value as ApprovalSort)} aria-label={t('timeApproval.sortLabel')}>
            {APPROVAL_SORTS.map(key => <option key={key} value={key}>{t(`timeApproval.sort_${key}`)}</option>)}
          </select>
          <button
            type="button"
            className="approval-controls__dir"
            onClick={() => setSortDesc(d => !d)}
            aria-label={sortDesc ? t('timeApproval.sortDescending') : t('timeApproval.sortAscending')}
          >
            {sortDesc ? '↓' : '↑'}
          </button>
        </div>
      </div>

      {/* Employee cards */}
      <div style={{ marginTop: 24 }}>
        {entriesByEmployee.size === 0 ? (
          <p className="helper">{t('timeApproval.noEntries')}</p>
        ) : (
          <div style={{ display: 'grid', gap: 16 }}>
            {Array.from(entriesByEmployee.entries()).map(([employeeId, entries]) => {
              const employee = employees.find(e => e.id === employeeId)
              const employeeName = entries[0]?.employee_name || employee?.name || 'Unknown'
              const adding = formTarget?.employeeId === employeeId && formTarget.entryId === null
              const summaryShown = openSummaries.has(employeeId)

              return (
                <div key={employeeId} style={{
                  padding: 16, background: 'rgba(255,255,255,0.03)', borderRadius: 8, border: '1px solid var(--border)',
                }}>
                  <div className="report-card__head">
                    <h4>
                      {employeeName}
                      {employee?.employee_code && (
                        <span style={{ marginLeft: 8, fontSize: 13, color: 'var(--text-secondary)', fontWeight: 400 }}>
                          {employee.employee_code}
                        </span>
                      )}
                      {employee?.job_title && <span className="chip">{employee.job_title}</span>}
                    </h4>
                    <div className="report-card__actions">
                      <button
                        type="button"
                        className={adding ? 'btn-quiet active' : 'btn-quiet'}
                        onClick={() => toggleForm({ employeeId, entryId: null })}
                      >
                        + {t('timeReporting.addEntry')}
                      </button>
                      <button
                        type="button"
                        className={summaryShown ? 'btn-quiet active' : 'btn-quiet'}
                        onClick={() => toggleSummary(employeeId)}
                      >
                        {summaryShown ? t('timeReporting.hideSummary') : t('timeReporting.showSummary')}
                      </button>
                    </div>
                  </div>

                  {/* This employee only, across the whole search: approved entries
                      count even while Show approved is off, as in the main Summary. */}
                  {summaryShown && (
                    <div className="report-card__summary">
                      <div className="search-applied">
                        {t('timeReporting.period')}: <strong>{appliedPeriodText}</strong>
                      </div>
                      {renderStats(computeStats(roleScopedEntries.filter(e => e.employee_id === employeeId)))}
                    </div>
                  )}

                  {adding && (
                    <div style={{ marginBottom: 12 }}>
                      <TimeEntryForm
                        employeeId={employeeId}
                        defaultDate={addDefaultDate}
                        breakOptions={breakOptions}
                        onDone={handleFormDone}
                      />
                    </div>
                  )}

                  {entries.length === 0 && !adding && (
                    <p className="helper" style={{ margin: 0 }}>{t('timeReporting.noEntriesForEmployee')}</p>
                  )}

                  <div style={{ display: 'grid', gap: 8 }}>
                    {entries.map(entry => {
                      const editing = formTarget?.entryId === entry.id
                      const excluded = excludedEmployeeIds.has(entry.employee_id)
                      const canApprove = Boolean(entry.end_time) && !excluded
                      return (
                        <div key={entry.id} style={{ display: 'grid', gap: 8 }}>
                          <div className={entry.approved ? 'report-entry report-entry--approved' : 'report-entry'}>
                            {/* Date and paid time: what an approver reads first. */}
                            <div className="report-entry__line">
                              <span className="report-entry__date">
                                {!entry.approved && (
                                  <input
                                    type="checkbox"
                                    checked={selectedIds.has(entry.id)}
                                    onChange={() => toggleSelection(entry.id)}
                                    aria-label={t('timeApproval.selectAll')}
                                  />
                                )}
                                {formatLongDate(entry.work_date)}
                                {String(entry.work_date).slice(0, 4) !== today.slice(0, 4) && `, ${String(entry.work_date).slice(0, 4)}`}
                              </span>
                              <span className="report-entry__worked">
                                {entry.total_hours === null ? '—' : formatShort(entry.total_hours * 60)}
                              </span>
                            </div>

                            {/* Clock times, and pay under the hours it is for. */}
                            <div className="report-entry__line report-entry__sub">
                              <span>
                                {entry.start_time} – {entry.end_time ? formatShiftEnd(entry.work_date, entry.start_time, entry.end_time) : t('timeApproval.noEndTime')}
                              </span>
                              {entry.salary !== null && <span className="report-entry__pay">{fmtMoney(entry.salary)}</span>}
                            </div>

                            {/* Only when a break makes clocked and worked differ. */}
                            {entry.total_hours !== null && Number(entry.break_minutes) > 0 && (
                              <div className="report-entry__sub">
                                {t('timeApproval.clocked')} {formatShort(clockMinutes(entry.start_time, entry.end_time) ?? 0)}
                                {' · '}
                                {t('timeApproval.breaks')} −{formatShort(Number(entry.break_minutes))}
                              </div>
                            )}

                            {entry.notes && (
                              <div className="report-entry__sub">{t('timeApproval.note')}: {entry.notes}</div>
                            )}

                            {/* Status on the left, actions on the right. */}
                            <div className="report-entry__foot">
                              {entry.approved ? (
                                <span className="report-entry__status report-entry__status--ok">
                                  ✓ {entry.approved_by
                                    ? `${t('timeApproval.approvedBy')} ${entry.approved_by} · ${formatDate(entry.approved_at!)}`
                                    : t('timeApproval.approved')}
                                </span>
                              ) : (
                                <span className="report-entry__status report-entry__status--pending">
                                  {excluded ? t('timeApproval.excludedTooltip') : t('pending')}
                                </span>
                              )}
                              <div className="report-entry__actions">
                                {entry.approved ? (
                                  <button className="btn-quiet" onClick={() => handleUnapprove(entry.id)}>
                                    {t('timeApproval.unapprove')}
                                  </button>
                                ) : (
                                  <>
                                    {/* Approved shifts are locked server-side; unapprove first. */}
                                    <button
                                      className={editing ? 'btn-quiet active' : 'btn-quiet'}
                                      onClick={() => toggleForm({ employeeId, entryId: entry.id })}
                                    >
                                      {t('edit')}
                                    </button>
                                    <button
                                      onClick={() => handleApprove(entry.id)}
                                      disabled={!canApprove}
                                      className={canApprove ? 'primary' : ''}
                                      style={{
                                        padding: '0 16px', fontSize: 13, height: 32,
                                        opacity: canApprove ? 1 : 0.4, cursor: canApprove ? 'pointer' : 'not-allowed',
                                      }}
                                      title={excluded ? t('timeApproval.excludedTooltip') : (entry.end_time ? '' : t('timeApproval.noEndTime'))}
                                    >
                                      {t('timeApproval.approve')}
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          {editing && (
                            <TimeEntryForm
                              key={entry.id}
                              employeeId={employeeId}
                              entry={entry}
                              defaultDate={String(entry.work_date).slice(0, 10)}
                              breakOptions={breakOptions}
                              onDone={handleFormDone}
                            />
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
