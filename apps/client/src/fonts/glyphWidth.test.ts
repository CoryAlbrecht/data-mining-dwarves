import { BUGS } from '@dmd/shared';
import { describe, expect, it } from 'vitest';
import { glyphClass } from './glyphWidth.ts';

describe('glyphClass', () => {
  it('marks glyphs that Unifont draws full-width', () => {
    for (const g of ['⍼', '⦸', '⤼', '♲', '⩶', '漢', '\u{1fb93}', '\u{1fbfb}']) expect(glyphClass(g)).toBe('glyph glyph-wide');
  });

  it('leaves half-width glyphs stretched', () => {
    for (const g of ['⇄', '∞', '█', '▒', '║', 'A', ' ', '', '🯅']) expect(glyphClass(g)).toBe('glyph');
  });

  it('marks exactly the full-width Bugs on the roster', () => {
    const wide = BUGS.filter((b) => glyphClass(b.glyph).includes('glyph-wide')).map((b) => b.id);
    expect(wide).toEqual([
      'bit-rot-weevil', '404-mantis', 'dangling-pointer-wasp', 'zombie-process-larva', 'dependency-hell-centipede',
    ]);
  });
});
