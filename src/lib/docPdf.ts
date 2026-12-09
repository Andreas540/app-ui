// src/lib/docPdf.ts
// Mobile printing. Each page builds its print document as HTML (the same HTML
// desktop prints). On mobile that HTML is shown in <DocPreview> instead of a new
// window (browser printing from a separate window does not work on iPhone), and
// Share PDF turns the same HTML into a PDF, page by page, so it looks exactly
// like the printout.

export interface PrintPreview {
  html: string
  title: string
  /** Without ".pdf". */
  filename: string
}

export function isMobileScreen(): boolean {
  return window.matchMedia('(max-width: 768px)').matches
}

/** The document's own Print/Close buttons are replaced by the preview's bar. */
export function withoutControls(html: string): string {
  const css = '<style>.controls{display:none!important}</style>'
  return html.includes('</head>') ? html.replace('</head>', `${css}</head>`) : css + html
}

const A4_W_PX = 794        // A4 width at 96 dpi: the document renders as on desktop
const PAGE_W = 595.28      // A4 in PDF points
const PAGE_H = 841.89
const MARGIN = 34          // ~12 mm, as the desktop print

/** Render the HTML off-screen at A4 width and return it as a PDF file. */
export async function htmlToPdf(html: string, filename: string): Promise<File> {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${A4_W_PX}px;height:1000px;border:0;visibility:hidden`
  document.body.appendChild(frame)
  try {
    await new Promise<void>(resolve => {
      frame.onload = () => resolve()
      frame.srcdoc = withoutControls(html)
    })
    const fdoc = frame.contentDocument!
    const body = fdoc.body
    body.style.background = '#fff'
    const totalH = Math.ceil(body.scrollHeight)
    frame.style.height = `${totalH}px`

    const scale = (PAGE_W - 2 * MARGIN) / A4_W_PX       // px -> pt
    const pageHpx = Math.floor((PAGE_H - 2 * MARGIN) / scale)

    // Break pages between rows and headings, never through one.
    const bodyTop = body.getBoundingClientRect().top
    const breaks = Array.from(fdoc.querySelectorAll('tr, h1, h2, .subtitle, .section-header, table'))
      .map(el => Math.round(el.getBoundingClientRect().bottom - bodyTop))
      .sort((a, b) => a - b)
    const slices: [number, number][] = []
    let start = 0
    while (start < totalH) {
      const limit = start + pageHpx
      if (limit >= totalH) { slices.push([start, totalH]); break }
      const cut = breaks.filter(b => b > start + 40 && b <= limit).pop() ?? limit
      slices.push([start, cut])
      start = cut
    }

    const { toJpeg } = await import('html-to-image')
    const { PDFDocument } = await import('pdf-lib')
    const pdf = await PDFDocument.create()
    pdf.setTitle(fdoc.title || filename)

    for (const [from, to] of slices) {
      const h = to - from
      const dataUrl = await toJpeg(body, {
        quality: 0.92,
        pixelRatio: 2,
        backgroundColor: '#ffffff',
        width: A4_W_PX,
        height: h,
        style: { transform: `translateY(-${from}px)`, transformOrigin: 'top left', margin: '0' },
      })
      const bytes = new Uint8Array(await (await fetch(dataUrl)).arrayBuffer())
      const img = await pdf.embedJpg(bytes)
      const page = pdf.addPage([PAGE_W, PAGE_H])
      page.drawImage(img, { x: MARGIN, y: PAGE_H - MARGIN - h * scale, width: A4_W_PX * scale, height: h * scale })
    }

    const out = await pdf.save()
    const safe = filename.replace(/[\\/:*?"<>|]/g, '-')
    return new File([out], `${safe}.pdf`, { type: 'application/pdf' })
  } finally {
    frame.remove()
  }
}

/** Open the share sheet with the file; where sharing files is not supported,
 *  download it instead (iOS then shows it with its own share button). */
export async function shareFile(file: File, title: string): Promise<void> {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title })
      return
    } catch (e: any) {
      if (e?.name === 'AbortError') return // user closed the share sheet
    }
  }
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
