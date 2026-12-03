import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUG_SPAWN,
  byteLoot,
  CRON_CHIP,
  deviceFootprint,
  DUPLEX_CHIP,
  encryptedBytes,
  encryptedChipCount,
  encryptedMedian,
  FORGE_ID,
  FORK_FOOTPRINT,
  GENERATOR_VERSION,
  getBug,
  HARDWARE_PACE,
  getDeviceModel,
  LAYOUT,
  ladder,
  LOOT,
  MAX_BUG_LEVEL,
  MINE_HEIGHT,
  MINE_WIDTH,
  mineChipPool,
  PART_PACE,
  portTechChipsFor,
  portWidth,
  rockLevelCounts,
  rockMedian,
  rockSize,
  type Block,
  type LevelDef,
  type LootKind,
  type ProducingKind,
  type RockBlock,
} from '@dmd/shared';
import { generateLevel, placeEncrypted } from './levels.ts';
import { countChips, producingModels, rocksOf } from './mineCounts.ts';

/**
 * Players cache Mines forever under a name that includes GENERATOR_VERSION. This fingerprint of
 * depths 1–200 catches any change to what a depth generates. If it fails on purpose: bump
 * GENERATOR_VERSION in packages/shared/src/layout.ts and record the new hash for the new version.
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
};

/**
 * The depth sample every limit and feel target is checked on (CODING_STANDARDS.md: a Mine's seed
 * comes from its depth, so the sample is depths). Generated once; no test may change a Mine.
 */
const DEPTHS = Array.from({ length: 200 }, (_, k) => k + 1);
const MINES: readonly LevelDef[] = DEPTHS.map(generateLevel);

