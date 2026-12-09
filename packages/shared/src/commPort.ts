import { tunable } from './tunables.ts';

/**
 * The Comm port connects a Mine to the next one down. Its Comm Port Technology and its Level
 * (raised with that technology's chips) set its Comm port capacity and its Bandwidth. Rewiring to
 * the next technology drops the port back to Level 1.
 */
export interface CommPortTech {
  /** Also the id of the chips that upgrade it. */
  id: string;
  name: string;
  /** The technology's speed, e.g. `1200 bps`. Cosmetic. */
  speed: string;
}

/**
 * Every Comm Port Technology, oldest first: a technology's tier is its 0-based index here. Only
 * ids, names and speeds: what a technology carries comes from its tier (commPortCapacity,
 * commPortBandwidth).
 */
export const COMM_PORT_TECHS = [
  { id: 'comm:serial-300', name: '300 bps Serial Port', speed: '300 bps' },
  { id: 'comm:serial-1200', name: '1200 bps Serial Port', speed: '1200 bps' },
  { id: 'comm:serial-2400', name: '2400 bps Serial Port', speed: '2400 bps' },
  { id: 'comm:serial-9600', name: '9600 bps Serial Port', speed: '9600 bps' },
  { id: 'comm:serial-19200', name: '19.2 kbps Serial Port', speed: '19.2 kbps' },
  { id: 'comm:serial-38400', name: '38.4 kbps Serial Port', speed: '38.4 kbps' },
  { id: 'comm:serial-57600', name: '57.6 kbps Serial Port', speed: '57.6 kbps' },
  { id: 'comm:serial-115200', name: '115.2 kbps Serial Port', speed: '115.2 kbps' },
  { id: 'comm:ethernet-1m', name: '1 Mb Ethernet', speed: '1 Mbps' },
  { id: 'comm:token-ring-2m', name: '2 Mb Token Ring', speed: '2 Mbps' },
  { id: 'comm:ethernet-10m', name: '10BASE-T Ethernet', speed: '10 Mbps' },
  { id: 'comm:fast-ethernet', name: 'Fast Ethernet', speed: '100 Mbps' },
  { id: 'comm:gigabit', name: 'Gigabit Ethernet', speed: '1 Gbps' },
] as const satisfies readonly CommPortTech[];

/** The id of one Comm Port Technology in COMM_PORT_TECHS. */
export type CommPortTechId = (typeof COMM_PORT_TECHS)[number]['id'];

/** One entry of COMM_PORT_TECHS, with its id narrowed to a CommPortTechId. */
export type CommPortTechEntry = (typeof COMM_PORT_TECHS)[number];

/** The Comm Port Technology with this id. */
export function commPortTech(id: CommPortTechId): CommPortTechEntry {
  return COMM_PORT_TECHS.find((t) => t.id === id)!;
}

/** The tier of this Comm Port Technology: its 0-based place in COMM_PORT_TECHS. */
export function commPortTier(id: CommPortTechId): number {
  return COMM_PORT_TECHS.findIndex((t) => t.id === id);
}

/** The id of the Comm Port Technology at this tier; past the end, the last one. */
export function commPortTechAt(tier: number): CommPortTechId {
  return COMM_PORT_TECHS[Math.min(tier, COMM_PORT_TECHS.length - 1)]!.id;
}

/** The Comm Port Technology a port rewires to after this one, or undefined after the last. */
export function nextCommPortTech(id: CommPortTechId): CommPortTechEntry | undefined {
  return COMM_PORT_TECHS[commPortTier(id) + 1];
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

export const NEW_COMM_PORT: CommPortState = { tech: 'comm:serial-300', level: 1, duplex: false, passed: 0 };

/** Comm port capacity: how many dwarves may be through a Level `level` port of tier `tier` at once. */
export function commPortCapacity(level: number, tier: number): number {
  return Math.floor((level + tier + 2) / COMM_PORT.capacityDivisor);
}

/** Bandwidth: the highest dwarf Level a Level `level` port of tier `tier` passes. */
export function commPortBandwidth(level: number, tier: number): number {
  return Math.floor((tier + 1) * COMM_PORT.bandwidthGrowth ** (level - 1));
}

/** This port's Comm port capacity. */
export function commPortCapacityOf(port: CommPortState): number {
  return commPortCapacity(port.level, commPortTier(port.tech));
}

/** This port's Bandwidth. */
export function commPortBandwidthOf(port: CommPortState): number {
  return commPortBandwidth(port.level, commPortTier(port.tech));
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
