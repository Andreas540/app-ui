// src/components/SearchCustomerPosCard.tsx
// Search > Customer POs: every purchase order from a customer (db/124) in the
// branches in view. A row opens that customer's POs, where it can be edited and its
// orders followed, as from the customer's page.

import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { API_BASE } from '../lib/apiBase'
import { useCurrency } from '../lib/useCurrency'
import { formatDate, todayYMD } from '../lib/time'
import { useLocale } from '../contexts/LocaleContext'
import PurchaseOrderModal from './PurchaseOrderModal'

type Row = {
  id: string; po_number: string; customer_id: string; customer_name: string | null
  issue_date: string; exp_date: string | null
  total_amount: number | null; remaining_amount: number | null
}

export default function SearchCustomerPosCard() {
  const { t } = useTranslation()
  const { fmtMoney } = useCurrency()
  const { timezone } = useLocale()
  const today = todayYMD(timezone)
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [includeDone, setIncludeDone] = useState(false)
  const [open, setOpen] = useState<{ id: string; name: string } | null>(null)

  function load() {
    setLoading(true)
    fetch(`${API_BASE}/.netlify/functions/purchase-orders?po_type=inbound`, { headers: getAuthHeaders() })
      .then(r => r.ok ? r.json() : { purchase_orders: [] })
      .then(d => setRows((d.purchase_orders ?? []).map((p: any) => ({
        ...p,
        total_amount: p.total_amount == null ? null : Number(p.total_amount),
        remaining_amount: p.remaining_amount == null ? null : Number(p.remaining_amount),
      }))))
      .catch(() => setRows([]))
      .finally(() => setLoading(false))
  }
  useEffect(load, [])

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return rows.filter(r => {
      const done = (r.remaining_amount != null && r.remaining_amount <= 0) || (!!r.exp_date && r.exp_date < today)
      if (done && !includeDone) return false
      return !needle || r.po_number.toLowerCase().includes(needle) || (r.customer_name ?? '').toLowerCase().includes(needle)
    })
  }, [rows, q, includeDone, today])

  const td = { padding: '6px 8px 6px 0', borderBottom: '1px solid var(--border)', fontSize: 13 } as const
  return (
    <div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('purchaseOrders.searchPlaceholder')} style={{ flex: '1 1 220px', minWidth: 0 }} />
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 14 }}>
          <input type="checkbox" checked={includeDone} onChange={e => setIncludeDone(e.target.checked)} />
          {t('purchaseOrders.includeDone')}
        </label>
      </div>
      {loading ? <p className="helper">{t('loading')}</p>
        : shown.length === 0 ? <p className="helper">{t('purchaseOrders.noneFound')}</p>
        : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--text-secondary)', fontSize: 12 }}>
                  <th style={td}>{t('purchaseOrders.lineLabelShort')}</th>
                  <th style={td}>{t('customer')}</th>
                  <th style={td}>{t('purchaseOrders.issued')}</th>
                  <th style={td}>{t('purchaseOrders.expires')}</th>
                  <th style={{ ...td, textAlign: 'right' }}>{t('purchaseOrders.total')}</th>
                  <th style={{ ...td, textAlign: 'right' }}>{t('purchaseOrders.leftHeader')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(r => (
                  <tr key={r.id} onClick={() => setOpen({ id: r.customer_id, name: r.customer_name ?? '' })} style={{ cursor: 'pointer' }}>
                    <td style={{ ...td, fontWeight: 600 }}>{r.po_number}</td>
                    <td style={td}>{r.customer_name ?? '—'}</td>
                    <td style={td}>{formatDate(r.issue_date)}</td>
                    <td style={td}>{r.exp_date ? formatDate(r.exp_date) : '—'}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{r.total_amount != null ? fmtMoney(r.total_amount) : '—'}</td>
                    <td style={{ ...td, textAlign: 'right', color: r.remaining_amount != null && r.remaining_amount <= 0 ? 'var(--color-error)' : undefined }}>
                      {r.remaining_amount != null ? fmtMoney(r.remaining_amount) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      {open && (
        <PurchaseOrderModal
          isOpen
          initialTab="existing"
          onClose={() => { setOpen(null); load() }}
          customerId={open.id}
          customerName={open.name}
          onSaved={load}
        />
      )}
    </div>
  )
}
