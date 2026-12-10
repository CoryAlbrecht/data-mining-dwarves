import { mulberry32 } from './rng.ts';
import { modelAt, PRODUCING_KINDS, type DeviceModel, type ProducingKind } from './devices.ts';
import { tunable } from './tunables.ts';

/**
 * The game is a series of LANs. Each LAN is a run of Mines; the last Mine of a LAN has a USB
 * port instead of a Comm port, and dwarves leave by sneakernet for the next LAN. Depths are
 * numbered globally (LAN 2 starts where LAN 1 ended).
 *
 * TBD: the exact length rule. The design says "variable, but a power of two"; until that's
 * decided this placeholder doubles each time: 4, 8, 16, 32… Mines.
 */
export function lanLength(lan: number): number {
  return 2 ** (lan + 2);
}

export interface Place {
  /** 0-based LAN number. */
  lan: number;
  /** 0-based Mine within the LAN. */
  index: number;
  /** Mines in this LAN. */
  length: number;
  /** Global depth of the LAN's first Mine. */
  firstDepth: number;
  /** True on the LAN's last Mine (it has the USB port). */
  last: boolean;
}

export function placeOf(depth: number): Place {
  let firstDepth = 1;
  for (let lan = 0; ; lan++) {
    const length = lanLength(lan);
    if (depth < firstDepth + length) {
      const index = depth - firstDepth;
      return { lan, index, length, firstDepth, last: index === length - 1 };
    }
    firstDepth += length;
  }
}

/** First global depth of a LAN. */
export function firstDepthOfLan(lan: number): number {
  let d = 1;
  for (let c = 0; c < lan; c++) d += lanLength(c);
  return d;
}

/** How the CPU and VRAM advance (DRAM, storage and VRAM's own pace: PART_PACE). */
export const HARDWARE_PACE = tunable('HARDWARE_PACE', {
  /** Each new LAN jumps the CPU from `min` to `max` tiers, every count equally likely. */
  cpuJump: { min: 2, max: 3 },
  /** 0-based index of the first Mine of LAN 1 with VRAM (2: the 3rd Mine). */
  vramFirstIndex: 2,
} as const);

/**
 * The CPU is fixed for a whole LAN and jumps HARDWARE_PACE.cpuJump tiers per new LAN
 * (4004 → 8080 or Z80 → …). Deterministic per LAN.
 */
export function cpuTier(lan: number): number {
  const { min, max } = HARDWARE_PACE.cpuJump;
  let tier = 0;
  for (let c = 1; c <= lan; c++) tier += min + Math.floor(mulberry32(c * 7919)() * (max - min + 1));
  return tier;
}

/**
 * How fast each non-CPU part advances. Within a LAN the tier rises `perLevel` per Mine.
 * A new LAN restarts the part partway back: it keeps `keep` of the progress the previous
 * LAN made, so it drops lower than where the last LAN ended but never all the way
 * back to the start.
 */
export const PART_PACE = tunable<Record<Exclude<ProducingKind, 'cpu'>, { perLevel: number; keep: number }>>('PART_PACE', {
  dram: { perLevel: 1, keep: 0.75 },
  storage: { perLevel: 0.75, keep: 0.5 },
  vram: { perLevel: 0.5, keep: 0.5 },
});

export function partTier(kind: Exclude<ProducingKind, 'cpu'>, lan: number, index: number): number {
  const { perLevel, keep } = PART_PACE[kind];
  let start = 0;
  for (let c = 0; c < lan; c++) start += Math.floor((lanLength(c) - 1) * perLevel * keep);
  return start + Math.floor(index * perLevel);
}

/**
 * The roll that picks among models sharing a tier (modelAt) for `kind` in the Mine at `depth`:
 * fixed per depth and kind, and drawn apart from the generator's streams, so a ladder with one
 * model per tier generates exactly as before.
 */
function tierRoll(depth: number, kind: ProducingKind): number {
  return mulberry32(depth * 104729 + PRODUCING_KINDS.indexOf(kind))();
}

/**
 * Parts advance at different rates, like real hardware did: the CPU is fixed per LAN
 * (see cpuTier); DRAM, storage and VRAM creep up Mine by Mine (see PART_PACE). VRAM first
 * appears on the first LAN's Mine at HARDWARE_PACE.vramFirstIndex, as its first model.
 */
export function hardwareFor(depth: number): DeviceModel[] {
  const { lan: c, index: i } = placeOf(depth);
  const at = (kind: ProducingKind, tier: number) => modelAt(kind, tier, tierRoll(depth, kind));
  const devices = [at('cpu', cpuTier(c)), at('dram', partTier('dram', c, i)), at('storage', partTier('storage', c, i))];
  const first = HARDWARE_PACE.vramFirstIndex;
  if (c > 0 || i >= first) devices.push(at('vram', partTier('vram', c, i) - (c === 0 ? partTier('vram', 0, first) : 0)));
  return devices;
}

/** How the Rock curve's median climbs (GLOSSARY.md: Rock curve), and the Encrypted curve's above it. */
export const ROCK_CURVE = tunable('ROCK_CURVE', {
  /** Median Level of the very first Mine. */
  firstMedian: 3,
  /** Levels the median rises with each Mine of a LAN. */
  perMine: 0.25,
  /** A new LAN starts this far up the previous LAN's first-to-last range. */
  handover: 0.25,
  /** The Encrypted curve's first median sits this far above `firstMedian`. */
  encryptedMedianAbove: 1,
  /** The Encrypted curve rises this much faster per Mine than `perMine`. */
  encryptedPerMineAbove: 0.1,
} as const);

/**
 * A curve median at `depth` that starts at `first` and climbs `perMine` a Mine through a
 * LAN; after Sneakernet the next LAN starts `ROCK_CURVE.handover` of the way up the
 * last one, since the player is rebuilding from one dwarf.
 */
function climbingMedian(depth: number, first: number, perMine: number): number {
  const { lan, index } = placeOf(depth);
  let start = first;
  for (let c = 0; c < lan; c++) start += (lanLength(c) - 1) * perMine * ROCK_CURVE.handover;
  return start + index * perMine;
}

/** Median bit-rock Level of the Mine at `depth` (GLOSSARY.md: Rock curve). */
export function rockMedian(depth: number): number {
  return climbingMedian(depth, ROCK_CURVE.firstMedian, ROCK_CURVE.perMine);
}

/**
 * Median encrypted bit-rock Level of the Mine at `depth` (GLOSSARY.md: Encrypted curve): the
 * Rock curve's shape, a step above it and climbing a little faster.
 */
export function encryptedMedian(depth: number): number {
  return climbingMedian(
    depth,
    ROCK_CURVE.firstMedian + ROCK_CURVE.encryptedMedianAbove,
    ROCK_CURVE.perMine + ROCK_CURVE.encryptedPerMineAbove,
  );
}

export type { ProducingKind };
