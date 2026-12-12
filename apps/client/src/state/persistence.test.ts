import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commPortTechAt, type MineDef } from '@dmd/shared';
import { fakeStorage } from './fakeStorage.ts';
import { empty, fixture, rock } from './testMine.ts';

/** What the server answers for each depth, and every depth asked for. */
const server = vi.hoisted(() => ({
  serve: (_depth: number): Promise<MineDef> => Promise.reject(new Error('unset')),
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
function retuned(depth: number): MineDef {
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
    deviceLevels: [3],
    port: { tech: commPortTechAt(0), level: 1, duplex: false, passed: 0 },
  };
}

function saveWith(levels: ReturnType<typeof playedMine>[], format: unknown = 3) {
  // 'none' leaves the field out, as saves from before save formats did.
  const formatField = format === 'none' ? {} : { format };
  return JSON.stringify({
    ...formatField,
    bytes: 0,
    lifetimeBytes: 0,
    dwarves: [{ id: 1, level: 1, depth: 1, pos: 9, target: null, path: [], goal: null }],
    dwarvesBought: 0,
    inventory: {},
    forkLevel: 4,
    forkDepth: 2,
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
  it('makes no level request for Mines saved with their MineDef', async () => {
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
    expect(lvl.deviceLevels.value).toEqual([3]);
  });

  it("keeps fork()'s Level and the Mine it is in", async () => {
    const { world } = await pageLoad(new Map([[KEY, saveWith([playedMine(1, true), playedMine(2, true)])]]));
    expect(world.forkLevel.value).toBe(4);
    expect(world.forkDepth.value).toBe(2);
  });

  it('fetches the first Mine not in the save from the server', async () => {
    const { world } = await pageLoad(new Map([[KEY, saveWith([playedMine(1, true)])]]));
    const actions = await import('./actions.ts');
    expect(await actions.loadLevel(2)).toBe(true);
    expect(server.asked).toEqual([2]);
    expect(world.levelAt(2)!.def).toEqual(retuned(2));
  });

});

describe('a save in another format', () => {
  it.each([
    ['no format (from before save formats)', 'none'],
    ['format 1 (an older format)', 1],
    ['format 2 (pre-#208 format)', 2],
    ['a newer format', 4],
  ])(
    'with %s starts a fresh game with a one-line notice, and is overwritten in the current format',
    async (_, format) => {
      const store = new Map([[KEY, saveWith([playedMine(1, true), playedMine(2, true)], format)]]);
      const { persistence, world } = await pageLoad(store);
      // Fresh: only the first Mine, fetched from the server, and the starting dwarf.
      expect(server.asked).toEqual([1]);
      expect(world.levels.value.map((l) => l.def.depth)).toEqual([1]);
      expect(world.levelAt(1)!.def).toEqual(retuned(1));
      expect(world.dwarves.value).toHaveLength(1);
      expect(world.message.value).toBe(persistence.FRESH_START_NOTICE);

      persistence.stopSaving(true);
      const written = JSON.parse(store.get(KEY)!) as { format: number; levels: { def: MineDef }[] };
      expect(written.format).toBe(persistence.SAVE_FORMAT);
      expect(written.levels.map((l) => l.def.depth)).toEqual([1]);
    },
  );

  it('rejects a format 2 save carrying a pre-#208 LevelTheme and saves back in format 3', async () => {
    const mine = playedMine(1, true);
    const { id: _id, font: _font, inks: _inks, ...restTheme } = mine.def!.theme;
    const pre208Mine = {
      ...mine,
      def: {
        ...mine.def!,
        theme: { ...restTheme, style: 'crt', palette: { rock: '#14261a', rockDark: '#0b170f', accent: '#5dff7a' } },
      },
    };
    const store = new Map([[KEY, saveWith([pre208Mine as unknown as ReturnType<typeof playedMine>], 2)]]);
    const { persistence, world } = await pageLoad(store);
    expect(server.asked).toEqual([1]);
    expect(world.levels.value.map((l) => l.def.depth)).toEqual([1]);
    expect(world.message.value).toBe(persistence.FRESH_START_NOTICE);

    persistence.stopSaving(true);
    const written = JSON.parse(store.get(KEY)!) as { format: number };
    expect(written.format).toBe(3);
  });

  it('says nothing when there was no save at all', async () => {
    const { persistence, world } = await pageLoad(new Map());
    expect(world.message.value).not.toBe(persistence.FRESH_START_NOTICE);
  });
});

describe('a malformed save in the current format', () => {
  type Mutator = (save: Record<string, unknown>) => void;

  const baseSave = (): Record<string, unknown> => JSON.parse(saveWith([playedMine(1, true)], 3)) as Record<string, unknown>;
  const firstLevel = (s: Record<string, unknown>) => (s.levels as Record<string, unknown>[])[0]!;
  const firstDef = (s: Record<string, unknown>) => firstLevel(s).def as Record<string, unknown>;
  const firstTheme = (s: Record<string, unknown>) => firstDef(s).theme as Record<string, unknown>;

  const cases: [string, Mutator][] = [
    [
      'pre-#208 LevelTheme (style/palette instead of id/font/inks)',
      (s) => {
        const t = firstTheme(s);
        delete t.id;
        delete t.font;
        delete t.inks;
        t.style = 'crt';
        t.palette = { rock: '#14261a', rockDark: '#0b170f', accent: '#5dff7a' };
      },
    ],
    ['missing theme.inks', (s) => delete firstTheme(s).inks],
    ['missing theme.font', (s) => delete firstTheme(s).font],
    ['empty theme.font', (s) => (firstTheme(s).font = [])],
    ['missing theme.id', (s) => delete firstTheme(s).id],
    ['empty theme.id', (s) => (firstTheme(s).id = '')],
    ['non-number bytes', (s) => (s.bytes = '100')],
    ['non-array dwarves', (s) => (s.dwarves = {})],
    ['non-record inventory', (s) => (s.inventory = [])],
    ['missing lastSimulatedAt', (s) => delete s.lastSimulatedAt],
    ['mismatched blocks length', (s) => (firstLevel(s).blocks as unknown[]).pop()],
    ['mismatched devices length', (s) => (firstLevel(s).devices as unknown[]).pop()],
    ['mismatched buffers length', (s) => (firstLevel(s).buffers as unknown[]).pop()],
    ['mismatched deviceLevels length', (s) => (firstLevel(s).deviceLevels as unknown[]).pop()],
    ['malformed Block', (s) => ((firstLevel(s).blocks as unknown[])[0] = { kind: 'rock' })],
    ['malformed Dwarf', (s) => ((s.dwarves as Record<string, unknown>[])[0]!.pos = 'here')],
    ['malformed DigState', (s) => (firstLevel(s).exit = { buried: 'yes', remaining: 10 })],
    ['malformed CommPortState', (s) => (firstLevel(s).port = { tech: 123, level: 1, duplex: false, passed: 0 })],
    ['malformed DeviceDef', (s) => ((firstDef(s).devices as Record<string, unknown>[])[0]!.w = 0)],
    ['malformed ExitDef', (s) => ((firstDef(s).exit as Record<string, unknown>).kind = 'wormhole')],
    ['malformed LevelGlyphs', (s) => delete (firstTheme(s).glyphs as Record<string, unknown>).wall],
  ];

  it.each(cases)('falls back to a fresh Mine 1 with notice on %s', async (_, mutate) => {
    const raw = baseSave();
    mutate(raw);
    const store = new Map([[KEY, JSON.stringify(raw)]]);
    const { persistence, world } = await pageLoad(store);

    expect(server.asked).toEqual([1]);
    expect(world.levels.value.map((l) => l.def.depth)).toEqual([1]);
    expect(world.levelAt(1)!.def).toEqual(retuned(1));
    expect(world.dwarves.value).toHaveLength(1);
    expect(world.message.value).toBe(persistence.FRESH_START_NOTICE);

    persistence.stopSaving(true);
    const written = JSON.parse(store.get(KEY)!) as { format: number; levels: { def: MineDef }[] };
    expect(written.format).toBe(persistence.SAVE_FORMAT);
    expect(written.levels.map((l) => l.def.depth)).toEqual([1]);
  });
});
