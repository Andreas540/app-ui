// src/components/BranchTag.tsx
// A record's branch in a list, shown only while several branches are in view: with
// one in view every row is that branch's, and the marks would repeat it on every
// line. Two marks, both in the branch's colour (lib/branchColors.ts):
//   * BranchTag: a small pill with the branch's name beside the record;
//   * useBranchStripe: a stripe on the record's right edge, for the row itself.
// Looks: .branch-tag and .branch-stripe in styles.css.

import { useEffect, useState, type CSSProperties } from 'react'
import { BRANCH_VIEW_EVENT, getSelectedBranchIds, getViewableBranches } from '../lib/branchView'
import { branchColor } from '../lib/branchColors'

function severalInView(): boolean {
  const sel = getSelectedBranchIds()
  return sel ? sel.length > 1 : getViewableBranches().length > 1
}

export function useSeveralBranchesInView(): boolean {
  const [shown, setShown] = useState(severalInView)
  useEffect(() => {
    const update = () => setShown(severalInView())
    window.addEventListener(BRANCH_VIEW_EVENT, update)
    return () => window.removeEventListener(BRANCH_VIEW_EVENT, update)
  }, [])
  return shown
}

type StripeProps = { className?: string; style?: CSSProperties }

/**
 * Props for a list row: `<div {...stripe(row.branch_id)}>`, or merge with the row's
 * own with stripe(id, 'row-class', { ...ownStyle }). A row passing its own style
 * also gets 10px of right padding, so content at its right edge clears the stripe
 * (its own paddingRight wins). Nothing is added while one branch is in view, or for
 * a record without a known branch.
 */
export function useBranchStripe(): (branchId?: string | null, className?: string, style?: CSSProperties) => StripeProps {
  const shown = useSeveralBranchesInView()
  return (branchId, className, style) => {
    const b = shown && branchId ? getViewableBranches().find(x => x.id === branchId) : null
    if (!b) return { className, style }
    return {
      className: className ? `${className} branch-stripe` : 'branch-stripe',
      style: { ...(style ? { paddingRight: 10 } : {}), ...style, ['--branch-color' as string]: branchColor(b) } as CSSProperties,
    }
  }
}

export default function BranchTag({ branchId }: { branchId?: string | null }) {
  const shown = useSeveralBranchesInView()
  if (!shown || !branchId) return null
  const b = getViewableBranches().find(x => x.id === branchId)
  if (!b) return null
  return (
    <span className="branch-tag" style={{ ['--branch-color' as string]: branchColor(b) } as CSSProperties}>
      {b.name}
    </span>
  )
}
