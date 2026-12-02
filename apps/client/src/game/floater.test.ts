import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { floaterStyle } from './floater.ts';

describe('a Floater on screen', () => {
  it('animates for FLOATER.seconds and rises FLOATER.riseCells, from the defaults', () => {
    expect(floaterStyle(2)).toEqual({ '--stack': 2, '--floater-seconds': '1.5s', '--floater-rise': 0.3 });
  });

  it('takes its time and rise from the tunables, not from numbers in the stylesheet', () => {
    const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
    const floater = css.match(/\.floater \{[^}]*\}/)![0];
    const keyframes = css.match(/@keyframes float-up \{(?:[^{}]*\{[^}]*\})*\s*\}/)![0];
    expect(floater).toMatch(/animation: float-up var\(--floater-seconds\)/);
    expect(floater).not.toMatch(/\d(\.\d+)?m?s\b/);
    // Every translate is a share of the rise, measured in cell heights (cqh), not the text's own height.
    const translates = [...keyframes.matchAll(/translate: ([^;]*);/g)].map((m) => m[1]);
    expect(translates.length).toBeGreaterThan(0);
    for (const t of translates) expect(t).toMatch(/^0 (0|calc\(.*var\(--floater-rise\).*cqh.*\))$/);
  });
});
