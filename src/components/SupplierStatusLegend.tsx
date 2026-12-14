// What the supply order status symbols mean (Supply tracking). Same symbols and
// colours as everywhere else (lib/supplierOrderStatus.ts); pending is the hollow dot
// the product lines use.
import { useTranslation } from 'react-i18next'
import { SUPPLIER_STATUS_LOOK, SUPPLIER_STATUS_ORDER } from '../lib/supplierOrderStatus'

export default function SupplierStatusLegend() {
  const { t } = useTranslation()
  return (
    <div className="status-legend" aria-label={t('supplyTracking.legend')}>
      {SUPPLIER_STATUS_ORDER.map(s => {
        const look = SUPPLIER_STATUS_LOOK[s]
        return (
          <span key={s} className="status-legend__item">
            <span className="status-legend__icon" style={{ color: look.color }}>
              {s === 'pending' ? <span className="supply-line-dot" /> : look.icon}
            </span>
            {t(look.key)}
          </span>
        )
      })}
    </div>
  )
}
