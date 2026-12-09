// src/lib/sharePdf.ts
// Builds a simple product/quantity table as a real PDF and hands it to the
// phone's share sheet. Browser printing does not work on iPhone (least of all
// in the home-screen app), so mobile "print" buttons share a PDF instead.

export interface PdfTable {
  title: string
  subtitle: string
  headers: [string, string]
  rows: [string, string][]
  totalRow?: [string, string]
  filename: string
}

export function isMobileScreen(): boolean {
  return window.matchMedia('(max-width: 768px)').matches
}

/** Start loading pdf-lib ahead of the tap, so the share call still counts as
 *  part of the user's tap when it runs (iOS refuses a share that comes late). */
export function preloadPdfLib(): void {
  import('pdf-lib').catch(() => {})
}

async function buildTablePdf(table: PdfTable): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  const doc = await PDFDocument.create()
  doc.setTitle(table.title)
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)

  // Standard fonts only cover Western European characters; anything else would
  // throw, so it is replaced with '?'.
  const supported = new Set(font.getCharacterSet())
  const clean = (s: string) =>
    Array.from(s).map(ch => (supported.has(ch.codePointAt(0)!) ? ch : '?')).join('')

  const W = 595.28, H = 841.89 // A4
  const M = 50
  const right = W - M
  const black = rgb(0, 0, 0), grey = rgb(0.4, 0.4, 0.4), line = rgb(0.85, 0.85, 0.85)

  let page = doc.addPage([W, H])
  let y = H - M

  const text = (s: string, x: number, size: number, f = font, color = black) =>
    page.drawText(clean(s), { x, y, size, font: f, color })
  const textRight = (s: string, size: number, f = font) => {
    const c = clean(s)
    page.drawText(c, { x: right - f.widthOfTextAtSize(c, size), y, size, font: f, color: black })
  }
  const rule = (thickness: number, color = black) =>
    page.drawLine({ start: { x: M, y }, end: { x: right, y }, thickness, color })

  const header = () => {
    text(table.headers[0], M, 11, bold)
    textRight(table.headers[1], 11, bold)
    y -= 8
    rule(1.5)
    y -= 18
  }

  y -= 20
  text(table.title, M, 20, bold)
  y -= 20
  text(table.subtitle, M, 10, font, grey)
  y -= 32
  header()

  for (const [name, qty] of table.rows) {
    if (y < M + 40) {
      page = doc.addPage([W, H])
      y = H - M - 20
      header()
    }
    text(name, M, 11)
    textRight(qty, 11)
    y -= 8
    rule(0.5, line)
    y -= 16
  }

  if (table.totalRow) {
    if (y < M + 40) {
      page = doc.addPage([W, H])
      y = H - M - 20
    }
    y += 6
    rule(1.5)
    y -= 18
    text(table.totalRow[0], M, 11, bold)
    textRight(table.totalRow[1], 11, bold)
    y -= 10
    rule(1.5)
  }

  return doc.save()
}

/** Build the PDF and open the share sheet. Where sharing files is not
 *  supported, the PDF is downloaded instead (iOS then shows it with its own
 *  share button). */
export async function sharePdf(table: PdfTable): Promise<void> {
  const bytes = await buildTablePdf(table)
  const file = new File([bytes], table.filename, { type: 'application/pdf' })

  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: table.title })
      return
    } catch (e: any) {
      if (e?.name === 'AbortError') return // user closed the share sheet
      // NotAllowedError etc.: fall through to download
    }
  }

  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = table.filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
