export interface PrintableSection {
  id: string
  title: string
  /** The page element, for prints built from the DOM. Prints built from data
   *  (PartnerDetail, CustomerDetail) do not need it. */
  element?: HTMLElement
  selected: boolean
}

export interface PrintOptions {
  sections: PrintableSection[]
  sortBy?: 'default' | 'date' | 'amount'
  sortOrder?: 'asc' | 'desc'
}

export interface PrintSettings extends PrintOptions {
  includeAll?: boolean
  currentMonth?: boolean
  thisYear?: boolean
  lastMonth?: boolean
  lastThreeMonths?: boolean
  customFrom?: string   // YYYY-MM-DD
  customTo?: string     // YYYY-MM-DD
  sortByDate?: boolean
  sortByCustomer?: boolean
  /** Customer Detail: which orders to print. 'pending' is every order not fully
   *  delivered, partly delivered included. */
  orderSelection?: 'all' | 'pending' | 'delivered'
}

type ExtractOverrides = {
  rowSelector?: string | null
  customerSelector?: string | null
  customerAttr?: string | null
  dateSelector?: string | null
  dateAttr?: string | null
}

export class PrintManager {
  private static currentOptions: PrintOptions | null = null
  private static onOpenDialog: ((options: PrintOptions) => void) | null = null

  static setDialogHandler(handler: (options: PrintOptions) => void) {
    this.onOpenDialog = handler
  }

  static openPrintDialog() {
    const sections = this.detectPrintableSections()
    if (sections.length === 0) {
      alert('No printable content found on this page.')
      return
    }

    this.currentOptions = {
      sections,
      sortBy: 'default',
      sortOrder: 'asc',
    }

    this.onOpenDialog?.(this.currentOptions)
  }

  private static detectPrintableSections(): PrintableSection[] {
    const elements = document.querySelectorAll<HTMLElement>('[data-printable]')
    return Array.from(elements).map((el) => {
      let id = el.getAttribute('data-printable-id')
      if (!id) {
        id = `section-${Math.random().toString(36).slice(2)}`
        el.setAttribute('data-printable-id', id)
      }
      return {
        id,
        title: el.getAttribute('data-printable-title') || 'Untitled Section',
        element: el,
        selected: true,
      }
    })
  }

  /** Filter and sort HTML content based on settings */
  private static processContent(html: string, settings: PrintSettings): string {
    const parser = new DOMParser()
    const doc = parser.parseFromString(html, 'text/html')

    const selectContainer = (sectionEl: Element | null): Element | null => {
      if (!sectionEl) return null
      return (
        sectionEl.querySelector('[data-print-rows]') ||
        sectionEl.querySelector('[style*="display:grid"]') ||
        sectionEl
      )
    }

    const processSection = (section: Element | null, type: 'orders' | 'payments') => {
      if (!section) return
      const container = selectContainer(section)
      if (!container) return

      // Read optional overrides from section attributes
      const overrides: ExtractOverrides = {
        rowSelector: section.getAttribute('data-row-selector'),
        customerSelector: section.getAttribute('data-customer-selector'),
        customerAttr: section.getAttribute('data-customer-attr'),
        dateSelector: section.getAttribute('data-date-selector'),
        dateAttr: section.getAttribute('data-date-attr'),
      }

      this.processRows(container, settings, type, overrides)
    }

    const ordersSection =
      doc.querySelector('[data-printable-id="orders"], [data-printable-section="orders"]')
    const paymentsSection =
      doc.querySelector('[data-printable-id="payments"], [data-printable-section="payments"]')

    let touched = false
    if (ordersSection) { processSection(ordersSection, 'orders'); touched = true }
    if (paymentsSection) { processSection(paymentsSection, 'payments'); touched = true }

    // Fallback: process all generic printable sections as 'orders'
    if (!touched) {
      const genericSections = Array.from(doc.querySelectorAll('[data-printable]'))
      for (const sec of genericSections) processSection(sec, 'orders')
    }

    return doc.body.innerHTML
  }

