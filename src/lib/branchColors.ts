// src/lib/branchColors.ts
// Each branch's colour, for telling records apart while several branches are in
// view (a thin line on the record's right edge, a dot in the branch picker).
//
// A branch may only use colours of its own theme (the account's theme when it has
// none), and only the colours that make up the theme's look: its brand colour,
// buttons, outlines, dividers and text (Andreas, 2026-12-23) - never its error or
// warning colours. The very dark background tones are left out: as a 2px line on a
// dark page they cannot be seen (under 2:1); the brightest tone of each colour
// family is kept instead (Jersey's oxblood: its divider colour). The first colour
// is the theme's default. A saved colour not in the branch's current theme (the
// theme changed since) is ignored and the default is used. Values are styles.css's;
// keep them in step, and with BRANCH_COLORS in netlify/functions/utils/branch-settings.mjs.

import { getTenantConfig } from './tenantConfig'
import { getMode } from './theme'
import type { ViewableBranch } from './branchView'

type Swatch = { key: string; hex: string }

// By skin and mode, as the themes in styles.css.
export const THEME_PALETTES: Record<string, Swatch[]> = {
  'default-dark': [
    { key: 'blue', hex: '#3b82f6' }, { key: 'steel', hex: '#5a6a9a' }, { key: 'lavender', hex: '#aab2d5' },
    { key: 'white', hex: '#e6e9ef' }],
  'default-light': [
    { key: 'blue', hex: '#3b82f6' }, { key: 'steel', hex: '#5a6a90' }, { key: 'slate', hex: '#8898b8' },
    { key: 'navy', hex: '#1a2440' }],
  'vintage-dark': [
    { key: 'teal', hex: '#3d6e74' }, { key: 'khaki', hex: '#a8956f' }, { key: 'cream', hex: '#ede2cb' }],
  'vintage-light': [
    { key: 'teal', hex: '#3d6e74' }, { key: 'khaki', hex: '#8c7a55' }, { key: 'brown', hex: '#322a20' }],
  'pool-dark': [
    { key: 'aqua', hex: '#0e9dc4' }, { key: 'slate', hex: '#4a7686' }, { key: 'mist', hex: '#9fc0cd' },
    { key: 'white', hex: '#e6f4fa' }],
  'pool-light': [
    { key: 'aqua', hex: '#0e9dc4' }, { key: 'slate', hex: '#7fa8b8' }, { key: 'steel', hex: '#4d7382' },
    { key: 'navy', hex: '#0c2b39' }],
  'miami-dark': [
    { key: 'champagne', hex: '#c1a367' }, { key: 'bronze', hex: '#9a8450' }, { key: 'stone', hex: '#b0a68d' },
    { key: 'sage', hex: '#9aa690' }, { key: 'white', hex: '#f2f4ec' }],
  'jersey-dark': [
    { key: 'oxblood', hex: '#7d4a48' }, { key: 'ivory', hex: '#f2e3cc' }, { key: 'bronze', hex: '#a87c45' },
    { key: 'taupe', hex: '#bda49a' }, { key: 'white', hex: '#f5efe8' }],
  'fika-light': [
    { key: 'wine', hex: '#8e2a57' }, { key: 'espresso', hex: '#2e2622' }, { key: 'taupe', hex: '#6f625a' },
    { key: 'sand', hex: '#b8a690' }, { key: 'rose', hex: '#c9a7b2' }],
  'framayson-dark': [
    { key: 'gold', hex: '#c4a55a' }, { key: 'bronze', hex: '#8c7a4c' }, { key: 'slate', hex: '#5d6f8c' },
    { key: 'silver', hex: '#a9b4c6' }, { key: 'white', hex: '#f4f6fa' }],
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

/** The colours this branch may use: its theme's, or the account theme's (in the
 *  mode shown now). A skin with one mode uses that mode. */
export function branchPalette(b: BranchLike): Swatch[] {
  const [skin, mode] = b?.theme?.skin ? [b.theme.skin, b.theme.mode] : [accountSkin(), getMode()]
  return THEME_PALETTES[`${skin}-${mode}`]
    ?? THEME_PALETTES[`${skin}-dark`] ?? THEME_PALETTES[`${skin}-light`]
    ?? THEME_PALETTES['default-dark']
}

export function branchColor(b: BranchLike): string {
  const palette = branchPalette(b)
  return palette.find(c => c.hex === b?.color)?.hex ?? palette[0].hex
}
