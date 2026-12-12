import { UNIFONT_WIDE } from './unifontWide.ts';

/** Does Unifont draw this code point full-width (16×16)? Binary search of the sorted ranges. */
function isWideCodePoint(cp: number): boolean {
  let lo = 0;
  let hi = UNIFONT_WIDE.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [a, b] = UNIFONT_WIDE[mid]!;
    if (cp < a) hi = mid - 1;
    else if (cp > b) lo = mid + 1;
    else return true;
  }
  return false;
}

/**
 * The class for a Mine cell's glyph span: `glyph`, plus `glyph-wide` when Unifont draws every
 * character of it full-width. The Mine grid stretches glyphs 2× to fill a square cell (Unifont's
 * usual glyph is half-width, 8×16); a full-width one already fills it, so a Theme whose cells draw in
 * Unifont (VT-100) skips the stretch.
 */
export function glyphClass(glyph: string): string {
  const cps = [...glyph].map((c) => c.codePointAt(0)!);
  return cps.length > 0 && cps.every(isWideCodePoint) ? 'glyph glyph-wide' : 'glyph';
}
