// Not delivered (Supply chain menu): every product line not yet delivered, By
// customer (default) or By product. The same list as the external employee page's
// Pending orders tab, from the same query (utils/pending-orders.mjs).
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { useAppRefresh } from '../lib/appRefresh'
import { formatDate } from '../lib/time'
import { useLocale } from '../contexts/LocaleContext'
import PendingOrdersList, { type PendingOrderRow, type PendingOrdersView } from '../components/PendingOrdersList'

export default function NotDelivered() {
  const { t } = useTranslation()
  const { locale } = useLocale()
  const [rows, setRows] = useState<PendingOrderRow[] | null>(null)
  const [err, setErr] = useState('')
  const [view, setView] = useState<PendingOrdersView>('customer')
  const [showDue, setShowDue] = useState(false)

  async function load() {
    const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
    const res = await fetch(`${base}/api/not-delivered`, { headers: getAuthHeaders() })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || t('notDeliveredPage.loadFailed'))
    setRows(Array.isArray(data.rows) ? data.rows : [])
  }
  useEffect(() => {
    load().catch(e => setErr(e?.message || t('notDeliveredPage.loadFailed')))
  }, [t]) // eslint-disable-line react-hooks/exhaustive-deps
  // Refresh button / back in view: reload quietly
  useAppRefresh(() => load().catch(() => {}))

  if (err) return <div className="card page-normal"><p style={{ color: 'var(--color-error)' }}>{t('error')} {err}</p></div>
  if (rows === null) return <div className="card page-normal"><p>{t('loading')}</p></div>

  return (
    <div className="card page-normal">
      <h3 style={{ margin: 0 }}>{t('notDeliveredPage.title')}</h3>

      <div className="seg-bar seg-bar--fill" style={{ marginTop: 12, marginBottom: 14 }}>
        <button type="button" className={`seg${view === 'customer' ? ' active' : ''}`} onClick={() => setView('customer')}>
          {t('notDeliveredPage.byCustomer')}
        </button>
        <button type="button" className={`seg${view === 'product' ? ' active' : ''}`} onClick={() => setView('product')}>
          {t('notDeliveredPage.byProduct')}
        </button>
      </div>

      <label className="check-row" style={{ marginBottom: 16 }}>
        <input type="checkbox" checked={showDue} onChange={e => setShowDue(e.target.checked)} />
        <span>{t('notDeliveredPage.showDueDate')}</span>
      </label>

      {rows.length === 0 ? (
        <p style={{ color: 'var(--text-secondary)' }}>{t('notDeliveredPage.empty')}</p>
      ) : (
        <PendingOrdersList
          rows={rows}
          view={view}
          labels={{
            customer: t('notDeliveredPage.colCustomer'),
            product: t('notDeliveredPage.colProduct'),
            qty: t('notDeliveredPage.colQty'),
            due: t('notDeliveredPage.colDue'),
          }}
          locale={locale}
          showDue={showDue}
          formatDue={formatDate}
        />
      )}
    </div>
  )
}
