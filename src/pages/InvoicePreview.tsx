// src/pages/InvoicePreview.tsx
import { useLocation, useNavigate } from 'react-router-dom'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getAuthHeaders } from '../lib/api'
import { formatDate } from '../lib/time'
import { useCurrency } from '../lib/useCurrency'
import { API_BASE } from '../lib/apiBase'

type CompanyInfo = {
  autoInvoiceNumber: boolean
  companyName: string | null
  companyAddress1: string | null
  companyAddress2: string | null
  companyPhone: string | null
  contactName: string | null
  bankName: string | null
  bankAccountName: string | null
  bankAccountNumber: string | null
  bankRoutingNumber: string | null
  achBankName?: string | null
  achBranch?: string | null
  achCityState?: string | null
  achAccountNumber?: string | null
  achAba?: string | null
}

type InvoiceData = {
  invoiceNo: string
  invoiceDate: string
  dueDate: string
  deliveryDate: string
  paymentMethod: string
  customer: {
    name: string
    company_name?: string | null
    address1?: string | null
    address2?: string | null
    city?: string | null
    state?: string | null
    postal_code?: string | null
    country?: string | null
  }
  orders: Array<{
    product: string
    quantity: number
    unit_price: number
    amount: number
    /** A billed task's date and description (db/128), under the product name */
    line_text?: string | null
    /** The customer PO the line goes against (db/124) */
    po_number?: string | null
  }>
  companyInfo?: CompanyInfo | null
  logoDataUrl?: string | null
}

export default function InvoicePreview() {
  const { t } = useTranslation()
  const { state } = useLocation()
  const navigate = useNavigate()
  const { fmtMoney } = useCurrency()

  // Strip internal routing flags before treating as invoice data
  const rawState = state as (InvoiceData & { _fromSaved?: boolean; _returnYear?: string; _returnMonth?: string }) | undefined
  const fromSaved = rawState?._fromSaved ?? false
  const returnYear = rawState?._returnYear
  const returnMonth = rawState?._returnMonth
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { _fromSaved: _fs, _returnYear: _ry, _returnMonth: _rm, ...invoiceDataClean } = (rawState ?? {}) as any
  const invoiceData = rawState ? (invoiceDataClean as InvoiceData) : undefined

  // Device hint: treat phones/tablets as mobile
  const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)

  // US Letter canvas at 96dpi
  const BASE_W = 816
  const BASE_H = 1056
  const ASPECT = BASE_H / BASE_W

  const [scale, setScale] = useState(1)
  const viewportRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)

  // Mobile snapshot overlay state
  const [overlayOpen, setOverlayOpen] = useState(false)
  const [overlayImg, setOverlayImg] = useState<string | null>(null)

  const [saving, setSaving] = useState(false)
  const [savedId, setSavedId] = useState<string | null>(null)

  const recomputeScale = () => {
    const host = viewportRef.current
    if (!host) return
    const P = 12
    const vw = Math.max(0, host.clientWidth - P * 2)
    const vh = Math.max(0, host.clientHeight - P * 2)
    const s = Math.min(vw / BASE_W, vh / BASE_H)
    setScale(s > 0 && Number.isFinite(s) ? s : 1)
  }

  useLayoutEffect(() => {
    recomputeScale()
    const r = () => recomputeScale()
    window.addEventListener('resize', r)
    window.addEventListener('orientationchange', r)
    const vv = (window as any).visualViewport as VisualViewport | undefined
    vv?.addEventListener?.('resize', r)
    vv?.addEventListener?.('scroll', r)
    return () => {
      window.removeEventListener('resize', r)
      window.removeEventListener('orientationchange', r)
      vv?.removeEventListener?.('resize', r)
      vv?.removeEventListener?.('scroll', r)
    }
  }, [])

  // Lock scroll behind preview
  useEffect(() => {
    const prevBg = document.body.style.background
    const prevOv = document.body.style.overflow
    document.body.style.background = '#f2f3f5'
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.background = prevBg
      document.body.style.overflow = prevOv
    }
  }, [])
  // Set dynamic document title for print/download