const mean = (xs: readonly number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;

/** The Mine's ordinary bit-rocks (not encrypted), with their cells. */
const ordinaryOf = (mine: LevelDef) => rocksOf(mine).filter(({ rock }) => !rock.encrypted);
/** The Mine's encrypted bit-rocks, with their cells. */
const encryptedOf = (mine: LevelDef) => rocksOf(mine).filter(({ rock }) => rock.encrypted);

/** Each Level of `[level, count]` pairs repeated count times, easiest first. */
const spread = (counts: [number, number][]) => counts.flatMap(([l, c]) => Array<number>(c).fill(l));

/** Levels the Mine's Rock curve hands out to its ordinary bit-rocks, hardest first. */
function curveLevels(mine: LevelDef): number[] {
  const counts = rockLevelCounts(ordinaryOf(mine).length, rockMedian(mine.depth));
  return counts.map(([level]) => level).sort((a, b) => b - a);
}

/** The Mine's producing Devices' model of `kind`, if it has one. */
function modelOf(mine: LevelDef, kind: ProducingKind) {
  return [...producingModels(mine)].map(getDeviceModel).find((m) => m.kind === kind);
}

/** The sample's Mines grouped by Computer, each in order. */
const BY_COMPUTER: readonly LevelDef[][] = (() => {
  const groups: LevelDef[][] = [];
  for (const mine of MINES) (groups[mine.computer] ??= []).push(mine);
  return groups;
})();

describe('generateLevel', () => {
  it('is deterministic per depth', () => {
    expect(JSON.stringify(generateLevel(7))).toBe(JSON.stringify(generateLevel(7)));
  });

  it('spreads depth 1 over rock Levels 1–6, with the port and buried Devices at the top', () => {
    const mine = MINES[0]!;
    const counts = new Map<number, number>();
    for (const b of mine.blocks) if (b.kind === 'rock' && !b.encrypted) counts.set(b.level, (counts.get(b.level) ?? 0) + 1);
    // The Rock curve over the 41 ordinary rocks left after holes, Devices and the 8 encrypted bit-rocks.
    expect(Object.fromEntries([...counts].sort(([a], [b]) => a - b))).toEqual({ 1: 4, 2: 10, 3: 13, 4: 9, 5: 4, 6: 1 });
    expect(mine.exit.level).toBe(6);
    const buried = mine.devices.filter((d) => d.buried);
    expect(buried.length).toBeGreaterThan(0);
    for (const d of buried) expect(d.level).toBe(5);
  });

  it('puts the Entry in any column fork() leaves free, never under fork()', () => {
    const seen = { left: new Set<number>(), right: new Set<number>() };
    for (const mine of MINES) {
      const fork = mine.devices.find((d) => d.model === FORGE_ID)!;
      expect(mine.entry < fork.x || mine.entry >= fork.x + fork.w).toBe(true);
      seen[fork.x === 0 ? 'left' : 'right'].add(mine.entry);
    }
    expect([...seen.left].sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7]);
    expect([...seen.right].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it(`generates exactly what generator version ${GENERATOR_VERSION} generated`, () => {
    const hash = createHash('sha256');
    for (const depth of DEPTHS) hash.update(JSON.stringify(generateLevel(depth)));
    expect(hash.digest('hex')).toBe(FINGERPRINTS[GENERATOR_VERSION]);
  });
});

describe('generateLevel under a multiRock override', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  /** The shared package and the generator loaded afresh, as a server start does, with `env` set. */
  async function serverStart(env: Record<string, string>) {
    vi.resetModules();
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const shared = await import('@dmd/shared');
    const { generateLevel } = await import('./levels.ts');
    return { shared, generateLevel };
  }

  it('gives buried Devices and the port a full rock Size per cell at multiRock 1, under a new Mine identity', async () => {
    const plain = await serverStart({});
    const tuned = await serverStart({ DMD_LAYOUT__MULTI_ROCK: '1' });
    expect(tuned.shared.LAYOUT.multiRock).toBe(1);
    expect(tuned.shared.MINE_ID).not.toBe(plain.shared.MINE_ID);
    for (const depth of [1, 12, 40]) {
      const mine = tuned.generateLevel(depth);
      const [hardest, second = hardest] = curveLevels(mine);
      const buried = mine.devices.filter((d) => d.buried);
      expect(buried.length).toBeGreaterThan(0);
      for (const d of buried) expect(d.size).toBe(Math.round(rockSize(second!) * (d.w * d.h)));
      expect(mine.exit.size).toBe(Math.round(rockSize(hardest!) * mine.exit.width));
    }
  });
});

describe('placeEncrypted', () => {
  const W = MINE_WIDTH;
  const hole: Block = { kind: 'empty' };
  const device: Block = { kind: 'device', device: 1, role: 'label', label: 0 };
  /** A grid of free cells (null), with each row in `rows` set to `fill` all the way across. */
  function grid(rows: Record<number, Block>): (Block | null)[] {
    return Array.from({ length: W * MINE_HEIGHT }, (_, i) => rows[Math.floor(i / W)] ?? null);
  }
  const rowsOf = (cells: number[]) => cells.map((c) => Math.floor(c / W));
  const steady = () => 0.5;

  it('puts rock k in row k from the top, in a free cell', () => {
    const blocks = grid({});
    const cells = placeEncrypted(blocks, 8, steady);
    expect(rowsOf(cells)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    for (const c of cells) expect(blocks[c]).toBeNull();
  });

  it('skips down to the next row with a free cell, which then holds two', () => {
    // Row 1 is all holes and Devices: rock 1 goes to row 2, and rock 2 sits beside it.
    const blocks = grid({ 1: hole });
    blocks[W] = device;
    const cells = placeEncrypted(blocks, 4, steady);
    expect(rowsOf(cells)).toEqual([0, 2, 2, 3]);
    expect(new Set(cells).size).toBe(4);
    for (const c of cells) expect(blocks[c]).toBeNull();
  });

  it('takes a hole in its own row when no row from there down has a free cell', () => {
    const blocks = grid({ 5: hole, 6: hole, 7: hole, 8: hole, 9: hole, 10: hole, 11: hole });
    blocks[5 * W] = device;
    const cells = placeEncrypted(blocks, 7, steady);
    expect(rowsOf(cells)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    for (const c of cells.slice(5)) expect(blocks[c]).toBe(hole);
    expect(cells[5]).not.toBe(5 * W);
  });
});

describe('generateLevel under encrypted bit-rock overrides', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  /** A Mine generated afresh, as a server start does, with `env` set. */
  async function mineWith(env: Record<string, string>, depth: number): Promise<LevelDef> {
    vi.unstubAllEnvs();
    vi.resetModules();
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const { generateLevel } = await import('./levels.ts');
    return generateLevel(depth);
  }
  const holes = (mine: LevelDef) => mine.blocks.flatMap((b, cell) => (b.kind === 'empty' ? [cell] : []));
  const encryptedLevels = (mine: LevelDef) => encryptedOf(mine).map(({ rock }) => rock.level).sort((a, b) => a - b);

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

  it("follows the Rock curve's first median: FIRST_MEDIAN 4.5 makes the encrypted first median 5.5", async () => {
    const mine = await mineWith({ DMD_ROCK_CURVE__FIRST_MEDIAN: '4.5' }, 1);
    expect(encryptedLevels(mine)).toEqual(spread(rockLevelCounts(LOOT.encrypted.perMine, 5.5)));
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

  it('The Network port (or the USB port on a Computer\'s last Mine) is 2 cells wide on computer 1, 3 on computer 2 and 4 after that', () => {
    MINES.forEach((mine, i) => {
      expect(mine.exit.width).toBe(portWidth(mine.computer));
      expect(mine.exit.x).toBeGreaterThanOrEqual(0);
      expect(mine.exit.x + mine.exit.width).toBeLessThanOrEqual(mine.width);
      const next = MINES[i + 1];
      if (next) expect(mine.exit.kind).toBe(next.computer === mine.computer ? 'port' : 'usb');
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
    expect(BY_COMPUTER.length).toBeGreaterThanOrEqual(3);
    for (const mine of MINES) {
      const [hardest, second = hardest] = curveLevels(mine);
      const { w, h } = deviceFootprint(mine.computer);
      for (const d of mine.devices.filter((d) => d.buried)) {
        expect(d.size).toBe(Math.round(rockSize(second!) * (w * h) * LAYOUT.multiRock));
      }
      expect(mine.exit.size).toBe(Math.round(rockSize(hardest!) * portWidth(mine.computer) * LAYOUT.multiRock));
    }
  });

  it('Devices are mounted flush against the left and right sides, and stay out of the top row and the bottom 2 rows; footprint grows by Computer: 2×2, then 2×3, then 3×3', () => {
    for (const mine of MINES) {
      const { w, h } = deviceFootprint(mine.computer);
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
      const ordinary = ordinaryOf(mine).map(({ rock }) => rock.level).sort((a, b) => a - b);
      expect(ordinary).toEqual(spread(rockLevelCounts(ordinary.length, rockMedian(mine.depth))));
    }
  });

  it('Encrypted bit-rocks (the treasure chests): 8 in every Mine, with Levels from the Encrypted curve', () => {
    for (const mine of MINES) {
      const levels = encryptedOf(mine).map(({ rock }) => rock.level).sort((a, b) => a - b);
      expect(levels).toEqual(spread(rockLevelCounts(LOOT.encrypted.perMine, encryptedMedian(mine.depth))));
      for (const { rock } of encryptedOf(mine)) expect(rock.size).toBe(rockSize(rock.level));
    }
  });

  it('Encrypted bit-rocks: one per row down from the top, the hardest in the top row', () => {
    for (const mine of MINES) {
      const rowOf = (cell: number) => Math.floor(cell / mine.width);
      // Hardest first, as placed: by row, then by Level within a row (two can share a row).
      const placed = encryptedOf(mine)
        .map(({ rock, cell }) => ({ level: rock.level, row: rowOf(cell) }))
        .sort((a, b) => a.row - b.row || b.level - a.level);
      placed.forEach((e, k) => {
        // Never above its own row, and a higher one is never easier than a lower one.
        expect(e.row).toBeGreaterThanOrEqual(k);
        if (k > 0) expect(placed[k - 1]!.level).toBeGreaterThanOrEqual(e.level);
        // Below its own row only when every row it skipped had no ordinary rock left to take.
        for (let row = k; row < e.row; row++) {
          expect(ordinaryOf(mine).some(({ cell }) => rowOf(cell) === row)).toBe(false);
        }
      });
    }
  });

  it('Encrypted bit-rocks: each holds 2 to 6 chips (more for a harder one)', () => {
    const e = LOOT.encrypted;
    for (const mine of MINES) {
      const median = encryptedMedian(mine.depth);
      const encrypted = encryptedOf(mine).map(({ rock }) => rock);
      for (const rock of encrypted) {
        expect(rock.loot.kind).toBe('chip');
        if (rock.loot.kind !== 'chip') continue;
        expect(rock.loot.count).toBe(encryptedChipCount(rock.level, median));
        expect(rock.loot.count).toBeGreaterThanOrEqual(e.chipsMin);
        expect(rock.loot.count).toBeLessThanOrEqual(e.chipsMax);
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

  it("Bugs: 6 in every Mine, each hiding in an ordinary bit-rock, never in the bottom 3 rows; a Bug's Level is its rock's Level, capped at 9", () => {
    for (const mine of MINES) {
      expect(mine.blocks.some((b) => b.kind === 'bug')).toBe(false);
      const hidden = rocksOf(mine).filter(({ rock }) => rock.bug);
      expect(hidden).toHaveLength(BUG_SPAWN.perMine);
      for (const { rock, cell } of hidden) {
        expect(rock.encrypted).toBeFalsy();
        expect(Math.floor(cell / mine.width)).toBeLessThan(mine.height - BUG_SPAWN.clearBottom);
        // Spec #159: Bugs hide only in the top 9 rows.
        expect(Math.floor(cell / mine.width)).toBeLessThan(9);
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
    const hidden = (depth: number) => generateLevel(depth).blocks.flatMap((b, cell) => (b.kind === 'rock' && b.bug ? [[cell, b.bug]] : []));
    for (const depth of [1, 37, 150]) expect(hidden(depth)).toEqual(hidden(depth));
  });

  it('CPU: fixed for a whole computer. Each new computer jumps it 2 or 3 models', () => {
    const top = ladder('cpu').length - 1;
    let previous: number | undefined;
    for (const mines of BY_COMPUTER) {
      const tiers = new Set(mines.map((m) => modelOf(m, 'cpu')!.tier));
      expect(tiers.size).toBe(1);
      const [tier] = tiers;
      if (previous !== undefined) {
        expect(tier).toBeGreaterThanOrEqual(Math.min(top, previous + HARDWARE_PACE.cpuJump.min));
        expect(tier).toBeLessThanOrEqual(Math.min(top, previous + HARDWARE_PACE.cpuJump.max));
      }
      previous = tier;
    }
  });

  /**
   * Within a Computer, a part's model rises `perLevel` models a Mine: over k Mines it moves within
   * one model of k · perLevel, until it reaches the top of its ladder.
   */
  function expectPartPace(kind: 'dram' | 'vram') {
    const top = ladder(kind).length - 1;
    const { perLevel } = PART_PACE[kind];
    for (const mines of BY_COMPUTER) {
      const tiers = mines.map((m) => modelOf(m, kind)?.tier);
      for (let i = 0; i < tiers.length; i++) {
        for (const k of [1, 2]) {
          const a = tiers[i], b = tiers[i + k];
          if (a === undefined || b === undefined) continue;
          if (b === top) expect(b).toBeGreaterThanOrEqual(a);
          else expect(Math.abs(b - a - k * perLevel)).toBeLessThan(1);
        }
      }
    }
  }

  it('DRAM: one model bigger every Mine', () => {
    expectPartPace('dram');
  });

  it('VRAM: first appears in the 3rd Mine, then grows at half a model per Mine', () => {
    const first = HARDWARE_PACE.vramFirstIndex;
    for (const mine of MINES.slice(0, first)) expect(modelOf(mine, 'vram')).toBeUndefined();
    for (const mine of MINES.slice(first)) expect(modelOf(mine, 'vram')).toBeDefined();
    expectPartPace('vram');
  });
});

/**
 * DESIGN.md's feel targets: a guard on the sample's average or rate, with a loose band. Each
 * comment gives the value measured over depths 1–200. Retuning a default on purpose moves the band.
 */
describe('Mine feel targets (DESIGN.md)', () => {
  it('fork() chips: a Mine holds about 9 of them on average', () => {
    const avg = mean(MINES.map((m) => countChips(m, (chip) => chip === FORGE_ID).all));
    // Measured 8.69, counting ordinary and encrypted bit-rocks and Bugs.
    expect(avg).toBeGreaterThan(6);
    expect(avg).toBeLessThan(11);
  });

  it('With the encrypted bit-rocks and Bugs below, the first two Computers hold about 13 chips per producing Device per Mine', () => {
    const perDevice = MINES.filter((m) => m.computer < 2).map((m) => {
      const producing = producingModels(m);
      return countChips(m, (chip) => producing.has(chip)).all / producing.size;
    });
    // Measured 12.87 over depths 1–12.
    expect(mean(perDevice)).toBeGreaterThan(10);
    expect(mean(perDevice)).toBeLessThan(16);
  });

  it('Loot odds for ordinary bit-rocks follow LOOT.share', () => {
    const seen = Object.fromEntries(Object.keys(LOOT.share).map((k) => [k, 0])) as Record<LootKind, number>;
    let total = 0;
    for (const mine of MINES) {
      const producing = producingModels(mine);
      const portTech = new Set(portTechChipsFor(mine.depth));
      for (const { rock } of rocksOf(mine)) {
        if (rock.encrypted) continue;
        const loot = rock.loot;
        // fork() chips are a set number per Mine, placed apart from the loot roll.
        if (loot.kind === 'chip' && loot.chip === FORGE_ID) continue;
        total++;
        if (loot.kind === 'bytes') seen.bytes++;
        else if (producing.has(loot.chip)) seen.device++;
        else if (portTech.has(loot.chip)) seen.portTech++;
        else if (loot.chip === DUPLEX_CHIP) seen.duplex++;
        else if (loot.chip === CRON_CHIP) seen.cron++;
        else seen.other++;
      }
    }
    // Measured over 4046 rocks: bytes 0.561, device 0.254, portTech 0.061, other 0.094, duplex 0.016,
    // cron 0.014.
    for (const [kind, share] of Object.entries(LOOT.share) as [LootKind, number][]) {
      const rate = seen[kind] / total;
      expect(Math.abs(rate - share), kind).toBeLessThan(share * 0.25 + 0.01);
    }
  });

  it('Storage: a bit slower, about 3 models every 4 Mines', () => {
    const top = ladder('storage').length - 1;
    const steps: number[] = [];
    for (const mines of BY_COMPUTER) {
      const tiers = mines.map((m) => modelOf(m, 'storage')!.tier);
      for (let i = 1; i < tiers.length; i++) if (tiers[i]! < top) steps.push(tiers[i]! - tiers[i - 1]!);
    }
    // Measured 2.78 models every 4 Mines, over the 23 steps below the top of the ladder.
    expect(mean(steps) * 4).toBeGreaterThan(2.25);
    expect(mean(steps) * 4).toBeLessThan(3.75);
  });
});
