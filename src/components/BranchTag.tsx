// src/components/BranchTag.tsx
// A record's branch, as a small tag beside it in a list (an order, a payment).
// Shown only while several branches are in view: with one in view every row is
// that branch's, and the tag would repeat it on every line. Looks: .branch-tag in
// styles.css.

import { useEffect, useState } from 'react'
import { BRANCH_VIEW_EVENT, getSelectedBranchIds, getViewableBranches } from '../lib/branchView'

function severalInView(): boolean {
  const sel = getSelectedBranchIds()
  return sel ? sel.length > 1 : getViewableBranches().length > 1
}

export default function BranchTag({ branchId }: { branchId?: string | null }) {
  const [shown, setShown] = useState(severalInView)
  useEffect(() => {
    const update = () => setShown(severalInView())
    window.addEventListener(BRANCH_VIEW_EVENT, update)
    return () => window.removeEventListener(BRANCH_VIEW_EVENT, update)
  }, [])
  if (!shown || !branchId) return null
  const name = getViewableBranches().find(b => b.id === branchId)?.name
  if (!name) return null
  return <span className="branch-tag">{name}</span>
}
