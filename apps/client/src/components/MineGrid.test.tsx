// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateMine, type Block, type Glyph as GlyphDef, type MineDef } from '@dmd/shared';
import { empty, fixture } from '../state/testMine.ts';
import { titleShape } from './frozenTitle.ts';

vi.mock('../api/client.ts', async () => {
  const { fixture } = await import('../state/testMine.ts');
  return { api: { level: async (depth: number) => fixture(depth) } };
});

const A = await import('../state/actions.ts');
const W = await import('../state/world.ts');
const { MineGrid } = await import('./MineGrid.tsx');

// React's act() needs this flag outside a testing library.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;

const lvl = () => W.levelAt(1)!;
/** Draw the Mine as the current signals describe it. Tests run without the signals transform, so redraw after each change. */
function draw() {
  act(() => root.render(<MineGrid lvl={lvl()} />));
}
const cell = (i: number) => host.querySelector<HTMLElement>(`[data-cell="${i}"]`)!;
const port = () => host.querySelector<HTMLElement>('[data-exit]')!;
/**
 * The mouse moves onto `el` from outside the Mine, or off it. React builds enter and leave from over
 * and out, and takes the Mine's own host for part of the tree, so the far side is the body.
 */
function enter(el: HTMLElement) {
  act(() => {
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
  });
}
function leave(el: HTMLElement) {
  act(() => {
    el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
  });
}
function setBlock(i: number, b: Block) {
  lvl().blocks.value = lvl().blocks.value.map((c, j) => (j === i ? b : c));
  draw();
}
/** Rock 0 with `remaining` bytes left. */
function digRock(remaining: number) {
  const b = lvl().blocks.value[0]!;
  if (b.kind !== 'rock') throw new Error('cell 0 is no rock');
  setBlock(0, { ...b, remaining });
}
function digDevice(remaining: number) {
  lvl().devices.value = [{ buried: true, remaining }];
  draw();
}
function digPort(remaining: number) {
  lvl().exit.value = { buried: true, remaining };
  draw();
}

