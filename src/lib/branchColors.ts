// src/lib/branchColors.ts
// Each branch's colour, for telling records apart while several branches are in
// view (a stripe on the record's right edge, a dot in the branch picker).
//
// The branch's own colour if one is set (Admin > Branches, db/121), else its theme's
// colour, else the account theme's. Colours come from the themes in styles.css only,
// and the palette is picked so no two are easily confused (Andreas, 2026-12-23:
// Miami's champagne and Jersey's ivory were too alike, so Jersey's stripe is its rose).

import { getTenantConfig } from './tenantConfig'
import type { ViewableBranch } from './branchView'

/** The colours a branch may be given, each taken from a theme. Keep in step with
 *  BRANCH_COLORS in netlify/functions/utils/branch-settings.mjs. */
export const BRANCH_PALETTE = [
  { key: 'blue',  hex: '#3b82f6' }, // Default
  { key: 'aqua',  hex: '#0e9dc4' }, // Aqua
  { key: 'green', hex: '#6a9e70' }, // Miami (success)
  { key: 'gold',  hex: '#c1a367' }, // Miami
  { key: 'ivory', hex: '#f2e3cc' }, // Jersey
  { key: 'rose',  hex: '#b0848c' }, // Jersey (info)
  { key: 'wine',  hex: '#a3285f' }, // Fika&Wine
] as const

/** A theme's own stripe colour, when the branch has none of its own. */
export const SKIN_COLOR: Record<string, string> = {
  default: '#3b82f6',
  vintage: '#3d6e74',
  pool: '#0e9dc4',
  miami: '#c1a367',
  jersey: '#b0848c',
  fika: '#a3285f',
  framayson: '#c4a55a',
}

export function paletteKey(hex: string | null | undefined): string | null {
  return BRANCH_PALETTE.find(c => c.hex === hex)?.key ?? null
}

function accountColor(): string {
  try {
    const u = JSON.parse(localStorage.getItem('userData') || '{}')
    const skin = u.uiConfig?.theme?.overrideSkin || getTenantConfig(u.tenantId).theme.defaultSkin
    return SKIN_COLOR[skin] || SKIN_COLOR.default
  } catch {
    return SKIN_COLOR.default
  }
}

export function branchColor(b: { color?: string | null; theme?: ViewableBranch['theme'] | null } | null | undefined): string {
  if (b?.color) return b.color
  if (b?.theme?.skin && SKIN_COLOR[b.theme.skin]) return SKIN_COLOR[b.theme.skin]
  return accountColor()
}
