import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useBranchStripe } from '../components/BranchTag'
import { getAuthHeaders } from '../lib/api'
import { useLocale } from '../contexts/LocaleContext'
import { DateInput } from '../components/DateInput'
import { useAppRefresh } from '../lib/appRefresh'
import { API_BASE } from '../lib/apiBase'

interface BookingRow {
  id: string
  start_at: string
  booking_status: string
  payment_status: string
  total_amount: number | null
  currency: string | null
  customer_name: string | null
  service_name: string | null
  assigned_staff_name: string | null
}

function apiBase() {
  return API_BASE
}

const STATUS_COLORS: Record<string, string> = {
  confirmed: '#10b981',
  completed: '#6366f1',
  pending:   '#f59e0b',
  canceled:  '#ef4444',
  no_show:   '#9ca3af',
}

const PAYMENT_COLORS: Record<string, string> = {
  paid:               '#10b981',
  deposit_paid:       '#f59e0b',
  unpaid:             '#ef4444',
  partially_refunded: '#f59e0b',
  refunded:           '#9ca3af',
}

function StatusBadge({ status, map }: { status: string; map: Record<string, string> }) {
  return (
    <span style={{
      display: 'inline-block',
      padding: '2px 8px',
      borderRadius: 12,
      fontSize: 11,
      fontWeight: 600,
      background: (map[status] ?? '#9ca3af') + '22',
      color: map[status] ?? '#9ca3af',
      textTransform: 'capitalize',
      whiteSpace: 'nowrap',
    }}>
      {status.replace('_', ' ')}
    </span>
  )
}

function fmtDateTime(iso: string, locale: string, timezone: string) {
  const d = new Date(iso)
  return d.toLocaleDateString(locale, { month: 'short', day: 'numeric', timeZone: timezone }) + ' ' +
    d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone: timezone })
}

function fmtCurrency(amount: number | null, currency: string | null, locale: string, defaultCurrency: string) {
  if (amount == null) return '—'
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: currency || defaultCurrency,
    minimumFractionDigits: 0,
  }).format(amount)
}

const BOOKING_STATUSES = ['confirmed', 'pending', 'completed', 'canceled', 'no_show']

export default function BookingsPage() {
  const stripe = useBranchStripe()
  const { t } = useTranslation()
  const { locale, timezone, currency: tenantCurrency } = useLocale()

  const [bookings, setBookings] = useState<BookingRow[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [filterStatus, setFilterStatus] = useState('')
  const [filterDateFrom, setFilterDateFrom] = useState('')
  const [filterDateTo, setFilterDateTo] = useState('')
  const [filterCustomerId, setFilterCustomerId] = useState('')
  const [bookingCustomers, setBookingCustomers] = useState<{ id: string; name: string }[]>([])

  useEffect(() => {
    fetchBookings()
  }, [page, filterStatus, filterDateFrom, filterDateTo, filterCustomerId])

  // Refresh button / back in view: reload quietly
  useAppRefresh(() => fetchBookings(true))

  async function fetchBookings(quiet = false) {
    try {
      if (!quiet) setLoading(true)
      setError(null)
      const params = new URLSearchParams({ page: String(page) })
      if (filterStatus) params.set('status', filterStatus)
      if (filterDateFrom) params.set('date_from', filterDateFrom)
      if (filterDateTo) params.set('date_to', filterDateTo)
      if (filterCustomerId) params.set('customer_id', filterCustomerId)

      const res = await fetch(`${apiBase()}/api/get-bookings?${params}`, {
        headers: getAuthHeaders(),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setBookings(data.bookings || [])
      setTotal(data.total || 0)
      if (data.booking_customers) setBookingCustomers(data.booking_customers)
    } catch (e: any) {
      setError(e.message || 'Failed to load bookings')
    } finally {
      setLoading(false)
    }
  }

  const perPage = 50
  const totalPages = Math.ceil(total / perPage)

  return (
    <div className="card page-normal">
      <h3 style={{ marginBottom: 20 }}>{t('bookingsList.title', 'All Bookings')}</h3>

      {/* Filters */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20 }}>
        <select
          value={filterCustomerId}
          onChange={e => { setFilterCustomerId(e.target.value); setPage(1) }}
        >
          <option value="">{t('bookingsList.allCustomers', 'All customers')}</option>
          {bookingCustomers.map(c => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <select
          value={filterStatus}
          onChange={e => { setFilterStatus(e.target.value); setPage(1) }}
        >
          <option value="">{t('bookingsList.allStatuses', 'All statuses')}</option>
          {BOOKING_STATUSES.map(s => (
            <option key={s} value={s}>{s.replace('_', ' ')}</option>
          ))}
        </select>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <DateInput
            value={filterDateFrom}
            onChange={v => { setFilterDateFrom(v); setPage(1) }}
            placeholder={t('bookingsList.fromDate', 'From date')}
          />
          <DateInput
            value={filterDateTo}
            onChange={v => { setFilterDateTo(v); setPage(1) }}
            placeholder={t('bookingsList.toDate', 'To date')}
          />
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {(filterCustomerId || filterStatus || filterDateFrom || filterDateTo) && (
            <button onClick={() => { setFilterCustomerId(''); setFilterStatus(''); setFilterDateFrom(''); setFilterDateTo(''); setPage(1) }}>
              {t('bookingsList.clearFilters', 'Clear')}
            </button>
          )}
          <div className="helper" style={{ marginLeft: 'auto' }}>
            {total} {t('bookingsList.results', 'results')}
          </div>
        </div>
      </div>

      {error && <div style={{ color: 'var(--color-error)', marginBottom: 16 }}>{error}</div>}

      {loading ? (
        <div className="helper">{t('loading')}</div>
      ) : bookings.length === 0 ? (
        <div className="helper">{t('bookingsList.noBookings', 'No bookings found.')}</div>
      ) : (
        <>
          <div style={{ display: 'grid', gap: 6 }}>
            {bookings.map(bk => (
              <Link key={bk.id} to={`/bookings/${bk.id}`} style={{ textDecoration: 'none' }}>
                <div {...stripe((bk as any).branch_id, 'card', { padding: '12px 16px' })}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <span style={{ flex: 1, minWidth: 0, fontSize: 12, color: 'var(--muted)', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginRight: 8 }}>
                      {fmtDateTime(bk.start_at, locale, timezone)}
                    </span>
                    <StatusBadge status={bk.booking_status} map={STATUS_COLORS} />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 3 }}>
                    <span style={{ flex: 1, minWidth: 0, fontWeight: 700, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginRight: 8 }}>
                      {bk.customer_name ?? '—'}
                    </span>
                    <span style={{ fontWeight: 700, fontSize: 14, flexShrink: 0 }}>
                      {fmtCurrency(bk.total_amount, bk.currency, locale, tenantCurrency)}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: bk.assigned_staff_name ? 2 : 0 }}>
                    <span className="helper" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginRight: 8 }}>
                      {bk.service_name ?? '—'}
                    </span>
                    <StatusBadge status={bk.payment_status} map={PAYMENT_COLORS} />
                  </div>
                  {bk.assigned_staff_name && (
                    <div className="helper" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {bk.assigned_staff_name}
                    </div>
                  )}
                </div>
              </Link>
            ))}
          </div>

          {totalPages > 1 && (
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 24 }}>
              <button disabled={page <= 1} onClick={() => setPage(p => p - 1)}>←</button>
              <span className="helper" style={{ alignSelf: 'center' }}>{page} / {totalPages}</span>
              <button disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>→</button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
