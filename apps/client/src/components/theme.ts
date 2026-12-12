import type { CSSProperties } from 'react';
import type { Glyph, LevelTheme } from '@dmd/shared';

/** CSS's generic font families: a font stack names them bare, never quoted. */
const GENERIC_FONTS = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'math', 'emoji', 'fangsong',
  'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded',
]);

/** One font family for a CSS font stack: quoted, unless it is a generic family. */
const family = (name: string) => (GENERIC_FONTS.has(name) ? name : `'${name}'`);

/** The class that styles a Mine, and the dialogs opened from it, with its Theme's CSS. */
export const themeClass = (theme: LevelTheme): string => `theme-${theme.id}`;

/**
 * The CSS variables a Theme's CSS (config/themes/) reads, set on a Mine and the dialogs opened from
 * it: --ink-<name> for each of the Mine's inks, --font for its font stack (ending in monospace)
 * and --font-face for the stack's first font.
 */
export function themeVars(theme: LevelTheme): CSSProperties {
  const inks = Object.fromEntries(Object.entries(theme.inks).map(([name, colour]) => [`--ink-${name}`, colour]));
  return {
    ...inks,
    '--font': [...theme.font.map(family), 'monospace'].join(', '),
    '--font-face': family(theme.font[0]!),
  } as CSSProperties;
}

/** A glyph's own ink and background, as the Theme's ink variables; nothing for a bare glyph. */
export function inkStyle(glyph: Glyph): CSSProperties | undefined {
  if (typeof glyph === 'string' || (!glyph.ink && !glyph.bg)) return undefined;
  return {
    ...(glyph.ink && { color: `var(--ink-${glyph.ink})` }),
    ...(glyph.bg && { background: `var(--ink-${glyph.bg})` }),
  };
}
