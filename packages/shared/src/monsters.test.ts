import { describe, expect, it } from 'vitest';
import { monsterChipCount, monsterStrength } from './monsters.ts';

describe('Monster strength', () => {
  it('runs from depth + 3 to depth + 7', () => {
    expect([0, 0.2, 0.5, 0.99].map((r) => monsterStrength(1, r))).toEqual([4, 5, 6, 8]);
    expect(monsterStrength(10, 0)).toBe(13);
  });

  it('pays 1 to 4 chips, more for a stronger Monster', () => {
    expect([4, 5, 6, 7, 8].map((s) => monsterChipCount(1, s))).toEqual([1, 2, 3, 3, 4]);
    expect(monsterChipCount(10, 17)).toBe(4);
  });
});
