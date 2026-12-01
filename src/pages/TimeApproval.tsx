// src/pages/TimeApproval.tsx
import { useEffect, useState, useMemo } from 'react'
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
import { SectionHeader } from '../components/SectionHeader'

type PeriodMode = 'day' | 'week' | 'month'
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
  /** Unpaid break minutes. Already deducted from total_hours by the database, so it
   *  is shown here to explain the gap between clock times and paid hours. */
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

/** Time Approval sort keys (db/80). The tenant's default is set in Tenant Admin >
 *  Employees > Other; the page starts there and the viewer can change it. */
type ApprovalSort = 'name' | 'code' | 'salary' | 'role' | 'recent'
const APPROVAL_SORTS: ApprovalSort[] = ['name', 'code', 'salary', 'role', 'recent']

function formatHoursMinutes(decimalHours: number): string {
  const totalMinutes = Math.round(decimalHours * 60)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) return `${minutes} min`
  if (minutes === 0) return `${hours} hrs`
  return `${hours} hrs ${minutes} min`
}
/**
 * `section` renders the page as an expandable card, for the combined Time Approval
 * + Time Entry page (Tenant Admin > Employees > Other). It starts collapsed.
 * `reloadSignal` reloads the list whenever it changes — the combined page bumps it
 * after a save or delete in the Time Entry card below.
 */