  /** Prefer explicit row selector, else [data-print-row], else direct children */
  private static getRowElements(container: Element, overrides?: ExtractOverrides): { rows: HTMLElement[], explicit: boolean } {
    if (overrides?.rowSelector) {
      const custom = Array.from(container.querySelectorAll<HTMLElement>(overrides.rowSelector))
      if (custom.length) return { rows: custom, explicit: true }
    }
    const explicitRows = Array.from(container.querySelectorAll<HTMLElement>('[data-print-row]'))
    if (explicitRows.length > 0) return { rows: explicitRows, explicit: true }
    const direct = Array.from(container.children) as HTMLElement[]
    return { rows: direct, explicit: false }
  }

  private static processRows(
    container: Element,
    settings: PrintSettings,
    type: 'orders' | 'payments',
    overrides?: ExtractOverrides
  ) {
    const { rows, explicit } = this.getRowElements(container, overrides)
    if (rows.length === 0) return

    // ---- Filtering (safe)
    let filteredRows = rows
    let usedFilter = false
    const cutoff = settings.currentMonth
      ? new Date(new Date().getFullYear(), new Date().getMonth(), 1)
      : settings.thisYear
        ? new Date(new Date().getFullYear(), 0, 1)
        : settings.lastThreeMonths
          ? (() => { const d = new Date(); d.setMonth(d.getMonth() - 3); return d })()
          : null
    const customFrom = settings.customFrom ? new Date(settings.customFrom) : null
    const customTo   = settings.customTo   ? new Date(settings.customTo + 'T23:59:59') : null
    if (customFrom || customTo) {
      const tmp = rows.filter(row => {
        const dateStr = this.extractDate(row, overrides)
        const rowDate = this.parseDate(dateStr)
        if (!dateStr || !rowDate) return true
        if (customFrom && rowDate < customFrom) return false
        if (customTo   && rowDate > customTo)   return false
        return true
      })
      if (tmp.length < rows.length) { filteredRows = tmp; usedFilter = true }
    } else if (cutoff) {
      const tmp = rows.filter(row => {
        const dateStr = this.extractDate(row, overrides)
        const rowDate = this.parseDate(dateStr)
        if (!dateStr || !rowDate) return true
        return rowDate >= cutoff
      })
      if (tmp.length > 0 && tmp.length <= rows.length) {
        filteredRows = tmp
        usedFilter = tmp.length !== rows.length
      }
    }

    // ---- Sorting
    let sortedRows = [...filteredRows]
    if (settings.sortByDate) {
      sortedRows = this.sortByDate(sortedRows, overrides)
    } else if (settings.sortByCustomer && type === 'orders') {
      sortedRows = this.sortByCustomer(sortedRows, overrides)
      // Debug (first 10) to confirm extractor:
      try {
        const names = sortedRows.slice(0, 10).map(r => this.extractCustomerName(r, overrides))
        // This logs inside the main window (harmless in production prints)
        console.log('[Print] Sample customer names:', names)
      } catch {}
    }

    // ---- Write back to DOM safely
    if (explicit) {
      rows.forEach(r => r.remove())
      const frag = document.createDocumentFragment()
      sortedRows.forEach(r => frag.appendChild(r))
      container.appendChild(frag)
    } else {
      sortedRows.forEach(r => container.appendChild(r))
      if (usedFilter) {
        const keep = new Set(filteredRows)
        rows.forEach(r => { if (!keep.has(r)) r.remove() })
      }
    }
  }

  private static sortByDate(rows: HTMLElement[], overrides?: ExtractOverrides): HTMLElement[] {
    return rows.slice().sort((a, b) => {
      const aDate = this.parseDate(this.extractDate(a, overrides))
      const bDate = this.parseDate(this.extractDate(b, overrides))
      if (!aDate && !bDate) return 0
      if (!aDate) return 1
      if (!bDate) return -1
      return bDate.getTime() - aDate.getTime()
    })
  }

  private static sortByCustomer(rows: HTMLElement[], overrides?: ExtractOverrides): HTMLElement[] {
    return rows.slice().sort((a, b) => {
      const aName = this.extractCustomerName(a, overrides) || ''
      const bName = this.extractCustomerName(b, overrides) || ''
      return aName.localeCompare(bName, undefined, { sensitivity: 'base' })
    })
  }

  // --- extraction helpers with overrides ---

