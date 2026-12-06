// src/components/TimeField.tsx
// A 24-hour HH:MM field for shift start and end times (Time Entry, Time Reporting).
//
// Typing is left exactly as typed: no reformatting per keystroke, so the cursor
// stays put and editing the middle of a time works. The text is read when the
// field loses focus — 8, 08, 830, 0830, 8:30, 8.30, 14 all become HH:MM — and
// anything that is not a real time is kept as typed and marked, never replaced.
// Saving checks it again with parseTime, so an unreadable time cannot be stored.
import { useState } from 'react'

/** HH:MM for a typed time, or null when it is not one (empty included). */
export function parseTime(text: string): string | null {
  const s = text.trim().replace(/[.,h\s]/gi, ':')
  if (!s) return null
  let h: number
  let m: number
  const parts = s.split(':')
  if (parts.length === 2) {
    const [hs, ms] = parts
    if (!/^\d{1,2}$/.test(hs) || !/^\d{0,2}$/.test(ms)) return null
    // "8:" is 08:00; "8:5" is 08:05, the way it reads.
    h = Number(hs)
    m = ms === '' ? 0 : Number(ms)
  } else if (parts.length === 1 && /^\d{1,4}$/.test(s)) {
    // 1–2 digits are an hour; 3 are H MM (830 = 08:30); 4 are HH MM.
    if (s.length <= 2) { h = Number(s); m = 0 }
    else { h = Number(s.slice(0, s.length - 2)); m = Number(s.slice(-2)) }
  } else {
    return null
  }
  if (h > 23 || m > 59) return null
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function TimeField({ label, value, onChange, placeholder, style }: {
  label: string
  /** What is typed: HH:MM once read, or the raw text while it is not a time. */
  value: string
  onChange: (v: string) => void
  placeholder?: string
  style?: React.CSSProperties
}) {
  // Only after leaving the field: marking it red mid-typing would flag "8" on the
  // way to "830".
  const [blurred, setBlurred] = useState(false)
  const invalid = blurred && value.trim() !== '' && parseTime(value) === null

  return (
    <div>
      <label>{label}</label>
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        aria-invalid={invalid || undefined}
        className={invalid ? 'time-field--invalid' : undefined}
        onChange={e => { setBlurred(false); onChange(e.target.value) }}
        onFocus={e => {
          // Deferred: iOS drops a selection made during the focus event itself, and
          // typing should replace the time rather than add to it.
          const el = e.target
          requestAnimationFrame(() => el.select())
        }}
        onBlur={() => {
          setBlurred(true)
          const parsed = parseTime(value)
          if (parsed && parsed !== value) onChange(parsed)
        }}
        style={{ height: 44, width: '100%', boxSizing: 'border-box', ...style }}
      />
    </div>
  )
}
