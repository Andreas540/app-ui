// src/lib/branchColors.ts
// Each branch's colour, for telling records apart while several branches are in
// view (a stripe on the record's right edge, a dot in the branch picker).
//
// The branch's own colour if one is set (Admin > Branches, db/121), else the main
// colour of its theme, else the main colour of the account's theme. Keep SKIN_COLOR
// in step with --primary of each theme in styles.css.

import { getTenantConfig } from './tenantConfig'
import type { ViewableBranch } from './branchView'

export const SKIN_COLOR: Record<string, string> = {
  default: '#3b82f6',
  vintage: '#3d6e74',
  pool: '#0e9dc4',
  miami: '#c1a367',
  jersey: '#f2e3cc',
  fika: '#8e2a57',
  framayson: '#c4a55a',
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