  private static extractDate(row: HTMLElement, overrides?: ExtractOverrides): string {
    // Section-defined selector/attr wins
    if (overrides?.dateSelector) {
      const node = row.querySelector(overrides.dateSelector) as HTMLElement | null
      if (node) {
        if (overrides.dateAttr) {
          const v = node.getAttribute(overrides.dateAttr)
          if (v) return v.trim()
        }
        const t = node.textContent
        if (t) return t.trim()
      }
    }
    // Built-in: attribute
    const attr = (row.querySelector('[data-date]') as HTMLElement | null)?.getAttribute('data-date')
    if (attr) return attr.trim()
    // Built-in: first cell text
    const firstChild = row.children[0] as HTMLElement | undefined
    return firstChild?.textContent?.trim() || ''
  }

  private static extractCustomerName(row: HTMLElement, overrides?: ExtractOverrides): string {
    // Section-defined selector/attr wins
    if (overrides?.customerSelector) {
      const node = row.querySelector(overrides.customerSelector) as HTMLElement | null
      if (node) {
        if (overrides.customerAttr) {
          const v = node.getAttribute(overrides.customerAttr)
          if (v) return v.trim()
        }
        const t = node.textContent
        if (t) return t.trim()
      }
    }
    // Built-ins
    const byAttr = (row.querySelector('[data-customer]') as HTMLElement | null)?.getAttribute('data-customer')
    if (byAttr) return byAttr.trim()
    const byClass = (row.querySelector('.customer') as HTMLElement | null)?.textContent
    if (byClass) return byClass.trim()
    const byCol = (row.querySelector('[data-col="customer"]') as HTMLElement | null)?.textContent
    if (byCol) return byCol.trim()
    const secondChild = row.children[1] as HTMLElement | undefined
    return secondChild?.textContent?.trim() || ''
  }

  private static parseDate(dateStr: string): Date | null {
    if (!dateStr) return null
    const iso = new Date(dateStr)
    if (!isNaN(iso.getTime())) return iso
    const slash = dateStr.split('/')
    if (slash.length === 3) {
      const month = parseInt(slash[0], 10) - 1
      const day = parseInt(slash[1], 10)
      let year = parseInt(slash[2], 10)
      if (year < 100) year += 2000
      const d = new Date(year, month, day)
      return isNaN(d.getTime()) ? null : d
    }
    return null
  }

