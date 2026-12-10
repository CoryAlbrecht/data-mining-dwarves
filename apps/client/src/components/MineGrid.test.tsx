// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Block } from '@dmd/shared';
import { empty } from '../state/testMine.ts';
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
