import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  commPortTechAt,
  currentConfig,
  generateMine,
  toAuthoredMine,
  type AuthoredMine,
  type MineDef,
} from '@dmd/shared';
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

/** A saved Mine `depth`, played a little: cell 0 dug out, a Device and port part-dug. */
function playedMine(depth: number) {
  const def = generateMine(depth);
  const mine = toAuthoredMine(def, currentConfig().themes[def.theme.id]);
  const blocks = def.blocks.map((b, i) => (i === 0 ? empty() : b));
  return {
    depth,
    lan: def.lan,
    lanIndex: def.lanIndex,
    themeId: def.theme.id,
    mine,
    blocks,
    devices: def.devices.map((d) => ({ buried: d.buried, remaining: Math.max(0, d.size - 10) })),
    exit: { buried: true, remaining: Math.max(0, def.exit.size - 10) },
    buffers: def.devices.map(() => 0),
    automated: [],
    deviceLevels: def.devices.map((_, i) => (i === 1 ? 3 : 1)),
    port: { tech: commPortTechAt(0), level: 1, duplex: false, passed: 0 },
  };
}

function saveWith(levels: ReturnType<typeof playedMine>[], format: unknown = 4) {
  // 'none' leaves the field out, as saves from before save formats did.
  const formatField = format === 'none' ? {} : { format };
  return JSON.stringify({
    ...formatField,
    bytes: 0,
    lifetimeBytes: 0,
    dwarves: [{ id: 1, level: 1, depth: 1, pos: 88, target: null, path: [], goal: null }],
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
  it('makes no level request for Mines saved in the shared Mine format', async () => {
    server.serve = (depth) => Promise.reject(new Error(`Mine ${depth} was requested`));
    const store = new Map([[KEY, saveWith([playedMine(1), playedMine(2)])]]);
    const { world } = await pageLoad(store);
    expect(server.asked).toEqual([]);
    expect(world.levels.value.map((l) => l.def.depth)).toEqual([1, 2]);
  });

  it('stores played Mines in the shared Mine format and rebuilds them identically when the server changes', async () => {
    const saved = playedMine(1);
    const store = new Map([[KEY, saveWith([saved])]]);
    const { persistence, world } = await pageLoad(store);
    const lvl = world.levelAt(1)!;
    expect(lvl.def).toEqual(generateMine(1));
    expect(lvl.def).not.toEqual(retuned(1));
    expect(lvl.blocks.value).toEqual(saved.blocks);
    expect(lvl.devices.value).toEqual(saved.devices);
    expect(lvl.exit.value).toEqual(saved.exit);
    expect(lvl.deviceLevels.value).toEqual(saved.deviceLevels);

    persistence.stopSaving(true);
    const written = JSON.parse(store.get(KEY)!) as {
      format: number;
      levels: { depth: number; def?: unknown; mine: AuthoredMine }[];
    };
    expect(written.levels[0]!.def).toBeUndefined();
    expect(written.levels[0]!.mine).toEqual(saved.mine);
    expect(typeof written.levels[0]!.mine.grid).toBe('string');
  });

  it("keeps fork()'s Level and the Mine it is in", async () => {
    const { world } = await pageLoad(new Map([[KEY, saveWith([playedMine(1), playedMine(2)])]]));
    expect(world.forkLevel.value).toBe(4);
    expect(world.forkDepth.value).toBe(2);
  });

  it('fetches the first Mine not in the save from the server', async () => {
    const { world } = await pageLoad(new Map([[KEY, saveWith([playedMine(1)])]]));
    const actions = await import('./actions.ts');
    expect(await actions.loadLevel(2)).toBe(true);
    expect(server.asked).toEqual([2]);
    expect(world.levelAt(2)!.def).toEqual(retuned(2));
  });
});

describe('a save in another format', () => {
  it.each([
    ['no format (from before save formats)', 'none'],
    ['an older format (v1)', 1],
    ['an older format (v2)', 2],
    ['an older format (v3)', 3],
    ['a newer format', 5],
  ])(
    'with %s starts a fresh game with a one-line notice, and is overwritten in the current format',
    async (_, format) => {
      const store = new Map([[KEY, saveWith([playedMine(1), playedMine(2)], format)]]);
      const { persistence, world } = await pageLoad(store);
      // Fresh: only the first Mine, fetched from the server, and the starting dwarf.
      expect(server.asked).toEqual([1]);
      expect(world.levels.value.map((l) => l.def.depth)).toEqual([1]);
      expect(world.levelAt(1)!.def).toEqual(retuned(1));
      expect(world.dwarves.value).toHaveLength(1);
      expect(world.message.value).toBe(persistence.FRESH_START_NOTICE);

      persistence.stopSaving(true);
      const written = JSON.parse(store.get(KEY)!) as { format: number; levels: { depth: number; mine: AuthoredMine }[] };
      expect(written.format).toBe(persistence.SAVE_FORMAT);
      expect(written.levels.map((l) => l.depth)).toEqual([1]);
      expect(written.levels[0]!.mine.grid).toBeTypeOf('string');
    },
  );

  it('rejects a format 3 save carrying a pre-#209 MineDef and saves back in format 4', async () => {
    const def = fixture(1);
    const v3Mine = {
      depth: 1,
      def,
      blocks: def.blocks,
      devices: [{ buried: true, remaining: 30 }],
      exit: { buried: true, remaining: 200 },
      buffers: [0],
      automated: [],
      deviceLevels: [1],
      port: { tech: commPortTechAt(0), level: 1, duplex: false, passed: 0 },
    };
    const store = new Map([[KEY, saveWith([v3Mine as unknown as ReturnType<typeof playedMine>], 3)]]);
    const { persistence, world } = await pageLoad(store);
    expect(server.asked).toEqual([1]);
    expect(world.levels.value.map((l) => l.def.depth)).toEqual([1]);
    expect(world.message.value).toBe(persistence.FRESH_START_NOTICE);

    persistence.stopSaving(true);
    const written = JSON.parse(store.get(KEY)!) as { format: number };
    expect(written.format).toBe(4);
  });

  it('says nothing when there was no save at all', async () => {
    const { persistence, world } = await pageLoad(new Map());
    expect(world.message.value).not.toBe(persistence.FRESH_START_NOTICE);
  });
});

describe('a malformed save in the current format', () => {
  type Mutator = (save: Record<string, unknown>) => void;

  const baseSave = (): Record<string, unknown> => JSON.parse(saveWith([playedMine(1)], 4)) as Record<string, unknown>;
  const firstLevel = (s: Record<string, unknown>) => (s.levels as Record<string, unknown>[])[0]!;
  const firstMine = (s: Record<string, unknown>) => firstLevel(s).mine as Record<string, unknown>;

  const cases: [string, Mutator][] = [
    [
      'pre-#209 MineDef shape (def instead of mine/themeId)',
      (s) => {
        const l = firstLevel(s);
        delete l.mine;
        delete l.themeId;
        l.def = fixture(1);
      },
    ],
    ['missing themeId', (s) => delete firstLevel(s).themeId],
    ['empty themeId', (s) => (firstLevel(s).themeId = '')],
    ['negative lan', (s) => (firstLevel(s).lan = -1)],
    ['non-integer lanIndex', (s) => (firstLevel(s).lanIndex = 0.5)],
    ['malformed mine.grid (too few rows)', (s) => (firstMine(s).grid = '###\n#E#')],
    ['malformed mine.grid (uneven row widths)', (s) => (firstMine(s).grid = '###\n..\n#E#')],
    ['malformed mine.grid (missing E)', (s) => (firstMine(s).grid = '###\n...\n###')],
    ['missing mine.cells entry for rock in grid', (s) => (firstMine(s).cells = {})],
    ['malformed AuthoredCell', (s) => {
      const cells = firstMine(s).cells as Record<string, Record<string, unknown>>;
      const firstKey = Object.keys(cells)[0]!;
      cells[firstKey]!.level = 'hard';
    }],
    ['malformed AuthoredDevice', (s) => ((firstMine(s).devices as Record<string, unknown>[])[0]!.w = 0)],
    ['malformed AuthoredPort', (s) => ((firstMine(s).port as Record<string, unknown>).kind = 'wormhole')],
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
    const written = JSON.parse(store.get(KEY)!) as { format: number; levels: { depth: number }[] };
    expect(written.format).toBe(persistence.SAVE_FORMAT);
    expect(written.levels.map((l) => l.depth)).toEqual([1]);
  });
});
