import { commPortTechAt, type CommPortTechId } from './commPort.ts';
import { modelAt, type DeviceModel, type ProducingKind } from './devices.ts';
import { currentConfig, PRODUCING_KINDS, type LadderInUse } from './gameConfig.ts';
import { MAX_PRODUCING_DEVICES } from './layout.ts';
import { rollFor } from './rng.ts';
import type { LanPlan, Theme } from './themes.ts';
import { tunable } from './tunables.ts';

/**
 * The game is a series of LANs. Each LAN is a run of Mines; the last Mine of a LAN has a USB
 * port instead of a Comm port, and dwarves leave by sneakernet for the next LAN. Depths are
 * numbered globally (LAN 2 starts where LAN 1 ended). The LANs, their Themes and lengths come from
 * `config/procedural.yaml` (interim: Campaigns replace it, #210); its last LAN repeats.
 */
function lanPlan(lan: number): LanPlan {
  const { lans } = currentConfig();
  return lans[Math.min(lan, lans.length - 1)]!;
}

/** Mines in LAN `lan` (0-based). */
export function lanLength(lan: number): number {
  return lanPlan(lan).mines;
}

/** The Theme of LAN `lan` (0-based). */
export function themeOfLan(lan: number): Theme {
  return currentConfig().themes[lanPlan(lan).theme]!;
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

export function placeIn(lengths: readonly number[], depth: number): Place {
  let firstDepth = 1;
  for (let lan = 0; ; lan++) {
    const length = lengths[Math.min(lan, lengths.length - 1)]!;
    if (depth < firstDepth + length) {
      const index = depth - firstDepth;
      return { lan, index, length, firstDepth, last: index === length - 1 };
    }
    firstDepth += length;
  }
}

export function placeOf(depth: number): Place {
  return placeIn(currentConfig().lans.map((l) => l.mines), depth);
}

/** First global depth of a LAN. */
export function firstDepthOfLan(lan: number): number {
  let d = 1;
  for (let c = 0; c < lan; c++) d += lanLength(c);
  return d;
}

/**
 * The tier of Device type `kind` in the Mine at `depth`, from its LAN's Theme (FORMULAS.md §7):
 * across the LAN's Mines (from the type's `firstMine` on) it rises in a straight line from the
 * Theme's `from` tier to its `to` tier, rounded, then moves a seeded −1, 0 or +1 and is clamped
 * back into [from, to]. Undefined where the Theme has no such type, or before its `firstMine`.
 * Deterministic per depth.
 */
export function tierFor(kind: LadderInUse, depth: number): number | undefined {
  const { lan, index, length } = placeOf(depth);
  const use = themeOfLan(lan).devices[kind];
  if (!use) return undefined;
  const first = use.firstMine ?? 0;
  if (index < first) return undefined;
  const [from, to] = use.tiers;
  const steps = length - 1 - first;
  const line = steps > 0 ? from + ((to - from) * (index - first)) / steps : from;
  const jitter = Math.floor(rollFor(`jitter:${depth}:${kind}`) * 3) - 1;
  return Math.max(from, Math.min(to, Math.round(line) + jitter));
}

/**
 * The roll that picks among models sharing a tier (modelAt) for `kind` in the Mine at `depth`:
 * fixed per depth and kind, and drawn apart from the generator's streams.
 */
function tierRoll(depth: number, kind: LadderInUse): number {
  return rollFor(`tier:${depth}:${kind}`);
}

/**
 * The producing Devices of the Mine at `depth`: for each type its Theme uses there, the model at
 * its tier (tierFor), picked by weight among the models sharing that tier. A Mine holds at most
 * `MAX_PRODUCING_DEVICES` (4) producing Devices; when more types are active, CPU is kept and the
 * remaining slots are picked deterministically from the rest by `rollFor("slot:<depth>:<kind>")`.
 */
export function hardwareFor(depth: number): DeviceModel[] {
  const candidates = PRODUCING_KINDS.flatMap((kind: ProducingKind) => {
    const tier = tierFor(kind, depth);
    return tier === undefined ? [] : [modelAt(kind, tier, tierRoll(depth, kind))];
  });
  if (candidates.length <= MAX_PRODUCING_DEVICES) return candidates;
  const pinned = candidates.filter((m) => m.kind === 'cpu');
  const need = Math.max(0, MAX_PRODUCING_DEVICES - pinned.length);
  const kept = new Set(
    candidates
      .filter((m) => m.kind !== 'cpu')
      .sort((a, b) => rollFor(`slot:${depth}:${a.kind}`) - rollFor(`slot:${depth}:${b.kind}`))
      .slice(0, need)
      .map((m) => m.kind),
  );
  return candidates.filter((m) => m.kind === 'cpu' || kept.has(m.kind));
}

/**
 * The Comm Port Technology the port of the Mine at `depth` starts at: the one at its tier
 * (tierFor), picked by weight among the technologies sharing that tier.
 */
export function startTech(depth: number): CommPortTechId {
  return commPortTechAt(tierFor('comm', depth)!, tierRoll(depth, 'comm'));
}

/** How the Rock curve's median climbs (GLOSSARY.md: Rock curve), and the Encrypted curve's above it. */
export const ROCK_CURVE = tunable('ROCK_CURVE', {
  /** Median Level of the very first Mine. */
  firstMedian: 3,
  /** Levels the median rises with each Mine of a LAN. */
  perMine: 1.0,
  /** A new LAN starts this far up the previous LAN's first-to-last range. */
  handover: 0.25,
  /** The Encrypted curve's first median sits this far above `firstMedian`. */
  encryptedMedianAbove: 2.5,
  /** The Encrypted curve rises this much faster per Mine than `perMine`. */
  encryptedPerMineAbove: 0.1,
} as const);

/**
 * A curve median at `depth` that starts at `first` and climbs `perMine` a Mine through a
 * LAN; after Sneakernet the next LAN starts `ROCK_CURVE.handover` of the way up the
 * last one, since the player is rebuilding from one dwarf.
 */
function climbingMedian(lengths: readonly number[], depth: number, first: number, perMine: number): number {
  const { lan, index } = placeIn(lengths, depth);
  let start = first;
  for (let c = 0; c < lan; c++) {
    const len = lengths[Math.min(c, lengths.length - 1)]!;
    start += (len - 1) * perMine * ROCK_CURVE.handover;
  }
  return start + index * perMine;
}

/** Median bit-rock Level of the Mine at `depth` in a Campaign whose LANs have `lengths`. */
export function rockMedianIn(lengths: readonly number[], depth: number): number {
  return climbingMedian(lengths, depth, ROCK_CURVE.firstMedian, ROCK_CURVE.perMine);
}

/** Median bit-rock Level of the Mine at `depth` (GLOSSARY.md: Rock curve). */
export function rockMedian(depth: number): number {
  return rockMedianIn(currentConfig().lans.map((l) => l.mines), depth);
}

/**
 * Median encrypted bit-rock Level of the Mine at `depth` (GLOSSARY.md: Encrypted curve): the
 * Rock curve's shape, a step above it and climbing a little faster.
 */
export function encryptedMedian(depth: number): number {
  return climbingMedian(
    currentConfig().lans.map((l) => l.mines),
    depth,
    ROCK_CURVE.firstMedian + ROCK_CURVE.encryptedMedianAbove,
    ROCK_CURVE.perMine + ROCK_CURVE.encryptedPerMineAbove,
  );
}

