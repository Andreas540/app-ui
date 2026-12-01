// src/components/SectionHeader.tsx
// The ▶/▼ heading of an expandable card, as on Production and the Search cards.

export function SectionHeader({ open, onToggle, title }: { open: boolean; onToggle: () => void; title: string }) {
  return (
    <div
      onClick={onToggle}
      style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', userSelect: 'none' }}
    >
      <span style={{ fontSize: 'var(--expand-icon-size)', color: 'var(--muted)' }}>{open ? '▼' : '▶'}</span>
      <h3 style={{ margin: 0 }}>{title}</h3>
    </div>
  )
}
