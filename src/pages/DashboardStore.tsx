import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDateTime } from '../lib/time'
import { useCurrency } from '../lib/useCurrency'
import { useAppRefresh } from '../lib/appRefresh'

interface InventoryItem {
  item_name: string
  variation_name: string | null
  location_id: string
  location_name: string | null
  quantity: number
  days_of_inventory_remaining: number | null
}

interface Location {
  location_id: string
  location_name: string
}

interface SalesStats {
  today: number
  yesterday: number
  thisWeek: number
  lastWeek: number
  lastUpdate: string
}

export default function DashboardStore() {
  const { t } = useTranslation()
  const { fmtIntMoney, fmtNumber } = useCurrency()
  const [showInventory, setShowInventory] = useState(false)
  const [inventory, setInventory] = useState<InventoryItem[]>([])
  const [locations, setLocations] = useState<Location[]>([])
  const [selectedLocation, setSelectedLocation] = useState<string>('')
  const [sortBy, setSortBy] = useState<'item_name' | 'quantity_desc' | 'quantity_asc' | 'days'>('item_name')
  const [loading, setLoading] = useState(false)
  const [salesStats, setSalesStats] = useState<SalesStats | null>(null)
  const [statsLoading, setStatsLoading] = useState(true)

  // Load sales stats on mount
  useEffect(() => {
    loadSalesStats()
  }, [])

  // Refresh button / back in view: reload quietly
  useAppRefresh(() => Promise.all([loadSalesStats(true), showInventory ? loadInventory(true) : null]))

  async function loadSalesStats(quiet = false) {
    try {
      if (!quiet) setStatsLoading(true)
      const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
      const token = localStorage.getItem('authToken')
      const activeTenantId = localStorage.getItem('activeTenantId')

      const res = await fetch(`${base}/api/pos-sales-stats`, {
        headers: {
          'Authorization': `Bearer ${token}`,
          ...(activeTenantId ? { 'X-Active-Tenant': activeTenantId } : {})
        }
      })

      if (res.ok) {
        const data = await res.json()
        setSalesStats(data.stats)
      }
    } catch (e) {
      console.error('Failed to load sales stats:', e)
    } finally {
      setStatsLoading(false)
    }
  }

  async function loadInventory(quiet = false) {
    try {
      if (!quiet) setLoading(true)
      const base = import.meta.env.DEV ? 'https://data-entry-beta.netlify.app' : ''
      const token = localStorage.getItem('authToken')
      const activeTenantId = localStorage.getItem('activeTenantId')

      const locationParam = selectedLocation ? `?location=${selectedLocation}` : ''
      const res = await fetch(`${base}/api/pos-inventory${locationParam}`, {
        headers: {
          'Authorization': `Bearer ${token}`,
          ...(activeTenantId ? { 'X-Active-Tenant': activeTenantId } : {})
        }
      })

      if (res.ok) {
        const data = await res.json()
        setInventory(data.inventory || [])
        setLocations(data.locations || [])
      }
    } catch (e) {
      console.error('Failed to load inventory:', e)
    } finally {
      setLoading(false)
    }
  }

  function handleViewInventory() {
    if (!showInventory) {
      loadInventory()
    }
    setShowInventory(!showInventory)
  }

  // Reload inventory when location filter changes
  useEffect(() => {
    if (showInventory) {
      loadInventory()
    }
  }, [selectedLocation])

  // Sort inventory
const sortedInventory = [...inventory].sort((a, b) => {
  if (sortBy === 'item_name') {
    return (a.item_name || '').localeCompare(b.item_name || '')
  } else if (sortBy === 'quantity_desc') {
    return (b.quantity || 0) - (a.quantity || 0)
  } else if (sortBy === 'quantity_asc') {
    return (a.quantity || 0) - (b.quantity || 0)
  } else {
    // days_of_inventory_remaining
    const aDays = a.days_of_inventory_remaining ?? 999999
    const bDays = b.days_of_inventory_remaining ?? 999999
    return aDays - bDays
  }
})

  // Format last update time
  const lastUpdateFormatted = salesStats?.lastUpdate
    ? formatDateTime(salesStats.lastUpdate)
    : ''

  return (
    <div className="page-wide" style={{ padding: '0 16px' }}>
      {/* Sales Stats */}
      <div className="card" style={{ marginBottom: 20 }}>
        {statsLoading ? (
          <div className="helper">{t('loading')}</div>
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            {/* Today */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr auto',
                gap: 8,
                alignItems: 'center',
              }}
            >
              <div style={{ fontWeight: 600, color: 'var(--text)' }}>{t('storeDashboard.today')}</div>
              <div style={{ textAlign: 'right', fontWeight: 600, fontSize: 18 }}>
                {fmtIntMoney(salesStats?.today || 0)}
              </div>
            </div>

            {/* Yesterday */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr auto',
                gap: 8,
                alignItems: 'center',
              }}
            >
              <div style={{ fontWeight: 600, color: 'var(--text)' }}>{t('storeDashboard.yesterday')}</div>
              <div style={{ textAlign: 'right', fontWeight: 600, fontSize: 18 }}>
                {fmtIntMoney(salesStats?.yesterday || 0)}
              </div>
            </div>

            {/* This Week */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr auto',
                gap: 8,
                alignItems: 'center',
              }}
            >
              <div style={{ fontWeight: 600, color: 'var(--text)' }}>{t('storeDashboard.thisWeek')}</div>
              <div style={{ textAlign: 'right', fontWeight: 600, fontSize: 18 }}>
                {fmtIntMoney(salesStats?.thisWeek || 0)}
              </div>
            </div>

            {/* Last Week */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr auto',
                gap: 8,
                alignItems: 'center',
              }}
            >
              <div style={{ fontWeight: 600, color: 'var(--text)' }}>{t('storeDashboard.lastWeek')}</div>
              <div style={{ textAlign: 'right', fontWeight: 600, fontSize: 18 }}>
                {fmtIntMoney(salesStats?.lastWeek || 0)}
              </div>
            </div>

            {/* Last Update */}
            {lastUpdateFormatted && (
              <div
                style={{
                  marginTop: 8,
                  paddingTop: 8,
                  borderTop: '1px solid #eee'
                }}
              >
                <div className="helper" style={{ fontSize: 12 }}>
                  {t('storeDashboard.lastUpdate')} {lastUpdateFormatted}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* View Inventory Button */}
      <div className="card" style={{ marginBottom: 20 }}>
        <button
          className="primary"
          onClick={handleViewInventory}
          style={{ height: 44, width: '100%' }}
        >
          {showInventory ? t('storeDashboard.hideInventory') : t('storeDashboard.viewInventory')}
        </button>
      </div>

      {/* Inventory List */}
      {showInventory && (
        <div className="card">
          <h3 style={{ margin: 0, marginBottom: 16 }}>{t('storeDashboard.inventory')}</h3>

          {/* Location Filter & Sort */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
            <div>
              <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>{t('storeDashboard.filterByLocation')}</label>
              <select
                value={selectedLocation}
                onChange={(e) => setSelectedLocation(e.target.value)}
                style={{ height: 44, width: '100%' }}
              >
                <option value="">{t('storeDashboard.allLocations')}</option>
                {locations.map((loc) => (
                  <option key={loc.location_id} value={loc.location_id}>
                    {loc.location_name}
                  </option>
                ))}
              </select>
            </div>

            <div>
  <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>{t('sortBy')}</label>
  <select
    value={sortBy}
    onChange={(e) => setSortBy(e.target.value as any)}
    style={{ height: 44, width: '100%' }}
  >
    <option value="item_name">{t('storeDashboard.itemName')}</option>
    <option value="quantity_desc">{t('storeDashboard.qtyHighToLow')}</option>
    <option value="quantity_asc">{t('storeDashboard.qtyLowToHigh')}</option>
    <option value="days">{t('storeDashboard.daysRemaining')}</option>
  </select>
</div>
          </div>

          {loading ? (
            <div className="helper">{t('storeDashboard.loadingInventory')}</div>
          ) : sortedInventory.length === 0 ? (
            <div className="helper">{t('storeDashboard.noInventoryItems')}</div>
          ) : (
            <>
              {/* Header Row */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '2fr 1.5fr 1fr 1fr',
                  gap: 8,
                  paddingBottom: 8,
                  marginBottom: 8,
                  borderBottom: '2px solid var(--border)',
                  fontWeight: 600,
                  fontSize: 13
                }}
              >
                <div>{t('storeDashboard.item')}</div>
                <div>{t('storeDashboard.variation')}</div>
                <div style={{ textAlign: 'right' }}>{t('storeDashboard.inStock')}</div>
                <div style={{ textAlign: 'right' }}>{t('storeDashboard.willLast')}</div>
              </div>

              {/* Inventory Rows */}
              {sortedInventory.map((item, idx) => (
                <div
                  key={idx}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '2fr 1.5fr 1fr 1fr',
                    gap: 8,
                    paddingTop: 8,
                    paddingBottom: 8,
                    borderBottom: '1px solid #eee',
                    fontSize: 14
                  }}
                >
                  <div>{item.item_name || '-'}</div>
                  <div className="helper">{item.variation_name || '-'}</div>
                  <div style={{ textAlign: 'right' }}>{item.quantity != null ? fmtNumber(item.quantity) : 0}</div>
                  <div style={{ textAlign: 'right' }} className="helper">
  {item.days_of_inventory_remaining != null
    ? t('storeDashboard.days', { n: fmtNumber(Number(item.days_of_inventory_remaining), 2) })
    : '-'
  }
</div>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  )
}