/**
 * MineGenerator: makes the Mine at a depth. `generateLevel(depth)` is its interface; everything
 * else here (seeds, the per-rock curve picker, hole chance, loot kind, encrypted bit-rock and
 * Device placement) stays inside, so the generator can change without touching `@dmd/shared`.
 * Every random choice comes from the depth's seeded streams, never `Math.random`, the clock or
 * saved state. A change to what any depth generates bumps GENERATOR_VERSION (layout.ts).
 */
import { BUG_SPAWN, bugLevelFor, bugSpecies } from './bugs.ts';
import { encryptedMedian, hardwareFor, placeOf, rockMedian } from './computers.ts';
import { DEVICE_MODELS, FORGE_ID } from './devices.ts';
import { rockSize } from './digging.ts';
import {
  buriedDeviceSize,
  deviceFootprint,
  FORK_FOOTPRINT,
  LAYOUT,
  MINE_HEIGHT,
  MINE_WIDTH,
  portSize,
  portWidth,
  rockLevelCounts,
} from './layout.ts';
import { byteLoot, chipCount, encryptedBytes, encryptedChipCount, LOOT, mineChipPool, portTechChipsFor } from './loot.ts';
import { CRON_CHIP, DUPLEX_CHIP } from './network.ts';
import { mulberry32 } from './rng.ts';
import type { Block, DeviceDef, DeviceRole, LevelDef, LevelGlyphs, LevelTheme, Loot, RockBlock } from './types.ts';

const W = MINE_WIDTH;
const H = MINE_HEIGHT;

const WALL = { h: '═', v: '║', tl: '╔', tr: '╗', bl: '╚', br: '╝' };

/** Green-phosphor CRT. No emoji: everything here is plain BMP text. */
const CRT_GLYPHS: LevelGlyphs = {
  rock: ['▓', '▒', '░'],
  encrypted: ['╬', '┼', '·'],
  item: '¤',
  dwarf: ['☺', '☻', '☺', '☼'],
  wall: WALL,
  gapL: '╡',
  gapR: '╞',
  portBuried: '▒',
  portOpen: ' ',
  collect: '⇩',
  spawn: '+',
  upgrade: '⇧',
};

/** Placeholder skin for later Computers until the CGA theme exists. */
const TILE_GLYPHS: LevelGlyphs = {
  ...CRT_GLYPHS,
  rock: ['█', '▓', '▒'],
  encrypted: ['◘', '◙', '○'],
  item: '♦',
};

const CRT_THEMES: Omit<LevelTheme, 'style' | 'glyphs'>[] = [
  { name: 'C:\\> The Shallow Cache', palette: { rock: '#1f3d22', rockDark: '#0d1a0f', accent: '#5dff7a' } },
  { name: 'Legacy Code Caverns', palette: { rock: '#1d3a20', rockDark: '#0b170d', accent: '#5dff7a' } },
  { name: 'The BASIC Basement', palette: { rock: '#213f24', rockDark: '#0e1b10', accent: '#5dff7a' } },
];

const CLASSIC_THEMES: Omit<LevelTheme, 'style' | 'glyphs'>[] = [
  { name: 'The Data Lake (Frozen)', palette: { rock: '#5a6f80', rockDark: '#36444f', accent: '#7fd8ff' } },
  { name: 'Spaghetti Strata', palette: { rock: '#8a5a4a', rockDark: '#57372d', accent: '#ff9d6b' } },
  { name: 'The Deep Web', palette: { rock: '#4b4566', rockDark: '#2c2840', accent: '#c58bff' } },
];

/** The first computer is a green-phosphor terminal. TODO(cga): CGA 8-color text for computer 2. */
function themeFor(computer: number, index: number): LevelTheme {
  if (computer === 0) return { ...CRT_THEMES[index % CRT_THEMES.length]!, style: 'crt', glyphs: CRT_GLYPHS };
  return { ...CLASSIC_THEMES[index % CLASSIC_THEMES.length]!, style: 'classic', glyphs: TILE_GLYPHS };
}

const idx = (x: number, y: number) => y * W + x;

/** Seed of the Mine at `depth`: every random choice in it comes from mulberry32(seed). */
function mineSeed(depth: number): number {
  return (depth * 2654435761) >>> 0;
}

/**
 * Seed of the port's own random stream. Keeping the port's position apart means retuning holes,
 * rocks or loot never moves it under a saved Mine.
 */
function portSeed(seed: number): number {
  return seed ^ 0x9e3779b9;
}

