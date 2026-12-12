import { tunable } from './tunables.ts';
import type { Glyph, LevelTheme } from './types.ts';

/**
 * Where Bugs appear and what they pay. Each Mine has perMine Bugs, never in the bottom clearBottom
 * rows. Defeating a Bug of Level B pays ceil(B · chipsPerLevel + chipsBase) chips.
 */
export const BUG_SPAWN = tunable('BUG_SPAWN', {
  perMine: 6,
  /** Rows at the bottom of a Mine that never hold a Bug. */
  clearBottom: 3,
  chipsPerLevel: 0.5,
  chipsBase: 1,
} as const);

/** One species of Bug. Every Bug follows the same rules: the description is flavour only. */
export interface BugDef {
  id: string;
  name: string;
  /** Character drawn for this Bug. */
  glyph: string;
  /** Its Level when it is generated (GLOSSARY.md: Level). */
  level: number;
  description: string;
}

/** The roster: two species at each Level 1–9. Fixed, not tunable. */
export const BUGS = [
  { id: 'typo-locust', name: 'Typo Locust', glyph: '¿', level: 1,
    description: 'Hops around with misspelled Floaters (BYets, FRok(), CRno) and acts offended when corrected with a tap.' },
  { id: 'rubber-duck-herald', name: 'Rubber Duck Herald', glyph: '♪', level: 1,
    description: 'Waddles around holding a miniature yellow decoy, squawking loudly whenever a dwarf walks past so the player wastes attention checking it.' },
  { id: 'off-by-one-gremlin', name: 'Off-by-One Gremlin', glyph: '±', level: 2,
    description: 'Swings a tiny pickaxe that always misses by one cell or lands one beat late, muttering about zero-based indexing and fencepost errors.' },
  { id: 'buffer-underrun-slug', name: 'Buffer Underrun Slug', glyph: '⊖', level: 2,
    description: 'Moves painfully slowly while leaving a trail of negative slime, as if trying to empty a bucket that is already below zero.' },
  { id: 'endianness-crab', name: 'Endianness Crab', glyph: '⇄', level: 3,
    description: 'Walks sideways in reverse order (0xEF before 0xBE), confusing any dwarf trying to pass it orthogonally.' },
  { id: 'bit-rot-weevil', name: 'Bit-Rot Weevil', glyph: '⍼', level: 3,
    description: 'Chews on nearby floor tiles and mutters complaints about cosmic rays flipping bits from 0 to 1.' },
  { id: 'cache-miss-mole', name: 'Cache Miss Mole', glyph: '⍰', level: 4,
    description: 'Pops up out of an empty-looking hole just as a dwarf walks past, surprised that the data was not already preloaded.' },
  { id: 'timezone-gremlin', name: 'Timezone Gremlin', glyph: '⧖', level: 4,
    description: 'Randomly pauses for an hour—or jumps ahead—because daylight saving time changed mid-shift.' },
  { id: '404-mantis', name: '404 Mantis', glyph: '⦸', level: 5,
    description: 'Stands still on a cell pretending it does not exist, forcing the player to tap it repeatedly until it admits it is right there.' },
  { id: 'dangling-pointer-wasp', name: 'Dangling Pointer Wasp', glyph: '⤼', level: 5,
    description: 'Buzzes erratically while chasing a target that is no longer there, stinging anything that steps into its path.' },
  { id: 'memory-leak-leach', name: 'Memory Leak Leach', glyph: '≋', level: 6,
    description: 'Bloats slightly every few seconds, shedding tiny stray bytes that look tempting until it blocks a cramped hallway.' },
  { id: 'zombie-process-larva', name: 'Zombie Process Larva', glyph: '♲', level: 6,
    description: 'Looks defeated and half-asleep on the tile, yet refuses to clear the cell until properly reaped.' },
  { id: 'race-condition-tick', name: 'Race Condition Tick', glyph: '⇶', level: 7,
    description: 'Skutters twice as fast when two dwarves stand nearby, constantly arguing with itself over which action happened first.' },
  { id: 'merge-conflict-crab', name: 'Merge Conflict Crab', glyph: '⋕', level: 7,
    description: 'Claws at any pair of same-level dwarves trying to line up nearby, snapping its pincers whenever paths cross.' },
  { id: 'heisenbug-moth', name: 'Heisenbug Moth', glyph: '∿', level: 8,
    description: 'Hovers near a rock and acts completely harmless while the player watches it, then suddenly bites the moment the player looks away or taps elsewhere.' },
  { id: 'dependency-hell-centipede', name: 'Dependency Hell Centipede', glyph: '⩶', level: 8,
    description: 'Carries a ridiculous stack of tiny tangled legs on its back; knocking one loose seems to make two more wiggle.' },
  { id: 'null-pointer-phantom', name: 'Null Pointer Phantom', glyph: '∅', level: 9,
    description: 'Looks faintly translucent and occasionally vanishes for a moment before crashing straight into the cell beside it with a dramatic thud.' },
  { id: 'infinite-loop-beetle', name: 'Infinite Loop Beetle', glyph: '∞', level: 9,
    description: 'Walks in tight, dizzying circles on its own cell, refusing to advance or retreat until tapped enough times to break the cycle.' },
] as const satisfies readonly BugDef[];

export type BugId = (typeof BUGS)[number]['id'];

/** The highest Level on the roster: no Bug is above it. */
export const MAX_BUG_LEVEL = Math.max(...BUGS.map((b) => b.level));

const byId = new Map<string, BugDef>(BUGS.map((b) => [b.id, b]));

/** A species' roster entry. */
export function getBug(id: BugId): BugDef {
  return byId.get(id)!;
}

/** The species at `level`, in roster order. */
export function bugsAtLevel(level: number): BugDef[] {
  return BUGS.filter((b) => b.level === level);
}

/** Which of the species at `level` a uniform 0–1 `roll` picks: each is equally likely. */
export function bugSpecies(level: number, roll: number): BugId {
  const at = bugsAtLevel(level);
  return at[Math.min(at.length - 1, Math.floor(roll * at.length))]!.id as BugId;
}

/**
 * A Bug Level from a rock Level (a hidden Bug takes its rock's), or from a Mine's rock median (an
 * old Monster in a saved Mine): rounded, and kept within the roster's Levels.
 */
export function bugLevelFor(level: number): number {
  return Math.max(1, Math.min(MAX_BUG_LEVEL, Math.round(level)));
}

/** Chips a Bug of `level` pays when defeated: ceil(level/2 + 1). */
export function bugChipCount(level: number): number {
  return Math.ceil(level * BUG_SPAWN.chipsPerLevel + BUG_SPAWN.chipsBase);
}

/** The glyph `theme` draws a Bug of `species` with: the Theme's own for it, else the Bug's. */
export function bugGlyph(theme: LevelTheme, species: BugId): Glyph {
  return theme.glyphs.bugs?.[species] ?? getBug(species).glyph;
}
