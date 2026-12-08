/**
 * Counts what a generated Mine holds. `mineGenerator.test.ts` checks DESIGN.md's numbers with
 * these and `npm run mine-stats` reports them, so the two count the same way. Not on the package's
 * interface: no game code needs it.
 */
import { bugChipCount } from './bugs.ts';
import { FORGE_ID } from './devices.ts';
import type { LevelDef, RockBlock } from './types.ts';

/** A Mine's bit-rocks with their cells. */
export function rocksOf(mine: LevelDef): { rock: RockBlock; cell: number }[] {
  return mine.blocks.flatMap((b, cell) => (b.kind === 'rock' ? [{ rock: b, cell }] : []));
}

/** Model ids of the Mine's producing Devices (every Device but fork()). */
export function producingModels(mine: LevelDef): Set<string> {
  return new Set(mine.devices.map((d) => d.model).filter((id) => id !== FORGE_ID));
}

/** Chips in a Mine that a filter picks, from each source and in all. */
export interface ChipCount {
  ordinary: number;
  encrypted: number;
  bugs: number;
  all: number;
}

/**
 * Count the chips `matches` picks (by chip id) across every source in a Mine: ordinary bit-rocks,
 * encrypted bit-rocks, and the chips its Bugs pay when defeated.
 */
export function countChips(mine: LevelDef, matches: (chip: string) => boolean): ChipCount {
  const counts = { ordinary: 0, encrypted: 0, bugs: 0, all: 0 };
  for (const { rock } of rocksOf(mine)) {
    if (rock.bug && matches(rock.bug.chip)) counts.bugs += bugChipCount(rock.bug.level);
    if (rock.loot.kind === 'chip' && matches(rock.loot.chip)) counts[rock.encrypted ? 'encrypted' : 'ordinary'] += rock.loot.count;
  }
  counts.all = counts.ordinary + counts.encrypted + counts.bugs;
  return counts;
}

/** The bytes each of the Mine's bytes rocks holds (its byte loot). */
export function byteLootOf(mine: LevelDef): number[] {
  return rocksOf(mine).flatMap(({ rock }) => (rock.loot.kind === 'bytes' ? [rock.loot.amount] : []));
}