  /** Print with filtering and sorting applied */
  static async print(options: PrintSettings) {
    await new Promise((r) => setTimeout(r, 300))

    const styleTags = Array.from(document.querySelectorAll<HTMLStyleElement>('style'))
      .map(s => s.textContent || '')
      .join('\n')
    const linkTags = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))
      .map(l => `<link rel="stylesheet" href="${l.href}">`)
      .join('\n')

    const originalSelectedHtml = Array.from(
      document.querySelectorAll<HTMLElement>('[data-printable]')
    )
      .map(el => {
        const id = el.getAttribute('data-printable-id') || ''
        const match = options.sections.find(s => s.id === id)
        return match && match.selected ? el.outerHTML : ''
      })
      .filter(Boolean)
      .join('\n')

    let processedHtml = this.processContent(originalSelectedHtml, options)
    if (!processedHtml || processedHtml.trim() === '') {
      processedHtml = originalSelectedHtml || '<p>No sections selected.</p>'
    }

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Print</title>
<base href="${document.baseURI}" />
${linkTags}
<style>
${styleTags}
/* Force light theme — reset all CSS custom properties */
:root {
  --bg: #fff; --card: #fff; --panel: #f5f5f5;
  --text: #000; --text-secondary: #555;
  --border: #ddd; --separator: #eee; --line: #eee;
  --accent: #2f6df6; --primary: #2f6df6;
  --input: #fff; --color-error: #dc2626; --color-success: #16a34a;
}
html, body { height: auto !important; overflow: visible !important; background: #fff !important; color: #000 !important; -webkit-font-smoothing: antialiased; }
#print-root, #print-root * { color: #000 !important; -webkit-text-fill-color: #000 !important; opacity: 1 !important; }
#print-root a, #print-root a:visited { color: #000 !important; text-decoration: none; }
#print-root { display: block !important; max-width: 100% !important; overflow: visible !important; background: #fff !important; }
.card, .panel, .container, .row { overflow: visible !important; background: #fff !important; box-shadow: none !important; }
[data-printable] { display: block !important; break-inside: auto !important; page-break-inside: auto !important; }
.avoid-break { break-inside: avoid; page-break-inside: avoid; }
.force-break { break-before: page; page-break-before: always; }
.print-controls {
  display: flex;
  gap: 12px;
  padding: 16px 20px;
  background: #fff;
  border-bottom: 1px solid #ddd;
  position: sticky;
  top: 0;
  z-index: 100;
}
.print-btn {
  padding: 10px 20px;
  border: 1px solid #ddd;
  border-radius: 6px;
  background: #f5f5f5;
  cursor: pointer;
  font-size: 14px;
  font-weight: 500;
  font-family: inherit;
}
.print-btn:hover { background: #e5e5e5; }
.print-btn-primary { background: #2f6df6; color: #fff; border-color: #2f6df6; }
.print-btn-primary:hover { background: #1e5ce6; }
@page { size: A4; margin: 12mm; }
@media print {
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { background: #fff !important; color: #000 !important; }
  .print-controls { display: none !important; }
  .print-hidden { display: none !important; }
  .card, .panel { box-shadow: none !important; border: none !important; }
  h3, h4 { break-after: avoid; page-break-after: avoid; }
}
</style>
</head>
<body>
<div class="print-controls">
  <button class="print-btn print-btn-primary" onclick="window.print()">Print</button>
  <button class="print-btn" onclick="window.close()">Cancel</button>
</div>
<div id="print-root">
${processedHtml}
</div>
</body>
</html>`

    const blob = new Blob([html], { type: 'text/html' })
    const url = URL.createObjectURL(blob)

    const isIOS =
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && (navigator as any).maxTouchPoints > 1)
    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as any).standalone === true

    if (isIOS || isStandalone) {
      window.location.href = url
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } else {
      const w = window.open('', '_blank')
      if (!w) {
        alert('Please allow popups to print')
        URL.revokeObjectURL(url)
        return
      }
      w.location.href = url
      w.onload = () => {
        URL.revokeObjectURL(url)
        w.focus()
        const isDesktop = w.matchMedia && !w.matchMedia('(max-width: 768px)').matches
        if (isDesktop) w.print()
      }
    }
  }

  static openPreview(options: PrintOptions) {
    const styleTags = Array.from(document.querySelectorAll<HTMLStyleElement>('style'))
      .map(s => s.textContent || '')
      .join('\n')
    const linkTags = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))
      .map(l => `<link rel="stylesheet" href="${l.href}">`)
      .join('\n')

    const selectedHtml = Array.from(document.querySelectorAll<HTMLElement>('[data-printable]'))
      .map(el => {
        const id = el.getAttribute('data-printable-id') || ''
        const match = options.sections.find(s => s.id === id)
        return match && match.selected ? el.outerHTML : ''
      })
      .filter(Boolean)
      .join('\n')

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Print Preview</title>
<base href="${document.baseURI}" />
${linkTags}
<style>
${styleTags}
html, body { height: auto !important; overflow: auto !important; background: #fff !important; color: #000 !important; -webkit-font-smoothing: antialiased; }
#print-root, #print-root * { color: #000 !important; -webkit-text-fill-color: #000 !important; opacity: 1 !important; }
#print-root a, #print-root a:visited { color: #000 !important; text-decoration: none; }
#print-root { display: block !important; max-width: 100% !important; overflow: visible !important; background: #fff !important; }
.card, .panel, .container, .row { overflow: visible !important; background: #fff !important; }
[data-printable] { display: block !important; break-inside: auto !important; page-break-inside: auto !important; }
.avoid-break { break-inside: avoid; page-break-inside: avoid; }
.force-break { break-before: page; page-break-before: always; }
@page { size: A4; margin: 12mm; }
@media print {
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { background: #fff !important; color: #000 !important; }
  .print-hidden { display: none !important; }
  .card, .panel { box-shadow: none !important; border: none !important; }
  h3, h4 { break-after: avoid; page-break-after: avoid; }
}
</style>
</head>
<body>
<div id="print-root">
${selectedHtml || '<p>No sections selected.</p>'}
</div>
</body>
</html>`

    const blob = new Blob([html], { type: 'text/html' })
    const url = URL.createObjectURL(blob)

    const isIOS =
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && (navigator as any).maxTouchPoints > 1)
    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as any).standalone === true

    if (isIOS || isStandalone) {
      window.location.href = url
    } else {
      const w = window.open(url, '_blank', 'noopener')
      if (!w) window.location.href = url
    }

    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
}






