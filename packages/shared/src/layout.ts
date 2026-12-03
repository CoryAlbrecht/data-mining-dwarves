import { rockSize } from './digging.ts';
import { portTechAt, type PortTechId } from './network.ts';
import { overridesHash, tunable } from './tunables.ts';

/**
 * Version of the Mine generator. Bump it whenever generation changes what a depth produces:
 * players' devices cache Mines forever under a name that includes it.
 */
export const GENERATOR_VERSION = 13;

/** Every generator's Mines cache name starts with this (the first one was just this). */
export const LEVELS_CACHE_PREFIX = 'dmd-levels';

/**
 * Identity of the Mines that generator `version` makes under overrides that hash to `hash`: the
 * version alone with no overrides, else `<version>-<hash>`. Any change to either changes it.
 */
export function mineId(hash: string, version: number = GENERATOR_VERSION): string {
  return `${version}${hash ? `-${hash}` : ''}`;
}

/**
 * Identity of the Mines this build generates or expects. Env overrides (tunables.ts) can change
 * what a depth generates, so their hash is part of it. Client and server each work it out from
 * their own overrides; the levels route refuses a request whose identity differs from its own.
 */
export const MINE_ID = mineId(overridesHash());

/** Query parameter that carries the Mine identity on every Mine request. */
export const MINE_ID_PARAM = 'g';

/**
 * Path of the Mine at `depth` under `/api`. It carries the identity, so neither the browser's HTTP
 * cache nor the service worker can answer with a Mine from another generator or tunable set.
 */
export function minePath(depth: number, id: string = MINE_ID): string {
  return `/levels/${depth}?${MINE_ID_PARAM}=${encodeURIComponent(id)}`;
}

/** Name of the cache for this generator's Mines whose overrides hash to `hash`. */
export function levelsCacheName(hash: string): string {
  return `${LEVELS_CACHE_PREFIX}-v${mineId(hash)}`;
}

/** Service-worker cache holding this build's Mines: named after their identity (`MINE_ID`). */
export const LEVELS_CACHE = `${LEVELS_CACHE_PREFIX}-v${MINE_ID}`;

/** Every Mine is this size. Width stays fixed for thumb-sized cells in portrait. */
export const MINE_WIDTH = 8;
export const MINE_HEIGHT = 12;

export const LAYOUT = tunable('LAYOUT', {
  /** Share of starting holes in the 2nd row from the bottom (the bottom row is always empty)… */
  holesLow: 0.6,
  /** …falling in a straight line to this share in the top row. */
  holesTop: 0.12,
  /** Chance each bit-rock swaps with another, so Levels aren't perfectly stratified… */
  jitterChance: 0.5,
  /** …with a rock at most this many rows away. */
  jitterRows: 1,
  /** Rows at the top / bottom kept free of Devices (fork() sits in the bottom ones). */
  clearTop: 1,
  clearBottom: 2,
  /** Chance fork() sits in the bottom-left corner (otherwise bottom-right). */
  forkLeftChance: 0.5,
  /** Chance the first producing Device goes on the left wall (they alternate from there). */
  firstSideLeftChance: 0.5,
  /**
   * A multi-rock (buried Device or Network/USB port) holds this share of the bytes its Footprint's
   * cells would as separate bit-rocks of its Level.
   */
  multiRock: 0.75,
} as const);

/** Seed of the Mine at `depth`: every random choice in it comes from mulberry32(seed). */
export function mineSeed(depth: number): number {
  return (depth * 2654435761) >>> 0;
}

/**
 * Seed of the port's own random stream. Keeping the port's position apart means retuning holes,
 * rocks or loot never moves it under a saved Mine.
 */
export function portSeed(seed: number): number {
  return seed ^ 0x9e3779b9;
}

/**
 * Seed of the hidden Bugs' own random stream (which rocks, species, chips). Keeping it apart means
 * retuning Bugs never reshuffles rocks or loot, and retuning those moves Bugs only with their rocks.
 */
export function bugSeed(seed: number): number {
  return seed ^ 0x85ebca6b;
}

