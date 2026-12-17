// src/components/BranchField.tsx
// The Branch field on create forms: which branch a new record belongs to.
// Branch model, create-path pass (.claude/docs/branch-model.md, "Creating records").
//
// One component for every form, so it looks and behaves the same everywhere:
//   - shown only when several branches are in view (one in view: that branch, no
//     field, the server takes it);
//   - pre-filled with the customer's branch when the record has a customer,
//     otherwise empty and required;
//   - read-only when editing an existing record (moving it is a separate decision).
// Forms place it as their first field, always (Andreas, 2026-12-16; Payments too,
// although its choices follow the customer), and send choice.branchId as branch_id.
//
//   const branch = useBranchChoice({ customerBranchId: person?.branch_id })
//   <BranchField choice={branch} />
//   if (branch.missing) { alert(t('branchView.required')); return }
//   body.branch_id = branch.branchId

import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BRANCH_VIEW_EVENT, branchesForPage, getViewableBranches } from '../lib/branchView'

export interface BranchOption { id: string; name: string }

export interface BranchChoice {
  /** The field is on the form. */
  shown: boolean
  options: BranchOption[]
  value: string
  setValue: (id: string) => void
  /** Shown and nothing chosen: the save must stop. */
  missing: boolean
  /** What to send as branch_id: the choice when shown, else null (the server
   *  takes the branch in view). */
  branchId: string | null
  /** Labelled "(customer's branch)" in the list. */
  customerBranchId: string | null
  readOnly: boolean
}

/**
 * The branches in view: the selector's choice, or every branch the user may see,
 * narrowed to the branches where this person has the current page (feature
 * access per branch, branchesForPage).
 */
function branchesInView(): BranchOption[] {
  const viewable = getViewableBranches()
  const sel = branchesForPage()
  return (sel ? viewable.filter(b => sel.includes(b.id)) : viewable).map(b => ({ id: b.id, name: b.name }))
}

export function useBranchChoice(opts: {
  /** The record's customer's branch, when it has a customer. */
  customerBranchId?: string | null
  /** A fixed list instead of the branches in view (payments on account). */
  options?: BranchOption[] | null
  /** The starting value with a fixed list (the server's default). */
  defaultId?: string | null
  /** Editing an existing record: show its branch, not changeable. */
  current?: string | null
} = {}): BranchChoice {
  const [inView, setInView] = useState<BranchOption[]>(branchesInView)
  useEffect(() => {
    const update = () => setInView(branchesInView())
    window.addEventListener(BRANCH_VIEW_EVENT, update)
    return () => window.removeEventListener(BRANCH_VIEW_EVENT, update)
  }, [])

  const readOnly = opts.current != null
  const options = opts.options ?? inView
  const ids = options.map(o => o.id).join(',')
  const customerBranchId = opts.customerBranchId ?? null
  const shown = readOnly ? getViewableBranches().length > 1 : options.length > 1

  // The starting value: the record's own, else the given default, else the
  // customer's branch; otherwise empty. Recomputed when the customer or the
  // choices change, so picking another customer re-fills the field.
  const start = useMemo(() => {
    const has = (id: string | null | undefined) => !!id && options.some(o => o.id === id)
    if (readOnly) return opts.current!
    if (has(opts.defaultId)) return opts.defaultId!
    if (has(customerBranchId)) return customerBranchId!
    return ''
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, customerBranchId, opts.defaultId, opts.current])
  const [value, setValue] = useState(start)
  useEffect(() => { setValue(start) }, [start])

  return {
    shown,
    options: readOnly && !options.some(o => o.id === opts.current)
      ? [...options, ...getViewableBranches().filter(b => b.id === opts.current).map(b => ({ id: b.id, name: b.name }))]
      : options,
    value,
    setValue,
    missing: shown && !readOnly && !value,
    branchId: shown && !readOnly ? (value || null) : null,
    customerBranchId,
    readOnly,
  }
}

export function BranchField({ choice }: { choice: BranchChoice }) {
  const { t } = useTranslation()
  if (!choice.shown) return null
  const label = (o: BranchOption) =>
    o.id === choice.customerBranchId ? t('branchView.customersBranch', { name: o.name }) : o.name
  return (
    <div className="branch-field">
      <label htmlFor="branch-field">{t('branchView.field')}</label>
      <select
        id="branch-field"
        value={choice.value}
        disabled={choice.readOnly}
        required={!choice.readOnly}
        className={choice.value ? undefined : 'branch-field__empty'}
        onChange={e => choice.setValue(e.target.value)}
      >
        {!choice.value && <option value="">{t('branchView.choose')}</option>}
        {choice.options.map(o => <option key={o.id} value={o.id}>{label(o)}</option>)}
      </select>
    </div>
  )
}