export default function TimeApproval({ section = false, reloadSignal = 0 }: { section?: boolean; reloadSignal?: number } = {}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { fmtMoney } = useCurrency()
  const { timezone } = useLocale()

  const [timeEntries, setTimeEntries] = useState<TimeEntry[]>([])
  const [employees, setEmployees] = useState<Employee[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)

  // Filter state
const [selectedEmployeeId, setSelectedEmployeeId] = useState('all')
  const [selectedRole, setSelectedRole] = useState('all')
const [showApproved, setShowApproved] = useState(false)
const [periodMode, setPeriodMode] = useState<PeriodMode>('week')
  const [selectedDay, setSelectedDay] = useState('')
  const [selectedWeek, setSelectedWeek] = useState('')   // Monday of the chosen week
  const [selectedMonth, setSelectedMonth] = useState('') // 1st of the chosen month
  // Empty = use the period picker above. Set = overrides it.
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  // Employees this approver has been excluded from in Tenant Admin → Employees →
  // Time Approval. Advisory here; the endpoint enforces it.
  const [excludedEmployeeIds, setExcludedEmployeeIds] = useState<Set<string>>(new Set())
  const [sortBy, setSortBy] = useState<ApprovalSort>('name')
  const [sortDesc, setSortDesc] = useState(false)

  const today = todayYMD(timezone)

  // Selectable weeks, newest first: the current week plus the 12 before it.
  const weekOptions = useMemo(() => {
    const thisWeek = weekStartYMD(today)
    return Array.from({ length: WEEKS_BACK }, (_, i) => addDaysYMD(thisWeek, -7 * i))
  }, [today])

  const monthOptions = useMemo(() => {
    const thisMonth = monthStartYMD(today)
    return Array.from({ length: MONTHS_BACK }, (_, i) => addMonthsYMD(thisMonth, -i))
  }, [today])

  // One fixed period, or the custom range when either end is filled in.
  const { rangeFrom, rangeTo } = useMemo(() => {
    // The period the Day/Week/Month picker selects.
    let periodFrom: string
    let periodTo: string
    if (periodMode === 'day') {
      periodFrom = periodTo = selectedDay || today
    } else if (periodMode === 'month') {
      periodFrom = selectedMonth || monthStartYMD(today)
      periodTo = monthEndYMD(periodFrom)
    } else {
      periodFrom = selectedWeek || weekStartYMD(today)
      periodTo = weekEndYMD(periodFrom)
    }

    if (!customFrom && !customTo) return { rangeFrom: periodFrom, rangeTo: periodTo }

    // A To on its own means everything up to and including that date, so the start
    // is left open ('' is sent as no 'from' param at all).
    if (!customFrom) return { rangeFrom: '', rangeTo: customTo }

    // A From on its own means that date onwards, matching the Production filter.
    let from = customFrom
    let to = customTo || today
    // Entered backwards: read it as the range they meant rather than silently
    // returning nothing.
    if (from > to) [from, to] = [to, from]
    return { rangeFrom: from, rangeTo: to }
  }, [periodMode, selectedDay, selectedWeek, selectedMonth, customFrom, customTo, today])

  const isCustomRange = Boolean(customFrom || customTo)

  // Selected entries for bulk approval
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  // Get current user name for approval tracking

  useEffect(() => {
    loadEmployees()
    loadMyExclusions()
    loadDefaultSort()
  }, [])

  // The tenant's starting order. Read on every visit, so an admin's change shows up
  // without anyone logging in again.
  async function loadDefaultSort() {
    try {
      const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
      const res = await fetch(`${base}/api/time-entries?approval_sort=true`, { headers: getAuthHeaders() })
      if (!res.ok) return
      const data = await res.json()
      if (APPROVAL_SORTS.includes(data.sort)) setSortBy(data.sort)
      setSortDesc(data.desc === true)
    } catch { /* stays on name, ascending */ }
  }

  async function loadMyExclusions() {
    try {
      const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
      const res = await fetch(`${base}/api/time-entries?my_exclusions=true`, { headers: getAuthHeaders() })
      if (!res.ok) return
      const data = await res.json()
      setExcludedEmployeeIds(new Set(Array.isArray(data.employee_ids) ? data.employee_ids : []))
    } catch { /* buttons stay enabled; approve calls are refused server-side */ }
  }

  useEffect(() => {
  loadTimeEntries()
}, [selectedEmployeeId, rangeFrom, rangeTo])

  // Skips the initial 0: the effect above already loads on mount.
  useEffect(() => {
    if (reloadSignal) loadTimeEntries()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadSignal])

  async function loadEmployees() {
    try {
      const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
      const res = await fetch(`${base}/api/employees?active=true`, {
        headers: getAuthHeaders(),
      })
      
      if (!res.ok) throw new Error('Failed to load employees')
      
      const data = await res.json()
      setEmployees(data)
    } catch (e: any) {
      console.error('Failed to load employees:', e)
    }
  }

  async function loadTimeEntries() {
  try {
    setLoading(true)
    setErr(null)
    const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
    
    // The window is resolved from the period picker (or the custom range) in one
    // place, so the fetch just uses it.
    // An empty bound is omitted entirely; the API reads a missing param as "no
    // limit on that side".
    const qs = new URLSearchParams()
    if (rangeFrom) qs.set('from', rangeFrom)
    if (rangeTo) qs.set('to', rangeTo)
    let url = `${base}/api/time-entries?${qs.toString()}`
    
    if (selectedEmployeeId !== 'all') {
      url += `&employee_id=${selectedEmployeeId}`
    }
      
      // Always load ALL entries (approved and pending) for stats calculation
      // Filter display based on showApproved checkbox
      
      const res = await fetch(url, {
        headers: getAuthHeaders(),
      })
      
      if (!res.ok) throw new Error('Failed to load time entries')
      
      const data = await res.json()
      setTimeEntries(data)
      setSelectedIds(new Set())
    } catch (e: any) {
      setErr(e?.message || String(e))
    } finally {
      setLoading(false)
    }
  }

  async function handleApprove(entryId: string) {
    try {
      const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
      const res = await fetch(`${base}/api/time-entries-approve`, {
        method: 'POST',
        headers: {
          ...getAuthHeaders(),
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          id: entryId,
          approved: true,
        }),
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.error || t('timeApproval.approvalFailed'))
      }

      await loadTimeEntries()
    } catch (e: any) {
      alert(e?.message || t('timeApproval.approvalFailed'))
    }
  }

  async function handleUnapprove(entryId: string) {
    if (!confirm(t('timeApproval.confirmUnapprove'))) {
      return
    }

    try {
      const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
      const res = await fetch(`${base}/api/time-entries-approve`, {
        method: 'POST',
        headers: {
          ...getAuthHeaders(),
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          id: entryId,
          approved: false,
          approved_by: null,
        }),
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.error || t('timeApproval.approvalFailed'))
      }

      await loadTimeEntries()
    } catch (e: any) {
      alert(e?.message || t('timeApproval.approvalFailed'))
    }
  }

  async function handleBulkApprove() {
    if (selectedIds.size === 0) {
      alert(t('timeApproval.selectEntries'))
      return
    }

    if (!confirm(t('timeApproval.confirmBulk', { count: selectedIds.size }))) {
      return
    }

    try {
      const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
      
      for (const id of selectedIds) {
        await fetch(`${base}/api/time-entries-approve`, {
          method: 'POST',
          headers: {
            ...getAuthHeaders(),
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            id,
            approved: true,
          }),
        })
      }

      alert(t('timeApproval.bulkSuccess', { count: selectedIds.size }))
      await loadTimeEntries()
    } catch (e: any) {
      alert(e?.message || t('timeApproval.bulkFailed'))
    }
  }

  function toggleSelection(id: string) {
    const newSelected = new Set(selectedIds)
    if (newSelected.has(id)) {
      newSelected.delete(id)
    } else {
      newSelected.add(id)
    }
    setSelectedIds(newSelected)
  }

  function toggleSelectAll() {
    if (selectedIds.size === pendingEntries.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(pendingEntries.map(e => e.id)))
    }
  }

  // Roles actually held by the loaded employees. Derived rather than fetched from
  // employee_job_titles, so the filter never offers a role that matches nobody.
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

  // The role filter is applied ONCE here, at the base. The employee filter is
  // applied server-side via the fetch, so everything downstream — the list, the
  // summary totals and select-all — must read this rather than timeEntries, or
  // the totals would count people the list is hiding.
  const roleScopedEntries = useMemo(() => (
    selectedRole === 'all'
      ? timeEntries
      : timeEntries.filter(e => jobTitleById.get(e.employee_id) === selectedRole)
  ), [timeEntries, selectedRole, jobTitleById])

  // Filter entries to display based on showApproved checkbox
  const displayedEntries = useMemo(() => {
    if (showApproved) {
      return roleScopedEntries // Show all (approved + pending)
    }
    return roleScopedEntries.filter(e => !e.approved) // Show only pending
  }, [roleScopedEntries, showApproved])

  // Employee dropdown narrows to the chosen role.
  const employeesForRole = useMemo(() => (
    selectedRole === 'all' ? employees : employees.filter(e => e.job_title === selectedRole)
  ), [employees, selectedRole])

  // Group displayed entries by employee, in the chosen order.
  const entriesByEmployee = useMemo(() => {
    const grouped = new Map<string, TimeEntry[]>()

    displayedEntries.forEach(entry => {
      const key = entry.employee_id
      if (!grouped.has(key)) {
        grouped.set(key, [])
      }
      grouped.get(key)!.push(entry)
    })

    const byId = new Map(employees.map(e => [e.id, e]))
    const nameOf = (id: string) => grouped.get(id)?.[0]?.employee_name || ''
    const text = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

    // The sort value, or null when the employee has none. Nulls go last whichever
    // way the arrow points: an employee with no number is not "lowest".
    const valueOf = (id: string): string | number | null => {
      const e = byId.get(id)
      switch (sortBy) {
        case 'code':   return e?.employee_code?.trim() || null
        case 'role':   return e?.job_title?.trim() || null
        case 'salary': {
          const n = e?.hour_salary == null ? NaN : Number(e.hour_salary)
          return Number.isFinite(n) ? n : null
        }
        // Latest shift in the period shown, by date and then clock-in time
        // ('2026-11-26 14:05'; a shift with no clock-in counts as 00:00). Read the
        // other way round from the rest: the default arrow (up) puts the most recent
        // first, as the name promises, and down turns it to oldest first.
        case 'recent': {
          const latest = (grouped.get(id) || []).reduce((m, x) => {
            const key = `${String(x.work_date).slice(0, 10)} ${x.start_time || '00:00'}`
            return key > m ? key : m
          }, '')
          return latest || null
        }
        default:       return nameOf(id)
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
      // Same role, same salary, or both missing: alphabetical, always A to Z.
      return cmp !== 0 ? cmp : text(nameOf(a), nameOf(b))
    })

    return new Map(ids.map(id => [id, grouped.get(id)!]))
  }, [displayedEntries, employees, sortBy, sortDesc])

  // Summary stats. Reads roleScopedEntries, not timeEntries, so the totals always
