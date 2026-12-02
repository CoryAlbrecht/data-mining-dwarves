import { hardwareFor, placeOf } from './computers.ts';
import { FORGE_ID } from './devices.ts';
import { LAYOUT, startTech } from './layout.ts';
import { nextPortTech } from './network.ts';
import { tunable } from './tunables.ts';

/**
 * What a bit-rock holds when it breaks. A model chip (a Device or Port technology) comes as a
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
   * Encrypted bit-rocks (the treasure chests): this many in each Mine, picked from the rocks above
   * the placeFrom share of them (rocks in placement order, easiest at the bottom), each from
   * levelFrom to levelTo Levels around the hardest Level on the Mine's Rock curve (the port's).
   * Each holds bytesTimes a bytes rock's bytes and a stack of chipsMin–chipsMax chips, more for a
   * harder rock.
   */
  encrypted: { perMine: 6, placeFrom: 0.5, levelFrom: -1, levelTo: 2, bytesTimes: 1.5, chipsMin: 2, chipsMax: 6 },
  /**
   * How often each chip appears in an encrypted bit-rock's or a Bug's chip: every producing
   * Device's chip this many times, fork() and each Port technology chip once each.
   */
  localChipWeights: { device: 2, fork: 1, portTech: 1 },
  /**
   * Each Mine hides from min to max fork() chips, one each in ordinary bit-rocks picked at random.
   * Encrypted bit-rocks and Bugs can hold more (localChipWeights.fork).
   */
  forkChips: { min: 2, max: 4 },
  /** "Other" chips go at most this many ladder tiers above this Mine's model of the same kind. */
  otherTierWindow: 4,
  /** The next Port technology's chips drop from this depth on. */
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
    /** Chips for this Mine's Port technologies, picked evenly. */
    portTech: 0.06,
    /** Chips for models that aren't in this Mine. */
    other: 0.09,
    duplex: 0.015,
    cron: 0.015,
  },
} as const);

export type LootKind = keyof typeof LOOT.share;

/** Which kind of loot a bit-rock holds, from a uniform 0–1 roll. */
export function lootKind(roll: number): LootKind {
  let edge = 0;
  for (const [kind, share] of Object.entries(LOOT.share) as [LootKind, number][]) {
    edge += share;
    if (roll < edge) return kind;
  }
  return 'cron';
}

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
 * passes its Level and w·h; a Network/USB port its Level and width.
 */
export function multiRockReward(level: number, cells: number, depth: number): number {
  return Math.round(byteLoot(level, depth) * cells * LAYOUT.multiRock);
}

/** One of the whole numbers from..to, picked evenly by `roll`, a uniform 0–1 draw. */
export function evenPick(from: number, to: number, roll: number): number {
  return from + Math.min(to - from, Math.floor(roll * (to - from + 1)));
}

/**
 * Step `step` of `steps` (0 = the first) mapped onto the whole numbers min..max, so the first
 * step gives min and the last gives max.
 */
export function stepAcross(step: number, steps: number, min: number, max: number): number {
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
export function localChipPool(deviceChips: readonly string[], forkChip: string, portTechChips: readonly string[]): string[] {
  const w = LOOT.localChipWeights;
  const repeat = (xs: readonly string[], n: number) => Array.from({ length: n }, () => xs).flat();
  return [...repeat(deviceChips, w.device), ...repeat([forkChip], w.fork), ...repeat(portTechChips, w.portTech)];
}

/**
 * The Port technology chips worth finding in the Mine at `depth`: its Computer's starting
 * technology, and the next one too from LOOT.nextTechFromDepth.
 * Order matters: the generator picks from it with its seeded stream.
 */
export function portTechChipsFor(depth: number): string[] {
  const tech = startTech(placeOf(depth).computer);
  const next = nextPortTech(tech);
  return [tech, ...(next && depth >= LOOT.nextTechFromDepth ? [next.id] : [])];
}

/**
 * The local chip pool of the Mine at `depth`: its producing Devices' chips, fork() and its Port
 * technology chips (portTechChipsFor). The generator picks encrypted bit-rocks' and Bugs' chips
 * from it; a Bug migrated from a save made before Bugs carried a chip gets one picked from it
 * when it is defeated.
 */
export function mineChipPool(depth: number): string[] {
  return localChipPool(hardwareFor(depth).map((d) => d.id), FORGE_ID, portTechChipsFor(depth));
}

/** Level of an encrypted bit-rock in a Mine whose Rock curve tops out at `hardest` (the port's Level). */
export function encryptedLevel(hardest: number, roll: number): number {
  const e = LOOT.encrypted;
  return Math.max(1, evenPick(hardest + e.levelFrom, hardest + e.levelTo, roll));
}

/** Chips in an encrypted bit-rock of `level`, in a Mine whose Rock curve tops out at `hardest`. */
export function encryptedChipCount(level: number, hardest: number): number {
  const e = LOOT.encrypted;
  return stepAcross(level - (hardest + e.levelFrom), e.levelTo - e.levelFrom, e.chipsMin, e.chipsMax);
}

/** Bytes in an encrypted bit-rock of `level` at `depth`: bytesTimes a bytes rock's of that Level. */
export function encryptedBytes(level: number, depth: number): number {
  return Math.round(LOOT.encrypted.bytesTimes * unroundedByteLoot(level, depth));
}

/** The rocks, in placement order (easiest at the bottom), that encrypted bit-rocks are picked from. */
export function encryptedCandidates<T>(rocks: readonly T[]): T[] {
  return rocks.slice(Math.floor(rocks.length * LOOT.encrypted.placeFrom));
}

/** fork() chips hidden in ordinary bit-rocks in one Mine. */
export function forkChipCount(roll: number): number {
  return evenPick(LOOT.forkChips.min, LOOT.forkChips.max, roll);
}
