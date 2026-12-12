import { hardwareFor, startTech } from './lans.ts';
import { FORGE_ID } from './devices.ts';
import { BELL_HALF, multiRockShare } from './layout.ts';
import { nextCommPortTech } from './commPort.ts';
import { tunable } from './tunables.ts';

/**
 * What a bit-rock holds when it breaks. A model chip (a Device or Comm Port Technology) comes as a
 * small stack that grows with the rock's Level; fork(), duplex and cron chips come singly.
 */
export const LOOT = tunable('LOOT', {
  /** One chip in the stack for every this many rock Levels, rounded up. */
  levelsPerChip: 4,
  /** Chance of one extra chip on top. */
  bonusChance: 0.2,
  /**
   * Bytes in a bytes bit-rock: base · levelGrowth^(Level−1) · depthGrowth^(depth−1). Mostly the
   * rock's Level, with a gentle rise every Mine.
   */
  bytes: { base: 120, levelGrowth: 1.5, depthGrowth: 1.1 },
  /**
   * Encrypted bit-rocks (the treasure chests): `perMine` in each Mine, distributed top-down across
   * the top `MINE_HEIGHT - clearBottom` rows with at most `maxPerRow` per row, with Levels from
   * the Encrypted curve (ROCK_CURVE). Each holds bytesTimes a bytes rock's bytes and a stack of
   * chipsMin–chipsMax chips, more for a harder rock.
   */
  encrypted: { perMine: 8, maxPerRow: 4, clearBottom: 2, bytesTimes: 1.5, chipsMin: 2, chipsMax: 6 },
  /**
   * How often each chip appears in an encrypted bit-rock's or a Bug's chip: every producing
   * Device's chip this many times, fork() and each Comm Port Technology chip once each.
   */
  localChipWeights: { device: 2, fork: 1, commPortTech: 1 },
  /**
   * Each Mine hides from min to max fork() chips, one each in ordinary bit-rocks picked at random.
   * Encrypted bit-rocks and Bugs can hold more (localChipWeights.fork).
   */
  forkChips: { min: 2, max: 4 },
  /** "Other" chips go at most this many ladder tiers above this Mine's model of the same kind. */
  otherTierWindow: 4,
  /** The next Comm Port Technology's chips drop from this depth on. */
  nextTechFromDepth: 2,
  /**
   * Share of ordinary bit-rocks holding each kind of loot (adds up to 1). Chips for this Mine's
   * producing Devices get the biggest chip share, so upgrading them feels reachable in one Mine.
   * fork() chips have no share: each Mine has a set number of them (forkChips).
   */
  share: {
    bytes: 0.58,
    /** Chips for this Mine's producing Devices (CPU, DRAM, storage, VRAM), picked evenly. */
    device: 0.24,
    /** Chips for this Mine's Comm Port Technologies, picked evenly. */
    commPortTech: 0.06,
    /** Chips for models that aren't in this Mine. */
    other: 0.09,
    duplex: 0.015,
    cron: 0.015,
  },
} as const);

/** A kind of loot an ordinary bit-rock can hold: one of LOOT.share's keys. */
export type LootKind = keyof typeof LOOT.share;

/** Bytes in a bytes bit-rock of `level` at `depth`, before rounding. */
function unroundedByteLoot(level: number, depth: number): number {
  const { base, levelGrowth, depthGrowth } = LOOT.bytes;
  return base * levelGrowth ** (level - 1) * depthGrowth ** (depth - 1);
}

/** Bytes in a bytes bit-rock of `level` at `depth`. */
export function byteLoot(level: number, depth: number): number {
  return Math.round(unroundedByteLoot(level, depth));
}

/**
 * Bytes paid for uncovering a multi-rock of `cells` cells at rock Level `level` in the Mine at
 * `depth`: `multiRock` of what its cells would pay as separate bytes bit-rocks. A buried Device
 * passes its Level and w·h; a Comm/USB port its Level and width.
 */
export function multiRockReward(level: number, cells: number, depth: number): number {
  return multiRockShare(byteLoot(level, depth), cells);
}

/**
 * Step `step` of `steps` (0 = the first) mapped onto the whole numbers min..max, so the first
 * step gives min and the last gives max.
 */
function stepAcross(step: number, steps: number, min: number, max: number): number {
  return steps <= 0 ? max : min + Math.round((step * (max - min)) / steps);
}

/** Model chips in a bit-rock of `level`. `roll` is a uniform 0–1 draw for the bonus chip. */
export function chipCount(level: number, roll: number): number {
  return Math.ceil(level / LOOT.levelsPerChip) + (roll < LOOT.bonusChance ? 1 : 0);
}

/**
 * The chips worth finding in a Mine, which encrypted bit-rocks and Bugs draw from, weighted
 * by repetition (LOOT.localChipWeights).
 * Order matters: the generator picks from it with its seeded stream.
 */
function localChipPool(deviceChips: readonly string[], forkChip: string, commPortTechChips: readonly string[]): string[] {
  const w = LOOT.localChipWeights;
  const repeat = (xs: readonly string[], n: number) => Array.from({ length: n }, () => xs).flat();
  return [...repeat(deviceChips, w.device), ...repeat([forkChip], w.fork), ...repeat(commPortTechChips, w.commPortTech)];
}

/**
 * The Comm Port Technology chips worth finding in the Mine at `depth`: the one its port starts at
 * (startTech), and the next one too from LOOT.nextTechFromDepth.
 * Order matters: the generator picks from it with its seeded stream.
 */
export function commPortTechChipsFor(depth: number): string[] {
  const tech = startTech(depth);
  const next = nextCommPortTech(tech);
  return [tech, ...(next && depth >= LOOT.nextTechFromDepth ? [next.id] : [])];
}

/**
 * The local chip pool of the Mine at `depth`: its producing Devices' chips, fork() and its Comm
 * Port Technology chips (commPortTechChipsFor). The generator picks encrypted bit-rocks' and Bugs' chips
 * from it; a Bug migrated from a save made before Bugs carried a chip gets one picked from it
 * when it is defeated.
 */
export function mineChipPool(depth: number): string[] {
  return localChipPool(hardwareFor(depth).map((d) => d.id), FORGE_ID, commPortTechChipsFor(depth));
}

/**
 * Chips in an encrypted bit-rock of `level`, in a Mine whose Encrypted curve has `median`: chipsMin
 * to chipsMax, stepping up across the curve's span round(median) − 3 … round(median) + 3, clamped.
 */
export function encryptedChipCount(level: number, median: number): number {
  const e = LOOT.encrypted;
  const step = Math.min(2 * BELL_HALF, Math.max(0, level - (Math.round(median) - BELL_HALF)));
  return stepAcross(step, 2 * BELL_HALF, e.chipsMin, e.chipsMax);
}

/** Bytes in an encrypted bit-rock of `level` at `depth`: bytesTimes a bytes rock's of that Level. */
export function encryptedBytes(level: number, depth: number): number {
  return Math.round(LOOT.encrypted.bytesTimes * unroundedByteLoot(level, depth));
}
