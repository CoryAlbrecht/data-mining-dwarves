// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { empty } from '../state/testMine.ts';

vi.mock('../api/client.ts', async () => {
  const { fixture } = await import('../state/testMine.ts');
  return { api: { level: async (depth: number) => fixture(depth) } };
});

const A = await import('../state/actions.ts');
const W = await import('../state/world.ts');
const K = await import('../state/keyboard.ts');
const { DwarfToken } = await import('./DwarfToken.tsx');

// React's act() needs this flag outside a testing library.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
/** What document.elementFromPoint finds under the pointer: happy-dom does no layout, so tests say. */
let under: Element | null = null;

const get = () => W.dwarves.value.find((d) => d.id === 1)!;
/** Draw dwarf 1 as the current signals describe it. Tests run without the signals transform, so redraw after each change. */
function draw() {
  act(() => root.render(<DwarfToken d={get()} frames={['☺']} f={0} />));
}
const token = () => host.querySelector<HTMLButtonElement>('button.dwarf')!;
function pointer(type: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number) {
  act(() => {
    token().dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: x, clientY: y }));
  });
}
/** A Mine cell element as MineGrid draws one. */
function cellEl(depth: number, cell: number) {
  const el = document.createElement('div');
  el.dataset.depth = String(depth);
  el.dataset.cell = String(cell);
  host.append(el);
  return el;
}
const escape = () => K.handleKey({ key: 'Escape', target: null, ctrlKey: false, metaKey: false, altKey: false });

beforeEach(async () => {
  W.levels.value = [];
  W.drag.value = null;
  W.selectedDwarf.value = null;
  W.dialogSubject.value = null;
  await A.loadLevel(1);
  // On the fixture's bottom row, just inside the Entry; cells 8, 10 and 11 beside it are holes.
  W.dwarves.value = [{ id: 1, level: 1, depth: 1, pos: 9, target: null, path: [], goal: null }];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  under = null;
  vi.spyOn(document, 'elementFromPoint').mockImplementation(() => under);
  draw();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('DwarfToken drag and drop', () => {
  it('stays a tap while the pointer moves less than the drag threshold', () => {
    under = cellEl(1, 11);
    pointer('pointerdown', 100, 100);
    pointer('pointermove', 103, 103); // about 4 px
    expect(W.drag.value).toBeNull();
    pointer('pointerup', 103, 103);
    expect(get()).toMatchObject({ pos: 9, path: [], goal: null });
  });

  it('becomes a drag past the threshold, with the ghost following the pointer', () => {
    pointer('pointerdown', 100, 100);
    pointer('pointermove', 110, 100);
    expect(W.drag.value).toEqual({ id: 1, x: 110, y: 100 });
    pointer('pointermove', 140, 120);
    expect(W.drag.value).toEqual({ id: 1, x: 140, y: 120 });
  });

  it('walks the dwarf to the cell it is dropped on, and ends the drag', () => {
    under = cellEl(1, 11);
    pointer('pointerdown', 100, 100);
    pointer('pointermove', 150, 100);
    pointer('pointerup', 150, 100);
    expect(W.drag.value).toBeNull();
    expect(get().path).toEqual([10, 11]);
  });

  it('mines a rock it is dropped on, when it already stands next to it', () => {
    under = cellEl(1, 5).appendChild(document.createElement('span')); // a glyph inside the cell
    pointer('pointerdown', 100, 100);
    pointer('pointermove', 100, 60);
    pointer('pointerup', 100, 60);
    expect(get().target).toBe(5);
  });

  it('heads for the port when dropped on its stretch of Wall', () => {
    const lvl = W.levelAt(1)!;
    lvl.blocks.value = lvl.blocks.value.map((b, i) => (i === 1 || i === 5 ? empty() : b)); // dig the shaft up
    const exit = document.createElement('div');
    exit.dataset.depth = '1';
    exit.dataset.exit = '';
    host.append(exit);
    under = exit;
    pointer('pointerdown', 100, 100);
    pointer('pointermove', 100, 20);
    pointer('pointerup', 100, 20);
    expect(get()).toMatchObject({ path: [5, 1], goal: W.EXIT });
  });

  it('does nothing when dropped off the Mine', () => {
    under = null;
    pointer('pointerdown', 100, 100);
    pointer('pointermove', 300, 300);
    pointer('pointerup', 300, 300);
    expect(W.drag.value).toBeNull();
    expect(get()).toMatchObject({ pos: 9, path: [], goal: null });
  });
});

describe('DwarfToken selection', () => {
  it('selects the dwarf when clicked, and focuses it so keys drive it', () => {
    act(() => token().click());
    expect(W.selectedDwarf.value).toBe(1);
    expect(document.activeElement).toBe(token());
  });

  it('reselects on a click after Escape, though the token kept focus', () => {
    act(() => token().click());
    escape();
    expect(W.selectedDwarf.value).toBeNull();
    expect(document.activeElement).toBe(token()); // still focused: focus() alone fires no focus event
    act(() => token().click());
    expect(W.selectedDwarf.value).toBe(1);
  });

  it('selects the dwarf when Tab brings focus to it', () => {
    act(() => token().focus());
    expect(W.selectedDwarf.value).toBe(1);
  });
});
