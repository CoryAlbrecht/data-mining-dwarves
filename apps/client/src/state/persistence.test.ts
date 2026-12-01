import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LevelDef } from '@dmd/shared';
import { fakeStorage } from './fakeStorage.ts';
import { empty, fixture, rock } from './testMine.ts';

/** What the server answers for each depth, and every depth asked for. */
const server = vi.hoisted(() => ({
  serve: (_depth: number): Promise<LevelDef> => Promise.reject(new Error('unset')),
  asked: [] as number[],
}));
vi.mock('../api/client.ts', () => ({
  api: {
    level: (depth: number) => {
      server.asked.push(depth);
      return server.serve(depth);
    },
  },
}));

const KEY = 'dmd-save-v5';

/** The test Mine as a retuned generator might now make it: other devices, exit, entry and cells. */
function retuned(depth: number): LevelDef {
  const def = fixture(depth);
  return {
    ...def,
    entry: 2,
    blocks: def.blocks.map((b, i) => (i < 4 ? empty() : b.kind === 'empty' ? rock() : b)),
    devices: [{ ...def.devices[0]!, model: 'cpu:other', size: 999 }, { ...def.devices[0]!, id: 1 }],
    exit: { ...def.exit, x: 0, size: 9999 },
  };
}

/** A saved Mine `depth`, played a little: cell 0's rock dug out, the Device and port part-dug. */
function playedMine(depth: number, withDef: boolean) {
  const def = fixture(depth);
  const blocks = def.blocks.map((b, i) => (i === 0 ? empty() : b));
  return {
    depth,
    ...(withDef ? { def } : {}),
    blocks,
    devices: [{ buried: true, remaining: 30 }],
    exit: { buried: true, remaining: 200 },
    buffers: [0],
    automated: [],
    port: { tech: 'copper-wire', level: 1, duplex: false, passed: 0 },
  };
}

function saveWith(levels: ReturnType<typeof playedMine>[]) {
  return JSON.stringify({
    bytes: 0,
    lifetimeBytes: 0,
    dwarves: [{ id: 1, level: 1, depth: 1, pos: 9, target: null, path: [], goal: null }],
    dwarvesBought: 0,
    inventory: {},
    deviceLevels: {},
    levels,
    lastSimulatedAt: Date.now(),
  });
}

/** Load the client afresh over `store`, as a page load does, and restore its save. */
async function pageLoad(store: Map<string, string>) {
  vi.resetModules();
  vi.stubGlobal('localStorage', fakeStorage(store));
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('document', { addEventListener: () => {}, visibilityState: 'visible' });
  const persistence = await import('./persistence.ts');
  const world = await import('./world.ts');
  await persistence.initPersistence();
  return { persistence, world };
}

beforeEach(() => {
  server.asked = [];
  server.serve = async (depth) => retuned(depth);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('restoring played Mines', () => {
  it('makes no level request for Mines saved with their LevelDef', async () => {
    server.serve = (depth) => Promise.reject(new Error(`Mine ${depth} was requested`));
    const store = new Map([[KEY, saveWith([playedMine(1, true), playedMine(2, true)])]]);
    const { world } = await pageLoad(store);
    expect(server.asked).toEqual([]);
    expect(world.levels.value.map((l) => l.def.depth)).toEqual([1, 2]);
  });

  it('keeps its saved devices, exit, entry and cells when the server now serves a different Mine', async () => {
    const saved = playedMine(1, true);
    const { world } = await pageLoad(new Map([[KEY, saveWith([saved])]]));
    const lvl = world.levelAt(1)!;
    expect(lvl.def).toEqual(fixture(1));
    expect(lvl.def).not.toEqual(retuned(1));
    expect(lvl.blocks.value).toEqual(saved.blocks);
    expect(lvl.devices.value).toEqual(saved.devices);
    expect(lvl.exit.value).toEqual(saved.exit);
  });

  it('fetches the first Mine not in the save from the server', async () => {
    const { world } = await pageLoad(new Map([[KEY, saveWith([playedMine(1, true)])]]));
    const actions = await import('./actions.ts');
    expect(await actions.loadLevel(2)).toBe(true);
    expect(server.asked).toEqual([2]);
    expect(world.levelAt(2)!.def).toEqual(retuned(2));
  });

  it('restores an old save without LevelDefs as before, and saves them from then on', async () => {
    const old = playedMine(1, false);
    const store = new Map([[KEY, saveWith([old])]]);
    const { persistence, world } = await pageLoad(store);
    expect(server.asked).toEqual([1]);
    const lvl = world.levelAt(1)!;
    expect(lvl.def).toEqual(retuned(1));
    expect(lvl.blocks.value).toEqual(old.blocks);
    // The retuned Mine has two devices, so the saved dig state of one no longer fits.
    expect(lvl.devices.value).toEqual([
      { buried: true, remaining: 999 },
      { buried: true, remaining: 120 },
    ]);

    persistence.stopSaving(true);
    const written = JSON.parse(store.get(KEY)!) as { levels: { def?: LevelDef }[] };
    expect(written.levels[0]!.def).toEqual(retuned(1));
  });
});
