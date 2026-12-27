import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import SearchCustomersCard from '../components/SearchCustomersCard'
import SearchCustomerOrdersCard from '../components/SearchCustomerOrdersCard'
import SearchProductsCard from '../components/SearchProductsCard'
import SearchOrdersCard from '../components/SearchOrdersCard'
import SearchCostsCard from '../components/SearchCostsCard'
import SearchCustomerPosCard from '../components/SearchCustomerPosCard'

type SearchType = 'customers' | 'customer_orders' | 'customer_pos' | 'products' | 'supply_orders' | 'costs'

const OPTIONS: Array<{ value: SearchType; label: string }> = [
  { value: 'customers',       label: 'Customers' },
  { value: 'customer_orders', label: 'Customer Orders' },
  { value: 'customer_pos',    label: 'Customer POs' },
  { value: 'products',        label: 'Products/Services' },
  { value: 'supply_orders',   label: 'Supply Orders' },
  { value: 'costs',           label: 'Costs' },
]

export default function Search() {
  const [searchParams] = useSearchParams()
  const initialType = (searchParams.get('type') as SearchType) ?? 'customers'
  const initialProductId  = searchParams.get('product_id')  ?? undefined
  const initialCustomerId = searchParams.get('customer_id') ?? undefined

  const [type, setType] = useState<SearchType>(initialType)

  return (
    <div className="card page-normal">
      <h3 style={{ margin: '0 0 16px' }}>Search</h3>

      {/* Search type selector — row on desktop, wraps on mobile */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 24px', marginBottom: 20 }}>
        {OPTIONS.map(opt => (
          <label key={opt.value} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 15, whiteSpace: 'nowrap' }}>
            <input
              type="radio"
              name="search-type"
              value={opt.value}
              checked={type === opt.value}
              onChange={() => setType(opt.value)}
              style={{ width: 16, height: 16, accentColor: 'var(--primary)', cursor: 'pointer' }}
            />
            {opt.label}
          </label>
        ))}
      </div>

      {/* Selected search module */}
      {type === 'customers'       && <SearchCustomersCard hideHeader defaultOpen />}
      {type === 'customer_orders' && (
        <SearchCustomerOrdersCard
          hideHeader
          defaultOpen
          initialProductId={initialProductId}
          initialCustomerId={initialCustomerId}
        />
      )}
      {type === 'customer_pos'    && <SearchCustomerPosCard />}
      {type === 'products'        && <SearchProductsCard hideHeader defaultOpen />}
      {type === 'supply_orders'   && <SearchOrdersCard hideHeader defaultOpen />}
      {type === 'costs'           && <SearchCostsCard hideHeader defaultOpen />}
    </div>
  )
}
