// src/components/SuggestInput.tsx
// A text input that lists matching existing values while typing, as the search
// on the Customers page does. Picking one fills it in exactly, so names that are
// meant to be the same (e.g. a product with several variants) stay identical.
import { useMemo, useState, type InputHTMLAttributes } from 'react'

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  value: string
  onChange: (value: string) => void
  /** Existing values to suggest from; duplicates are fine. */
  options: string[]
  max?: number
}

export default function SuggestInput({ value, onChange, options, max = 5, onFocus, onBlur, ...rest }: Props) {
  const [focused, setFocused] = useState(false)

  const suggestions = useMemo(() => {
    const q = value.trim().toLowerCase()
    if (!q) return []
    const seen = new Set<string>()
    const out: string[] = []
    for (const o of options) {
      const name = o.trim()
      // Skip what is already typed exactly: nothing to pick.
      if (!name || name === value.trim() || seen.has(name) || !name.toLowerCase().includes(q)) continue
      seen.add(name)
      out.push(name)
    }
    return out.sort((a, b) => a.localeCompare(b)).slice(0, max)
  }, [value, options, max])

  return (
    <div style={{ position: 'relative' }}>
      <input
        {...rest}
        type="text"
        value={value}
        onChange={e => onChange(e.target.value)}
        onFocus={e => { setFocused(true); onFocus?.(e) }}
        onBlur={e => { setFocused(false); onBlur?.(e) }}
        autoComplete="off"
      />
      {focused && suggestions.length > 0 && (
        <div className="suggest-list">
          {suggestions.map(s => (
            <button
              key={s}
              type="button"
              className="suggest-item"
              // mousedown, not click: it fires before the input's blur hides the list.
              onMouseDown={e => { e.preventDefault(); onChange(s); setFocused(false) }}
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
