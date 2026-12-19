import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUG_SPAWN,
  byteLoot,
  CRON_CHIP,
  DEVICE_FOOTPRINT,
  DUPLEX_CHIP,
  encryptedBytes,
  encryptedChipCount,
  encryptedMedian,
  FORGE_ID,
  FORK_FOOTPRINT,
  GENERATOR_VERSION,
  getBug,
  getDeviceModel,
  LAYOUT,
  LOOT,
  MAX_BUG_LEVEL,
  MAX_PRODUCING_DEVICES,
  MINE_HEIGHT,
  MINE_WIDTH,
  mineChipPool,
  commPortTechChipsFor,
  commPortTier,
  LADDERS_IN_USE,
  startTech,
  themeOfLan,
  lanLength,
  type LadderInUse,
  portWidth,
  generateMine,
  rockLevelCounts,
  rockMedian,
  rockSize,
  type MineDef,
  type LootKind,
  type ProducingKind,
  type RockBlock,
} from './index.ts';
import { countChips, producingModels, rocksOf } from './mineCounts.ts';

/** How many of `levels` have each Level, as [level, count] pairs easiest first, like `rockLevelCounts`. */
function tally(levels: readonly number[]): [level: number, count: number][] {
  const counts = new Map<number, number>();
  for (const level of levels) counts.set(level, (counts.get(level) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => a - b);
}

/**
 * Players cache Mines forever under a name that includes GENERATOR_VERSION. This fingerprint of
 * depths 1–200 catches any change to what a depth generates. If it fails on purpose: bump
 * GENERATOR_VERSION in packages/shared/src/layout.ts, run
 * `npx vitest run packages/shared/src/mineGenerator.test.ts -t "generates exactly"`, and copy the
 * `Received` hash into `FINGERPRINTS` for the new version (there is no generator script).
 */
const FINGERPRINTS: Record<number, string> = {
  4: '9fb6852c371acb59bb4aacd57b845d78444c8c84d4ddacfb66037239e0441c04',
  5: 'fa3209a10a0ec30a2df2a5b543e066575d1a6b05e8728d3238bac88e44e4f154',
  6: 'b52f3005970cf7d3604631338310369bcdeb4b260273482a7cd09591a829e0e1',
  7: '392b868bf3a54ef80ebb6625d73b1569be06111a306461e9396c22262537b45b',
  8: 'a4981fa9cd5e0e18c0327773550f19d91a1ba8730f3cfa214b4605444c3938dc',
  9: 'da221104ce58f5b94e7c17cb04237e90dd0f417b11339b7d9651bc4b92e18bb2',
  10: '9d6ab6b4ce28ff65ce81ed5ecd7be37dd1c3725afb60d714e914350571663921',
  11: '8888a9a92dc7b326ce7429d2cc25d3fb2f96f1eb75ae604db12ef8f3179ff2d1',
  12: '83697619ff0c163c3fa6edc4b1dca6f99464101cc446562bb4a6e9c02fad4115',
  13: '97c5e14c3dc9b94b8c388bf910c0a49762034d115f8d7024f48d5811615638c0',
  14: 'eb0c6d04ea83d52b4da9c8aa9d00acdf3392e95d34cab404ef912d2d1abd88d0',
  15: '7ab3e8561df7dfcd08aec1805f2c1b102f6da83073c740a3d0858684900f270b',
  16: '212cae4cf022e5db6495d92157429c0680784f838a437a29c986c3050fca1392',
  17: '759d4348da7f1dffeda69f84dfff390f07a05f547ef455722577cac4ef5f9399',
  18: 'df799f0af52be29ad9590018d1446d678c34f840a6a4b2377df5a71a97bacef8',
  19: '45415f6e6ed9bffc26eafb2bb89256ae134c68c01aeea8e5905da09baba7e050',
  20: 'dec1c7c1d6577cef48936be9e70721e492377831c750109698738c6421487fa6',
  21: '6774de6bbf62013605ede2fcba551bf5b4508a9f4078741633ff43be2a7af2e1',
  22: '39d414f297f32dc54025951454560739aefd86d9998e8df80f08d07899465ac5',
  23: 'eecedfc42293f1566c8ff5a33fa48f25ab24a6b5997bb6447e92267a75bf514e',
  24: '9c5994a5ea5e1d37c781b67197a1642d554b384a335db6df2ecc673a94f97c09',
  25: '572005aa795c673c83a9165fcd4b91b930834e17a9b23a1e316bb617a91c4dfd',
  26: '4836284f9cdb9becfa22e6e9d8a7208bab4dca231020f2238066da718e568b3d',
  27: '4668343cdabf2cc76b98863adea8c007d918ea3798bb9d71c15736ca41f893aa',
  28: 'd02bd28a5eb4a86021b66d4031d51096c44567a52c1461b93bbe6df01e5aee82',
  29: '5633721268f94454f90fd88e1879ec944fcce234d6c0b481b2f1d26f414f0fc2',
};

/**
 * The depth sample every limit and feel target is checked on (CODING_STANDARDS.md: a Mine's seed
 * comes from its depth, so the sample is depths). Generated once; no test may change a Mine.
 */
const DEPTHS = Array.from({ length: 200 }, (_, k) => k + 1);
const MINES: readonly MineDef[] = DEPTHS.map(generateMine);

const mean = (xs: readonly number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;

/** The Mine's ordinary bit-rocks (not encrypted), with their cells. */
const ordinaryOf = (mine: MineDef) => rocksOf(mine).filter(({ rock }) => !rock.encrypted);
/** The Mine's encrypted bit-rocks, with their cells. */
const encryptedOf = (mine: MineDef) => rocksOf(mine).filter(({ rock }) => rock.encrypted);

/** Levels the Mine's Rock curve hands out to its ordinary bit-rocks, hardest first. */
function curveLevels(mine: MineDef): number[] {
  const counts = rockLevelCounts(ordinaryOf(mine).length, rockMedian(mine.depth));
  return counts.map(([level]) => level).sort((a, b) => b - a);
}

/** The Mine's producing Devices' model of `kind`, if it has one. */
function modelOf(mine: MineDef, kind: ProducingKind) {
  return [...producingModels(mine)].map(getDeviceModel).find((m) => m.kind === kind);
}

/** The sample's Mines grouped by LAN, each in order. */
const BY_LAN: readonly MineDef[][] = (() => {
  const groups: MineDef[][] = [];
  for (const mine of MINES) (groups[mine.lan] ??= []).push(mine);
  return groups;
})();

describe('generateMine', () => {
  it('is deterministic per depth', () => {
    expect(JSON.stringify(generateMine(7))).toBe(JSON.stringify(generateMine(7)));
  });

  it('spreads depth 1 over rock Levels 1–5, with the port and buried Devices at the top', () => {
    const mine = MINES[0]!;
    const counts = new Map<number, number>();
    for (const b of mine.blocks) if (b.kind === 'rock' && !b.encrypted) counts.set(b.level, (counts.get(b.level) ?? 0) + 1);
    // The Rock curve over the 33 ordinary rocks left after holes, Devices and the 16 encrypted bit-rocks.
    expect(Object.fromEntries([...counts].sort(([a], [b]) => a - b))).toEqual({ 1: 4, 2: 8, 3: 10, 4: 8, 5: 3 });
    expect(mine.exit.level).toBe(5);
    const buried = mine.devices.filter((d) => d.buried);
    expect(buried.length).toBeGreaterThan(0);
    for (const d of buried) expect(d.level).toBe(4);
  });

  it("reserves fork()'s spot beside the Entry: the Entry is the bottom-Wall column next to fork()", () => {
    const sides = new Set<string>();
    for (const mine of MINES) {
      const fork = mine.devices.find((d) => d.model === FORGE_ID)!;
      expect(fork.y + fork.h).toBe(mine.height);
      expect(mine.entry).toBe(fork.x === 0 ? fork.w : fork.x - 1);
      sides.add(fork.x === 0 ? 'left' : 'right');
    }
    expect([...sides].sort()).toEqual(['left', 'right']);
  });

  it(`generates exactly what generator version ${GENERATOR_VERSION} generated`, () => {
    const hash = createHash('sha256');
    for (const depth of DEPTHS) hash.update(JSON.stringify(generateMine(depth)));
    expect(hash.digest('hex')).toBe(FINGERPRINTS[GENERATOR_VERSION]);
  });
});

/** The shared package loaded afresh, as a server start does, with only `env` set. */
async function serverStart(env: Record<string, string>) {
  vi.unstubAllEnvs();
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const shared = await import('./index.ts');
  return { shared, generateMine: shared.generateMine };
}

describe('generateMine under a multiRock override', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('gives buried Devices and the port a full rock Size per cell at multiRock 1, under a new Mine identity', async () => {
    const plain = await serverStart({});
    const tuned = await serverStart({ DMD_LAYOUT__MULTI_ROCK: '1' });
    expect(tuned.shared.LAYOUT.multiRock).toBe(1);
    expect(tuned.shared.mineIdentity()).not.toBe(plain.shared.mineIdentity());
    for (const depth of [1, 12, 40]) {
      const mine = tuned.generateMine(depth);
      const [hardest, second = hardest] = curveLevels(mine);
      const buried = mine.devices.filter((d) => d.buried);
      expect(buried.length).toBeGreaterThan(0);
      for (const d of buried) expect(d.size).toBe(Math.round(rockSize(second!) * (d.w * d.h)));
      expect(mine.exit.size).toBe(Math.round(rockSize(hardest!) * mine.exit.width));
    }
  });
});

describe('generateMine under encrypted bit-rock overrides', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  /** A Mine generated afresh, as a server start does, with `env` set. */
  const mineWith = async (env: Record<string, string>, depth: number) => (await serverStart(env)).generateMine(depth);
  const holes = (mine: MineDef) => mine.blocks.flatMap((b, cell) => (b.kind === 'empty' ? [cell] : []));
  const encryptedLevels = (mine: MineDef) => encryptedOf(mine).map(({ rock }) => rock.level).sort((a, b) => a - b);

  it('leaves the holes and the port where they were', async () => {
    const tuned = {
      DMD_ROCK_CURVE__ENCRYPTED_MEDIAN_ABOVE: '3',
      DMD_ROCK_CURVE__ENCRYPTED_PER_MINE_ABOVE: '0.5',
      DMD_LOOT__ENCRYPTED__PER_MINE: '5',
    };
    for (const depth of [1, 12, 40]) {
      const plain = await mineWith({}, depth);
      const other = await mineWith(tuned, depth);
      expect(encryptedOf(other)).toHaveLength(5);
      expect(encryptedLevels(other)).not.toEqual(encryptedLevels(plain).slice(0, 5));
      expect(holes(other)).toEqual(holes(plain));
      expect([other.exit.x, other.exit.width]).toEqual([plain.exit.x, plain.exit.width]);
    }
  });

  it('refuses a Mine when perMine exceeds (MINE_HEIGHT - clearBottom) * maxPerRow', async () => {
    const max = (MINE_HEIGHT - LOOT.encrypted.clearBottom) * LOOT.encrypted.maxPerRow;
    await expect(mineWith({ DMD_LOOT__ENCRYPTED__PER_MINE: String(max + 1) }, 1)).rejects.toThrow(/encrypted bit-rock/);
    await expect(
      mineWith({ DMD_LOOT__ENCRYPTED__PER_MINE: '7', DMD_LOOT__ENCRYPTED__MAX_PER_ROW: '2', DMD_LOOT__ENCRYPTED__CLEAR_BOTTOM: '9' }, 1),
    ).rejects.toThrow(/encrypted bit-rock/);
  });

  it('refuses a Mine when no eligible cell remains in the allowed rows', async () => {
    // With 2×2 Devices on both sides, 4 eligible rows have only 4 non-Device cells; under maxPerRow 5 (capacity 50), at most 4·4 + 6·5 = 46 fit.
    await expect(
      mineWith({ DMD_LOOT__ENCRYPTED__MAX_PER_ROW: '5', DMD_LOOT__ENCRYPTED__PER_MINE: '47' }, 40),
    ).rejects.toThrow(/encrypted bit-rock/);
  });

  it('places up to 40 encrypted bit-rocks (4 per row in the top 10 rows), keeping the bottom 2 rows clear and hardest highest', async () => {
    const mine = await mineWith({ DMD_LOOT__ENCRYPTED__PER_MINE: '40' }, 1);
    const enc = encryptedOf(mine);
    expect(enc).toHaveLength(40);
    const byRow = new Map<number, number[]>();
    for (const { rock, cell } of enc) {
      const row = Math.floor(cell / mine.width);
      expect(row).toBeLessThan(MINE_HEIGHT - LOOT.encrypted.clearBottom);
      (byRow.get(row) ?? byRow.set(row, []).get(row)!).push(rock.level);
    }
    for (let y = 0; y < MINE_HEIGHT - LOOT.encrypted.clearBottom; y++) {
      expect(byRow.get(y)).toHaveLength(LOOT.encrypted.maxPerRow);
    }
    const ordered = enc
      .map(({ rock, cell }) => ({ level: rock.level, row: Math.floor(cell / mine.width) }))
      .sort((a, b) => a.row - b.row || b.level - a.level);
    for (let k = 1; k < ordered.length; k++) {
      expect(ordered[k - 1]!.level).toBeGreaterThanOrEqual(ordered[k]!.level);
    }
  });

  it('distributes encrypted bit-rocks top-down across eligible rows and respects maxPerRow and clearBottom overrides', async () => {
    for (const depth of [1, 12, 40]) {
      const mine = await mineWith({ DMD_LOOT__ENCRYPTED__PER_MINE: '12' }, depth);
      const enc = encryptedOf(mine);
      expect(enc).toHaveLength(12);
      for (const { cell } of enc) {
        expect(Math.floor(cell / mine.width)).toBeLessThan(MINE_HEIGHT - LOOT.encrypted.clearBottom);
      }
    }
    const tuned = await mineWith(
      { DMD_LOOT__ENCRYPTED__PER_MINE: '10', DMD_LOOT__ENCRYPTED__MAX_PER_ROW: '2', DMD_LOOT__ENCRYPTED__CLEAR_BOTTOM: '5' },
      1,
    );
    const counts = new Map<number, number>();
    for (const { cell } of encryptedOf(tuned)) {
      const row = Math.floor(cell / tuned.width);
      expect(row).toBeLessThan(MINE_HEIGHT - 5);
      counts.set(row, (counts.get(row) ?? 0) + 1);
    }
    for (const c of counts.values()) expect(c).toBeLessThanOrEqual(2);
  });

  it("follows the Rock curve's first median: FIRST_MEDIAN 4.5 makes the encrypted first median 7", async () => {
    const mine = await mineWith({ DMD_ROCK_CURVE__FIRST_MEDIAN: '4.5' }, 1);
    expect(tally(encryptedLevels(mine))).toEqual(rockLevelCounts(LOOT.encrypted.perMine, 7));
  });

  it('exposes maxPerRow (4) and clearBottom (2) on LOOT.encrypted and honours env overrides', async () => {
    expect(LOOT.encrypted.maxPerRow).toBe(4);
    expect(LOOT.encrypted.clearBottom).toBe(2);
    const tuned = await serverStart({
      DMD_LOOT__ENCRYPTED__MAX_PER_ROW: '2',
      DMD_LOOT__ENCRYPTED__CLEAR_BOTTOM: '3',
    });
    expect(tuned.shared.LOOT.encrypted.maxPerRow).toBe(2);
    expect(tuned.shared.LOOT.encrypted.clearBottom).toBe(3);
  });

  it('exposes chipsAboveLevel (3) on LOOT.encrypted and honours DMD_LOOT__ENCRYPTED__CHIPS_ABOVE_LEVEL', async () => {
    expect(LOOT.encrypted.chipsAboveLevel).toBe(3);
    const tuned = await serverStart({ DMD_LOOT__ENCRYPTED__CHIPS_ABOVE_LEVEL: '5' });
    expect(tuned.shared.LOOT.encrypted.chipsAboveLevel).toBe(5);
    const mine = tuned.shared.generateMine(1);
    for (const { rock } of encryptedOf(mine)) {
      expect(rock.loot.kind).toBe('chip');
      if (rock.loot.kind === 'chip') expect(rock.loot.count).toBe(rock.level + 5);
    }
  });
});


