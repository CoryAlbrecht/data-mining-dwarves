import { describe, expect, it } from 'vitest';
import { byteLoot, chipCount, encryptedBytes, encryptedChipCount, encryptedLevel, forkChipCount } from './loot.ts';

describe('chip loot', () => {
  it('drops one chip per 4 rock Levels, rounded up', () => {
    const noBonus = 0.5;
    expect([1, 4, 5, 8, 9].map((l) => chipCount(l, noBonus))).toEqual([1, 1, 2, 2, 3]);
  });

  it('adds one extra chip 20% of the time', () => {
    expect(chipCount(1, 0.19)).toBe(2);
    expect(chipCount(1, 0.2)).toBe(1);
    expect(chipCount(5, 0)).toBe(3);
  });
});

describe('byte loot', () => {
  it('pays 24 B a bytes rock on depth 1, from 12 B to 36 B', () => {
    expect([0, 0.5, 1].map((r) => byteLoot(1, r))).toEqual([12, 24, 36]);
  });
});

describe('encrypted bit-rocks', () => {
  it('sit from one Level below to two above the hardest ordinary rock', () => {
    expect([0, 0.3, 0.6, 0.99].map((r) => encryptedLevel(6, r))).toEqual([5, 6, 7, 8]);
  });

  it('never go below Level 1', () => {
    expect(encryptedLevel(1, 0)).toBe(1);
  });

  it('hold 2 to 6 chips, more for a harder rock', () => {
    expect([5, 6, 7, 8].map((l) => encryptedChipCount(l, 6))).toEqual([2, 3, 5, 6]);
  });

  it('hold 1.5 times the bytes of a bytes rock as well', () => {
    expect(encryptedBytes(1, 0.5)).toBe(36);
  });
});

describe('fork() chips', () => {
  it('hides 2 to 4 fork() chips in each Mine', () => {
    expect([0, 0.34, 0.67, 0.99].map(forkChipCount)).toEqual([2, 3, 4, 4]);
  });
});
