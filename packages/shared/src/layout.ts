import { rockSize } from './digging.ts';
import { currentConfig, type GameConfig } from './gameConfig.ts';
import { currentEnv, overridesHash, shortHash, tunable, type Env } from './tunables.ts';
import type { Block, DeviceDef, DeviceRole } from './types.ts';

/**
 * Version of the Mine generator. Bump it whenever generation changes what a depth produces:
 * players' devices cache Mines forever under a name that includes it. After bumping, run
 * `npx vitest run packages/shared/src/mineGenerator.test.ts -t "generates exactly"` and copy the
 * `Received` hash into `FINGERPRINTS` in `packages/shared/src/mineGenerator.test.ts`.
 */
export const GENERATOR_VERSION = 29;

/** Every generator's Mines cache name starts with this (the first one was just this). */
export const LEVELS_CACHE_PREFIX = 'dmd-levels';

/**
 * Identity of the Mines that generator `version` makes under tunables and config files that hash
 * to `hash` (identityHash): the version alone with no hash, else `<version>-<hash>`. Any change
 * to either changes it.
 */
export function mineId(hash: string, version: number = GENERATOR_VERSION): string {
  return `${version}${hash ? `-${hash}` : ''}`;
}

/** The identity hash of an overrides hash and a config hash. */
const combinedHash = (overrides: string, config: string) => shortHash(`${overrides}\n${config}`);

/**
 * The hash in the Mine identity: of `env`'s tunable overrides (overridesHash) and of the config
 * files in use (`config.hash`, gameConfig.ts). A change to either can change what a depth
 * generates.
 */
export function identityHash(env: Env = currentEnv(), config: GameConfig = currentConfig()): string {
  return combinedHash(overridesHash(env), config.hash);
}

/** The overrides hash of the env the tunables loaded with: the one this game plays. */
const LOADED_OVERRIDES = overridesHash();

/**
 * Identity of the Mines this game generates or expects: of the overrides the tunables loaded with
 * and the config files in use. Client and server each work it out for themselves; the levels route
 * refuses a request whose identity differs from its own.
 */
export function mineIdentity(): string {
  return mineId(combinedHash(LOADED_OVERRIDES, currentConfig().hash));
}

/** Query parameter that carries the Mine identity on every Mine request. */
export const MINE_ID_PARAM = 'g';

/**
 * Path of the Mine at `depth` under `/api`. It carries the identity, so neither the browser's HTTP
 * cache nor the service worker can answer with a Mine from another generator, tunable set or
 * config.
 */
export function minePath(depth: number, id: string = mineIdentity()): string {
  return `/levels/${depth}?${MINE_ID_PARAM}=${encodeURIComponent(id)}`;
}

/** Name of the cache for this generator's Mines whose identity hash is `hash`. */
export function levelsCacheName(hash: string): string {
  return `${LEVELS_CACHE_PREFIX}-v${mineId(hash)}`;
}

/** Service-worker cache holding this game's Mines: named after their identity (`mineIdentity`). */
export function levelsCache(): string {
  return `${LEVELS_CACHE_PREFIX}-v${mineIdentity()}`;
}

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
   * A multi-rock (buried Device or Comm/USB port) holds this share of the bytes its Footprint's
   * cells would as separate bit-rocks of its Level.
   */
  multiRock: 0.75,
} as const);

/**
 * Share of starting holes for a row, counted from the bottom (0 = bottom row): every cell of the
 * bottom row, then `holesLow` in the next row falling in a straight line to `holesTop` in the top.
 */
export function holeChance(rowFromBottom: number): number {
  if (rowFromBottom === 0) return 1;
  const t = (rowFromBottom - 1) / (MINE_HEIGHT - 2);
  return LAYOUT.holesLow + (LAYOUT.holesTop - LAYOUT.holesLow) * t;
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

/** Size of a Comm/USB port `width` cells wide at rock Level `level`. */
export function portSize(level: number, width: number): number {
  return multiRockShare(rockSize(level), width);
}

/** Width of the Comm/USB port's stretch of top Wall: 2 on LAN 1, 3 on 2, then 4. */
export function portWidth(lan: number): number {
  return Math.min(4, 2 + lan);
}

/** Footprint of every generated producing Device: 2×2 on every LAN. */
export const DEVICE_FOOTPRINT = { w: 2, h: 2 } as const;

/** Maximum producing Devices placed in one Mine (two per side wall). */
export const MAX_PRODUCING_DEVICES = 4;

export const FORK_FOOTPRINT = { w: 2, h: 2 } as const;

/** Seed of the Mine at `depth`: every random choice in it comes from mulberry32(seed). */
export function mineSeed(depth: number): number {
  return (depth * 2654435761) >>> 0;
}

/** Seed of the Mine's theme stream: its name and palette. */
export function themeSeed(seed: number): number {
  return seed ^ 0x27d4eb2f;
}

/**
 * Lay a Device's footprint into the grid. The collect and upgrade spots go in the column facing
 * the middle of the Mine (collect lowest, upgrade highest); the rest are label cells.
 */
export function placeDevice(blocks: Block[], d: DeviceDef, width: number = MINE_WIDTH): void {
  const inner = d.x === 0 ? d.x + d.w - 1 : d.x;
  let label = 0;
  for (let y = d.y; y < d.y + d.h; y++) {
    for (let x = d.x; x < d.x + d.w; x++) {
      let role: DeviceRole = 'label';
      if (x === inner && y === d.y + d.h - 1) role = 'collect';
      else if (x === inner && y === d.y) role = 'upgrade';
      blocks[y * width + x] = { kind: 'device', device: d.id, role, label: role === 'label' ? label++ : -1 };
    }
  }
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