beforeEach(async () => {
  W.levels.value = [];
  W.dwarves.value = [];
  await A.loadLevel(1);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  draw();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('titleShape', () => {
  it('masks numbers and their units, so ticking titles share a shape', () => {
    const a = 'Encrypted bit-rock, Level 3: 1.25 kB left (1m 35s for one L1 dwarf)';
    const b = 'Encrypted bit-rock, Level 3: 980 B left (59s for one L1 dwarf)';
    expect(titleShape(a)).toBe(titleShape(b));
    expect(titleShape('Collect 12 B')).toBe(titleShape('Collect 1.5 MB'));
  });

  it('keeps the wording, so a different thing has a different shape', () => {
    expect(titleShape('Bit-rock, Level 1: 50 B left')).not.toBe(titleShape('Encrypted bit-rock, Level 1: 50 B left'));
    expect(titleShape('Buried hardware, Level 1: 50 B left')).not.toBe(titleShape('Collect 50 B'));
  });
});

describe('Mine cell tooltips', () => {
  it('hold their text while the mouse is over a rock being dug', () => {
    enter(cell(0));
    const before = cell(0).title;
    expect(before).toMatch(/^Bit-rock, Level 1: 120 B left/);
    digRock(80);
    digRock(40);
    expect(cell(0).title).toBe(before);
  });

  it('show the current numbers after the mouse leaves and comes back', () => {
    enter(cell(0));
    digRock(80);
    leave(cell(0));
    expect(cell(0).title).toMatch(/: 80 B left/);
    digRock(60);
    enter(cell(0));
    digRock(40);
    expect(cell(0).title).toMatch(/: 60 B left/);
  });

  it('follow the cell at once when the hovered rock is dug out', () => {
    enter(cell(0));
    setBlock(0, { kind: 'item', loot: { kind: 'bytes', amount: 50 } });
    expect(cell(0).title).toMatch(/^50 B: tap it/);
    setBlock(0, empty());
    expect(cell(0).hasAttribute('title')).toBe(false);
  });

  it('keep updating live on cells the mouse is not over', () => {
    enter(cell(1));
    digRock(80);
    expect(cell(0).title).toMatch(/: 80 B left/);
  });

  it('hold their text on a buried Device being dug, and follow it once uncovered', () => {
    enter(cell(6));
    const before = cell(6).title;
    expect(before).toMatch(/^Buried hardware, Level 1: 120 B left/);
    digDevice(60);
    expect(cell(6).title).toBe(before);
    lvl().devices.value = [{ buried: false, remaining: 0 }];
    lvl().buffers.value = [10];
    draw();
    expect(cell(6).title).toBe('Collect 10 B');
  });

  it("hold their text on a producing Device's Collect cell", () => {
    lvl().devices.value = [{ buried: false, remaining: 0 }];
    lvl().buffers.value = [10];
    draw();
    enter(cell(6));
    lvl().buffers.value = [20];
    draw();
    expect(cell(6).title).toBe('Collect 10 B');
    leave(cell(6));
    expect(cell(6).title).toBe('Collect 20 B');
  });

  it('hold their text on a buried port being dug', () => {
    enter(port());
    const before = port().title;
    expect(before).toMatch(/^Comm port, Level 1: 240 B of rock in the way/);
    digPort(100);
    expect(port().title).toBe(before);
    leave(port());
    expect(port().title).toMatch(/: 100 B of rock/);
  });
});

describe('MineGrid Wall corners and port end-caps', () => {
  const ch = (glyph: GlyphDef) => (typeof glyph === 'string' ? glyph : glyph.ch);

  function renderWalls(def: MineDef) {
    act(() => root.render(<MineGrid lvl={W.makeLevelState(def)} />));
    const gridCells = [...host.querySelectorAll<HTMLElement>('.mine-grid > *')];
    return {
      top: gridCells.slice(0, def.width + 2),
      bottom: gridCells.slice(-(def.width + 2)),
      g: def.theme.glyphs,
    };
  }

  it('preserves top corners when a port is flush against the left edge (exit.x === 0)', () => {
    const base = fixture(1);
    const def: MineDef = { ...base, exit: { ...base.exit, x: 0, width: 2 } };
    const { top, g } = renderWalls(def);
    expect(top[0]!.textContent).toBe(ch(g.wall.tl));
    expect(top[1]!.hasAttribute('data-exit')).toBe(true);
    expect(top[2]!.hasAttribute('data-exit')).toBe(true);
    expect(top[3]!.textContent).toBe(ch(g.gapR));
    expect(top[def.width + 1]!.textContent).toBe(ch(g.wall.tr));
  });

  it('preserves top corners when a port is flush against the right edge (exit.x + exit.width === width)', () => {
    const base = fixture(1);
    const def: MineDef = { ...base, exit: { ...base.exit, x: 2, width: 2 } };
    const { top, g } = renderWalls(def);
    expect(top[0]!.textContent).toBe(ch(g.wall.tl));
    expect(top[2]!.textContent).toBe(ch(g.gapL));
    expect(top[3]!.hasAttribute('data-exit')).toBe(true);
    expect(top[4]!.hasAttribute('data-exit')).toBe(true);
    expect(top[def.width + 1]!.textContent).toBe(ch(g.wall.tr));
  });

  it('preserves bottom corners when the Entry is flush against the left or right edge', () => {
    const base = fixture(1);
    const left = renderWalls({ ...base, entry: 0 });
    expect(left.bottom[0]!.textContent).toBe(ch(left.g.wall.bl));
    expect(left.bottom[1]!.classList.contains('wall-entry')).toBe(true);
    expect(left.bottom[2]!.textContent).toBe(ch(left.g.gapR));
    expect(left.bottom[base.width + 1]!.textContent).toBe(ch(left.g.wall.br));

    const right = renderWalls({ ...base, entry: base.width - 1 });
    expect(right.bottom[0]!.textContent).toBe(ch(right.g.wall.bl));
    expect(right.bottom[base.width - 1]!.textContent).toBe(ch(right.g.gapL));
    expect(right.bottom[base.width]!.classList.contains('wall-entry')).toBe(true);
    expect(right.bottom[base.width + 1]!.textContent).toBe(ch(right.g.wall.br));
  });

  it('renders wall.tl, gapL, port cells, gapR, and wall.tr on Generated Mines', () => {
    for (const depth of [1, 5, 13]) {
      const def = generateMine(depth);
      const { top, g } = renderWalls(def);
      expect(top[0]!.textContent).toBe(ch(g.wall.tl));
      expect(top[def.exit.x]!.textContent).toBe(ch(g.gapL));
      for (let k = 0; k < def.exit.width; k++) {
        expect(top[def.exit.x + 1 + k]!.hasAttribute('data-exit')).toBe(true);
      }
      expect(top[def.exit.x + def.exit.width + 1]!.textContent).toBe(ch(g.gapR));
      expect(top[def.width + 1]!.textContent).toBe(ch(g.wall.tr));
    }
  });
});