// describe exactly the entries the list is showing.
const stats = useMemo(() => {
  const totalHours = roleScopedEntries.reduce((sum, e) => sum + (e.total_hours || 0), 0)
  const totalEarnings = roleScopedEntries.reduce((sum, e) => sum + (e.salary || 0), 0)
  const approvedHours = roleScopedEntries.filter(e => e.approved).reduce((sum, e) => sum + (e.total_hours || 0), 0)
  const approvedEarnings = roleScopedEntries.filter(e => e.approved).reduce((sum, e) => sum + (e.salary || 0), 0)
  const pendingHours = totalHours - approvedHours
  const pendingCount = roleScopedEntries.filter(e => !e.approved).length

  // Only from entries that also contributed hours. An entry with no end_time has
  // total_hours NULL; counting its break here would describe a deduction that was
  // never applied to the total beside it.
  const breakMinutes = roleScopedEntries.reduce(
    (sum, e) => sum + (e.total_hours === null ? 0 : (Number(e.break_minutes) || 0)), 0)

  // The clock span, measured. Not worked + breaks: worked is floored at zero, so
  // that sum would report the break length as time on the clock for any entry
  // whose registered break outran the shift.
  const clockedMinutes = roleScopedEntries.reduce(
    (sum, e) => sum + (clockMinutes(e.start_time, e.end_time) ?? 0), 0)

  return {
    clockedHours: clockedMinutes / 60,
    breakMinutes,
    totalHours: totalHours,
    totalEarnings: totalEarnings,
    approvedHours: approvedHours,
    approvedEarnings: approvedEarnings,
    pendingHours: pendingHours,
    pendingCount,
    totalCount: roleScopedEntries.length
  }
}, [roleScopedEntries])

  // Role-scoped too: select-all must never reach an entry the list is hiding.
  // Drives select-all and bulk approve, so it must exclude entries this approver
  // is blocked from — otherwise "approve selected" would fail partway through.
  const pendingEntries = roleScopedEntries.filter(e => !e.approved && !excludedEmployeeIds.has(e.employee_id))

  const sectionHeader = section && (
    <div style={{ marginBottom: open ? 16 : 0 }}>
      <SectionHeader open={open} onToggle={() => setOpen(v => !v)} title={t('timeApproval.title')} />
    </div>
  )

  if (section && !open) return <div className="card page-normal">{sectionHeader}</div>

  if (loading && timeEntries.length === 0) {
    return <div className="card page-normal">{sectionHeader}<p>{t('loading')}</p></div>
  }
  if (err) return <div className="card page-normal">{sectionHeader}<p style={{ color: 'var(--color-error)' }}>{t('error')}: {err}</p></div>

  const CONTROL_H = 44

  return (
    <div className="card page-normal" style={{ position: 'relative' }}>
      {/* Responsive styles for mobile */}
      <style>{`
        @media (max-width: 768px) {
          .select-all-container {
            flex-direction: column !important;
            align-items: flex-start !important;
          }
          .select-all-container .approve-selected-btn {
            width: 100% !important;
            margin-top: 8px !important;
            height: auto !important;
            min-height: 32px !important;
            white-space: normal !important;
            padding: 8px 12px !important;
          }
        }
      `}</style>

      {/* Reload button - top right corner */}
<div style={{ position: 'absolute', top: 16, right: 16, display: 'flex', gap: 0, zIndex: 10 }}>
  <button
    onClick={() => loadTimeEntries()}
    style={{
      width: 40,
      height: 40,
      padding: 0,
      border: '2px solid transparent',
      borderRadius: 8,
      cursor: 'pointer',
      background: 'transparent',
      color: 'var(--text)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
    }}
    title={t('refresh')}
    aria-label={t('refresh')}
  >
    <RefreshIcon />
  </button>
</div>

      {section ? sectionHeader : <h3>{t('timeApproval.title')}</h3>}

      {/* Filters - Employee and week selector */}
<div style={{ marginTop: 16 }}>
  <div className="row row-2col-mobile">
    <div>
      <label>{t('employee')}</label>
      <select
        value={selectedEmployeeId}
        onChange={e => {
          const id = e.target.value
          setSelectedEmployeeId(id)
          // Picking a person shows their role beside them; clearing the person
          // widens the role filter back out rather than leaving a stale one.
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
          // Drop the selected employee if they are not in the chosen role,
          // otherwise the two filters would contradict each other.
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

  {/* Day / Week / Month — one fixed period at a time */}
  <div className="seg-row seg-row--fill" style={{ marginTop: 12 }}>
    {(['day', 'week', 'month'] as const).map(m => (
      <button
        key={m}
        onClick={() => setPeriodMode(m)}
        className={periodMode === m && !isCustomRange ? 'seg-pill active' : 'seg-pill'}
        style={{ height: CONTROL_H, fontSize: 14 }}
      >
        {m === 'day' ? t('period.day') : m === 'week' ? t('period.week') : t('period.month')}
      </button>
    ))}
  </div>

  {/* The picker for whichever period is selected */}
  <div style={{ marginTop: 8, minWidth: 0 }}>
    {periodMode === 'day' && (
      <DateInput
        value={selectedDay || today}
        onChange={v => setSelectedDay(v)}
        style={{ height: CONTROL_H, width: '100%' }}
      />
    )}
    {periodMode === 'week' && (
      <select
        value={selectedWeek || weekStartYMD(today)}
        onChange={e => setSelectedWeek(e.target.value)}
        style={{ height: CONTROL_H, width: '100%' }}
      >
        {weekOptions.map((w, i) => (
          <option key={w} value={w}>
            {i === 0
              ? t('timeEntry.thisWeek')
              : i === 1
                ? t('timeEntry.lastWeek')
                : `${formatDate(w)} – ${formatDate(weekEndYMD(w))}`}
          </option>
        ))}
      </select>
    )}
    {periodMode === 'month' && (
      <select
        value={selectedMonth || monthStartYMD(today)}
        onChange={e => setSelectedMonth(e.target.value)}
        style={{ height: CONTROL_H, width: '100%' }}
      >
        {monthOptions.map(m => (
          <option key={m} value={m}>{formatMonthYear(m)}</option>
        ))}
      </select>
    )}
  </div>

  {/* Custom range — overrides the period above while either end is set.
      Grid rather than wrapping flex, so From and To stay on one row at any width. */}
  <div style={{ marginTop: 8, display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: 8, alignItems: 'center', minWidth: 0 }}>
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
  {isCustomRange && (
    <button
      onClick={() => { setCustomFrom(''); setCustomTo('') }}
      style={{ height: CONTROL_H, padding: '0 14px', fontSize: 13, marginTop: 8 }}
    >
      {t('reset')}
    </button>
  )}
  <p className="helper" style={{ marginTop: 6, marginBottom: 0, fontSize: 12 }}>
    {rangeFrom ? formatDate(rangeFrom) : '…'} – {formatDate(rangeTo)}
  </p>
</div>

      {/* Summary stats - 2x2 grid */}
      <div style={{ 
        marginTop: 24,
        padding: 16, 
        background: 'rgba(255,255,255,0.05)', 
        borderRadius: 8 
      }}>
        <div style={{ 
  display: 'grid', 
  gridTemplateColumns: '1fr 1fr', 
  gap: 16, 
  fontSize: 14 
}}>
  <div>
    <div className="helper" style={{ marginBottom: 4 }}>{t('timeEntry.pendingApproval')}</div>
    <div style={{ fontSize: 16, fontWeight: 600, color: '#fbbf24' }}>
      {stats.pendingCount}
    </div>
  </div>
  <div>
    <div className="helper" style={{ marginBottom: 4 }}>{t('timeApproval.pendingHours')}</div>
    <div style={{ fontSize: 16, fontWeight: 600, color: '#fbbf24' }}>
      {formatHoursMinutes(stats.pendingHours)}
    </div>
  </div>
  <div>
    <div className="helper" style={{ marginBottom: 4 }}>{t('timeEntry.approvedHours')}</div>
    <div style={{ fontSize: 16, fontWeight: 600, color: '#22c55e' }}>
      {formatHoursMinutes(stats.approvedHours)}
    </div>
  </div>
  <div>
    <div className="helper" style={{ marginBottom: 4 }}>{t('timeApproval.approvedEarnings')}</div>
    <div style={{ fontSize: 16, fontWeight: 600, color: '#22c55e' }}>
      {fmtMoney(stats.approvedEarnings)}
    </div>
  </div>
  {stats.breakMinutes > 0 && (
    <div>
      <div className="helper" style={{ marginBottom: 4 }}>{t('timeEntry.clockedTime')}</div>
      <div style={{ fontSize: 16, fontWeight: 600 }}>
        {formatHoursMinutes(stats.clockedHours)}
      </div>
    </div>
  )}
  {stats.breakMinutes > 0 && (
    <div>
      <div className="helper" style={{ marginBottom: 4 }}>{t('timeEntry.breaks')}</div>
      <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--text-secondary)' }}>
        −{formatHoursMinutes(stats.breakMinutes / 60)}
      </div>
    </div>
  )}
  <div>
    <div className="helper" style={{ marginBottom: 4 }}>{t('timeEntry.hoursWorked')}</div>
    <div style={{ fontSize: 16, fontWeight: 600 }}>
      {formatHoursMinutes(stats.totalHours)}
    </div>
  </div>
  <div>
    <div className="helper" style={{ marginBottom: 4 }}>{t('timeEntry.totalEarnings')}</div>
    <div style={{ fontSize: 16, fontWeight: 600 }}>
      {fmtMoney(stats.totalEarnings)}
    </div>
  </div>
</div>
      </div>

      {/* Select all, Show approved and Sort. A third each on desktop; on mobile Sort
          drops to its own row (approval-controls in styles.css). */}
      <div className="approval-controls" style={{ marginTop: 16 }}>
        {/* Select all */}
        {pendingEntries.length > 0 && (
          <div 
            className="select-all-container"
            style={{ 
              padding: 12,
              background: 'rgba(255,255,255,0.03)',
              borderRadius: 8,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}
          >
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={selectedIds.size === pendingEntries.length && pendingEntries.length > 0}
                onChange={toggleSelectAll}
                style={{ width: 18, height: 18 }}
              />
              <span>
                {selectedIds.size === 0
                  ? t('timeApproval.selectAll')
                  : `${selectedIds.size} ${t('timeApproval.selected')}`}
              </span>
            </label>
            {selectedIds.size > 0 && (
              <button
                className="primary approve-selected-btn"
                onClick={handleBulkApprove}
                style={{ height: 32, padding: '0 12px', fontSize: 12 }}
              >
                {t('timeApproval.approveSelected')} ({selectedIds.size})
              </button>
            )}
          </div>
        )}
        
        {/* Show approved toggle */}
        <div style={{
          padding: 12,
          background: 'rgba(255,255,255,0.03)',
          borderRadius: 8,
          display: 'flex',
          alignItems: 'center',
          ...(pendingEntries.length === 0 ? { gridColumn: 'span 2' } : {})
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
          <select
            value={sortBy}
            onChange={e => setSortBy(e.target.value as ApprovalSort)}
            aria-label={t('timeApproval.sortLabel')}
          >
            {APPROVAL_SORTS.map(key => (
              <option key={key} value={key}>{t(`timeApproval.sort_${key}`)}</option>
            ))}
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

      {/* Time entries list */}
      <div style={{ marginTop: 24 }}>
        {displayedEntries.length === 0 ? (
          <p className="helper">
            {t('timeApproval.noEntries')}
          </p>
        ) : (
          <div style={{ display: 'grid', gap: 16 }}>
            {Array.from(entriesByEmployee.entries()).map(([employeeId, entries]) => {
              const employee = employees.find(e => e.id === employeeId)
              const employeeName = entries[0]?.employee_name || 'Unknown'
              const employeeCode = employee?.employee_code
              
              return (
                <div key={employeeId} style={{
                  padding: 16,
                  background: 'rgba(255,255,255,0.03)',
                  borderRadius: 8,
                  border: '1px solid var(--border)'
                }}>
                  <h4 style={{ margin: '0 0 12px 0', fontSize: 15, fontWeight: 600 }}>
                    {employeeName}
                    {employeeCode && (
                      <span style={{ 
                        marginLeft: 8, 
                        fontSize: 13, 
                        color: 'var(--text-secondary)',
                        fontWeight: 400
                      }}>
                        {employeeCode}
                      </span>
                    )}
                    {employee?.job_title && <span className="chip">{employee.job_title}</span>}
                  </h4>
                  
                  <div style={{ display: 'grid', gap: 8 }}>
                    {entries.map(entry => (
                      <div
                        key={entry.id}
                        style={{
                          padding: 12,
                          background: entry.approved 
                            ? 'rgba(34, 197, 94, 0.05)' 
                            : 'rgba(255,255,255,0.02)',
                          borderRadius: 6,
                          border: entry.approved 
                            ? '1px solid rgba(34, 197, 94, 0.2)' 
                            : '1px solid var(--border)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 12
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 200 }}>
                          {!entry.approved && (
                            <input
                              type="checkbox"
                              checked={selectedIds.has(entry.id)}
                              onChange={() => toggleSelection(entry.id)}
                              style={{ width: 18, height: 18 }}
                            />
                          )}
                          
                          <div style={{ flex: 1 }}>
                            <div style={{ fontWeight: 600, marginBottom: 4 }}>
                              {formatLongDate(entry.work_date)}
                              {', '}
                              {(() => {
                                const [year] = entry.work_date.split('-')
                                return year
                              })()}
                            </div>
                            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
  {entry.start_time} - {entry.end_time ? formatShiftEnd(entry.work_date, entry.start_time, entry.end_time) : t('timeApproval.noEndTime')}
  {/* With a break, show the whole subtraction. Just the clock times and a net
      figure leaves the approver to work out why they disagree. */}
  {entry.total_hours !== null && Number(entry.break_minutes) > 0 ? (
    <>
      <span style={{ margin: '0 8px' }}>•</span>
      <span>{t('timeApproval.clocked')} {formatHoursMinutes((clockMinutes(entry.start_time, entry.end_time) ?? 0) / 60)}</span>
      <span style={{ margin: '0 8px' }}>•</span>
      <span>{t('timeApproval.breaks')} −{formatHoursMinutes(Number(entry.break_minutes) / 60)}</span>
      <span style={{ margin: '0 8px' }}>•</span>
      <span style={{ fontWeight: 600 }}>{t('timeApproval.worked')} {formatHoursMinutes(entry.total_hours)}</span>
    </>
  ) : entry.total_hours ? (
    <>
      <span style={{ margin: '0 8px' }}>•</span>
      {formatHoursMinutes(entry.total_hours)}
    </>
  ) : null}
</div>
{entry.salary !== null && (
  <div style={{ fontSize: 13, color: '#22c55e', marginTop: 4 }}>
    {fmtMoney(entry.salary)}
  </div>
)}
{entry.notes && (
  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
    {t('timeApproval.note')}: {entry.notes}
  </div>
)}
                            {entry.approved && entry.approved_by && (
                              <div style={{ fontSize: 11, color: '#22c55e', marginTop: 4 }}>
                                {t('timeApproval.approvedBy')} {entry.approved_by} {t('timeApproval.on')} {formatDate(entry.approved_at!)}
                              </div>
                            )}
                          </div>
                        </div>
                        
                        <div style={{ display: 'flex', gap: 8 }}>
                          {entry.approved ? (
  <>
    <span style={{ 
      fontSize: 13, 
      color: '#22c55e',
      fontWeight: 600,
      padding: '6px 12px'
    }}>
      {t('timeApproval.approved')}
    </span>
    <button
      onClick={() => handleUnapprove(entry.id)}
      style={{
        padding: '6px 12px',
        fontSize: 12,
        height: 32,
        background: 'transparent',
        border: '1px solid var(--border)',
        borderRadius: 4,
        cursor: 'pointer'
      }}
    >
      {t('timeApproval.unapprove')}
    </button>
  </>
) : (
  (() => {
    const excluded = excludedEmployeeIds.has(entry.employee_id)
    const canApprove = Boolean(entry.end_time) && !excluded
    return (
      <button
        onClick={() => handleApprove(entry.id)}
        disabled={!canApprove}
        className={canApprove ? 'primary' : ''}
        style={{
          padding: '6px 16px',
          fontSize: 13,
          height: 32,
          opacity: canApprove ? 1 : 0.4,
          cursor: canApprove ? 'pointer' : 'not-allowed'
        }}
        title={excluded ? t('timeApproval.excludedTooltip') : (entry.end_time ? '' : t('timeApproval.noEndTime'))}
      >
        {t('timeApproval.approve')}
      </button>
    )
  })()
)}
                        </div>
                      </div>
                    ))}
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