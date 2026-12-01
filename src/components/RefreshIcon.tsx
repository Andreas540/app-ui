// src/components/RefreshIcon.tsx
// The two anticlockwise arrows of the 🔄 emoji, drawn as strokes so they take the
// theme's text colour instead of the emoji's fixed grey tile. Each arrow stops
// short of the next one's head, leaving a small gap between them.

export function RefreshIcon({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {/* Upper arrow: right side, over the top, heading down the left */}
      <path d="M18.58 9.61 A7 7 0 0 0 5.94 8.5" />
      <path d="M4.04 7.4 L4.69 10.67 L7.84 9.6 Z" fill="currentColor" />
      {/* Lower arrow: the same, turned half a circle */}
      <path d="M5.42 14.39 A7 7 0 0 0 18.06 15.5" />
      <path d="M19.96 16.6 L19.31 13.33 L16.16 14.4 Z" fill="currentColor" />
    </svg>
  )
}
