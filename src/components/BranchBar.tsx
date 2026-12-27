// src/components/BranchBar.tsx
// The branch selector: all branches, some, or one. Hidden unless the user may view
// at least two branches. While a narrower selection is active, a page that does
// not filter by branch yet says it shows all branches (BRANCH_AWARE_PATHS), so
// the selector never claims more than the page delivers.

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { matchPath, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import { applyTheme, getMode, getSkin } from '../lib/theme'
import { branchColor } from '../lib/branchColors'
import {
  BRANCH_AWARE_PATHS, BRANCH_VIEW_EVENT, branchesHiddenOnPage,
  getSelectedBranchIds, getViewableBranches, setSelectedBranchIds,
} from '../lib/branchView'

export default function BranchBar({ onChange }: { onChange: () => void }) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const location = useLocation()
  const [selected, setSelected] = useState<string[] | null>(getSelectedBranchIds)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  // Re-read when the identity or its branch list changes, or another tab changes it.
  useEffect(() => {
    const sync = () => setSelected(getSelectedBranchIds())
    sync()
    window.addEventListener(BRANCH_VIEW_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(BRANCH_VIEW_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [user?.tenantId, user?.id, user?.impersonatingUser?.id, JSON.stringify(user?.branches ?? [])])

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const branches = getViewableBranches()
  if (branches.length < 2) return null

  function choose(ids: string[] | null) {
    setSelectedBranchIds(ids)
    setSelected(getSelectedBranchIds())
    applyTheme(getMode(), getSkin())
    onChange()
  }

  function toggle(id: string) {
    const current = selected ?? branches.map(b => b.id)
    const next = current.includes(id) ? current.filter(x => x !== id) : [...current, id]
    if (next.length > 0) choose(next)
  }

  const inView = selected ? branches.filter(b => selected.includes(b.id)) : branches
  const label = !selected
    ? t('branchView.all')
    : inView.length <= 2
      ? inView.map(b => b.name).join(' + ')
      : t('branchView.count', { count: inView.length })
  const pageIgnoresSelection = !!selected
    && !BRANCH_AWARE_PATHS.some(p => matchPath({ path: p, end: true }, location.pathname))
  // Feature access per branch: selected branches where this person lacks the page.
  const hiddenHere = branchesHiddenOnPage(location.pathname)

  return (
    <div className="branch-bar no-print" ref={ref}>
      <button
        type="button"
        className="branch-bar__button"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
      >
        <span className="branch-bar__label">{t('branchView.label')}</span>
        <span className="branch-bar__value">{label}</span>
        <span aria-hidden="true">▾</span>
      </button>

      {pageIgnoresSelection && (
        <span className="branch-bar__note" title={t('branchView.pageNotFilteredHint')}>
          {t('branchView.pageNotFiltered')}
        </span>
      )}

      {/* Only when some selected branches have the page; with none, App shows a
          message instead of the page. */}
      {hiddenHere.length > 0 && hiddenHere.length < inView.length && (
        <span className="branch-bar__note branch-bar__note--warn" title={t('branchView.pageNoAccessHint')}>
          {t('branchView.pageNoAccess', { names: hiddenHere.map(b => b.name).join(', ') })}
        </span>
      )}

      {open && (
        <div className="branch-bar__menu" role="menu">
          <label className="branch-bar__option branch-bar__option--all">
            {/* All closes the menu like Only does; single branches keep it open so several can be ticked. */}
            <input type="checkbox" checked={!selected} onChange={() => { choose(null); setOpen(false) }} />
            <span>{t('branchView.all')}</span>
          </label>
          {branches.map(b => {
            const checked = !selected || selected.includes(b.id)
            const onlyOne = !!selected && selected.length === 1 && checked
            return (
              <div key={b.id} className="branch-bar__option-row">
                <label className="branch-bar__option">
                  <input type="checkbox" checked={checked} disabled={onlyOne} onChange={() => toggle(b.id)} />
                  {/* The branch's colour, as on its records' stripes (lib/branchColors.ts). */}
                  <span className="branch-dot" style={{ ['--branch-color' as string]: branchColor(b) } as CSSProperties} />
                  <span>{b.name}</span>
                </label>
                <button type="button" className="branch-bar__only" onClick={() => { choose([b.id]); setOpen(false) }}>
                  {t('branchView.only')}
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