/** DESIGN.md's limits: each holds in every Mine of the sample, bounds read from the tunables. */
describe('Mine limits (DESIGN.md)', () => {
  it("Byte loot comes mainly from the rock's Level: 120 B for a Level 1 bytes rock on the first Mine, ×1.5 for each Level above that, and ×1.1 for every Mine after the first", () => {
    for (const mine of MINES) {
      for (const { rock } of rocksOf(mine)) {
        if (rock.loot.kind !== 'bytes') continue;
        expect(rock.loot.amount).toBe(byteLoot(rock.level, mine.depth));
      }
    }
  });

  it('A Mine is a fixed 8 × 12 grid', () => {
    for (const mine of MINES) {
      expect([mine.width, mine.height]).toEqual([MINE_WIDTH, MINE_HEIGHT]);
      expect(mine.blocks).toHaveLength(MINE_WIDTH * MINE_HEIGHT);
    }
  });

  it('The Entry is a 1-cell stretch of the bottom Wall; dwarves arrive on the cell just inside it', () => {
    for (const mine of MINES) {
      expect(Number.isInteger(mine.entry)).toBe(true);
      expect(mine.entry).toBeGreaterThanOrEqual(0);
      expect(mine.entry).toBeLessThan(mine.width);
      expect(mine.blocks[(mine.height - 1) * mine.width + mine.entry]!.kind).toBe('empty');
    }
  });

  it('The Comm port (or the USB port on a LAN\'s last Mine) is 2 cells wide on LAN 1, 3 on LAN 2 and 4 after that, inset at least 1 cell from each corner in generated Mines', () => {
    MINES.forEach((mine, i) => {
      expect(mine.exit.width).toBe(portWidth(mine.lan));
      expect(mine.exit.x).toBeGreaterThanOrEqual(1);
      expect(mine.exit.x + mine.exit.width).toBeLessThanOrEqual(mine.width - 1);
      const next = MINES[i + 1];
      if (next) expect(mine.exit.kind).toBe(next.lan === mine.lan ? 'port' : 'usb');
    });
  });

  it('Hardness: the port has the hardest Level on the curve, and buried Devices have the second-hardest', () => {
    for (const mine of MINES) {
      const [hardest, second = hardest] = curveLevels(mine);
      expect(mine.exit.level).toBe(hardest);
      const buried = mine.devices.filter((d) => d.buried);
      expect(buried.length).toBeGreaterThan(0);
      for (const d of buried) expect(d.level).toBe(second);
    }
  });

  it("Size: a buried Device's Size is `multiRock` of its Footprint's rock Sizes at its Level, and the port's is `multiRock` of its width's rock Sizes at its Level", () => {
    expect(BY_LAN.length).toBeGreaterThanOrEqual(3);
    for (const mine of MINES) {
      const [hardest, second = hardest] = curveLevels(mine);
      const { w, h } = DEVICE_FOOTPRINT;
      for (const d of mine.devices.filter((d) => d.buried)) {
        expect(d.size).toBe(Math.round(rockSize(second!) * (w * h) * LAYOUT.multiRock));
      }
      expect(mine.exit.size).toBe(Math.round(rockSize(hardest!) * portWidth(mine.lan) * LAYOUT.multiRock));
    }
  });

  it('Devices are mounted flush against the left and right sides, and stay out of the top row and the bottom 2 rows; footprint is 2×2 on every LAN', () => {
    for (const mine of MINES) {
      const { w, h } = DEVICE_FOOTPRINT;
      for (const d of mine.devices.filter((d) => d.model !== FORGE_ID)) {
        expect([d.w, d.h]).toEqual([w, h]);
        expect(d.x === 0 || d.x + d.w === mine.width).toBe(true);
        expect(d.y).toBeGreaterThanOrEqual(LAYOUT.clearTop);
        expect(d.y + d.h).toBeLessThanOrEqual(mine.height - LAYOUT.clearBottom);
      }
    }
  });

  it('fork() is a 2×2 in a bottom corner. It\'s uncovered and usable from the start', () => {
    for (const mine of MINES) {
      const forks = mine.devices.filter((d) => d.model === FORGE_ID);
      expect(forks).toHaveLength(1);
      const fork = forks[0]!;
      expect([fork.w, fork.h]).toEqual([FORK_FOOTPRINT.w, FORK_FOOTPRINT.h]);
      expect(fork.y + fork.h).toBe(mine.height);
      expect(fork.x === 0 || fork.x + fork.w === mine.width).toBe(true);
      expect(fork.buried).toBe(false);
    }
  });

  it('fork() chips: every Mine hides 2 to 4 of them in ordinary bit-rocks', () => {
    for (const mine of MINES) {
      const { ordinary } = countChips(mine, (chip) => chip === FORGE_ID);
      expect(ordinary).toBeGreaterThanOrEqual(LOOT.forkChips.min);
      expect(ordinary).toBeLessThanOrEqual(LOOT.forkChips.max);
    }
  });

  it('In an ordinary bit-rock, fork(), duplex and cron chips come one at a time', () => {
    const single = new Set([FORGE_ID, DUPLEX_CHIP, CRON_CHIP]);
    for (const mine of MINES) {
      for (const { rock } of rocksOf(mine)) {
        if (rock.encrypted || rock.loot.kind !== 'chip' || !single.has(rock.loot.chip)) continue;
        expect(rock.loot.count).toBe(1);
      }
    }
  });

  it('Bit-rock Levels follow the Rock curve: the curve shares Levels out among the ordinary rocks that remain', () => {
    for (const mine of MINES) {
      const ordinary = ordinaryOf(mine).map(({ rock }) => rock.level);
      expect(tally(ordinary)).toEqual(rockLevelCounts(ordinary.length, rockMedian(mine.depth)));
    }
  });

  it('Encrypted bit-rocks (the treasure chests): 8 in every Mine, with Levels from the Encrypted curve', () => {
    for (const mine of MINES) {
      const levels = encryptedOf(mine).map(({ rock }) => rock.level);
      expect(tally(levels)).toEqual(rockLevelCounts(LOOT.encrypted.perMine, encryptedMedian(mine.depth)));
      for (const { rock } of encryptedOf(mine)) expect(rock.size).toBe(rockSize(rock.level));
    }
  });

  it('Encrypted bit-rocks: top-down across the top 10 rows (bottom 2 clear), at most 4 per row, the hardest in the top row', () => {
    const e = LOOT.encrypted;
    for (const mine of MINES) {
      const rowOf = (cell: number) => Math.floor(cell / mine.width);
      const counts = new Map<number, number>();
      for (const { cell } of encryptedOf(mine)) {
        const row = rowOf(cell);
        expect(row).toBeLessThan(mine.height - e.clearBottom);
        counts.set(row, (counts.get(row) ?? 0) + 1);
      }
      for (const c of counts.values()) expect(c).toBeLessThanOrEqual(e.maxPerRow);
      // Hardest first, as placed: by row, then by Level within a row.
      const placed = encryptedOf(mine)
        .map(({ rock, cell }) => ({ level: rock.level, row: rowOf(cell) }))
        .sort((a, b) => a.row - b.row || b.level - a.level);
      for (let k = 1; k < placed.length; k++) {
        expect(placed[k - 1]!.level).toBeGreaterThanOrEqual(placed[k]!.level);
      }
    }
  });

  it('Encrypted bit-rocks: each holds level + chipsAboveLevel (3) chips', () => {
    for (const mine of MINES) {
      const encrypted = encryptedOf(mine).map(({ rock }) => rock);
      for (const rock of encrypted) {
        expect(rock.loot.kind).toBe('chip');
        if (rock.loot.kind !== 'chip') continue;
        expect(rock.loot.count).toBe(rock.level + LOOT.encrypted.chipsAboveLevel);
        expect(rock.loot.count).toBe(encryptedChipCount(rock.level));
      }
      const count = (r: RockBlock) => (r.loot.kind === 'chip' ? r.loot.count : 0);
      for (const a of encrypted) for (const b of encrypted) if (a.level > b.level) expect(count(a)).toBeGreaterThanOrEqual(count(b));
    }
  });

  it("Encrypted bit-rocks hold 1.5 times the bytes of a bytes rock of its own Level as well", () => {
    for (const mine of MINES) {
      for (const { rock } of rocksOf(mine)) {
        if (!rock.encrypted || rock.loot.kind !== 'chip') continue;
        expect(rock.loot.bytes).toBe(encryptedBytes(rock.level, mine.depth));
      }
    }
  });

  it("Bugs: up to 6 in every Mine, each hiding in an ordinary bit-rock, never in the bottom 3 rows; a Bug's Level is its rock's Level, capped at 9", () => {
    for (const mine of MINES) {
      expect(mine.blocks.some((b) => b.kind === 'bug')).toBe(false);
      const hidden = rocksOf(mine).filter(({ rock }) => rock.bug);
      const eligible = rocksOf(mine).filter(
        ({ rock, cell }) => !rock.encrypted && Math.floor(cell / mine.width) < mine.height - BUG_SPAWN.clearBottom,
      ).length;
      expect(hidden).toHaveLength(Math.min(BUG_SPAWN.perMine, eligible));
      for (const { rock, cell } of hidden) {
        expect(rock.encrypted).toBeFalsy();
        expect(Math.floor(cell / mine.width)).toBeLessThan(mine.height - BUG_SPAWN.clearBottom);
        expect(rock.bug!.level).toBe(Math.min(MAX_BUG_LEVEL, rock.level));
        expect(getBug(rock.bug!.species).level).toBe(rock.bug!.level);
      }
    }
  });

  it("Bugs: each holds one chip, picked like an encrypted bit-rock's", () => {
    for (const mine of MINES) {
      const pool = new Set(mineChipPool(mine.depth));
      for (const { rock } of rocksOf(mine)) {
        if (rock.bug) expect(pool).toContain(rock.bug.chip);
        if (rock.encrypted && rock.loot.kind === 'chip') expect(pool).toContain(rock.loot.chip);
      }
    }
  });

  it('Bugs: the same depth always hides the same Bugs in the same rocks', () => {
    const hidden = (depth: number) => generateMine(depth).blocks.flatMap((b, cell) => (b.kind === 'rock' && b.bug ? [[cell, b.bug]] : []));
    for (const depth of [1, 37, 150]) expect(hidden(depth)).toEqual(hidden(depth));
  });

  /** Each sampled Mine's tier of `kind` (undefined where it has none), with its LAN's Theme's use of it. */
  const tiersOf = (mines: readonly MineDef[], kind: LadderInUse) => {
    const use = themeOfLan(mines[0]!.lan).devices[kind];
    const tiers = mines.map((m) => {
      if (kind === 'comm') return commPortTier(startTech(m.depth));
      return modelOf(m, kind)?.tier;
    });
    return { use, tiers };
  };

  it.each(LADDERS_IN_USE)("Devices: every %s is on a tier of its LAN's Theme's range", (kind) => {
    for (const mines of BY_LAN) {
      const { use, tiers } = tiersOf(mines, kind);
      let seen = 0;
      tiers.forEach((tier, index) => {
        if (!use || index < (use.firstMine ?? 0)) return expect(tier, `${kind}, LAN ${mines[0]!.lan + 1}, Mine ${index + 1}`).toBeUndefined();
        if (kind === 'cpu' || kind === 'comm') {
          expect(tier, `${kind}, LAN ${mines[0]!.lan + 1}, Mine ${index + 1}`).toBeDefined();
        }
        if (tier === undefined) return;
        seen++;
        expect(tier).toBeGreaterThanOrEqual(use.tiers[0]);
        expect(tier).toBeLessThanOrEqual(use.tiers[1]);
      });
      if (use && mines.length - (use.firstMine ?? 0) >= 4) expect(seen, `${kind}, LAN ${mines[0]!.lan + 1}`).toBeGreaterThan(0);
    }
  });

  it.each(LADDERS_IN_USE)('Devices: each %s rises across a LAN, moving at most one tier off the straight line', (kind) => {
    for (const mines of BY_LAN) {
      const { use, tiers } = tiersOf(mines, kind);
      if (!use) continue;
      const first = use.firstMine ?? 0;
      // The sample may end partway through its last LAN: the line runs over the whole LAN.
      const steps = lanLength(mines[0]!.lan) - 1 - first;
      const present: number[] = [];
      tiers.slice(first).forEach((tier, k) => {
        if (tier === undefined) return;
        present.push(tier);
        const line = steps > 0 ? use.tiers[0] + ((use.tiers[1] - use.tiers[0]) * k) / steps : use.tiers[0];
        expect(Math.abs(tier - Math.round(line)), `${kind}, LAN ${mines[0]!.lan + 1}, Mine ${first + k + 1}`).toBeLessThanOrEqual(1);
      });
      // Rises overall: a whole LAN's second half sits higher, on average, than its first.
      if (mines.length === lanLength(mines[0]!.lan) && present.length >= 4 && use.tiers[1] > use.tiers[0]) {
        const half = Math.floor(present.length / 2);
        expect(mean(present.slice(-half))).toBeGreaterThan(mean(present.slice(0, half)));
      }
    }
  });

  it("VRAM: first appears in the VT-100 LAN's 3rd Mine (its Theme's firstMine)", () => {
    expect(themeOfLan(0).devices.vram?.firstMine).toBe(2);
    for (const mine of MINES.slice(0, 2)) expect(modelOf(mine, 'vram')).toBeUndefined();
    expect(MINES.slice(2).some((m) => modelOf(m, 'vram') !== undefined)).toBe(true);
  });

  it('Every Mine has at most MAX_PRODUCING_DEVICES (4) producing Devices, always includes CPU, and includes coprocessors', () => {
    let withCopro = 0;
    let coproChips = 0;
    for (const mine of MINES) {
      const producing = producingModels(mine);
      expect(producing.size).toBeLessThanOrEqual(MAX_PRODUCING_DEVICES);
      expect(modelOf(mine, 'cpu')).toBeDefined();
      if (modelOf(mine, 'coprocessor')) withCopro++;
      coproChips += countChips(mine, (chip) => chip.startsWith('coprocessor:')).all;
    }
    expect(withCopro).toBeGreaterThan(0);
    expect(coproChips).toBeGreaterThan(0);
  });
});

