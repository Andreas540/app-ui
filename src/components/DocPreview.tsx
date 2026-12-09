// src/components/DocPreview.tsx
// Mobile print preview: shows a DocModel as a page, with Print and Share PDF.
// The PDF is built when the preview opens, so Share PDF runs straight from the
// tap (iOS refuses a share that comes after a delay).
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { buildDocPdf, shareFile, type DocModel } from '../lib/docPdf'

export default function DocPreview({ doc, onClose }: { doc: DocModel; onClose: () => void }) {
  const { t } = useTranslation()
  const [file, setFile] = useState<File | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    setFile(null)
    setFailed(false)
    buildDocPdf(doc)
      .then(f => { if (live) setFile(f) })
      .catch(e => { console.error(e); if (live) setFailed(true) })
    return () => { live = false }
  }, [doc])

  // Printing shows only the preview (see .doc-preview in styles.css)
  useEffect(() => {
    document.body.classList.add('doc-preview-open')
    return () => document.body.classList.remove('doc-preview-open')
  }, [])

  return createPortal(
    <div className="doc-preview">
      <div className="doc-preview__bar">
        <button onClick={onClose}>{t('close')}</button>
        <button onClick={() => window.print()}>{t('print')}</button>
        <button
          className="primary"
          disabled={!file}
          onClick={() => { if (file) shareFile(file, doc.title).catch(() => alert(t('pdfFailed'))) }}
        >
          {t('sharePdf')}
        </button>
      </div>
      {failed && <p className="doc-preview__error">{t('pdfFailed')}</p>}

      <div className="doc-preview__paper">
        <h1>{doc.title}</h1>
        {doc.subtitle && <div className="doc-preview__subtitle">{doc.subtitle}</div>}
        {doc.sections.map((s, si) => (
          <section key={si}>
            {s.heading && <h2>{s.heading}</h2>}
            <table>
              <thead>
                <tr>
                  {s.columns.map((c, ci) => (
                    <th key={ci} className={c.align === 'right' ? 'num' : undefined}>{c.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.rows.map((r, ri) => (
                  <tr key={ri}>
                    {r.map((cell, ci) => (
                      <td key={ci} className={s.columns[ci]?.align === 'right' ? 'num' : undefined}>{cell}</td>
                    ))}
                  </tr>
                ))}
                {s.totalRow && (
                  <tr className="doc-preview__total">
                    {s.totalRow.map((cell, ci) => (
                      <td key={ci} className={s.columns[ci]?.align === 'right' ? 'num' : undefined}>{cell}</td>
                    ))}
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </div>,
    document.body,
  )
}
