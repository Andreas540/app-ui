// App-wide "refresh the page's data" (the refresh button in the top row, and
// automatically when the app comes back into view: phone unlocked, tab or window
// switched back to). Pages that can reload their data quietly register here and
// keep their state (scroll, expanded sections, picked sort). The top row falls back
// to remounting the page for view pages that have not registered, and shows no
// button on pages where you type (see App.tsx, refreshAvailable).
import { useEffect, useRef, useState } from 'react'

type Reload = () => unknown

const handlers = new Set<{ current: Reload }>()

/** Register a quiet reload for the page that is showing. */
export function useAppRefresh(reload: Reload) {
  const ref = useRef(reload)
  ref.current = reload
  useEffect(() => {
    handlers.add(ref)
    return () => { handlers.delete(ref) }
  }, [])
}

/**
 * For pages whose loading lives in an effect: add `tick` to that effect's deps
 * and call `takeQuiet()` at its start; it is true when the run is a refresh, so
 * the page can skip its "Loading…" state and just swap the data.
 */
export function useRefreshTick() {
  const [tick, setTick] = useState(0)
  const quiet = useRef(false)
  useAppRefresh(() => { quiet.current = true; setTick(n => n + 1) })
  const takeQuiet = () => { const q = quiet.current; quiet.current = false; return q }
  // For pages with several loading effects: isRefresh('name') at the start of each
  // effect is true when that effect runs because of a refresh (the tick moved since
  // its last run), so each one can skip its own Loading state.
  const seen = useRef(new Map<string, number>())
  const isRefresh = (key: string) => {
    const prev = seen.current.get(key)
    seen.current.set(key, tick)
    return prev !== undefined && prev !== tick
  }
  return { tick, takeQuiet, isRefresh }
}

export function hasRefreshHandlers() {
  return handlers.size > 0
}

/** Run every registered reload; resolves when they have all finished (or failed). */
export async function runRefreshHandlers() {
  await Promise.allSettled([...handlers].map(h => Promise.resolve().then(() => h.current())))
}
