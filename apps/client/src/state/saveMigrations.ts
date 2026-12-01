import {
  bugLevelFor,
  bugSpecies,
  portTechAt,
  rockMedian,
  type Block,
  type LevelDef,
  type Loot,
  type PortState,
  type PortTechId,
} from '@dmd/shared';
import type { MineProgress, SavedLevel } from './world.ts';

/** A port as a save may hold it: saves from before technology ids keep an index into PORT_TECHS. */
export type StoredPort = Omit<PortState, 'tech'> & { tech: PortTechId | number };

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

/** Bring a saved port up to date, keeping it on the same Port technology. */
export function migratePort(port: StoredPort): PortState {
  return { ...port, tech: typeof port.tech === 'number' ? portTechAt(port.tech) : port.tech };
}

/**
 * Bring a saved cell up to date. A foe from before Bugs becomes a revealed, stunned Bug at the
 * Mine's rock median Level (rounded, capped at 9), of a species `roll` picks; it keeps its chip.
 */
function migrateBlock(b: StoredBlock, depth: number, roll: () => number): Block {
  if (b.kind !== 'monster') return b;
  const level = bugLevelFor(rockMedian(depth));
  const bug: Block = { kind: 'bug', species: bugSpecies(level, roll()), level, revealed: true, stunned: true };
  return b.loot?.kind === 'chip' ? { ...bug, chip: b.loot.chip } : bug;
}

/** Bring a saved Mine up to date. `roll` (uniform 0–1) picks the species of any migrated Bug. */
export function migrateSavedLevel(level: StoredLevel, roll: () => number = Math.random): RestoredMine {
  return {
    ...level,
    blocks: level.blocks.map((b) => migrateBlock(b, level.depth, roll)),
    port: migratePort(level.port),
  };
}

/** When a save was last simulated up to: saves from before lastSimulatedAt have only savedAt. */
export function migrateLastSimulatedAt(save: { lastSimulatedAt?: number; savedAt?: number }, now: number): number {
  return save.lastSimulatedAt ?? save.savedAt ?? now;
}
