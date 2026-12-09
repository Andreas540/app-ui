// src/lib/docPdf.ts
// A printable document described as data (title + table sections). On mobile it
// is shown in <DocPreview> and turned into a real text PDF for the share sheet,
// because browser printing from a separate window does not work on iPhone.
// Desktop keeps each page's own print window.

export interface DocColumn {
  label: string
  align?: 'left' | 'right'
  /** Relative width; columns default to 1, so a 3 here is three times wider. */
  width?: number
}

export interface DocSection {
  heading?: string
  columns: DocColumn[]
  rows: string[][]
  totalRow?: string[]
}

export interface DocModel {
  title: string
  subtitle?: string
  sections: DocSection[]
  /** Without ".pdf". */
  filename: string
}

export function isMobileScreen(): boolean {
  return window.matchMedia('(max-width: 768px)').matches
}

export async function buildDocPdf(model: DocModel): Promise<File> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  const doc = await PDFDocument.create()
  doc.setTitle(model.title)
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)

  // Standard fonts only cover Western European characters; anything else would
  // throw, so it is replaced with '?'.
  const supported = new Set(font.getCharacterSet())
  const clean = (s: string) =>
    Array.from(s ?? '').map(ch => (supported.has(ch.codePointAt(0)!) ? ch : '?')).join('')

  const W = 595.28, H = 841.89 // A4
  const M = 50
  const SIZE = 10.5
  const black = rgb(0, 0, 0), grey = rgb(0.4, 0.4, 0.4), light = rgb(0.85, 0.85, 0.85)

  let page = doc.addPage([W, H])
  let y = H - M - 20

  const newPage = () => { page = doc.addPage([W, H]); y = H - M - 20 }
  const rule = (thickness: number, color = black) =>
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness, color })

  /** Fit text into a width, ending with "…" ("..." in WinAnsi) when cut. */
  const fit = (s: string, f: typeof font, max: number) => {
    let c = clean(s)
    if (f.widthOfTextAtSize(c, SIZE) <= max) return c
    while (c.length > 1 && f.widthOfTextAtSize(c + '...', SIZE) > max) c = c.slice(0, -1)
    return c + '...'
  }

  page.drawText(clean(model.title), { x: M, y, size: 20, font: bold, color: black })
  y -= 20
  if (model.subtitle) {
    page.drawText(clean(model.subtitle), { x: M, y, size: 10, font, color: grey })
    y -= 12
  }

  for (const section of model.sections) {
    const weights = section.columns.map(c => c.width ?? 1)
    const sum = weights.reduce((a, b) => a + b, 0)
    const GAP = 10
    const usable = W - 2 * M
    const cols: { x: number; w: number; align: 'left' | 'right' }[] = []
    let x = M
    section.columns.forEach((c, i) => {
      const w = (usable * weights[i]) / sum
      cols.push({ x, w, align: c.align ?? 'left' })
      x += w
    })

    const drawRow = (cells: string[], f: typeof font) => {
      cells.forEach((cell, i) => {
        const col = cols[i]
        if (!col) return
        const pad = i === 0 ? 0 : GAP / 2
        const max = col.w - GAP / 2 - pad
        const s = fit(cell, f, max)
        const tx = col.align === 'right'
          ? col.x + col.w - f.widthOfTextAtSize(s, SIZE) - (i === cols.length - 1 ? 0 : GAP / 2)
          : col.x + pad
        page.drawText(s, { x: tx, y, size: SIZE, font: f, color: black })
      })
    }
    const header = () => {
      drawRow(section.columns.map(c => c.label), bold)
      y -= 7
      rule(1.2)
      y -= 16
    }

    y -= 22
    if (y < M + 80) newPage()
    if (section.heading) {
      page.drawText(clean(section.heading), { x: M, y, size: 13, font: bold, color: black })
      y -= 22
    }
    header()

    for (const row of section.rows) {
      if (y < M + 30) { newPage(); header() }
      drawRow(row, font)
      y -= 7
      rule(0.5, light)
      y -= 15
    }

    if (section.totalRow) {
      if (y < M + 30) newPage()
      y += 5
      rule(1.2)
      y -= 16
      drawRow(section.totalRow, bold)
      y -= 8
      rule(1.2)
    }
  }

  const bytes = await doc.save()
  return new File([bytes], `${model.filename}.pdf`, { type: 'application/pdf' })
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
