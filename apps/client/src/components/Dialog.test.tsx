// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ECONOMY } from '@dmd/shared';
import { empty } from '../state/testMine.ts';

vi.mock('../api/client.ts', async () => {
  const { fixture } = await import('../state/testMine.ts');
  return { api: { level: async (depth: number) => fixture(depth) } };
});

const A = await import('../state/actions.ts');
const W = await import('../state/world.ts');
const { GameDialog } = await import('./Dialog.tsx');

// React's act() needs this flag outside a testing library.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;

/** Draw the dialog as the current signals describe it. Tests run without the signals transform, so redraw after each change. */
function draw() {
  act(() => root.render(<GameDialog />));
}
const button = (name: RegExp) => {
  const b = [...host.querySelectorAll('button')].find((el) => name.test(el.textContent ?? ''));
  if (!b) throw new Error(`no button matching ${name}: ${host.innerHTML}`);
  return b;
};
const click = (el: HTMLElement) => act(() => el.click());

function dwarf(id: number, pos: number, depth: number) {
  return { id, level: 1, depth, pos, target: null, path: [], goal: null };
}

beforeEach(async () => {
  W.levels.value = [];
  W.dwarves.value = [];
  W.inventory.value = {};
  W.bytes.value = 0;
  W.dialogSubject.value = null;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Device dialog: Collect', () => {
  async function openDevice(buffered: number) {
    await A.loadLevel(1);
    const lvl = W.levelAt(1)!;
    lvl.devices.value = lvl.devices.value.map((d) => ({ ...d, buried: false }));
    lvl.buffers.value = [buffered];
    W.dialogSubject.value = { kind: 'device', depth: 1, device: 0 };
    draw();
  }

  it('enables Collect at the smallest amount collect() accepts, and clicking it collects', async () => {
    await openDevice(ECONOMY.minCollect);
    const collect = button(/^Collect/);
    expect(collect.disabled).toBe(false);
    click(collect);
    expect(W.bytes.value).toBe(ECONOMY.minCollect);
  });

  it('disables Collect just under that amount, where collect() would refuse', async () => {
    await openDevice(ECONOMY.minCollect / 2);
    expect(button(/^Collect/).disabled).toBe(true);
    A.collect(1, 0);
    expect(W.bytes.value).toBe(0);
  });
});

describe('USB port dialog: Sneakernet', () => {
  /** Depth 4 is the fixture computer's last Mine, with a USB port over cells 1–2. */
  async function openUsb({ open, carrierAt }: { open: boolean; carrierAt: number }) {
    await A.loadLevel(4);
    const lvl = W.levelAt(4)!;
    lvl.exit.value = { ...lvl.exit.value, buried: !open };
    // Clear the top row so a dwarf can stand anywhere in it.
    lvl.blocks.value = lvl.blocks.value.map((b, i) => (i < 4 ? empty() : b));
    W.dwarves.value = [dwarf(1, carrierAt, 4)];
    W.dialogSubject.value = { kind: 'port', depth: 4 };
    draw();
  }

  it('asks to dig through first while the USB port is buried', async () => {
    await openUsb({ open: false, carrierAt: 1 });
    expect(button(/Dig through/).disabled).toBe(true);
  });

  it('asks for a carrier when no dwarf stands under the open USB port', async () => {
    await openUsb({ open: true, carrierAt: 0 });
    expect(button(/Walk a dwarf under/).disabled).toBe(true);
  });

  it('enables Sneakernet with a dwarf under the open USB port, and clicking it moves to the next computer', async () => {
    await openUsb({ open: true, carrierAt: 2 });
    const go = button(/^Sneakernet/);
    expect(go.disabled).toBe(false);
    await act(async () => go.click());
    expect(W.levels.value.map((l) => l.def.depth)).toEqual([5]);
  });
});
