import { useState, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { useAuth } from '../contexts/AuthContext'
import { EMPLOYEE_PAGES, employeePageDefaultsFrom, type TimePagesLayout, type EmployeeLanguageSetting, type EmployeePages } from '../lib/tenantConfig'
import { API_BASE } from '../lib/apiBase'
import { fetchBranchList, type Branch } from './TenantAdminBranchesTab'
import BranchSettingPicker from '../components/BranchSettingPicker'

type EmployeeSubTab = 'time-approval' | 'breaks' | 'other'

type ApprovalSort = 'name' | 'code' | 'salary' | 'role' | 'recent'
const APPROVAL_SORTS: ApprovalSort[] = ['name', 'code', 'salary', 'role', 'recent']

/**
 * One-tap break lengths this build can offer. The database stores an array of
 * minutes (db/76_break_options.sql), so adding 15 or 60 later is this line plus a
 * translation — no schema or API change.
 */
const FIXED_BREAK_OPTIONS = [30] as const

interface ApprovalUser {
  id: string
  name: string | null
  email: string | null
}

interface EmployeeRow {
  id: string
  name: string
  employee_code: string | null
  job_title: string | null
  active: boolean
  excluded: boolean
}

function apiBase() { return API_BASE }

// branchOnly: a branch admin's view (pages/BranchAdmin.tsx). Only the settings a
// branch can override, for their own branches: breaks and the Time Approval sort.
export default function TenantAdminEmployeesTab({ initialSubTab, branchOnly = false }: { initialSubTab?: EmployeeSubTab; branchOnly?: boolean }) {
  const { t } = useTranslation()
  const { refreshConfig } = useAuth()
  const [subTab, setSubTab] = useState<EmployeeSubTab>(
    branchOnly ? (initialSubTab === 'other' ? 'other' : 'breaks') : (initialSubTab ?? 'time-approval'))

  const SUB_TABS: { id: EmployeeSubTab; label: string }[] = branchOnly ? [
    { id: 'breaks', label: t('tenantAdmin.employees.breaksTitle') },
    { id: 'other', label: t('tenantAdmin.employees.approvalSortTitle') },
  ] : [
    { id: 'time-approval', label: t('tenantAdmin.employees.timeApprovalTitle') },
    { id: 'breaks', label: t('tenantAdmin.employees.breaksTitle') },
    { id: 'other', label: t('tenantAdmin.employees.otherTitle') },
  ]

  const [users, setUsers] = useState<ApprovalUser[]>([])
  const [usersLoading, setUsersLoading] = useState(false)
  const [selectedUserId, setSelectedUserId] = useState('')

  const [employees, setEmployees] = useState<EmployeeRow[]>([])
  const [employeesLoading, setEmployeesLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [showInactive, setShowInactive] = useState(false)

  // Excluded ids as currently edited, plus a snapshot of what is stored, so the
  // Save button can be inert until something actually changes.
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set())
  const [loadedIds, setLoadedIds] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState('')

  // Break options offered on the external employee page. Kept in its own state
  // from the approval tab's, so saving one can never be confused with the other.
  const [breakFlexible, setBreakFlexible] = useState(true)
  const [breakFixed, setBreakFixed] = useState<number[]>([])
  const [breaksLoaded, setBreaksLoaded] = useState<{ flexible: boolean; fixed: number[] } | null>(null)
  const [breaksSaving, setBreaksSaving] = useState(false)
  const [breaksDone, setBreaksDone] = useState('')
  // Per-branch breaks (branch model step 3). '' = the whole business. A branch
  // either follows the whole business (inherit) or keeps its own options.
  const [branches, setBranches] = useState<Branch[]>([])
  const [branchesLoaded, setBranchesLoaded] = useState(false)
  const [several, setSeveral] = useState(false)
  const [breakScope, setBreakScope] = useState('')
  const [breakInherit, setBreakInherit] = useState(false)
  const [breakInheritLoaded, setBreakInheritLoaded] = useState(false)
  const [accountBreaks, setAccountBreaks] = useState<{ flexible: boolean; fixed: number[] } | null>(null)

  // Time Approval's default order (db/80).
  const [sortBy, setSortBy] = useState<ApprovalSort>('name')
  const [sortDesc, setSortDesc] = useState(false)
  const [sortLoaded, setSortLoaded] = useState<{ sort: ApprovalSort; desc: boolean } | null>(null)
  // Per-branch Time Approval sort ('' = whole business), as for breaks.
  const [sortScope, setSortScope] = useState('')
  const [sortInherit, setSortInherit] = useState(false)
  const [sortInheritLoaded, setSortInheritLoaded] = useState(false)
  const [accountSort, setAccountSort] = useState<{ sort: ApprovalSort; desc: boolean } | null>(null)
  const [sortSaving, setSortSaving] = useState(false)
  const [sortDone, setSortDone] = useState('')
  const sortChanged = !!sortLoaded && (sortLoaded.sort !== sortBy || sortLoaded.desc !== sortDesc || sortInherit !== sortInheritLoaded)

  // Time Approval and Time Entry as one page or two. Stored in tenants.ui_config.
  const [combined, setCombined] = useState<TimePagesLayout>('separate')
  const [combinedLoaded, setCombinedLoaded] = useState<TimePagesLayout | null>(null)
  const [combinedSaving, setCombinedSaving] = useState(false)
  const [combinedDone, setCombinedDone] = useState('')
  const combinedChanged = combinedLoaded !== null && combinedLoaded !== combined

  // Language ticked for a new employee on the external employee page (time
  // reporting). Stored in tenants.ui_config; each employee keeps their own (db/86).
  const [empLang, setEmpLang] = useState<EmployeeLanguageSetting>('tenant')
  const [empLangLoaded, setEmpLangLoaded] = useState<EmployeeLanguageSetting | null>(null)
  const [empLangSaving, setEmpLangSaving] = useState(false)
  const [empLangDone, setEmpLangDone] = useState('')
  const empLangChanged = empLangLoaded !== null && empLangLoaded !== empLang

  // External employee pages every employee has unless unticked on their profile
  // (ui_config.ui.employeePages; exceptions in employees.external_pages, db/87).
  const [empPages, setEmpPages] = useState<EmployeePages>({ timeReporting: true, pendingOrders: false, workLog: false })
  const [empPagesLoaded, setEmpPagesLoaded] = useState<EmployeePages | null>(null)
  const [empPagesSaving, setEmpPagesSaving] = useState(false)
  const [empPagesDone, setEmpPagesDone] = useState('')
  const [confirmPagesOff, setConfirmPagesOff] = useState(false)
  const empPagesChanged = !!empPagesLoaded && EMPLOYEE_PAGES.some(k => empPagesLoaded[k] !== empPages[k])

  // Which listings the employee Pending orders page offers (ui_config.ui.
  // pendingOrdersViews). Both by default; at least one is always kept.
  type PendingViews = { byCustomer: boolean; byProduct: boolean }
  const [pendingViews, setPendingViews] = useState<PendingViews>({ byCustomer: true, byProduct: true })
  const [pendingViewsLoaded, setPendingViewsLoaded] = useState<PendingViews | null>(null)
  const [pendingViewsSaving, setPendingViewsSaving] = useState(false)
  const [pendingViewsDone, setPendingViewsDone] = useState('')
  const pendingViewsChanged = !!pendingViewsLoaded
    && (pendingViewsLoaded.byCustomer !== pendingViews.byCustomer || pendingViewsLoaded.byProduct !== pendingViews.byProduct)

  // A branch admin has no whole business: nothing loads until their branch is picked.
  useEffect(() => { if (!branchOnly) loadUsers() }, [branchOnly])
  // A branch admin waits for their branch list: with several branches a branch is
  // picked first; with one, its values are the account's (no scope).
  const waitForBranch = (scope: string) => branchOnly && (!branchesLoaded || (several && !scope))
  useEffect(() => { if (subTab === 'other' && !waitForBranch(sortScope)) loadSortSettings(sortScope) }, [subTab, sortScope, branchesLoaded])
  useEffect(() => { if (subTab === 'other' && !branchOnly) { loadCombinedSetting(); loadEmpLangSetting(); loadEmpPagesSetting(); loadPendingViewsSetting() } }, [subTab])
  // Re-read each time the tab is opened, so it never shows a stale copy of what
  // another admin saved in the meantime.
  useEffect(() => { if (subTab === 'breaks' && !waitForBranch(breakScope)) loadBreakSettings(breakScope) }, [subTab, breakScope, branchesLoaded])
  useEffect(() => {
    if (subTab !== 'breaks' && subTab !== 'other') return
    fetchBranchList().then(({ branches: list, several: many }) => {
      setBranches(list)
      setSeveral(many)
      // A branch admin in an account with several branches works on their branch.
      if (branchOnly && many && list.length) {
        setBreakScope(s => s || list[0].id)
        setSortScope(s => s || list[0].id)
      }
      setBranchesLoaded(true)
    })
  }, [subTab])
  useEffect(() => { if (selectedUserId) loadEmployees(selectedUserId) }, [selectedUserId])
  useEffect(() => { setDone('') }, [excludedIds])

  async function loadUsers() {
    try {
      setUsersLoading(true)
      const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin?action=getTimeApprovalUsers`, { headers: getAuthHeaders() })
      if (!res.ok) return
      const data = await res.json()
      setUsers(Array.isArray(data.users) ? data.users : [])
    } catch { /* leaves the picker empty; nothing is silently saved */ }
    finally { setUsersLoading(false) }
  }

  async function loadEmployees(userId: string) {
    try {
      setEmployeesLoading(true)
      const res = await fetch(
        `${apiBase()}/.netlify/functions/tenant-admin?action=getTimeApprovalExclusions&user_id=${encodeURIComponent(userId)}`,
        { headers: getAuthHeaders() },
      )
      if (!res.ok) return
      const data = await res.json()
      const rows: EmployeeRow[] = Array.isArray(data.employees) ? data.employees : []
      setEmployees(rows)
      const ids = new Set(rows.filter(r => r.excluded).map(r => r.id))
      setExcludedIds(ids)
      setLoadedIds(new Set(ids))
    } catch { /* same */ }
    finally { setEmployeesLoading(false) }
  }

  const breaksChanged = useMemo(() => {
    if (!breaksLoaded) return false
    if (breakInherit !== breakInheritLoaded) return true
    if (breaksLoaded.flexible !== breakFlexible) return true
    if (breaksLoaded.fixed.length !== breakFixed.length) return true
    return breaksLoaded.fixed.some(m => !breakFixed.includes(m))
  }, [breaksLoaded, breakFlexible, breakFixed, breakInherit, breakInheritLoaded])

  async function loadSortSettings(scope: string) {
    try {
      setSortDone('')
      const q = scope ? `&branch_id=${encodeURIComponent(scope)}` : ''
      const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin?action=getTimeApprovalSort${q}`, { headers: getAuthHeaders() })
      if (!res.ok) return
      const data = await res.json()
      const read = (d: any) => ({
        sort: (APPROVAL_SORTS.includes(d?.sort) ? d.sort : 'name') as ApprovalSort,
        desc: d?.desc === true,
      })
      const account = read(data)
      // A branch with no default of its own shows the whole business's, read-only.
      const inherit = !!scope && data?.branch == null
      const shown = scope && !inherit ? read(data.branch) : account
      setAccountSort(account)
      setSortInherit(inherit)
      setSortInheritLoaded(inherit)
      setSortBy(shown.sort)
      setSortDesc(shown.desc)
      setSortLoaded(shown)
    } catch { /* leaves the defaults showing; nothing is saved without a click */ }
  }

  function toggleSortInherit(inherit: boolean) {
    setSortDone('')
    setSortInherit(inherit)
    if (inherit && accountSort) { setSortBy(accountSort.sort); setSortDesc(accountSort.desc) }
  }

  async function saveSortSettings() {
    if (!sortChanged) return
    try {
      setSortSaving(true)
      const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify(sortScope && sortInherit
          ? { action: 'saveTimeApprovalSort', branch_id: sortScope, inherit: true }
          : { action: 'saveTimeApprovalSort', branch_id: sortScope || undefined, sort: sortBy, desc: sortDesc }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || t('tenantAdmin.employees.saveFailed'))
      }
      setSortLoaded({ sort: sortBy, desc: sortDesc })
      setSortInheritLoaded(sortInherit)
      setSortDone(t('saved'))
    } catch (e) {
      alert(e instanceof Error ? e.message : t('tenantAdmin.employees.saveFailed'))
    } finally {
      setSortSaving(false)
    }
  }

  async function fetchUiConfig(): Promise<Record<string, any>> {
    const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin?action=getUiConfig`, { headers: getAuthHeaders() })
    if (!res.ok) throw new Error(t('tenantAdmin.employees.saveFailed'))
    const data = await res.json()
    return data.uiConfig && typeof data.uiConfig === 'object' ? data.uiConfig : {}
  }

  async function loadCombinedSetting() {
    try {
      setCombinedDone('')
      const cfg = await fetchUiConfig()
      const saved = cfg.ui?.timePagesLayout
      const value: TimePagesLayout = saved === 'separate' || saved === 'sections' || saved === 'combined'
        ? saved
        : (cfg.ui?.timeApprovalEntryCombined === true ? 'sections' : 'separate')
      setCombined(value)
      setCombinedLoaded(value)
    } catch { /* leaves the defaults showing; nothing is saved without a click */ }
  }

  async function saveCombinedSetting() {
    if (!combinedChanged) return
    try {
      setCombinedSaving(true)
      // ui_config is saved whole, so read the current copy and change only this
      // key — anything another admin saved in UI Settings is kept.
      const cfg = await fetchUiConfig()
      // The boolean is kept in step so anything still reading it sees one page
      // whenever Time Entry is not its own page.
      const updated = {
        ...cfg,
        ui: { ...(cfg.ui || {}), timePagesLayout: combined, timeApprovalEntryCombined: combined !== 'separate' },
      }
      const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'updateUiConfig', uiConfig: updated }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || t('tenantAdmin.employees.saveFailed'))
      }
      // Same as UI Settings: the menu and the /time-approval route read the
      // config from userData, so this applies at once without a reload.
      try {
        const stored = JSON.parse(localStorage.getItem('userData') || '{}')
        stored.uiConfig = updated
        localStorage.setItem('userData', JSON.stringify(stored))
      } catch { /* ignore */ }
      refreshConfig()
      setCombinedLoaded(combined)
      setCombinedDone(t('saved'))
    } catch (e) {
      alert(e instanceof Error ? e.message : t('tenantAdmin.employees.saveFailed'))
    } finally {
      setCombinedSaving(false)
    }
  }

  async function loadEmpLangSetting() {
    try {
      setEmpLangDone('')
      const cfg = await fetchUiConfig()
      const saved = cfg.ui?.employeeLanguage
      const value: EmployeeLanguageSetting = saved === 'es' || saved === 'en' ? saved : 'tenant'
      setEmpLang(value)
      setEmpLangLoaded(value)
    } catch { /* leaves the default showing; nothing is saved without a click */ }
  }

  async function saveEmpLangSetting() {
    if (!empLangChanged) return
    try {
      setEmpLangSaving(true)
      // ui_config is saved whole: read the current copy and change only this key.
      const cfg = await fetchUiConfig()
      const updated = { ...cfg, ui: { ...(cfg.ui || {}), employeeLanguage: empLang } }
      const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'updateUiConfig', uiConfig: updated }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || t('tenantAdmin.employees.saveFailed'))
      }
      // New Employee reads the default from userData, so it applies without a reload.
      try {
        const stored = JSON.parse(localStorage.getItem('userData') || '{}')
        stored.uiConfig = updated
        localStorage.setItem('userData', JSON.stringify(stored))
      } catch { /* ignore */ }
      refreshConfig()
      setEmpLangLoaded(empLang)
      setEmpLangDone(t('saved'))
    } catch (e) {
      alert(e instanceof Error ? e.message : t('tenantAdmin.employees.saveFailed'))
    } finally {
      setEmpLangSaving(false)
    }
  }

  async function loadEmpPagesSetting() {
    try {
      setEmpPagesDone('')
      const cfg = await fetchUiConfig()
      const value = employeePageDefaultsFrom(cfg.ui)
      setEmpPages(value)
      setEmpPagesLoaded(value)
    } catch { /* leaves the defaults showing; nothing is saved without a click */ }
  }

  async function saveEmpPagesSetting() {
    if (!empPagesChanged) return
    // Taking a page away reaches every employee who follows the default: ask first.
    if (!confirmPagesOff && EMPLOYEE_PAGES.some(k => empPagesLoaded?.[k] && !empPages[k])) {
      setConfirmPagesOff(true)
      return
    }
    setConfirmPagesOff(false)
    try {
      setEmpPagesSaving(true)
      const cfg = await fetchUiConfig()
      const updated = { ...cfg, ui: { ...(cfg.ui || {}), employeePages: empPages } }
      const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'updateUiConfig', uiConfig: updated }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || t('tenantAdmin.employees.saveFailed'))
      }
      try {
        const stored = JSON.parse(localStorage.getItem('userData') || '{}')
        stored.uiConfig = updated
        localStorage.setItem('userData', JSON.stringify(stored))
      } catch { /* ignore */ }
      refreshConfig()
      setEmpPagesLoaded(empPages)
      setEmpPagesDone(t('saved'))
    } catch (e) {
      alert(e instanceof Error ? e.message : t('tenantAdmin.employees.saveFailed'))
    } finally {
      setEmpPagesSaving(false)
    }
  }

  async function loadPendingViewsSetting() {
    try {
      setPendingViewsDone('')
      const cfg = await fetchUiConfig()
      const v = cfg.ui?.pendingOrdersViews || {}
      let value = { byCustomer: v.byCustomer !== false, byProduct: v.byProduct !== false }
      if (!value.byCustomer && !value.byProduct) value = { byCustomer: true, byProduct: true }
      setPendingViews(value)
      setPendingViewsLoaded(value)
    } catch { /* leaves the defaults showing; nothing is saved without a click */ }
  }

  async function savePendingViewsSetting() {
    if (!pendingViewsChanged) return
    try {
      setPendingViewsSaving(true)
      const cfg = await fetchUiConfig()
      const updated = { ...cfg, ui: { ...(cfg.ui || {}), pendingOrdersViews: pendingViews } }
      const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'updateUiConfig', uiConfig: updated }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || t('tenantAdmin.employees.saveFailed'))
      }
      try {
        const stored = JSON.parse(localStorage.getItem('userData') || '{}')
        stored.uiConfig = updated
        localStorage.setItem('userData', JSON.stringify(stored))
      } catch { /* ignore */ }
      refreshConfig()
      setPendingViewsLoaded(pendingViews)
      setPendingViewsDone(t('saved'))
    } catch (e) {
      alert(e instanceof Error ? e.message : t('tenantAdmin.employees.saveFailed'))
    } finally {
      setPendingViewsSaving(false)
    }
  }

  async function loadBreakSettings(scope: string) {
    try {
      setBreaksDone('')
      const q = scope ? `&branch_id=${encodeURIComponent(scope)}` : ''
      const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin?action=getBreakSettings${q}`, { headers: getAuthHeaders() })
      if (!res.ok) return
      const data = await res.json()
      const read = (b: any) => ({
        flexible: b?.flexible !== false,
        fixed: Array.isArray(b?.fixed) ? b.fixed.map(Number) as number[] : [],
      })
      const account = read(data?.breaks)
      // A branch with no options of its own shows the whole business's, read-only.
      const inherit = !!scope && data?.branch == null
      const shown = scope && !inherit ? read(data.branch) : account
      setAccountBreaks(account)
      setBreakInherit(inherit)
      setBreakInheritLoaded(inherit)
      setBreakFlexible(shown.flexible)
      setBreakFixed(shown.fixed)
      setBreaksLoaded(shown)
    } catch { /* leaves the defaults showing; nothing is saved without a click */ }
  }

  function toggleBreakInherit(inherit: boolean) {
    setBreaksDone('')
    setBreakInherit(inherit)
    // Ticking shows the whole business's options again; unticking starts the
    // branch's own options from them.
    if (inherit && accountBreaks) {
      setBreakFlexible(accountBreaks.flexible)
      setBreakFixed([...accountBreaks.fixed])
    }
  }

  async function saveBreakSettings() {
    if (!breaksChanged) return
    try {
      setBreaksSaving(true)
      const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify(breakScope && breakInherit
          ? { action: 'saveBreakSettings', branch_id: breakScope, inherit: true }
          : { action: 'saveBreakSettings', branch_id: breakScope || undefined, flexible: breakFlexible, fixed: breakFixed }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || t('tenantAdmin.employees.saveFailed'))
      }
      setBreaksLoaded({ flexible: breakFlexible, fixed: [...breakFixed] })
      setBreakInheritLoaded(breakInherit)
      setBreaksDone(t('saved'))
    } catch (e) {
      alert(e instanceof Error ? e.message : t('tenantAdmin.employees.saveFailed'))
    } finally {
      setBreaksSaving(false)
    }
  }

  function toggleFixed(minutes: number) {
    setBreaksDone('')
    setBreakFixed(prev => (
      prev.includes(minutes) ? prev.filter(m => m !== minutes) : [...prev, minutes].sort((a, b) => a - b)
    ))
  }

  const hasChanges = useMemo(() => (
    excludedIds.size !== loadedIds.size || [...excludedIds].some(id => !loadedIds.has(id))
  ), [excludedIds, loadedIds])

  // Display filter ONLY. excludedIds always holds the full set for this approver,
  // including employees hidden here — the save replaces the whole set, so filtering
  // the saved payload instead would silently drop exclusions for anyone not shown.
  // An employee going inactive therefore never changes their exclusion.
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return employees.filter(e => {
      if (!showInactive && !e.active) return false
      if (!q) return true
      return e.name.toLowerCase().includes(q) || (e.job_title || '').toLowerCase().includes(q)
    })
  }, [employees, search, showInactive])

  // Exclusions that exist but are not on screen, so the count below is never
  // mysterious.
  const hiddenExcluded = useMemo(() => (
    showInactive ? 0 : employees.filter(e => !e.active && excludedIds.has(e.id)).length
  ), [employees, excludedIds, showInactive])

  function toggle(id: string) {
    setExcludedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function save() {
    if (!hasChanges || !selectedUserId) return
    try {
      setSaving(true)
      // POST actions are read from the body here, unlike GET which uses ?action=
      const res = await fetch(`${apiBase()}/.netlify/functions/tenant-admin`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'setTimeApprovalExclusions',
          user_id: selectedUserId,
          employeeIds: [...excludedIds],
        }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || t('tenantAdmin.employees.saveFailed'))
      }
      setLoadedIds(new Set(excludedIds))
      setDone(t('saved'))
    } catch (e: any) {
      alert(e?.message || t('tenantAdmin.employees.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const selectedUser = users.find(u => u.id === selectedUserId)

  return (
    <div>
      {/* Sub-tab bar */}
      <div className="booking-subtab-bar" style={{ marginBottom: 24 }}>
        <select
          className="booking-subtab-select"
          value={subTab}
          onChange={e => setSubTab(e.target.value as EmployeeSubTab)}
        >
          {SUB_TABS.map(tab => <option key={tab.id} value={tab.id}>{tab.label}</option>)}
        </select>
        <div className="booking-subtab-tabs" style={{ gap: 4, borderBottom: '1px solid var(--separator)' }}>
          {SUB_TABS.map(tab => (
            <button key={tab.id} onClick={() => setSubTab(tab.id)} style={{
              background: 'none', border: 'none',
              borderBottom: subTab === tab.id ? '2px solid var(--primary)' : '2px solid transparent',
              color: subTab === tab.id ? 'var(--primary)' : 'var(--text-secondary)',
              fontWeight: subTab === tab.id ? 600 : 400,
              fontSize: 14, padding: '6px 14px 10px', cursor: 'pointer', marginBottom: -1,
            }}>
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'breaks' && (<>
        <p style={{ marginTop: 0, marginBottom: 16, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          {t('tenantAdmin.employees.breaksDesc')}
        </p>

        {/* Per-branch breaks: hidden while the account has one branch */}
        <BranchSettingPicker several={several}
          branches={branches} scope={breakScope} onScope={setBreakScope}
          inherit={breakInherit} onInherit={toggleBreakInherit} branchOnly={branchOnly}
        />

        <div style={{ display: 'grid', gap: 2, marginBottom: 16 }}>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '8px 10px', borderRadius: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={breakFlexible}
              disabled={!!breakScope && breakInherit}
              onChange={e => { setBreaksDone(''); setBreakFlexible(e.target.checked) }}
              style={{ width: 18, height: 18, flexShrink: 0, marginTop: 2 }}
            />
            <span style={{ flex: 1, minWidth: 0 }}>
              {t('tenantAdmin.employees.breakFlexible')}
              <span className="helper" style={{ display: 'block', fontSize: 12 }}>
                {t('tenantAdmin.employees.breakFlexibleHint')}
              </span>
            </span>
          </label>

          {FIXED_BREAK_OPTIONS.map(minutes => (
            <label
              key={minutes}
              style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '8px 10px', borderRadius: 6, cursor: 'pointer' }}
            >
              <input
                type="checkbox"
                checked={breakFixed.includes(minutes)}
                disabled={!!breakScope && breakInherit}
                onChange={() => toggleFixed(minutes)}
                style={{ width: 18, height: 18, flexShrink: 0, marginTop: 2 }}
              />
              <span style={{ flex: 1, minWidth: 0 }}>
                {t('tenantAdmin.employees.breakFixed', { minutes })}
                <span className="helper" style={{ display: 'block', fontSize: 12 }}>
                  {t('tenantAdmin.employees.breakFixedHint', { minutes })}
                </span>
              </span>
            </label>
          ))}
        </div>

        {/* Turning everything off is a legitimate setting — it is how the page
            behaved before breaks existed — but it should not look like a mistake. */}
        {!breakFlexible && breakFixed.length === 0 && (
          <p className="helper" style={{ marginTop: 0, marginBottom: 16 }}>
            {t('tenantAdmin.employees.breaksNoneHint')}
          </p>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            className={breaksChanged ? 'primary' : ''}
            onClick={saveBreakSettings}
            disabled={!breaksChanged || breaksSaving}
            style={{
              height: 36, padding: '0 20px', fontSize: 13,
              opacity: breaksChanged ? 1 : 0.5,
              cursor: breaksChanged ? 'pointer' : 'not-allowed',
            }}
          >
            {breaksSaving ? t('saving') : t('saveChanges')}
          </button>
          {breaksDone && <span style={{ color: 'var(--color-success)', fontSize: 13 }}>{breaksDone}</span>}
        </div>
      </>)}

      {subTab === 'other' && (<>
        <h4 style={{ marginTop: 0, marginBottom: 6 }}>{t('tenantAdmin.employees.approvalSortTitle')}</h4>
        <p style={{ marginTop: 0, marginBottom: 16, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          {t('tenantAdmin.employees.approvalSortDesc')}
        </p>

        <BranchSettingPicker several={several}
          branches={branches} scope={sortScope} onScope={setSortScope}
          inherit={sortInherit} onInherit={toggleSortInherit} branchOnly={branchOnly}
        />

        <div style={{ display: 'grid', gap: 12, marginBottom: 16, maxWidth: 360 }}>
          <div>
            <label>{t('tenantAdmin.employees.approvalSortBy')}</label>
            <select
              value={sortBy}
              onChange={e => { setSortDone(''); setSortBy(e.target.value as ApprovalSort) }}
              disabled={!!sortScope && sortInherit}
              style={{ width: '100%' }}
            >
              {APPROVAL_SORTS.map(key => (
                <option key={key} value={key}>{t(`timeApproval.sort_${key}`)}</option>
              ))}
            </select>
          </div>
          <div>
            <label>{t('tenantAdmin.employees.approvalSortOrder')}</label>
            <div className="seg-bar seg-bar--fill">
              <button
                type="button"
                className={`seg${!sortDesc ? ' active' : ''}`}
                disabled={!!sortScope && sortInherit}
                onClick={() => { setSortDone(''); setSortDesc(false) }}
              >
                ↑ {t('timeApproval.sortAscending')}
              </button>
              <button
                type="button"
                className={`seg${sortDesc ? ' active' : ''}`}
                disabled={!!sortScope && sortInherit}
                onClick={() => { setSortDone(''); setSortDesc(true) }}
              >
                ↓ {t('timeApproval.sortDescending')}
              </button>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            className={sortChanged ? 'primary' : ''}
            onClick={saveSortSettings}
            disabled={!sortChanged || sortSaving}
            style={{
              height: 36, padding: '0 20px', fontSize: 13,
              opacity: sortChanged ? 1 : 0.5,
              cursor: sortChanged ? 'pointer' : 'not-allowed',
            }}
          >
            {sortSaving ? t('saving') : t('saveChanges')}
          </button>
          {sortDone && <span style={{ color: 'var(--color-success)', fontSize: 13 }}>{sortDone}</span>}
        </div>

        {/* The rest is account-wide: not for a branch admin. */}
        {!branchOnly && (<>
        <h4 style={{ marginTop: 32, marginBottom: 6 }}>{t('tenantAdmin.employees.timePagesTitle')}</h4>
        <p style={{ marginTop: 0, marginBottom: 16, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          {t('tenantAdmin.employees.timePagesDesc')}
        </p>

        <div style={{ marginBottom: 16, maxWidth: 480 }}>
          <div className="seg-bar seg-bar--fill">
            {([
              ['separate', 'timePagesSeparate'],
              ['sections', 'timePagesCombined'],
              ['combined', 'timePagesReporting'],
            ] as const).map(([value, key]) => (
              <button
                key={value}
                type="button"
                className={`seg${combined === value ? ' active' : ''}`}
                onClick={() => { setCombinedDone(''); setCombined(value) }}
              >
                {t(`tenantAdmin.employees.${key}`)}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            className={combinedChanged ? 'primary' : ''}
            onClick={saveCombinedSetting}
            disabled={!combinedChanged || combinedSaving}
            style={{
              height: 36, padding: '0 20px', fontSize: 13,
              opacity: combinedChanged ? 1 : 0.5,
              cursor: combinedChanged ? 'pointer' : 'not-allowed',
            }}
          >
            {combinedSaving ? t('saving') : t('saveChanges')}
          </button>
          {combinedDone && <span style={{ color: 'var(--color-success)', fontSize: 13 }}>{combinedDone}</span>}
        </div>

        <h4 style={{ marginTop: 32, marginBottom: 6 }}>{t('tenantAdmin.employees.languageTitle')}</h4>
        <p style={{ marginTop: 0, marginBottom: 16, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          {t('tenantAdmin.employees.languageDesc')}
        </p>

        <div style={{ marginBottom: 16, maxWidth: 480 }}>
          <div className="seg-bar seg-bar--fill">
            {([
              ['tenant', 'tenantAdmin.employees.languageSameAsTenant'],
              ['es', 'employees.languageEs'],
              ['en', 'employees.languageEn'],
            ] as const).map(([value, key]) => (
              <button
                key={value}
                type="button"
                className={`seg${empLang === value ? ' active' : ''}`}
                onClick={() => { setEmpLangDone(''); setEmpLang(value) }}
              >
                {t(key)}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            className={empLangChanged ? 'primary' : ''}
            onClick={saveEmpLangSetting}
            disabled={!empLangChanged || empLangSaving}
            style={{
              height: 36, padding: '0 20px', fontSize: 13,
              opacity: empLangChanged ? 1 : 0.5,
              cursor: empLangChanged ? 'pointer' : 'not-allowed',
            }}
          >
            {empLangSaving ? t('saving') : t('saveChanges')}
          </button>
          {empLangDone && <span style={{ color: 'var(--color-success)', fontSize: 13 }}>{empLangDone}</span>}
        </div>

        <h4 style={{ marginTop: 32, marginBottom: 6 }}>{t('tenantAdmin.employees.pagesTitle')}</h4>
        <p style={{ marginTop: 0, marginBottom: 16, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          {t('tenantAdmin.employees.pagesDesc')}
        </p>

        <div style={{ display: 'grid', gap: 10, marginBottom: 16 }}>
          {EMPLOYEE_PAGES.map(p => (
            <label key={p} className="check-row">
              <input
                type="checkbox"
                checked={empPages[p]}
                onChange={e => { setEmpPagesDone(''); setEmpPages(prev => ({ ...prev, [p]: e.target.checked })) }}
              />
              <span>{t(`employees.page_${p}`)}</span>
            </label>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            className={empPagesChanged ? 'primary' : ''}
            onClick={saveEmpPagesSetting}
            disabled={!empPagesChanged || empPagesSaving}
            style={{
              height: 36, padding: '0 20px', fontSize: 13,
              opacity: empPagesChanged ? 1 : 0.5,
              cursor: empPagesChanged ? 'pointer' : 'not-allowed',
            }}
          >
            {empPagesSaving ? t('saving') : t('saveChanges')}
          </button>
          {empPagesDone && <span style={{ color: 'var(--color-success)', fontSize: 13 }}>{empPagesDone}</span>}
        </div>

        <h4 style={{ marginTop: 32, marginBottom: 6 }}>{t('tenantAdmin.employees.pendingViewsTitle')}</h4>
        <p style={{ marginTop: 0, marginBottom: 16, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          {t('tenantAdmin.employees.pendingViewsDesc')}
        </p>

        {/* Listings only matter while the Pending orders page is on (follows the
            ticks above, saved or not) */}
        {!empPages.pendingOrders ? (
          <p style={{ margin: 0, fontSize: 14, color: 'var(--text-secondary)', fontStyle: 'italic', lineHeight: 1.6 }}>
            {t('tenantAdmin.employees.pendingViewsInactive')}
          </p>
        ) : (<>
        <div style={{ display: 'grid', gap: 10, marginBottom: 16 }}>
          {(['byCustomer', 'byProduct'] as const).map(k => {
            // The last ticked listing cannot be unticked
            const onlyOne = pendingViews[k] && !pendingViews[k === 'byCustomer' ? 'byProduct' : 'byCustomer']
            return (
              <label key={k} className="check-row">
                <input
                  type="checkbox"
                  checked={pendingViews[k]}
                  disabled={onlyOne}
                  onChange={e => { setPendingViewsDone(''); setPendingViews(prev => ({ ...prev, [k]: e.target.checked })) }}
                />
                <span>{t(`tenantAdmin.employees.pendingView_${k}`)}</span>
              </label>
            )
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            className={pendingViewsChanged ? 'primary' : ''}
            onClick={savePendingViewsSetting}
            disabled={!pendingViewsChanged || pendingViewsSaving}
            style={{
              height: 36, padding: '0 20px', fontSize: 13,
              opacity: pendingViewsChanged ? 1 : 0.5,
              cursor: pendingViewsChanged ? 'pointer' : 'not-allowed',
            }}
          >
            {pendingViewsSaving ? t('saving') : t('saveChanges')}
          </button>
          {pendingViewsDone && <span style={{ color: 'var(--color-success)', fontSize: 13 }}>{pendingViewsDone}</span>}
        </div>
        </>)}

        {confirmPagesOff && (
          <div className="confirm-backdrop" onClick={() => setConfirmPagesOff(false)}>
            <div className="card confirm-dialog" onClick={e => e.stopPropagation()}>
              <h3>{t('tenantAdmin.employees.pagesOffTitle')}</h3>
              <p className="confirm-dialog__text">
                {t('tenantAdmin.employees.pagesOffText', {
                  pages: EMPLOYEE_PAGES.filter(k => empPagesLoaded?.[k] && !empPages[k]).map(k => t(`employees.page_${k}`)).join(', '),
                })}
              </p>
              <div className="confirm-dialog__actions">
                <button onClick={() => setConfirmPagesOff(false)}>{t('cancel')}</button>
                <button className="btn-danger" onClick={saveEmpPagesSetting}>{t('tenantAdmin.employees.pagesOffConfirm')}</button>
              </div>
            </div>
          </div>
        )}
        </>)}
      </>)}

      {subTab === 'time-approval' && (<>
        <p style={{ marginTop: 0, marginBottom: 16, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          {t('tenantAdmin.employees.timeApprovalDesc')}
        </p>

        <label>{t('tenantAdmin.employees.approver')}</label>
        <select
          value={selectedUserId}
          onChange={e => setSelectedUserId(e.target.value)}
          style={{ marginBottom: 16 }}
        >
          <option value="">{usersLoading ? t('loading') : t('tenantAdmin.employees.selectApprover')}</option>
          {users.map(u => (
            <option key={u.id} value={u.id}>{u.name || u.email || u.id}</option>
          ))}
        </select>

        {!selectedUserId ? (
          <p className="helper">{t('tenantAdmin.employees.selectApproverHint')}</p>
        ) : employeesLoading ? (
          <div style={{ color: 'var(--muted)', fontSize: 14 }}>{t('loading')}</div>
        ) : employees.length === 0 ? (
          <p className="helper">{t('tenantAdmin.employees.noEmployees')}</p>
        ) : (
          <>
            <input
              type="search"
              placeholder={t('tenantAdmin.employees.search')}
              value={search}
              onChange={e => setSearch(e.target.value)}
              style={{ marginBottom: 12 }}
            />

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: 12 }}>
              <input
                type="checkbox"
                checked={showInactive}
                onChange={e => setShowInactive(e.target.checked)}
                style={{ width: 18, height: 18 }}
              />
              <span>{t('employees.showInactive')}</span>
            </label>

            <div style={{ display: 'grid', gap: 2, marginBottom: 16 }}>
              {visible.map(emp => (
                <label
                  key={emp.id}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '8px 10px', borderRadius: 6, cursor: 'pointer',
                    // Inactive employees stay listed: their past entries may still
                    // be awaiting approval.
                    opacity: emp.active ? 1 : 0.55,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={excludedIds.has(emp.id)}
                    onChange={() => toggle(emp.id)}
                    style={{ width: 18, height: 18, flexShrink: 0 }}
                  />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    {emp.name}
                    {emp.employee_code && (
                      <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--text-secondary)' }}>{emp.employee_code}</span>
                    )}
                    {emp.job_title && <span className="chip">{emp.job_title}</span>}
                    {!emp.active && (
                      <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--color-error)' }}>
                        {t('employees.inactiveBadge')}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <button
                className={hasChanges ? 'primary' : ''}
                onClick={save}
                disabled={!hasChanges || saving}
                style={{
                  height: 36, padding: '0 20px', fontSize: 13,
                  opacity: hasChanges ? 1 : 0.5,
                  cursor: hasChanges ? 'pointer' : 'not-allowed',
                }}
              >
                {saving ? t('saving') : t('saveChanges')}
              </button>
              {done && <span style={{ color: 'var(--color-success)', fontSize: 13 }}>{done}</span>}
              <span className="helper" style={{ fontSize: 12 }}>
                {t('tenantAdmin.employees.excludedCount', { n: excludedIds.size, name: selectedUser?.name || '' })}
                {hiddenExcluded > 0 && ` · ${t('tenantAdmin.employees.hiddenInactiveExcluded', { n: hiddenExcluded })}`}
              </span>
            </div>
          </>
        )}
      </>)}
    </div>
  )
}
