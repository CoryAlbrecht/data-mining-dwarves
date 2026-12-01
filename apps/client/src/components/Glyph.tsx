import { glyphClass } from '../fonts/glyphWidth.ts';

/** One Mine-board glyph, classed so the grid stretches it to fill its cell (see glyphClass). */
export function Glyph({ glyph }: { glyph: string }) {
  return <span className={glyphClass(glyph)}>{glyph}</span>;
}