useEffect(() => {
  if (!invoiceData) return

  const originalTitle = document.title
  const companyName = invoiceData.customer.company_name || ''
  const invoiceNo = invoiceData.invoiceNo || 'Invoice'
  document.title = companyName ? `${invoiceNo} - ${companyName}` : invoiceNo

  return () => {
    document.title = originalTitle
  }
}, [invoiceData])

    const fmtDate = formatDate
  const subtotal = useMemo(() => (invoiceData?.orders ?? []).reduce((t, o) => t + Number(o.amount), 0), [invoiceData])
  const total = subtotal

  // Desktop-only: Download PDF (unchanged from your good path)
  async function onDownloadPdfDesktop() {
    try {
      const node = pageRef.current
      if (!node) throw new Error('No invoice to export.')

      const { toPng } = await import('html-to-image')
      const pngDataUrl = await toPng(node, {
        pixelRatio: 2,
        backgroundColor: '#FFFFFF',
        cacheBust: true,
        width: BASE_W,
        height: BASE_H,
        style: { transform: 'none', transformOrigin: 'top left' },
      })

      const res = await fetch(pngDataUrl)
      const pngBytes = new Uint8Array(await res.arrayBuffer())

      const { PDFDocument } = await import('pdf-lib')
      const doc = await PDFDocument.create()
      const page = doc.addPage([612, 792]) // 8.5x11in @72pt/in
      const png = await doc.embedPng(pngBytes)

      const margin = 0.5 * 72
      const maxW = 612 - margin * 2
      const maxH = 792 - margin * 2
      const s = Math.min(maxW / png.width, maxH / png.height)
      const drawW = png.width * s
      const drawH = png.height * s
      const x = margin + (maxW - drawW) / 2
      const y = margin + (maxH - drawH) / 2
      page.drawImage(png, { x, y, width: drawW, height: drawH })

      const dataUri: string = await doc.saveAsBase64({ dataUri: true })
      const a = document.createElement('a')
      a.href = dataUri
      a.download = 'invoice.pdf'
      document.body.appendChild(a)
      a.click()
      a.remove()
    } catch (e) {
      console.error(e)
      alert('Could not create PDF.')
    }
  }

  // Mobile: Open Image (no print on mobile)
  async function onOpenImageMobile() {
    try {
      const { toPng } = await import('html-to-image')
      const dataUrl = await toPng(pageRef.current!, {
        pixelRatio: 2,
        backgroundColor: '#FFFFFF',
        cacheBust: true,
        width: BASE_W,
        height: BASE_H,
        style: { transform: 'none', transformOrigin: 'top left' },
      })
      setOverlayImg(dataUrl)
      setOverlayOpen(true)
    } catch (e) {
      console.error(e)
      alert('Could not create image.')
    }
  }

  async function onSaveInvoice() {
    if (!invoiceData) return
    setSaving(true)
    try {
      const totalAmount = (invoiceData.orders ?? []).reduce((sum, o) => sum + Number(o.amount), 0)
      const base = API_BASE
      const res = await fetch(`${base}/api/invoices`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ invoiceData, totalAmount }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || `Save failed (${res.status})`)
      }
      const data = await res.json()
      setSavedId(data.id)
    } catch (e: any) {
      alert(e?.message || t('invoice.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  if (!invoiceData) {
    return (
      <div style={{ height: '100svh', display: 'grid', placeItems: 'center', background: '#fff' }}>
        <div style={{ textAlign: 'center' }}>
          <p style={{ marginBottom: 12 }}>{t('invoice.noInvoiceData')}</p>
          <button
            onClick={() => navigate('/invoices/create')}
            style={{ padding: '10px 16px', border: 'none', borderRadius: 8, background: '#0d6efd', color: '#fff' }}
          >
            {t('invoice.createTitle')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <>
      {/* Footer controls */}
      <div
        className="no-print"
        style={{
          position: 'fixed',
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 100000,
          padding: '10px max(12px, env(safe-area-inset-right)) 10px max(12px, env(safe-area-inset-left))',
          background: 'rgba(255,255,255,0.95)',
          backdropFilter: 'saturate(180%) blur(8px)',
          boxShadow: '0 -4px 18px rgba(0,0,0,0.12)',
          display: 'flex',
          gap: 8,
          justifyContent: 'center',
          alignItems: 'center',
          flexWrap: 'wrap',
        }}
      >
        {!isMobile && (
          <>
            <button
              onClick={() => window.print()}
              style={{
                padding: '12px 16px',
                border: 'none',
                borderRadius: 12,
                background: '#0d6efd',
                color: '#fff',
                fontWeight: 700,
                boxShadow: '0 2px 10px rgba(0,0,0,0.15)',
              }}
            >
              {t('print')}
            </button>
            <button
              onClick={onDownloadPdfDesktop}
              style={{
                padding: '12px 16px',
                border: 'none',
                borderRadius: 12,
                background: '#198754',
                color: '#fff',
                fontWeight: 700,
                boxShadow: '0 2px 10px rgba(0,0,0,0.15)',
              }}
            >
              {t('invoice.downloadPDF')}
            </button>
          </>
        )}

        {isMobile && (
          <button
            onClick={onOpenImageMobile}
            style={{
              padding: '12px 16px',
              border: 'none',
              borderRadius: 12,
              background: '#198754',
              color: '#fff',
              fontWeight: 700,
              boxShadow: '0 2px 10px rgba(0,0,0,0.15)',
            }}
          >
            {t('invoice.openImage')}
          </button>
        )}

        {!fromSaved && (
          <button
            onClick={onSaveInvoice}
            disabled={saving || !!savedId}
            style={{
              padding: '12px 16px',
              border: 'none',
              borderRadius: 12,
              background: savedId ? '#6c757d' : '#0d6efd',
              color: '#fff',
              fontWeight: 700,
              boxShadow: '0 2px 10px rgba(0,0,0,0.15)',
              opacity: saving ? 0.7 : 1,
            }}
          >
            {savedId ? t('invoice.saved') : saving ? t('invoice.saving') : t('invoice.saveInvoice')}
          </button>
        )}

        <button
          onClick={() => {
            if (fromSaved) {
              navigate('/admin', { state: { openInvoiceModal: true, invYear: returnYear, invMonth: returnMonth } })
            } else {
              navigate('/invoices/create')
            }
          }}
          style={{
            padding: '12px 16px',
            border: 'none',
            borderRadius: 12,
            background: '#6c757d',
            color: '#fff',
            boxShadow: '0 2px 10px rgba(0,0,0,0.15)',
          }}
        >
          {t('back')}
        </button>
      </div>

      {/* Preview viewport */}
      <div
        ref={viewportRef}
        className="invoice-viewport"
        style={{
          position: 'fixed',
          left: 0,
          right: 0,
          top: 'calc(var(--app-top-offset, 56px) + env(safe-area-inset-top))',
          height: 'calc(100svh - var(--app-top-offset, 56px) - env(safe-area-inset-top))',
          background: '#f2f3f5',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          zIndex: 9999,
        }}
      >
        <div
          style={{
            width: BASE_W,
            height: BASE_H,
            aspectRatio: `${ASPECT}`,
            transform: `scale(${scale})`,
            transformOrigin: 'center center',
            willChange: 'transform',
          }}
        >
          <div
            ref={pageRef}
            className="invoice-page"
            style={{
              width: '100%',
              height: '100%',
              background: '#fff',
              color: '#333',
              fontFamily: 'Arial, sans-serif',
              boxSizing: 'border-box',
              boxShadow: '0 6px 24px rgba(0,0,0,0.18)',
              padding: '48px 48px 76px 48px',
              display: 'flex',
              flexDirection: 'column',
              WebkitTextSizeAdjust: '100%',
              textSizeAdjust: '100%',
              wordBreak: 'normal',
              overflow: 'hidden',
            }}
          >
            {/* Header */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '100px 1fr 290px', // narrower right column → shifts left slightly
                gap: 12,
                marginBottom: 26,
              }}
            >
              <div style={{ width: 100, height: 100 }}>
                <img
                  src={invoiceData.logoDataUrl || '/icons/icon-192.png'}
                  alt="Company Logo"
                  style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                />
              </div>
              <div style={{ fontSize: 14 }}>
                {invoiceData.companyInfo?.companyName && (
                  <div style={{ fontSize: 20, fontWeight: 'bold', marginBottom: 8 }}>{invoiceData.companyInfo.companyName}</div>
                )}
                {invoiceData.companyInfo?.companyAddress1 && <div>{invoiceData.companyInfo.companyAddress1}</div>}
                {invoiceData.companyInfo?.companyAddress2 && <div>{invoiceData.companyInfo.companyAddress2}</div>}
                {invoiceData.companyInfo?.companyPhone && <div style={{ marginTop: 8 }}>{invoiceData.companyInfo.companyPhone}</div>}
              </div>

              {/* Right panel: labels left, values right */}
              <div style={{ fontSize: 14 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 8px' }}>
                  <div style={{ fontWeight: 'bold', color: '#1a4d8f' }}>{t('invoice.invoiceHash')}</div>
                  <div style={{ textAlign: 'right' }}>{invoiceData.invoiceNo}</div>

                  <div style={{ fontWeight: 'bold', color: '#1a4d8f' }}>{t('invoice.invoiceDate')}</div>
                  <div style={{ textAlign: 'right' }}>{fmtDate(invoiceData.invoiceDate)}</div>

                  {(() => {
                    // The customer's PO number(s) the invoiced lines go against
                    const poNumbers = [...new Set((invoiceData.orders ?? []).map(o => o.po_number).filter(Boolean))]
                    return poNumbers.length > 0 && (<>
                      <div style={{ fontWeight: 'bold', color: '#1a4d8f' }}>{t('invoice.poNumber', { count: poNumbers.length })}</div>
                      <div style={{ textAlign: 'right' }}>{poNumbers.join(', ')}</div>
                    </>)
                  })()}

                  <div style={{ fontWeight: 'bold', color: '#1a4d8f' }}>{t('invoice.dueDate')}</div>
                  <div style={{ textAlign: 'right' }}>{fmtDate(invoiceData.dueDate)}</div>

                  <div style={{ fontWeight: 'bold', color: '#1a4d8f' }}>{t('invoice.estDelivery')}</div>
                  <div style={{ textAlign: 'right' }}>{fmtDate(invoiceData.deliveryDate)}</div>
                </div>
              </div>
            </div>

            {/* Addresses & meta */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr 290px', // narrower → column sits a bit more left
                gap: 12,
                marginBottom: 40,
                marginTop: 12,  // Add this line
                fontSize: 14,
              }}
            >
              <div>
                <div style={{ fontWeight: 'bold', color: '#1a4d8f', marginBottom: 8 }}>{t('invoice.invoiceFor')}</div>
                <div>{invoiceData.customer.name}</div>
                {invoiceData.customer.company_name && <div>{invoiceData.customer.company_name}</div>}
                {invoiceData.customer.address1 && <div>{invoiceData.customer.address1}</div>}
                {invoiceData.customer.address2 && <div>{invoiceData.customer.address2}</div>}
                <div>{[invoiceData.customer.city, invoiceData.customer.state, invoiceData.customer.postal_code].filter(Boolean).join(', ')}</div>
                {invoiceData.customer.country && <div>{invoiceData.customer.country}</div>}
              </div>

              <div>
                <div style={{ fontWeight: 'bold', color: '#1a4d8f', marginBottom: 8 }}>{t('invoice.paymentMethod')}</div>
                <div style={{ marginBottom: 16 }}>
                  {invoiceData.paymentMethod === 'wire_transfer' ? 'Wire Transfer'
                    : invoiceData.paymentMethod === 'ach' ? 'ACH'
                    : invoiceData.paymentMethod}
                </div>
                <div style={{ fontWeight: 'bold', color: '#1a4d8f', marginBottom: 8 }}>{t('invoice.ourContact')}</div>
                {invoiceData.companyInfo?.contactName && <div>{invoiceData.companyInfo.contactName}</div>}
              </div>

              {/* Payment instructions: wire or ACH */}
              <div>
                {invoiceData.paymentMethod === 'ach' ? (
                  <>
                    <div style={{ fontWeight: 'bold', color: '#1a4d8f', marginBottom: 8 }}>{t('invoice.achInstructions')}</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '3px 8px', fontSize: 13 }}>
                      {invoiceData.companyInfo?.achBankName && (
                        <>
                          <div>{t('invoice.bankName')}</div>
                          <div style={{ textAlign: 'right' }}>{invoiceData.companyInfo.achBankName}</div>
                        </>
                      )}
                      {invoiceData.companyInfo?.achBranch && (
                        <>
                          <div>{t('tenantAdmin.achBranch')}</div>
                          <div style={{ textAlign: 'right' }}>{invoiceData.companyInfo.achBranch}</div>
                        </>
                      )}
                      {invoiceData.companyInfo?.achCityState && (
                        <>
                          <div>{t('tenantAdmin.achCityState')}</div>
                          <div style={{ textAlign: 'right' }}>{invoiceData.companyInfo.achCityState}</div>
                        </>
                      )}
                      {invoiceData.companyInfo?.achAccountNumber && (
                        <>
                          <div>{t('invoice.accountNumber')}</div>
                          <div style={{ textAlign: 'right' }}>{invoiceData.companyInfo.achAccountNumber}</div>
                        </>
                      )}
                      {invoiceData.companyInfo?.achAba && (
                        <>
                          <div>{t('tenantAdmin.achAba')}</div>
                          <div style={{ textAlign: 'right' }}>{invoiceData.companyInfo.achAba}</div>
                        </>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <div style={{ fontWeight: 'bold', color: '#1a4d8f', marginBottom: 8 }}>{t('invoice.wireInstructions')}</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '3px 8px', fontSize: 13 }}>
                      {invoiceData.companyInfo?.companyName && (
                        <>
                          <div>{t('invoice.companyName')}</div>
                          <div style={{ textAlign: 'right' }}>{invoiceData.companyInfo.companyName}</div>
                        </>
                      )}
                      {invoiceData.companyInfo?.bankName && (
                        <>
                          <div>{t('invoice.bankName')}</div>
                          <div style={{ textAlign: 'right' }}>{invoiceData.companyInfo.bankName}</div>
                        </>
                      )}
                      {invoiceData.companyInfo?.bankAccountName && (
                        <>
                          <div>{t('invoice.accountName')}</div>
                          <div style={{ textAlign: 'right' }}>{invoiceData.companyInfo.bankAccountName}</div>
                        </>
                      )}
                      {invoiceData.companyInfo?.bankAccountNumber && (
                        <>
                          <div>{t('invoice.accountNumber')}</div>
                          <div style={{ textAlign: 'right' }}>{invoiceData.companyInfo.bankAccountNumber}</div>
                        </>
                      )}
                      {invoiceData.companyInfo?.bankRoutingNumber && (
                        <>
                          <div style={{ whiteSpace: 'nowrap' }}>{t('invoice.routingNumber')}</div>
                          <div style={{ textAlign: 'right' }}>{invoiceData.companyInfo.bankRoutingNumber}</div>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Items + totals */}
            <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
              <div className="items-scroll" style={{ flex: 1, minHeight: 0 }}>
                <div style={{ borderTop: '1px solid #ddd' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px 120px 140px', gap: 16, padding: '12px 0', fontWeight: 'bold', color: '#1a4d8f', fontSize: 14, borderBottom: '1px solid #ddd' }}>
                    <div>{t('invoice.description')}</div>
                    <div style={{ textAlign: 'right' }}>{t('invoice.qty')}</div>
                    <div style={{ textAlign: 'right' }}>{t('invoice.unitPrice')}</div>
                    <div style={{ textAlign: 'right' }}>{t('invoice.totalPrice')}</div>
                  </div>
                  {(invoiceData.orders || []).map((o, i) => (
                    <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 100px 120px 140px', gap: 16, padding: '12px 0', fontSize: 14, borderBottom: '1px solid #eee' }}>
                      <div>{o.product}{o.line_text && <div style={{ fontSize: 12, color: '#555', marginTop: 2 }}>{o.line_text}</div>}</div>
                      <div style={{ textAlign: 'right' }}>{o.quantity}</div>
                      <div style={{ textAlign: 'right' }}>{fmtMoney(o.unit_price)}</div>
                      <div style={{ textAlign: 'right' }}>{fmtMoney(o.amount)}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div style={{ borderTop: '2px solid #333', paddingTop: 16, marginTop: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 40, fontSize: 16 }}>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ marginBottom: 12 }}>{t('invoice.subtotal')}</div>
                    <div style={{ marginBottom: 12 }}>{t('invoice.adjustments')}</div>
                    <div style={{ fontWeight: 'bold', fontSize: 18 }}>{t('total')}</div>
                  </div>
                  <div style={{ textAlign: 'right', minWidth: 140 }}>
                    <div style={{ marginBottom: 12 }}>{fmtMoney(subtotal)}</div>
                    <div style={{ marginBottom: 12 }}>-</div>
                    <div style={{ fontWeight: 'bold', fontSize: 18 }}>{fmtMoney(total)}</div>
                  </div>
                </div>
              </div>
            </div>
          </div>{/* .invoice-page */}
        </div>{/* scale wrapper */}
      </div>{/* viewport */}

      {/* Mobile snapshot overlay (controls at bottom) */}
      {overlayOpen && overlayImg && (
        <div
          className="snapshot-overlay no-print"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 100001,
            background: '#fff',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div style={{ position: 'relative', flex: 1, background: '#fff' }}>
            <img
              src={overlayImg}
              alt={t('invoice.invoiceSnapshot')}
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }}
            />
          </div>

          {/* Bottom bar controls */}
          <div
            style={{
              padding: '10px max(12px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left))',
              borderTop: '1px solid #e5e5e5',
              display: 'flex',
              gap: 8,
              alignItems: 'center',
              justifyContent: 'center',
              flexWrap: 'wrap',
              background: '#fff',
            }}
          >
            <button
              onClick={() => setOverlayOpen(false)}
              style={{ padding: '10px 14px', border: 0, borderRadius: 10, background: '#6c757d', color: '#fff' }}
            >
              {t('close')}
            </button>
            <a
              href={overlayImg}
              download="invoice.png"
              style={{
                padding: '10px 14px',
                borderRadius: 10,
                background: '#198754',
                color: '#fff',
                textDecoration: 'none',
                fontWeight: 700,
              }}
            >
              {t('invoice.downloadInvoice')}
            </a>
            <span style={{ color: '#666', fontSize: 13 }}>{t('invoice.pressToShare')}</span>
          </div>
        </div>
      )}

      <style>{`
        :root { --app-top-offset: 56px; }
        @media screen { .items-scroll { overflow: auto; } }
        @media print {
          .no-print { display: none !important; }
          @page { size: 8.5in 11in; margin: 0; }
          html, body { background: #fff !important; }
          .snapshot-overlay img { width: 100%; height: 100vh; object-fit: contain; }
        }
      `}</style>
    </>
  )
}
