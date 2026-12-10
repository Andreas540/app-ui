import { Fragment, useMemo } from 'react'

export type PendingOrderRow = { customer: string; product: string; qty: number }
export type PendingOrdersView = 'customer' | 'product'

/**
 * Not-delivered product lines, By customer (Customer | Product | Qty in fixed
 * columns, a line between customers) or By product (Product | Qty, totals).
 * Used by the external employee page (Pending orders tab) and the in-app Not
 * delivered page. Rows arrive sorted customer A–Z, product A–Z.
 */
export default function PendingOrdersList({ rows, view, labels, locale }: {
  rows: PendingOrderRow[]
  view: PendingOrdersView
  labels: { customer: string; product: string; qty: string }
  locale?: string
}) {
  const byCustomer = useMemo(() => {
    const groups: { customer: string; items: { product: string; qty: number }[] }[] = []
    for (const r of rows) {
      const last = groups[groups.length - 1]
      if (last && last.customer === r.customer) last.items.push({ product: r.product, qty: r.qty })
      else groups.push({ customer: r.customer, items: [{ product: r.product, qty: r.qty }] })
    }
    return groups
  }, [rows])

  const byProduct = useMemo(() => {
    const byName = new Map<string, number>()
    for (const r of rows) byName.set(r.product, (byName.get(r.product) ?? 0) + r.qty)
    return Array.from(byName, ([product, qty]) => ({ product, qty }))
      .sort((a, b) => a.product.localeCompare(b.product, undefined, { sensitivity: 'base' }))
  }, [rows])

  const fmt = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }), [locale])

  if (view === 'customer') {
    return (
      <div className="pending-list pending-list--3col">
        <div className="pending-list__head">
          <span>{labels.customer}</span>
          <span>{labels.product}</span>
          <span>{labels.qty}</span>
        </div>
        {byCustomer.map(g => (
          // One grid per customer: the name spans all its product rows, so a long
          // name wraps alongside them instead of making a row taller.
          <div key={g.customer} className="pending-list__group">
            <span className="pending-list__customer" style={{ gridRow: `span ${g.items.length}` }}>{g.customer}</span>
            {g.items.map(i => (
              <Fragment key={i.product}>
                <span className="pending-list__cell">{i.product}</span>
                <span className="pending-list__cell pending-list__qty">{fmt.format(i.qty)}</span>
              </Fragment>
            ))}
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="pending-list">
      <div className="pending-list__head">
        <span>{labels.product}</span>
        <span>{labels.qty}</span>
      </div>
      {byProduct.map(i => (
        <div key={i.product} className="pending-list__row">
          <span>{i.product}</span>
          <span className="pending-list__qty">{fmt.format(i.qty)}</span>
        </div>
      ))}
    </div>
  )
}
