import { describe, expect, it } from 'vitest';
import { BUGS, bugChipCount, bugLevelForMedian, bugSpecies, bugsAtLevel } from './bugs.ts';

describe('the Bug roster', () => {
  it('holds the 18 Bugs of #84, two at each Level 1–9', () => {
    expect(BUGS.map((b) => [b.name, b.glyph, b.level])).toEqual([
      ['Typo Locust', '¿', 1],
      ['Rubber Duck Herald', '♪', 1],
      ['Off-by-One Gremlin', '±', 2],
      ['Buffer Underrun Slug', '⊖', 2],
      ['Endianness Crab', '⇄', 3],
      ['Bit-Rot Weevil', '⍼', 3],
      ['Cache Miss Mole', '⍰', 4],
      ['Timezone Gremlin', '⧖', 4],
      ['404 Mantis', '⦸', 5],
      ['Dangling Pointer Wasp', '⤼', 5],
      ['Memory Leak Leach', '≋', 6],
      ['Zombie Process Larva', '♲', 6],
      ['Race Condition Tick', '⇶', 7],
      ['Merge Conflict Crab', '⋕', 7],
      ['Heisenbug Moth', '∿', 8],
      ['Dependency Hell Centipede', '⑂', 8],
      ['Null Pointer Phantom', '∅', 9],
      ['Infinite Loop Beetle', '∞', 9],
    ]);
    for (let level = 1; level <= 9; level++) expect(bugsAtLevel(level)).toHaveLength(2);
    expect(new Set(BUGS.map((b) => b.id)).size).toBe(18);
    expect(BUGS.every((b) => b.description.length > 0)).toBe(true);
  });

  it('picks either of the two Bugs at a Level, 50/50', () => {
    expect(bugSpecies(1, 0)).toBe('typo-locust');
    expect(bugSpecies(1, 0.49)).toBe('typo-locust');
    expect(bugSpecies(1, 0.5)).toBe('rubber-duck-herald');
    expect(bugSpecies(9, 0.99)).toBe('infinite-loop-beetle');
  });

  it('takes a Mine-wide Bug Level from the rock median, rounded and capped at 9', () => {
    expect(bugLevelForMedian(3)).toBe(3);
    expect(bugLevelForMedian(3.5)).toBe(4);
    expect(bugLevelForMedian(4.4)).toBe(4);
    expect(bugLevelForMedian(12)).toBe(9);
    expect(bugLevelForMedian(0.2)).toBe(1);
  });

  it('pays ceil(B/2 + 1) chips for a Bug of Level B', () => {
    expect([1, 2, 3, 4, 9].map(bugChipCount)).toEqual([2, 2, 3, 3, 6]);
  });
});
