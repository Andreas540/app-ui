// src/components/CustomerPoField.tsx
// The "Purchase order" field on a customer order line (db/124): the line goes against
// one of the customer's own POs, the way supply order lines go against a PO to a
// supplier. Shown only when the customer has a PO that is open (not used up, not
// expired) or already chosen on the line. Going over a PO is allowed, with a warning
// (Andreas, 2026-12-27).
//
// A PO for a project (db/127) only takes orders for that project: with a project on
// the order, only its POs and POs without a project are offered. Without one, all are
// offered, and choosing a project's PO puts the order on that project (the page does
// that through onChange's second argument).

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { API_BASE } from '../lib/apiBase'
import { useCurrency } from '../lib/useCurrency'
import { todayYMD } from '../lib/time'
import { useLocale } from '../contexts/LocaleContext'

export type CustomerPo = {
  id: string
  po_number: string
  exp_date: string | null
  total_amount: number | null
  remaining_amount: number | null
  project_id: string | null
  project_name: string | null
}

/** The customer's POs (all of them; the field narrows to open ones). */
export function useCustomerPos(customerId: string | null | undefined): CustomerPo[] {
  const [pos, setPos] = useState<CustomerPo[]>([])
  useEffect(() => {
    if (!customerId) { setPos([]); return }
    let alive = true
    fetch(`${API_BASE}/.netlify/functions/purchase-orders?po_type=inbound&customer_id=${customerId}`, { headers: getAuthHeaders() })
      .then(r => r.ok ? r.json() : { purchase_orders: [] })
      .then(d => { if (alive) setPos((d.purchase_orders ?? []).map((p: any) => ({
        id: p.id, po_number: p.po_number, exp_date: p.exp_date,
        total_amount: p.total_amount == null ? null : Number(p.total_amount),
        remaining_amount: p.remaining_amount == null ? null : Number(p.remaining_amount),
        project_id: p.project_id ?? null, project_name: p.project_name ?? null,
      }))) })
      .catch(() => { if (alive) setPos([]) })
    return () => { alive = false }
  }, [customerId])
  return pos
}

/**
 * The POs this order takes past their total: what the order's lines put on each PO,
 * against what is left. `alreadyOnPo` is what this order had on each PO when it was
 * loaded (Edit order): the server's "left" already counts it.
 */
export function posOverTotal(
  pos: CustomerPo[],
  lines: Array<{ purchase_order_id?: string | null; amount: number }>,
  alreadyOnPo: Record<string, number> = {},
): Set<string> {
  const onPo: Record<string, number> = {}
  for (const l of lines) if (l.purchase_order_id) onPo[l.purchase_order_id] = (onPo[l.purchase_order_id] ?? 0) + l.amount
  const over = new Set<string>()
  for (const [id, amount] of Object.entries(onPo)) {
    const po = pos.find(p => p.id === id)
    if (!po || po.remaining_amount == null) continue          // no total: nothing to go over
    if (amount > po.remaining_amount + (alreadyOnPo[id] ?? 0) + 0.005) over.add(id)
  }
  return over
}

/** A PO this order's lines can go against, given the order's project. */
export const poFitsProject = (po: CustomerPo, projectId: string | null) => !po.project_id || !projectId || po.project_id === projectId

export function CustomerPoField({ pos, value, onChange, over, projectId = null }: {
  pos: CustomerPo[]
  value: string | null | undefined
  /** The chosen PO, and its project when it has one */
  onChange: (id: string | null, projectId: string | null) => void
  /** The order's project */
  projectId?: string | null
  /** This line's PO is taken past its total by this order */
  over: boolean
}) {
  const { t } = useTranslation()
  const { fmtMoney } = useCurrency()
  const { timezone } = useLocale()
  const today = todayYMD(timezone)
  const open = pos.filter(p => p.id === value
    || ((p.remaining_amount == null || p.remaining_amount > 0) && (!p.exp_date || p.exp_date >= today) && poFitsProject(p, projectId)))
  if (open.length === 0) return null
  return (
    <div style={{ marginTop: 8 }}>
      <label>{t('purchaseOrders.lineLabel')}</label>
      <select value={value ?? ''} onChange={e => {
        const id = e.target.value || null
        onChange(id, pos.find(p => p.id === id)?.project_id ?? null)
      }}>
        <option value="">{t('purchaseOrders.none')}</option>
        {open.map(p => (
          <option key={p.id} value={p.id}>
            {p.po_number}{p.project_name ? ` · ${p.project_name}` : ''}{p.remaining_amount != null ? ` — ${t('purchaseOrders.left', { amount: fmtMoney(p.remaining_amount) })}` : ''}
          </option>
        ))}
      </select>
      {over && <div className="helper" style={{ color: 'var(--color-warning)', marginTop: 4 }}>{t('purchaseOrders.overWarning')}</div>}
    </div>
  )
}
