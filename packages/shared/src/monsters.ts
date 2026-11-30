import { evenPick, stepAcross } from './loot.ts';
import type { MonsterDef, MonsterId } from './types.ts';
import { tunable } from './tunables.ts';

/**
 * Where Monsters appear and how tough they are. Each Mine has perMine Monsters on cells left over
 * after holes (outside the bottom rows), picked at random. A Monster's strength, its HP in taps,
 * runs from depth + strengthFrom to depth + strengthTo; squashing it pays its kind's bounty and a
 * stack of chipsMin–chipsMax chips, more for a stronger one. The kind steps up every
 * depthsPerKind Mines along MONSTER_BY_DEPTH.
 */
export const MONSTER_SPAWN = tunable('MONSTER_SPAWN', {
  perMine: 6,
  strengthFrom: 3,
  strengthTo: 7,
  chipsMin: 1,
  chipsMax: 4,
  depthsPerKind: 5,
  /** Rows at the bottom of a Mine that never hold a Monster. */
  clearBottom: 2,
} as const);

export const MONSTER_BY_DEPTH: readonly MonsterId[] = ['bug', 'worm', 'troll', 'phisher', 'kernel-panic'];

/** What a player's tap does. `damage`: HP one tap knocks off a Monster. */
export const TAP = tunable('TAP', {
  damage: 1,
} as const);

/** Strength (HP in taps) of a Monster in the Mine at `depth`. `roll` is a uniform 0–1 draw. */
export function monsterStrength(depth: number, roll: number): number {
  return evenPick(depth + MONSTER_SPAWN.strengthFrom, depth + MONSTER_SPAWN.strengthTo, roll);
}

/** Chips a Monster of `strength` in the Mine at `depth` drops when squashed. */
export function monsterChipCount(depth: number, strength: number): number {
  const m = MONSTER_SPAWN;
  return stepAcross(strength - (depth + m.strengthFrom), m.strengthTo - m.strengthFrom, m.chipsMin, m.chipsMax);
}

/** Which Monster lives in the Mine at `depth`. */
export function monsterFor(depth: number): MonsterId {
  return MONSTER_BY_DEPTH[Math.min(MONSTER_BY_DEPTH.length - 1, Math.floor(depth / MONSTER_SPAWN.depthsPerKind))]!;
}

/** Each Monster's name and look are fixed; its `bounty` is tunable. Its HP comes from monsterStrength. */
export const MONSTERS = tunable<Record<MonsterId, MonsterDef>>('MONSTERS', {
  bug: { glyph: 'ж', id: 'bug', name: 'Bug', pun: "It's not a feature.", bounty: 25 },
  worm: { glyph: '∿', id: 'worm', name: 'Worm', pun: 'Spreads itself thin.', bounty: 60 },
  troll: { glyph: 'Ŧ', id: 'troll', name: 'Forum Troll', pun: 'Actually, well, um…', bounty: 150 },
  phisher: { glyph: '¶', id: 'phisher', name: 'Phisher', pun: 'Wants your pass-word.', bounty: 300 },
  'kernel-panic': { glyph: '☠',
    id: 'kernel-panic',
    name: 'Kernel Panic',
    pun: "Don't panic. It will.",
    bounty: 900,
  },
});