/**
 * Seed of the hidden Bugs' own random stream (which rocks, species, chips). Keeping it apart means
 * retuning Bugs never reshuffles rocks or loot, and retuning those moves Bugs only with their rocks.
 */
function bugSeed(seed: number): number {
  return seed ^ 0x85ebca6b;
}

/**
 * Seed of the encrypted bit-rocks' own random stream (their cells and chips). Keeping it apart
 * means retuning them never reshuffles holes, ordinary rocks or their loot.
 */
function encryptedSeed(seed: number): number {
  return seed ^ 0xc2b2ae35;
}

/**
 * Share of starting holes for a row, counted from the bottom (0 = bottom row). Exported from this
 * file only for `npm run formulas`'s table; it is not on `@dmd/shared`.
 */
export function holeChance(rowFromBottom: number): number {
  if (rowFromBottom === 0) return 1;
  const t = (rowFromBottom - 1) / (MINE_HEIGHT - 2);
  return LAYOUT.holesLow + (LAYOUT.holesTop - LAYOUT.holesLow) * t;
}

/** The Levels `rockLevelCounts(n, median)` hands out, one per rock, easiest first. */
function rockLevels(n: number, median: number): number[] {
  return rockLevelCounts(n, median).flatMap(([level, count]) => Array<number>(count).fill(level));
}

type LootKind = keyof typeof LOOT.share;

/** Which kind of loot a bit-rock holds, from a uniform 0–1 roll. */
function lootKind(roll: number): LootKind {
  let edge = 0;
  for (const [kind, share] of Object.entries(LOOT.share) as [LootKind, number][]) {
    edge += share;
    if (roll < edge) return kind;
  }
  return 'cron';
}

/** One of the whole numbers from..to, picked evenly by `roll`, a uniform 0–1 draw. */
function evenPick(from: number, to: number, roll: number): number {
  return from + Math.min(to - from, Math.floor(roll * (to - from + 1)));
}

/** fork() chips hidden in ordinary bit-rocks in one Mine. */
function forkChipCount(roll: number): number {
  return evenPick(LOOT.forkChips.min, LOOT.forkChips.max, roll);
}

/**
 * Where the port sits in the top Wall. It has its own random stream, so retuning holes, rocks or
 * loot never moves the port under a saved Mine.
 */
function portX(seed: number, width: number): number {
  return Math.floor(mulberry32(portSeed(seed))() * (W - width + 1));
}

/**
 * Lay a Device's footprint into the grid. The collect and upgrade spots go in the column facing
 * the middle of the Mine (collect lowest, upgrade highest); the rest are label cells.
 */
function placeDevice(blocks: Block[], d: DeviceDef) {
  const inner = d.x === 0 ? d.x + d.w - 1 : d.x;
  let label = 0;
  for (let y = d.y; y < d.y + d.h; y++) {
    for (let x = d.x; x < d.x + d.w; x++) {
      let role: DeviceRole = 'label';
      if (x === inner && y === d.y + d.h - 1) role = 'collect';
      else if (x === inner && y === d.y) role = 'upgrade';
      blocks[idx(x, y)] = { kind: 'device', device: d.id, role, label: role === 'label' ? label++ : -1 };
    }
  }
}

const pickWith = <T>(rand: () => number, xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

/** Shuffle `xs` in place with `rand`. */
function shuffleWith<T>(rand: () => number, xs: T[]): T[] {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [xs[i], xs[j]] = [xs[j]!, xs[i]!];
  }
  return xs;
}

/**
 * Cells for `count` encrypted bit-rocks, hardest first, in a grid where a free cell is `null`
 * (not a hole or part of a Device). Rock k aims at row k from the top and takes a random free
 * cell there; if its row has none it takes one in the next row down that has one, so that row
 * can hold two. As a last resort it takes a random hole in its own row (or, should that row have
 * none left, in the next row down that has one: the bottom row is all holes).
 */
function placeEncrypted(blocks: readonly (Block | null)[], count: number, rand: () => number): number[] {
  const taken = new Set<number>();
  const row = (y: number) => Array.from({ length: W }, (_, x) => idx(x, y)).filter((i) => !taken.has(i));
  const firstRowWith = (from: number, ok: (i: number) => boolean) => {
    for (let y = from; y < H; y++) {
      const cells = row(y).filter(ok);
      if (cells.length) return cells;
    }
    return [];
  };
  const cells: number[] = [];
  for (let k = 0; k < count; k++) {
    let choices = firstRowWith(k, (i) => blocks[i] === null);
    if (!choices.length) choices = firstRowWith(k, (i) => blocks[i]?.kind === 'empty');
    if (!choices.length) {
      throw new Error(`No cell for encrypted bit-rock ${k + 1} of ${count}: a Mine has only ${H} rows (check LOOT.encrypted.perMine)`);
    }
    const cell = pickWith(rand, choices);
    taken.add(cell);
    cells.push(cell);
  }
  return cells;
}

