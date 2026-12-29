// src/components/CustomerTimeReportModal.tsx
// Customer page > Time report: the work logged for this customer on the Work log tab
// of the external employee page (db/125) — who did what, when, how long, billable
// or not, at what rate. A record of work done; not time entries or salary.

import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Modal from './Modal'
import { DateInput } from './DateInput'
import { getAuthHeaders } from '../lib/api'
import { API_BASE } from '../lib/apiBase'
import { useCurrency } from '../lib/useCurrency'
import { formatDate, todayYMD } from '../lib/time'
import { useLocale } from '../contexts/LocaleContext'

type Entry = {
  id: string; work_date: string; employee_name: string | null; description: string | null
  project_name: string | null; project_code: string | null
  minutes: number; running: boolean; billable: boolean; rate: number | null
}
type Period = 'month' | 'lastMonth' | 'year' | 'all' | 'custom'

const fmtHours = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`

export default function CustomerTimeReportModal({ isOpen, onClose, customerId, customerName }: {
  isOpen: boolean; onClose: () => void; customerId: string; customerName: string
}) {
  const { t } = useTranslation()
  const { fmtMoney } = useCurrency()
  const { timezone } = useLocale()
  const today = todayYMD(timezone)
  const [period, setPeriod] = useState<Period>('month')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [failed, setFailed] = useState(false)

  // The period's first and last day, in the account's time zone (today's date).
  const range = useMemo((): { from: string | null; to: string | null } => {
    const [y, m] = today.split('-').map(Number)
    const first = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, '0')}-01`
    const last = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10)
    if (period === 'month') return { from: first(y, m), to: last(y, m) }
    if (period === 'lastMonth') { const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1; return { from: first(py, pm), to: last(py, pm) } }
    if (period === 'year') return { from: `${y}-01-01`, to: `${y}-12-31` }
    if (period === 'custom') return { from: from || null, to: to || null }
    return { from: null, to: null }
  }, [period, from, to, today])

  useEffect(() => {
    if (!isOpen) return
    let alive = true
    setEntries(null); setFailed(false)
    const p = new URLSearchParams({ customer_id: customerId })
    if (range.from) p.set('from', range.from)
    if (range.to) p.set('to', range.to)
    fetch(`${API_BASE}/api/work-logs?${p}`, { headers: getAuthHeaders() })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(d => { if (alive) setEntries(d.entries ?? []) })
      .catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [isOpen, customerId, range.from, range.to])

  const total = (entries ?? []).reduce((s, e) => s + e.minutes, 0)
  const billable = (entries ?? []).filter(e => e.billable)
  const billableMin = billable.reduce((s, e) => s + e.minutes, 0)
  const billableAmount = billable.reduce((s, e) => s + (e.rate != null ? (e.minutes / 60) * e.rate : 0), 0)

  const periods: Period[] = ['month', 'lastMonth', 'year', 'all', 'custom']
  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`${t('timeReport.title')} — ${customerName}`}>
      <div className="seg-bar" style={{ flexWrap: 'wrap', marginBottom: 12 }}>
        {periods.map(p => (
          <button key={p} type="button" className={`seg${period === p ? ' active' : ''}`} onClick={() => setPeriod(p)}>
            {t(`timeReport.period_${p}`)}
          </button>
        ))}
      </div>
      {period === 'custom' && (
        <div className="row row-2col-mobile" style={{ marginBottom: 12 }}>
          <div><label>{t('timeReport.from')}</label><DateInput value={from} onChange={setFrom} /></div>
          <div><label>{t('timeReport.to')}</label><DateInput value={to} onChange={setTo} /></div>
        </div>
      )}

      {failed ? <p style={{ color: 'var(--color-error)' }}>{t('timeReport.loadFailed')}</p>
        : entries === null ? <p className="helper">{t('loading')}</p>
        : entries.length === 0 ? <p className="helper">{t('timeReport.none')}</p>
        : (<>
          <div className="time-report__totals">
            <span>{t('timeReport.total')}: <b>{fmtHours(total)}</b></span>
            <span>{t('timeReport.billable')}: <b>{fmtHours(billableMin)}</b>{billableAmount > 0 && <> · <b>{fmtMoney(billableAmount)}</b></>}</span>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="time-report__table">
              <thead>
                <tr>
                  <th>{t('timeReport.date')}</th>
                  <th>{t('timeReport.employee')}</th>
                  <th>{t('timeReport.description')}</th>
                  <th className="num">{t('timeReport.hours')}</th>
                  <th className="num">{t('timeReport.rate')}</th>
                  <th className="num">{t('timeReport.amount')}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map(e => (
                  <tr key={e.id} className={e.billable ? '' : 'time-report__nonbillable'}>
                    <td>{formatDate(e.work_date)}</td>
                    <td>{e.employee_name ?? '—'}</td>
                    <td>
                      {e.project_name && <span className="time-report__project">{e.project_code ? `${e.project_code} · ` : ''}{e.project_name}</span>}
                      {e.description || '—'}
                      {!e.billable && <span className="helper"> · {t('timeReport.notBillable')}</span>}
                      {e.running && <span className="helper"> · {t('timeReport.running')}</span>}
                    </td>
                    <td className="num">{fmtHours(e.minutes)}</td>
                    <td className="num">{e.rate != null ? fmtMoney(e.rate) : '—'}</td>
                    <td className="num">{e.billable && e.rate != null ? fmtMoney((e.minutes / 60) * e.rate) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>)}
    </Modal>
  )
}
