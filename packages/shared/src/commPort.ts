import { pickOnTier } from './deviceLadders.ts';
import { perConfig } from './gameConfig.ts';
import { shortHash, tunable } from './tunables.ts';

/**
 * The Comm port connects a Mine to the next one down. Its Comm Port Technology and its Level
 * (raised with that technology's chips) set its Comm port capacity and its Bandwidth. Rewiring to
 * the next technology drops the port back to Level 1.
 */
export interface CommPortTech {
  /** Also the id of the chips that upgrade it. */
  id: string;
  name: string;
  pun: string;
  /** The technology's speed, e.g. `1200 bps`. Cosmetic. */
  speed: string;
  /** Rung on the Comm ladder in use (0 = oldest). */
  tier: number;
  /** Odds of being picked among the technologies on the same tier. */
  weight: number;
  /** Comm port capacity at Level 1, in place of the tier's (commPortCapacityFor). */
  capacity?: number;
  /** Bandwidth at Level 1, in place of the tier's (commPortBandwidthFor). */
  bandwidth?: number;
  /** Short name on the port's label cell. */
  label?: string;
}

/** The id of a Comm Port Technology: a device id of the Comm ladder in use. */
export type CommPortTechId = string;

/** Every Comm Port Technology of the Comm ladder in use (`config/devices/`), oldest tier first. */
export const commPortTechs = perConfig((config): readonly CommPortTech[] =>
  config.ladders.comm.devices.map((d) => ({ ...d, speed: d.speed! })).sort((a, b) => a.tier - b.tier),
);

/** The Comm Port Technology with this id. Throws if the Comm ladder in use has none. */
export function commPortTech(id: CommPortTechId): CommPortTech {
  const tech = commPortTechs().find((t) => t.id === id);
  if (!tech) throw new Error(`Unknown Comm Port Technology ${id}`);
  return tech;
}

/** The tier of this Comm Port Technology on the Comm ladder in use. */
export function commPortTier(id: CommPortTechId): number {
  return commPortTech(id).tier;
}

/**
 * The id of the Comm Port Technology at this tier, clamped to the ladder; when several share it,
 * `roll` (uniform 0–1) picks one in proportion to their weights.
 */
export function commPortTechAt(tier: number, roll = 0): CommPortTechId {
  return pickOnTier(commPortTechs(), tier, roll).id;
}

/**
 * The Comm Port Technology a port rewires to after this one: one on the next tier, or undefined
 * after the top tier. When several share the next tier, the pick is fixed per technology (a roll
 * hashed from its id), so a port always rewires the same way.
 */
export function nextCommPortTech(id: CommPortTechId): CommPortTech | undefined {
  const tier = commPortTier(id) + 1;
  if (!commPortTechs().some((t) => t.tier === tier)) return undefined;
  return pickOnTier(commPortTechs(), tier, parseInt(shortHash(id), 36) / 2 ** 32);
}

/** Chip that lets dwarves travel back up through a Comm port. */
export const DUPLEX_CHIP = 'duplex';
/** Chip that automates a device (it collects its own output). */
export const CRON_CHIP = 'cron';

/** Comm port capacity and Bandwidth by the port's Level and its technology's tier (FORMULAS §8). */
export const COMM_PORT = tunable('COMM_PORT', {
  /** Comm port capacity = floor((Level + tier + 2) / capacityDivisor). */
  capacityDivisor: 2.0,
  /** Bandwidth = floor((tier + 1) · bandwidthGrowth^(Level − 1)). */
  bandwidthGrowth: 1.25,
});

export interface CommPortState {
  tech: CommPortTechId;
  level: number;
  duplex: boolean;
  /** Dwarves currently on the far side that came through this port. */
  passed: number;
}

/** Comm port capacity: how many dwarves may be through a Level `level` port of tier `tier` at once. */
export function commPortCapacity(level: number, tier: number): number {
  return Math.floor((level + tier + 2) / COMM_PORT.capacityDivisor);
}

/** Bandwidth: the highest dwarf Level a Level `level` port of tier `tier` passes. */
export function commPortBandwidth(level: number, tier: number): number {
  return Math.floor((tier + 1) * COMM_PORT.bandwidthGrowth ** (level - 1));
}

/**
 * Comm port capacity of a Level `level` port of `tech`: its tier's, unless the technology sets its
 * own Level 1 `capacity`, which then grows as its tier's does from Level 1.
 */
export function commPortCapacityFor(tech: CommPortTech, level: number): number {
  const tiers = commPortCapacity(level, tech.tier);
  return tech.capacity === undefined ? tiers : tech.capacity + tiers - commPortCapacity(1, tech.tier);
}

/**
 * Bandwidth of a Level `level` port of `tech`: its tier's, unless the technology sets its own
 * Level 1 `bandwidth`, which then grows like the tier's.
 */
export function commPortBandwidthFor(tech: CommPortTech, level: number): number {
  return tech.bandwidth === undefined ?
      commPortBandwidth(level, tech.tier)
    : Math.floor(tech.bandwidth * COMM_PORT.bandwidthGrowth ** (level - 1));
}

/** This port's Comm port capacity. */
export function commPortCapacityOf(port: CommPortState): number {
  return commPortCapacityFor(commPortTech(port.tech), port.level);
}

/** This port's Bandwidth. */
export function commPortBandwidthOf(port: CommPortState): number {
  return commPortBandwidthFor(commPortTech(port.tech), port.level);
}

/**
 * The port's Level cell: the Mine column of the port cell nearest the Mine's centre line, the
 * left one when two are equally near. A buried port shows its Level there.
 */
export function portLevelColumn(exit: { x: number; width: number }, mineWidth: number): number {
  // The left of the Mine's middle column(s): clamping it into the port gives the nearest cell,
  // and a port straddling the centre line gets this column, the left of its two nearest.
  const middle = Math.floor((mineWidth - 1) / 2);
  return Math.min(Math.max(middle, exit.x), exit.x + exit.width - 1);
}