/**
 * Seed of the encrypted bit-rocks' own random stream (their cells and chips). Keeping it apart
 * means retuning them never reshuffles holes, ordinary rocks or their loot.
 */
export function encryptedSeed(seed: number): number {
  return seed ^ 0xc2b2ae35;
}

/**
 * What a multi-rock of `cells` cells holds, given `perRock`, what one of its cells would hold as a
 * separate bit-rock: `multiRock` of their sum, rounded. Its Size and its uncover reward both scale so.
 */
export function multiRockShare(perRock: number, cells: number): number {
  return Math.round(perRock * cells * LAYOUT.multiRock);
}

/** Size of a buried Device of Footprint w×h at rock Level `level`. Bigger masses take more diggers. */
export function buriedDeviceSize(level: number, w: number, h: number): number {
  return multiRockShare(rockSize(level), w * h);
}

/** Size of a Network/USB port `width` cells wide at rock Level `level`. */
export function portSize(level: number, width: number): number {
  return multiRockShare(rockSize(level), width);
}

/** Width of the Network/USB port's stretch of top Wall: 2 on computer 1, 3 on 2, then 4. */
export function portWidth(computer: number): number {
  return Math.min(4, 2 + computer);
}

/** Technology a new Mine's port starts at: one further along per Computer. */
export function startTech(computer: number): PortTechId {
  return portTechAt(computer);
}

/** Device footprint grows by Computer: 2×2, then 2×3, then 3×3. */
export function deviceFootprint(computer: number): { w: number; h: number } {
  if (computer === 0) return { w: 2, h: 2 };
  if (computer === 1) return { w: 2, h: 3 };
  return { w: 3, h: 3 };
}

export const FORK_FOOTPRINT = { w: 2, h: 2 } as const;

/** Share of starting holes for a row, counted from the bottom (0 = bottom row). */
export function holeChance(rowFromBottom: number): number {
  if (rowFromBottom === 0) return 1;
  const t = (rowFromBottom - 1) / (MINE_HEIGHT - 2);
  return LAYOUT.holesLow + (LAYOUT.holesTop - LAYOUT.holesLow) * t;
}

/** Binomial weights for Levels median−3 … median+3: a discrete bell curve, σ ≈ 1.22. */
const BELL = [1, 6, 15, 20, 15, 6, 1];
/** Levels either side of a curve's median that its bell reaches: median − 3 … median + 3. */
export const BELL_HALF = (BELL.length - 1) / 2;
const BELL_TOTAL = BELL.reduce((a, w) => a + w, 0);

/**
 * How many of `n` bit-rocks get each Level, following a bell curve centred on `median` (the Rock
 * curve). A fractional median blends the curves of the Levels either side of it, so the curve
 * shifts a little every Mine. Levels below 1 fold into Level 1. Rounded with largest remainders so
 * the counts add up to n. Returns [level, count] pairs, easiest first, skipping zero counts.
 */
export function rockLevelCounts(n: number, median: number): [level: number, count: number][] {
  const low = Math.floor(median);
  const share = median - low;
  const weights = new Map<number, number>();
  for (const [centre, part] of [[low, 1 - share], [low + 1, share]] as const) {
    BELL.forEach((w, k) => {
      const level = Math.max(1, centre - BELL_HALF + k);
      weights.set(level, (weights.get(level) ?? 0) + (part * w) / BELL_TOTAL);
    });
  }
  const exact = [...weights].map(([level, w]) => ({ level, x: w * n }));
  const counts = exact.map((e) => ({ level: e.level, count: Math.floor(e.x), rem: e.x - Math.floor(e.x) }));
  let left = n - counts.reduce((a, c) => a + c.count, 0);
  for (const c of [...counts].sort((a, b) => b.rem - a.rem)) {
    if (left-- <= 0) break;
    c.count++;
  }
  return counts
    .filter((c) => c.count > 0)
    .sort((a, b) => a.level - b.level)
    .map((c) => [c.level, c.count]);
}

/** The Levels `rockLevelCounts(n, median)` hands out, one per rock, easiest first. */
export function rockLevels(n: number, median: number): number[] {
  return rockLevelCounts(n, median).flatMap(([level, count]) => Array<number>(count).fill(level));
}
