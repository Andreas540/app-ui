// src/components/DocPreview.tsx
// Mobile print preview: shows a print document exactly as it prints, with
// Close / Print / Share PDF. The PDF is built when the preview opens, so Share
// PDF runs straight from the tap (iOS refuses a share that comes after a delay).
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { htmlToPdf, shareFile, withoutControls, type PrintPreview } from '../lib/docPdf'

export default function DocPreview({ doc, onClose }: { doc: PrintPreview; onClose: () => void }) {
  const { t } = useTranslation()
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [failed, setFailed] = useState(false)
  const srcDoc = useMemo(() => withoutControls(doc.html), [doc.html])

  useEffect(() => {
    let live = true
    setFile(null)
    setFailed(false)
    htmlToPdf(doc.html, doc.filename)
      .then(f => { if (live) setFile(f) })
      .catch(e => { console.error(e); if (live) setFailed(true) })
    return () => { live = false }
  }, [doc])

  // Fit the document to the screen width (scale down a document wider than the
  // phone, e.g. many columns), then grow the frame to its height so the preview
  // scrolls as one page.
  const fit = () => {
    const f = frameRef.current
    const d = f?.contentDocument
    if (!f || !d) return
    const root = d.documentElement
    root.style.overflowX = 'hidden'
    const wide = Math.max(root.scrollWidth, d.body.scrollWidth)
    if (wide > f.clientWidth) (root.style as any).zoom = String(f.clientWidth / wide)
    f.style.height = `${Math.ceil(root.getBoundingClientRect().height) + 16}px`
  }

  return createPortal(
    <div className="doc-preview">
      <div className="doc-preview__bar">
        <button onClick={onClose}>{t('close')}</button>
        <button onClick={() => frameRef.current?.contentWindow?.print()}>{t('print')}</button>
        <button
          className="primary"
          disabled={!file}
          onClick={() => { if (file) shareFile(file, doc.title).catch(() => alert(t('pdfFailed'))) }}
        >
          {t('sharePdf')}
        </button>
      </div>
      {failed && <p className="doc-preview__error">{t('pdfFailed')}</p>}
      <iframe
        ref={frameRef}
        className="doc-preview__frame"
        title={doc.title}
        srcDoc={srcDoc}
        onLoad={fit}
      />
    </div>,
    document.body,
  )
}