/**
 * Deterministically generate a Mine. The same depth always yields the same Mine, which keeps
 * leaderboard runs comparable and lets the client cache Mines offline.
 */
export function generateLevel(depth: number): LevelDef {
  const seed = mineSeed(depth);
  const rand = mulberry32(seed);
  const pick = <T>(xs: readonly T[]): T => pickWith(rand, xs);
  const shuffle = <T>(xs: T[]): T[] => shuffleWith(rand, xs);

  const place = placeOf(depth);
  const median = rockMedian(depth);
  const hardware = hardwareFor(depth);
  const blocks: (Block | null)[] = Array(W * H).fill(null);
  const devices: DeviceDef[] = [];

  // 1. fork(): a 2×2 in a bottom corner, uncovered from the start.
  const forkLeft = rand() < LAYOUT.forkLeftChance;
  const fork: DeviceDef = {
    id: 0,
    model: FORGE_ID,
    x: forkLeft ? 0 : W - FORK_FOOTPRINT.w,
    y: H - FORK_FOOTPRINT.h,
    w: FORK_FOOTPRINT.w,
    h: FORK_FOOTPRINT.h,
    buried: false,
    level: 0,
    size: 0,
  };
  devices.push(fork);

  // 2. The Entry: any column of the bottom Wall that fork() leaves free, evenly. Draw from the
  //    W − fork.w free columns, then step past fork() when it holds the left corner.
  const entry = Math.floor(rand() * (W - fork.w)) + (forkLeft ? fork.w : 0);

  // 3. Producing Devices against the sides, alternating, spread out vertically
  //    between the top clear row and the bottom clear rows.
  const { w: dw, h: dh } = deviceFootprint(place.computer);
  const top = LAYOUT.clearTop;
  const span = H - LAYOUT.clearTop - LAYOUT.clearBottom;
  const firstSide = rand() < LAYOUT.firstSideLeftChance ? 0 : 1;
  const sides: [typeof hardware, typeof hardware] = [[], []];
  hardware.forEach((m, k) => sides[(firstSide + k) % 2]!.push(m));
  sides.forEach((models, side) => {
    const gap = (span - models.length * dh) / (models.length + 1);
    models.forEach((m, k) => {
      devices.push({
        id: devices.length,
        model: m.id,
        x: side === 0 ? 0 : W - dw,
        y: top + Math.round(gap * (k + 1) + k * dh),
        w: dw,
        h: dh,
        buried: true,
        level: 0, // set from the rock curve below
        size: 0,
      });
    });
  });
  for (const d of devices) placeDevice(blocks as Block[], d);

  // 4. Holes: the whole bottom row, everything touching fork(), then 60% → 12% going up.
  const touchesFork = (x: number, y: number) =>
    x >= fork.x - 1 && x <= fork.x + fork.w && y >= fork.y - 1 && y <= fork.y + fork.h;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      if (blocks[i]) continue;
      if (touchesFork(x, y) || rand() < holeChance(H - 1 - y)) blocks[i] = { kind: 'empty' };
    }
  }

  // Chips worth finding here: this Mine's producing Devices (most often), fork(), and Port
  // technology chips. Encrypted bit-rocks and Bugs draw from them (mineChipPool), a producing
  // Device's chip twice as likely as fork() or a Port technology chip.
  const deviceIds = hardware.map((d) => d.id);
  const portTechChips = portTechChipsFor(depth);
  const localChips = mineChipPool(depth);

  // 5. Encrypted bit-rocks (the treasure chests): Levels from the Encrypted curve, hardest first,
  //    one per row down from the top, no jitter. Cells and chips come from their own stream.
  const encRand = mulberry32(encryptedSeed(seed));
  const encMedian = encryptedMedian(depth);
  const encLevels = rockLevels(LOOT.encrypted.perMine, encMedian).reverse();
  const encCells = placeEncrypted(blocks, encLevels.length, encRand);
  encCells.forEach((cell, k) => {
    const level = encLevels[k]!;
    const size = rockSize(level);
    const chip = pickWith(encRand, localChips);
    const loot: Loot = { kind: 'chip', chip, count: encryptedChipCount(level, encMedian), bytes: encryptedBytes(level, depth) };
    blocks[cell] = { kind: 'rock', level, size, remaining: size, encrypted: true, loot };
  });

  // 6. Ordinary bit-rocks in the cells left: Levels from the Rock curve, easiest at the bottom,
  //    hardest at the top, then each rock has a 50% chance to swap with one up to 1 row away.
  const rockCells: number[] = [];
  for (let y = H - 1; y >= 0; y--) {
    const row = shuffle(Array.from({ length: W }, (_, x) => idx(x, y)).filter((i) => !blocks[i]));
    rockCells.push(...row);
  }
  const levels = rockLevels(rockCells.length, median);
  const levelAt = new Map(rockCells.map((cell, k) => [cell, levels[k]!]));
  for (const cell of rockCells) {
    if (rand() >= LAYOUT.jitterChance) continue;
    const y = Math.floor(cell / W);
    const near = rockCells.filter((c) => c !== cell && Math.abs(Math.floor(c / W) - y) <= LAYOUT.jitterRows);
    if (!near.length) continue;
    const other = pick(near);
    const a = levelAt.get(cell)!;
    levelAt.set(cell, levelAt.get(other)!);
    levelAt.set(other, a);
  }

  const distinct = [...new Set(levels)].sort((a, b) => b - a);
  const hardest = distinct[0] ?? Math.round(median);
  const second = distinct[1] ?? hardest;

  const here = new Set(deviceIds);
  const otherChips = DEVICE_MODELS.filter((m) => {
    const local = hardware.find((d) => d.kind === m.kind);
    return m.kind !== 'forge' && !here.has(m.id) && (!local || m.tier <= local.tier + LOOT.otherTierWindow);
  }).map((m) => m.id);

  const modelChips = (chip: string, level: number): Loot => ({ kind: 'chip', chip, count: chipCount(level, rand()) });
  const rockLoot = (level: number): Loot => {
    const kind = lootKind(rand());
    if (kind === 'device') return modelChips(pick(deviceIds), level);
    if (kind === 'portTech') return modelChips(pick(portTechChips), level);
    if (kind === 'other' && otherChips.length) return modelChips(pick(otherChips), level);
    if (kind === 'duplex') return { kind: 'chip', chip: DUPLEX_CHIP, count: 1 };
    if (kind === 'cron') return { kind: 'chip', chip: CRON_CHIP, count: 1 };
    return { kind: 'bytes', amount: byteLoot(level, depth) };
  };

  // 7. fork() chips: a set number, one each in ordinary bit-rocks picked at random.
  const forkCells = new Set(shuffle([...rockCells]).slice(0, forkChipCount(rand())));
  for (const cell of rockCells) {
    const level = levelAt.get(cell)!;
    const size = rockSize(level);
    const loot: Loot = forkCells.has(cell) ? { kind: 'chip', chip: FORGE_ID, count: 1 } : rockLoot(level);
    blocks[cell] = { kind: 'rock', level, size, remaining: size, loot };
  }

  // 8. Bugs hide in a set number of ordinary bit-rocks, never in the bottom BUG_SPAWN.clearBottom
  //    rows, each at its rock's Level (capped at 9) and one of that Level's two species. Drawn from
  //    their own stream.
  const bugRand = mulberry32(bugSeed(seed));
  const lowest = H - BUG_SPAWN.clearBottom;
  const hideouts = rockCells.filter((cell) => Math.floor(cell / W) < lowest).sort((a, b) => a - b);
  for (const cell of shuffleWith(bugRand, hideouts).slice(0, BUG_SPAWN.perMine)) {
    const rock = blocks[cell] as RockBlock;
    const level = bugLevelFor(rock.level);
    rock.bug = { species: bugSpecies(level, bugRand()), level, chip: pickWith(bugRand, localChips) };
  }

  // 9. Hardness: buried Devices use the second-hardest ordinary Level; the port the hardest. Bigger
  //    masses hold proportionally more bytes, since more dwarves can dig them at once.
  for (const d of devices) {
    if (!d.buried) continue;
    d.level = second;
    d.size = buriedDeviceSize(second, d.w, d.h);
  }
  const pw = portWidth(place.computer);
  const exit = {
    kind: place.last ? ('usb' as const) : ('port' as const),
    x: portX(seed, pw),
    width: pw,
    level: hardest,
    size: portSize(hardest, pw),
  };

  return {
    depth,
    computer: place.computer,
    computerIndex: place.index,
    seed,
    width: W,
    height: H,
    entry,
    blocks: blocks as Block[],
    devices,
    exit,
    theme: themeFor(place.computer, place.index),
  };
}
