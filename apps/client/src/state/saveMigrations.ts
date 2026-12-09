import {
  bugLevelFor,
  bugSpecies,
  rockMedian,
  type Block,
  type CommPortState,
  type CommPortTechId,
  type LevelDef,
  type Loot,
} from '@dmd/shared';
import type { MineProgress, SavedLevel } from './world.ts';

/**
 * The six port technologies before the Comm Port Technology ladder (#178), in their old order,
 * and the Comm Port Technology each became: Serial became 300 bps Serial, and each network
 * technology kept its place at the top of the new ladder.
 */
const OLD_PORT_TECHS = [
  ['net:serial', 'comm:serial-300'],
  ['net:ethernet-1m', 'comm:ethernet-1m'],
  ['net:token-ring-2m', 'comm:token-ring-2m'],
  ['net:ethernet-10m', 'comm:ethernet-10m'],
  ['net:fast-ethernet', 'comm:fast-ethernet'],
  ['net:gigabit', 'comm:gigabit'],
] as const satisfies readonly (readonly [string, CommPortTechId])[];

/** An old port technology's id, as saves from before #178 hold it. */
type OldPortTechId = (typeof OLD_PORT_TECHS)[number][0];

/** The Comm Port Technology each old port technology became. */
const COMM_PORT_TECH_FOR_OLD: ReadonlyMap<string, CommPortTechId> = new Map(OLD_PORT_TECHS);

/** A chip id brought up to date: an old port technology's chip becomes its Comm Port Technology's. */
export function migrateChipId(id: string): string {
  return COMM_PORT_TECH_FOR_OLD.get(id) ?? id;
}

/**
 * A port as a save may hold it: an old port technology's id (before #178), or, before technology
 * ids, an index into the old port technologies.
 */
export type StoredPort = Omit<CommPortState, 'tech'> & { tech: CommPortTechId | OldPortTechId | number };

/** A foe as a save from before Bugs (#117) holds it: a kind, HP in taps and maybe some chips. */
type PreBugFoe = { kind: 'monster'; monster: string; hp: number; loot?: Loot };

/** A cell as a save may hold it, before migration. */
export type StoredBlock = Block | PreBugFoe;

/** A Mine as a save may hold it, before migration. Saves from before #112 have no LevelDef. */
export type StoredLevel = Omit<SavedLevel, 'port' | 'blocks' | 'def'> & {
  def?: LevelDef;
  port: StoredPort;
  blocks: StoredBlock[];
};

/** A saved Mine brought up to date. One saved without its LevelDef is rebuilt from the server's. */
export type RestoredMine = MineProgress & { def?: LevelDef };

/**
 * Bring a saved port up to date: an old technology becomes its Comm Port Technology
 * (OLD_PORT_TECHS), keeping its Level and everything else.
 */
export function migratePort(port: StoredPort): CommPortState {
  const tech =
    typeof port.tech === 'number' ? OLD_PORT_TECHS[Math.min(port.tech, OLD_PORT_TECHS.length - 1)]![1]
    : (COMM_PORT_TECH_FOR_OLD.get(port.tech) ?? (port.tech as CommPortTechId));
  return { ...port, tech };
}

/** Bring held chips up to date: old port technology chips become their Comm Port Technology's. */
export function migrateInventory(inventory: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, count] of Object.entries(inventory)) {
    const chip = migrateChipId(id);
    out[chip] = (out[chip] ?? 0) + count;
  }
  return out;
}

/** Loot with its chip id brought up to date. */
function migrateLoot(loot: Loot): Loot {
  return loot.kind === 'chip' ? { ...loot, chip: migrateChipId(loot.chip) } : loot;
}

/** A cell with every chip id it holds (loot, a hidden or revealed Bug's chip) brought up to date. */
function migrateBlockChips(b: Block): Block {
  switch (b.kind) {
    case 'item':
      return { ...b, loot: migrateLoot(b.loot) };
    case 'rock':
      return { ...b, loot: migrateLoot(b.loot), ...(b.bug && { bug: { ...b.bug, chip: migrateChipId(b.bug.chip) } }) };
    case 'bug':
      return {
        ...b,
        ...(b.chip !== undefined && { chip: migrateChipId(b.chip) }),
        ...(b.item && { item: migrateLoot(b.item) }),
      };
    default:
      return b;
  }
}

/**
 * Bring a saved cell up to date. A foe from before Bugs becomes a revealed, stunned Bug at the
 * Mine's rock median Level (rounded, capped at 9), of a species `roll` picks; it keeps its chip.
 * Every chip id in the cell is brought up to date too.
 */
function migrateBlock(b: StoredBlock, depth: number, roll: () => number): Block {
  if (b.kind !== 'monster') return migrateBlockChips(b);
  const level = bugLevelFor(rockMedian(depth));
  const bug: Block = { kind: 'bug', species: bugSpecies(level, roll()), level, revealed: true, stunned: true };
  return migrateBlockChips(b.loot?.kind === 'chip' ? { ...bug, chip: b.loot.chip } : bug);
}

/**
 * Bring a saved Mine up to date. `roll` (uniform 0–1) picks the species of any migrated Bug. Chip
 * ids are brought up to date in its saved LevelDef as well as its cells.
 */
export function migrateSavedLevel(level: StoredLevel, roll: () => number = Math.random): RestoredMine {
  return {
    ...level,
    ...(level.def && { def: { ...level.def, blocks: level.def.blocks.map(migrateBlockChips) } }),
    blocks: level.blocks.map((b) => migrateBlock(b, level.depth, roll)),
    port: migratePort(level.port),
  };
}

/** When a save was last simulated up to: saves from before lastSimulatedAt have only savedAt. */
export function migrateLastSimulatedAt(save: { lastSimulatedAt?: number; savedAt?: number }, now: number): number {
  return save.lastSimulatedAt ?? save.savedAt ?? now;
}
