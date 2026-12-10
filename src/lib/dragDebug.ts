// TEMPORARY diagnostics for drag-to-sort (DragSortList). Off unless the page is
// opened with ?dragdebug=1 (then on for the rest of the tab session; ?dragdebug=0
// turns it off). Shows a small on-screen log of pointer/mouse/click/drag events
// and the click guard's decisions, kept across page changes, so a gesture that
// opens a row by mistake can be read back from a screenshot. Remove once fixed.

const KEY = 'dragDebug'
let installed = false
let panel: HTMLDivElement | null = null
const lines: string[] = JSON.parse(sessionStorage.getItem(KEY + 'Log') || '[]')

export function dragDebugOn(): boolean {
  const q = new URLSearchParams(window.location.search).get('dragdebug')
  if (q === '1') sessionStorage.setItem(KEY, '1')
  if (q === '0') { sessionStorage.removeItem(KEY); sessionStorage.removeItem(KEY + 'Log') }
  return sessionStorage.getItem(KEY) === '1'
}

let t0 = 0
function stamp() { const n = performance.now(); if (!t0) t0 = n; return String(Math.round(n - t0)).padStart(6) }

export function dragLog(msg: string) {
  if (!dragDebugOn()) return
  install()
  lines.push(`${stamp()}  ${msg}`)
  while (lines.length > 40) lines.shift()
  sessionStorage.setItem(KEY + 'Log', JSON.stringify(lines))
  render()
}

/** Starts the log (if switched on) before the first gesture. */
export function initDragDebug() { if (dragDebugOn()) { install(); dragLog('log started') } }

function describe(t: EventTarget | null): string {
  const el = t as HTMLElement | null
  if (!el || !el.tagName) return '?'
  const a = el.closest?.('a')
  return el.tagName.toLowerCase() + (a ? ` in a[${a.getAttribute('href')}]` : '')
}

function render() {
  if (!panel) return
  panel.textContent = lines.join('\n')
  panel.scrollTop = panel.scrollHeight
}

function install() {
  if (installed) return
  installed = true
  panel = document.createElement('div')
  panel.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:99999;width:440px;max-height:46vh;overflow:auto;' +
    'background:rgba(0,0,0,.85);color:#9f9;font:11px/1.35 ui-monospace,Menlo,monospace;white-space:pre;padding:8px;border-radius:8px;pointer-events:none'
  document.body.appendChild(panel)
  render()
  let moves = 0
  const on = (type: string, f: (e: any) => string | null) =>
    document.addEventListener(type, e => { const m = f(e); if (m) dragLog(m) }, true)
  on('pointerdown', e => { moves = 0; return `pointerdown ${e.pointerType} btn=${e.button} ${describe(e.target)}` })
  on('pointermove', e => { if (e.buttons) moves++; return null })
  on('pointerup', e => `pointerup moves=${moves} ${describe(e.target)}`)
  on('pointercancel', () => 'pointercancel')
  on('mousedown', e => `mousedown ${describe(e.target)}`)
  on('mouseup', e => `mouseup ${describe(e.target)}`)
  on('click', e => `click detail=${e.detail} ${describe(e.target)} prevented=${e.defaultPrevented}`)
  on('dragstart', e => `NATIVE dragstart ${describe(e.target)}`)
  on('drop', e => `NATIVE drop ${describe(e.target)}`)
  let path = window.location.pathname
  setInterval(() => { if (window.location.pathname !== path) { path = window.location.pathname; dragLog(`NAVIGATED to ${path}`) } }, 100)
}
