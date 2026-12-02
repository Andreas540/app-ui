// src/lib/userPrefs.ts
// Small view preferences remembered in this browser, per user and tenant, so
// people sharing a browser each keep their own (see the Dashboard layout for the
// same rule). Without a logged-in user nothing is read or written.

function scopedKey(base: string): string | null {
  try {
    const u = JSON.parse(localStorage.getItem('userData') || '{}')
    if (!u.id) return null
    const tenantId = localStorage.getItem('activeTenantId') || u.tenantId || ''
    return `${base}:${u.id}:${tenantId}`
  } catch { return null }
}

export function getUserPref<T extends string>(base: string, allowed: readonly T[], fallback: T): T {
  const key = scopedKey(base)
  if (!key) return fallback
  const v = localStorage.getItem(key)
  return v !== null && (allowed as readonly string[]).includes(v) ? (v as T) : fallback
}

/** A JSON preference; `valid` guards against anything malformed or stale. */
export function getUserJsonPref<T>(base: string, valid: (v: unknown) => v is T, fallback: T): T {
  const key = scopedKey(base)
  if (!key) return fallback
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null')
    return valid(v) ? v : fallback
  } catch { return fallback }
}

export function setUserPref(base: string, value: string): void {
  const key = scopedKey(base)
  if (key) localStorage.setItem(key, value)
}