/**
 * DESIGN.md's feel targets: a guard on the sample's average or rate, with a loose band. Each
 * comment gives the value measured over depths 1–200. Retuning a default on purpose moves the band.
 */
describe('Mine feel targets (DESIGN.md)', () => {
  it('fork() chips: a Mine holds about 91 of them on average', () => {
    const avg = mean(MINES.map((m) => countChips(m, (chip) => chip === FORGE_ID).all));
    // Measured 90.62, counting ordinary and encrypted bit-rocks and Bugs.
    expect(avg).toBeGreaterThan(80);
    expect(avg).toBeLessThan(100);
  });

  it('With the encrypted bit-rocks and Bugs below, the first two LANs hold about 41 chips per producing Device per Mine', () => {
    const perDevice = MINES.filter((m) => m.lan < 2).map((m) => {
      const producing = producingModels(m);
      return countChips(m, (chip) => producing.has(chip)).all / producing.size;
    });
    // Measured 40.76 over depths 1–12.
    expect(mean(perDevice)).toBeGreaterThan(34);
    expect(mean(perDevice)).toBeLessThan(48);
  });

  it('Loot odds for ordinary bit-rocks follow LOOT.share', () => {
    const seen = Object.fromEntries(Object.keys(LOOT.share).map((k) => [k, 0])) as Record<LootKind, number>;
    let total = 0;
    for (const mine of MINES) {
      const producing = producingModels(mine);
      const commPortChips = new Set(commPortTechChipsFor(mine.depth));
      for (const { rock } of rocksOf(mine)) {
        if (rock.encrypted) continue;
        const loot = rock.loot;
        // fork() chips are a set number per Mine, placed apart from the loot roll.
        if (loot.kind === 'chip' && loot.chip === FORGE_ID) continue;
        total++;
        if (loot.kind === 'bytes') seen.bytes++;
        else if (producing.has(loot.chip)) seen.device++;
        else if (commPortChips.has(loot.chip)) seen.commPortTech++;
        else if (loot.chip === DUPLEX_CHIP) seen.duplex++;
        else if (loot.chip === CRON_CHIP) seen.cron++;
        else seen.other++;
      }
    }
    // Measured over 4046 rocks: bytes 0.561, device 0.254, commPortTech 0.061, other 0.094, duplex 0.016,
    // cron 0.014.
    for (const [kind, share] of Object.entries(LOOT.share) as [LootKind, number][]) {
      const rate = seen[kind] / total;
      expect(Math.abs(rate - share), kind).toBeLessThan(share * 0.25 + 0.01);
    }
  });
});
