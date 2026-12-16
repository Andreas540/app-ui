// src/pages/CreateCustomer.tsx
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { createCustomer, updateCustomer, type CustomerType } from '../lib/api'
import { useCurrency } from '../lib/useCurrency'
import { useAuth } from '../contexts/AuthContext'
import { getTenantConfig } from '../lib/tenantConfig'
import { COUNTRIES, buildPhone, CURRENCY_TO_COUNTRY, type Country } from '../lib/countries'
import { useLocale } from '../contexts/LocaleContext'
import { API_BASE } from '../lib/apiBase'
import { BranchField, useBranchChoice } from '../components/BranchField'
import { branchErrorKey } from '../lib/branchView'

export default function CreateCustomer() {
  const { t, i18n } = useTranslation()
  const { t: ti } = useTranslation('info')
  const navigate = useNavigate()
  const { user } = useAuth()
  const { parseAmount } = useCurrency()
  const { currency } = useLocale()
  const tenantConfig = getTenantConfig(user?.tenantId)
  const tenantUi = tenantConfig.ui
  const directLabel = tenantConfig.labels.directLabel

  const [name, setName] = useState('')
  // The stored type is 'Direct' (or 'Partner'); directLabel is only what it is called
  const [ctype, setCtype] = useState<CustomerType>('Direct')

  // Company name (DB column: company_name)
  const [companyName, setCompanyName] = useState('')

  // Shipping UI state
  type ShipMode = 'preset' | 'custom'
  const [shipMode, setShipMode] = useState<ShipMode>('preset')
  const [shipPreset, setShipPreset] = useState<'0' | '0.35'>('0')
  const [shipCustom, setShipCustom] = useState('') // only used in custom mode
  const customInputRef = useRef<HTMLInputElement>(null)

  // Contact/address
  const [localPhone, setLocalPhone] = useState('')
  const [email, setEmail] = useState('')
  const [address1, setAddress1] = useState('')
  const [address2, setAddress2] = useState('')
  const [city, setCity] = useState('')
  const [state, setState] = useState('')
  const [postal, setPostal] = useState('')
  const defaultCountry = CURRENCY_TO_COUNTRY[currency] ?? ''
  const [country, setCountry]       = useState(defaultCountry)
  const [dialCountryCode, setDialCountryCode] = useState(
    () => COUNTRIES.find((c: Country) => c.name === defaultCountry)?.code ?? ''
  )
  const dialCode = COUNTRIES.find((c: Country) => c.code === dialCountryCode)?.dial ?? ''

  function handleCountryChange(name: string) {
    setCountry(name)
    const match = COUNTRIES.find((c: Country) => c.name === name)
    setDialCountryCode(match?.code ?? '')
  }

  function handleDialChange(code: string) {
    setDialCountryCode(code)
    const match = COUNTRIES.find((c: Country) => c.code === code)
    if (match) setCountry(match.name)
  }

  const CONTROL_H = 44

  const [showInfo, setShowInfo] = useState(false)

  // Ask customer for information
  const [showAskCustomer, setShowAskCustomer] = useState(false)
  const [generatingLink, setGeneratingLink]   = useState(false)
  const [customerLink, setCustomerLink]       = useState<string | null>(null)
  const [sharedCustomerId, setSharedCustomerId]     = useState<string | null>(null)
  const [sharedCustomerName, setSharedCustomerName] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const base = API_BASE
  // Branch field: a new customer has nothing to go on, so empty and required
  const branch = useBranchChoice()
  const failed = (e: any) => {
    const key = branchErrorKey(e?.message)
    alert(key ? t(key) : (e?.message || t('payments.alertSaveFailed')))
  }

  async function generateLink() {
    if (branch.missing) { alert(t('branchView.required')); return }
    setGeneratingLink(true)
    try {
      const { getAuthHeaders } = await import('../lib/api')
      const res = await fetch(`${base}/api/customer-link`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({
          branch_id:     branch.branchId ?? undefined,
          name:          name.trim() || undefined,
          company_name:  companyName.trim() || undefined,
          customer_type: ctype,
          shipping_cost: resolvedShipping() || 0,
          phone:    buildPhone(dialCode, localPhone) || undefined,
          address1: address1.trim() || undefined,
          address2: address2.trim() || undefined,
          city:     city.trim()     || undefined,
          state:    state.trim()    || undefined,
          postal_code: postal.trim()  || undefined,
          country:  country.trim()  || undefined,
          lang: i18n.language.startsWith('sv') ? 'sv' : i18n.language.startsWith('es') ? 'es' : 'en',
        }),
      })
      const data = await res.json()
      if (!data.ok) throw new Error(data.error || 'Failed')
      setCustomerLink(data.url)
      setSharedCustomerId(data.customer_id)
      setSharedCustomerName(data.name)
    } catch (e: any) {
      failed(e)
    } finally {
      setGeneratingLink(false)
    }
  }

  async function copyLink() {
    if (!customerLink) return
    await navigator.clipboard.writeText(customerLink)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  function resolvedShipping(): number {
    if (shipMode === 'preset') return parseFloat(shipPreset)
    const n = parseAmount(shipCustom)
    return Number.isFinite(n) && n >= 0 ? n : NaN
  }

  async function save() {
    if (!name.trim()) { alert(t('customers.alertNoName')); return }
    const ship = resolvedShipping()
    if (!Number.isFinite(ship)) { alert(t('customers.alertInvalidShipping')); return }
    if (!sharedCustomerId && branch.missing) { alert(t('branchView.required')); return }

    const payload = {
      name: name.trim(),
      customer_type: ctype,
      shipping_cost: ship,
      company_name: companyName.trim() || undefined,
      phone: buildPhone(dialCode, localPhone) || undefined,
      email: email.trim() || undefined,
      address1: address1.trim() || undefined,
      address2: address2.trim() || undefined,
      city: city.trim() || undefined,
      state: state.trim() || undefined,
      postal_code: postal.trim() || undefined,
      country: country.trim() || undefined,
    }

    try {
      if (sharedCustomerId) {
        await updateCustomer({ id: sharedCustomerId, ...payload })
      } else {
        await createCustomer({ ...payload, branch_id: branch.branchId ?? undefined })
      }
      alert(t('customers.created'))
      navigate('/customers')
    } catch (e: any) {
      failed(e)
    }
  }

  return (
    <div className="card page-normal">

      {showInfo && (
        <div
          style={{
            marginBottom: 16,
            background: 'var(--card, #fff)',
            border: '1px solid var(--border)', borderRadius: 8,
            padding: '16px 20px',
            display: 'flex', flexDirection: 'column', gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>{ti('createCustomer.title')}</div>
            <button
              onClick={() => setShowInfo(false)}
              style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', fontSize: 18, cursor: 'pointer', lineHeight: 1, padding: 0 }}
            >✕</button>
          </div>
          <div style={{ fontSize: 14, color: 'var(--text)', lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {(['p1','p2','p3','p3note','p4','p5'] as const).map(k => (
              <p key={k} style={{ margin: 0, fontStyle: k === 'p3note' ? 'italic' : 'normal' }}>{ti(`createCustomer.${k}`)}</p>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <h3 style={{ margin: 0 }}>{t('customers.createTitle')}</h3>
        {tenantUi.showInfoIconsPages && (
          <button
            onClick={() => setShowInfo(v => !v)}
            style={{
              width: 20, height: 20, padding: 0, flexShrink: 0,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              borderRadius: '50%', cursor: 'pointer',
              background: 'var(--border, rgba(0,0,0,0.08))',
              border: '1px solid var(--border)',
              color: 'var(--text-secondary)', fontSize: 12, fontWeight: 700, lineHeight: 1,
            }}
          >i</button>
        )}
      </div>

      <BranchField choice={branch} />

      {/* Ask customer for information */}
      <div style={{ marginBottom: 16, marginTop: branch.shown ? 12 : undefined }}>
        <button
          type="button"
          onClick={() => setShowAskCustomer(v => !v)}
          className="helper"
          style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: 13, textDecoration: 'underline' }}
        >
          {t('customers.askCustomerForInfo')}
        </button>

        {showAskCustomer && (
          <div style={{ marginTop: 10, padding: '12px 14px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13 }}>
            <p style={{ margin: '0 0 4px' }}>{t('customers.askCustomerLine1')}</p>
            <p style={{ margin: '0 0 4px', color: 'var(--text-secondary)' }}>{t('customers.askCustomerLine2')}</p>
            <p style={{ margin: '0 0 12px', color: 'var(--text-secondary)' }}>{t('customers.askCustomerLine3')}</p>

            {!customerLink ? (
              <button
                type="button"
                onClick={generateLink}
                disabled={generatingLink}
                style={{ height: 36, padding: '0 16px', fontSize: 13 }}
              >
                {generatingLink ? t('customers.generating') : t('customers.shareLink')}
              </button>
            ) : (
              <div>
                <p style={{ margin: '0 0 6px', fontWeight: 500 }}>{t('customers.linkReady')}</p>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <input
                    readOnly
                    value={customerLink}
                    style={{ flex: 1, minWidth: 0, height: 36, fontSize: 12, padding: '0 8px' }}
                    onFocus={e => e.target.select()}
                  />
                  <button type="button" onClick={copyLink} style={{ height: 36, padding: '0 14px', fontSize: 13, flexShrink: 0 }}>
                    {copied ? t('customers.copied') : t('customers.copyLink')}
                  </button>
                </div>
                {sharedCustomerName && (
                  <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                    {t('customers.linkCreatedInfo', { name: sharedCustomerName })}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="row" style={{ marginTop: 12 }}>
        <div>
          <label>{t('customers.customerName')}</label>
          <input type="text" value={name} onChange={e=>setName(e.target.value)} />
        </div>
        <div>
          <label>{t('customers.contact')}</label>
          <input type="text" value={companyName} onChange={e=>setCompanyName(e.target.value)} />
        </div>
      </div>

      {/* Customer Type | Shipping Cost */}
      <div className="row" style={{ marginTop: 12 }}>
        <div>
          <label>{t('customers.customerType')}</label>
          <select value={ctype} onChange={e=>setCtype(e.target.value as CustomerType)}>
            <option value="Direct">{directLabel}</option>
            <option value="Partner">Partner</option>
          </select>
        </div>
        <div>
          <label>{t('customers.shippingCost')}</label>
          {shipMode === 'preset' ? (
            <select
              value={shipPreset}
              onChange={e => {
                const v = e.target.value
                if (v === 'custom') {
                  setShipMode('custom')
                  setTimeout(() => customInputRef.current?.focus(), 0)
                } else {
                  setShipPreset(v as '0' | '0.35')
                }
              }}
              style={{ height: CONTROL_H }}
            >
              <option value="0">0</option>
              <option value="0.35">0.35</option>
              <option value="custom">{t('customers.customShipping')}</option>
            </select>
          ) : (
            <div style={{ display:'flex', gap:8 }}>
              <input
                ref={customInputRef}
                type="text"
                inputMode="decimal"
                placeholder={t('customers.customShippingPlaceholder')}
                value={shipCustom}
                onChange={e=>setShipCustom(e.target.value)}
                style={{ height: CONTROL_H, flex:1 }}
              />
              <button
                type="button"
                onClick={() => { setShipMode('preset'); setShipCustom('') }}
                style={{ height: CONTROL_H }}
              >
                {t('customers.presets')}
              </button>
            </div>
          )}
          <p style={{ margin: '6px 0 0', fontSize: 12, fontStyle: 'italic', color: 'var(--text-secondary)' }}>
            {ti('createCustomer.shippingComingSoon')}
          </p>
        </div>
      </div>

      {/* Row: Phone | Email */}
      <div className="row" style={{ marginTop: 12 }}>
        <div>
          <label>{t('phone')}</label>
          <div style={{ display: 'flex', gap: 6, minWidth: 0 }}>
            <select value={dialCountryCode} onChange={e => handleDialChange(e.target.value)} style={{ flexShrink: 0, width: 90 }}>
              <option value="">—</option>
              {COUNTRIES.map(c => (
                <option key={c.code} value={c.code}>{c.dial}</option>
              ))}
            </select>
            <input type="tel" value={localPhone} onChange={e => setLocalPhone(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
          </div>
        </div>
        <div>
          <label>{t('email')}</label>
          <input type="email" value={email} onChange={e=>setEmail(e.target.value)} />
        </div>
      </div>

      {/* Row 2: Address line 1 | Address line 2 */}
      <div className="row" style={{ marginTop: 12 }}>
        <div>
          <label>{t('addressLine1')}</label>
          <input type="text" value={address1} onChange={e=>setAddress1(e.target.value)} />
        </div>
        <div>
          <label>{t('addressLine2')}</label>
          <input type="text" value={address2} onChange={e=>setAddress2(e.target.value)} />
        </div>
      </div>

      {/* Row 3: City | State */}
      <div className="row" style={{ marginTop: 12 }}>
        <div>
          <label>{t('city')}</label>
          <input type="text" value={city} onChange={e=>setCity(e.target.value)} />
        </div>
        <div>
          <label>{t('state')}</label>
          <input type="text" value={state} onChange={e=>setState(e.target.value)} />
        </div>
      </div>

      {/* Row 4: Postal code | Country */}
      <div className="row" style={{ marginTop: 12 }}>
        <div>
          <label>{t('zip')}</label>
          <input type="text" value={postal} onChange={e=>setPostal(e.target.value)} />
        </div>
        <div>
          <label>{t('country')}</label>
          <select value={country} onChange={e => handleCountryChange(e.target.value)}>
            <option value="">—</option>
            {[...COUNTRIES].sort((a, b) => a.name.localeCompare(b.name)).map(c => (
              <option key={c.code} value={c.name}>{c.name}</option>
            ))}
          </select>
        </div>
      </div>

      <div style={{ marginTop:16, display:'flex', gap:8 }}>
        <button className="primary" onClick={save} style={{ height: CONTROL_H }}>{t('save')}</button>
        <button onClick={()=>history.back()} style={{ height: CONTROL_H }}>{t('cancel')}</button>
      </div>
    </div>
  )
}

