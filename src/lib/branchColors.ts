// src/lib/branchColors.ts
// Each branch's colour, for telling records apart while several branches are in
// view (a thin line on the record's right edge, a dot in the branch picker).
//
// A branch may only use colours of its own theme (the account's theme when it has
// none; Andreas, 2026-12-23). The first colour of a theme is its default; Jersey's
// is its rose, since its ivory was too close to Miami's champagne. A saved colour
// that is not in the branch's current theme (the theme changed since) is ignored
// and the default is used. Values are taken from styles.css; keep them in step,
// and in step with BRANCH_COLORS in netlify/functions/utils/branch-settings.mjs.

import { getTenantConfig } from './tenantConfig'
import type { ViewableBranch } from './branchView'

type Swatch = { key: string; hex: string }

export const THEME_PALETTES: Record<string, Swatch[]> = {
  default: [
    { key: 'blue', hex: '#3b82f6' }, { key: 'green', hex: '#10b981' }, { key: 'indigo', hex: '#6366f1' },
    { key: 'amber', hex: '#f59e0b' }, { key: 'red', hex: '#ef4444' }],
  vintage: [
    { key: 'teal', hex: '#3d6e74' }, { key: 'olive', hex: '#7d895a' }, { key: 'steel', hex: '#5a838c' },
    { key: 'amber', hex: '#c79a4e' }, { key: 'rust', hex: '#9e4434' }],
  pool: [
    { key: 'aqua', hex: '#0e9dc4' }, { key: 'green', hex: '#1f9e8a' }, { key: 'blue', hex: '#4f7fd4' },
    { key: 'amber', hex: '#e0a63c' }, { key: 'coral', hex: '#dd5a4e' }],
  miami: [
    { key: 'champagne', hex: '#c1a367' }, { key: 'green', hex: '#6a9e70' }, { key: 'sage', hex: '#6f9a8a' },
    { key: 'amber', hex: '#d4a040' }, { key: 'red', hex: '#c25548' }],
  jersey: [
    { key: 'rose', hex: '#b0848c' }, { key: 'ivory', hex: '#f2e3cc' }, { key: 'green', hex: '#7fa06b' },
    { key: 'amber', hex: '#d4a040' }, { key: 'coral', hex: '#d9634f' }],
  fika: [
    { key: 'wine', hex: '#a3285f' }, { key: 'espresso', hex: '#4e3a2c' }, { key: 'green', hex: '#5f7f45' },
    { key: 'amber', hex: '#b07a1c' }, { key: 'red', hex: '#b3412f' }],
  framayson: [
    { key: 'gold', hex: '#c4a55a' }, { key: 'blue', hex: '#7d9cc9' }, { key: 'green', hex: '#5fa37a' },
    { key: 'amber', hex: '#d9a441' }, { key: 'coral', hex: '#d9634f' }],
}

function accountSkin(): string {
  try {
    const u = JSON.parse(localStorage.getItem('userData') || '{}')
    return u.uiConfig?.theme?.overrideSkin || getTenantConfig(u.tenantId).theme.defaultSkin || 'default'
  } catch {
    return 'default'
  }
}

type BranchLike = { color?: string | null; theme?: ViewableBranch['theme'] | null } | null | undefined

/** The colours this branch may use: its theme's, or the account theme's. */
export function branchPalette(b: BranchLike): Swatch[] {
  const skin = b?.theme?.skin && THEME_PALETTES[b.theme.skin] ? b.theme.skin : accountSkin()
  return THEME_PALETTES[skin] ?? THEME_PALETTES.default
}

export function branchColor(b: BranchLike): string {
  const palette = branchPalette(b)
  return palette.find(c => c.hex === b?.color)?.hex ?? palette[0].hex
}
