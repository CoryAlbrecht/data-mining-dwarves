import { glyphChar, type Glyph as GlyphDef } from '@dmd/shared';
import { glyphClass } from '../fonts/glyphWidth.ts';
import { inkStyle } from './theme.ts';

/**
 * One Mine-board glyph, classed so the grid stretches it to fill its cell (see glyphClass), in its
 * own ink and background when the Theme gives it any.
 */
export function Glyph({ glyph }: { glyph: GlyphDef }) {
  const ch = glyphChar(glyph);
  return (
    <span className={glyphClass(ch)} style={inkStyle(glyph)}>
      {ch}
    </span>
  );
}
