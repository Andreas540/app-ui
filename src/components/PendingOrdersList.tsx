import { Fragment, useMemo } from 'react'

export type PendingOrderRow = { customer: string; product: string; due_date?: string | null; qty: number }
export type PendingOrdersView = 'customer' | 'product'

type Item = { product: string; due: string | null; qty: number }

/**
 * Not-delivered product lines, By customer (Customer | Product | Qty in fixed
 * columns, a line between customers) or By product (Product | Qty, totals).
 * Used by the external employee page (Pending orders tab) and the in-app Pending
 * orders page. Rows arrive sorted customer A–Z, product A–Z, due date earliest
 * first, one per customer, product and due date.
 *
 * showDue adds a Due date column and keeps lines with different due dates apart.
 * Without it, lines are added up per customer and product as before. The due
 * date list is wider than a phone, so it scrolls sideways there.
 */
export default function PendingOrdersList({ rows, view, labels, locale, showDue = false, formatDue }: {
  rows: PendingOrderRow[]
  view: PendingOrdersView
  labels: { customer: string; product: string; qty: string; due?: string }
  locale?: string
  showDue?: boolean
  formatDue?: (ymd: string) => string
}) {
  const byCustomer = useMemo(() => {
    const groups: { customer: string; items: Item[] }[] = []
    for (const r of rows) {
      const due = showDue ? (r.due_date ?? null) : null
      let g = groups[groups.length - 1]
      if (!g || g.customer !== r.customer) { g = { customer: r.customer, items: [] }; groups.push(g) }
      // Same product (and due date, when shown) as the row before: add it up
      const last = g.items[g.items.length - 1]
      if (last && last.product === r.product && last.due === due) last.qty += r.qty
      else g.items.push({ product: r.product, due, qty: r.qty })
    }
    return groups
  }, [rows, showDue])

  const byProduct = useMemo(() => {
    const byKey = new Map<string, Item>()
    for (const r of rows) {
      const due = showDue ? (r.due_date ?? null) : null
      const key = `${r.product}\u0000${due ?? ''}`
      const it = byKey.get(key)
      if (it) it.qty += r.qty
      else byKey.set(key, { product: r.product, due, qty: r.qty })
    }
    return Array.from(byKey.values()).sort((a, b) =>
      a.product.localeCompare(b.product, undefined, { sensitivity: 'base' })
      || (a.due === b.due ? 0 : a.due === null ? 1 : b.due === null ? -1 : a.due < b.due ? -1 : 1))
  }, [rows, showDue])

  const fmt = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }), [locale])
  const dueText = (d: string | null) => (d ? (formatDue ? formatDue(d) : d) : '—')

  const list = view === 'customer' ? (
    <div className={`pending-list pending-list--3col${showDue ? ' pending-list--4col' : ''}`}>
      <div className="pending-list__head">
        <span>{labels.customer}</span>
        <span>{labels.product}</span>
        {showDue && <span>{labels.due}</span>}
        <span>{labels.qty}</span>
      </div>
      {byCustomer.map(g => (
        // One grid per customer: the name spans all its product rows, so a long
        // name wraps alongside them instead of making a row taller.
        <div key={g.customer} className="pending-list__group">
          <span className="pending-list__customer" style={{ gridRow: `span ${g.items.length}` }}>{g.customer}</span>
          {g.items.map(i => (
            <Fragment key={`${i.product}\u0000${i.due ?? ''}`}>
              <span className="pending-list__cell">{i.product}</span>
              {showDue && <span className="pending-list__cell pending-list__due">{dueText(i.due)}</span>}
              <span className="pending-list__cell pending-list__qty">{fmt.format(i.qty)}</span>
            </Fragment>
          ))}
        </div>
      ))}
    </div>
  ) : (
    <div className={`pending-list${showDue ? ' pending-list--due' : ''}`}>
      <div className="pending-list__head">
        <span>{labels.product}</span>
        {showDue && <span>{labels.due}</span>}
        <span>{labels.qty}</span>
      </div>
      {byProduct.map(i => (
        <div key={`${i.product}\u0000${i.due ?? ''}`} className="pending-list__row">
          <span>{i.product}</span>
          {showDue && <span className="pending-list__due">{dueText(i.due)}</span>}
          <span className="pending-list__qty">{fmt.format(i.qty)}</span>
        </div>
      ))}
    </div>
  )

  return showDue ? <div className="pending-list-scroll">{list}</div> : list
}
