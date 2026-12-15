import { describe, expect, it } from 'vitest';
import { LAYOUT } from './layout.ts';
import {
  byteLoot,
  chipCount,
  encryptedBytes,
  encryptedChipCount,
  LOOT,
  multiRockReward,
} from './loot.ts';

describe('LOOT defaults', () => {
  it('sets encrypted.perMine to 16 and LOOT.share to the retuned defaults summing to 1', () => {
    expect(LOOT.encrypted.perMine).toBe(16);
    expect(LOOT.share).toEqual({
      bytes: 0.55,
      device: 0.15,
      commPortTech: 0.05,
      other: 0.035,
      duplex: 0.015,
      cron: 0.2,
    });
    const sum = Object.values(LOOT.share).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 10);
  });
});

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
  it('pays 120 B for a Level 1 rock on depth 1, ×1.5 a rock Level', () => {
    expect([1, 2, 3].map((level) => byteLoot(level, 1))).toEqual([120, 180, 270]);
  });

  it('grows ×1.1 every Mine', () => {
    expect([1, 2, 3].map((depth) => byteLoot(1, depth))).toEqual([120, 132, 145]);
    expect(byteLoot(7, 28)).toBe(17920);
  });
});

describe('encrypted bit-rocks', () => {
  it('hold level + chipsAboveLevel (3) chips with no clamping', () => {
    expect([1, 2, 5, 12].map((l) => encryptedChipCount(l))).toEqual([4, 5, 8, 15]);
  });

  it('hold 1.5 times the bytes of a bytes rock of their Level as well', () => {
    expect(encryptedBytes(1, 1)).toBe(180);
    // 1.5 · 120 · 1.5 · 1.1 = 297, rounded once rather than from a rounded byteLoot.
    expect(encryptedBytes(2, 2)).toBe(297);
    expect(encryptedBytes(3, 3)).toBe(Math.round(1.5 * 120 * 1.5 ** 2 * 1.1 ** 2));
  });
});

// Worked examples from FORMULAS.md §6 "Byte loot", at the default multiRock.
describe('Reward for uncovering a multi-rock', () => {
  it("pays multiRock of its cells' bytes-rock loot: 3 rocks' worth for a 2×2 Device", () => {
    expect(LAYOUT.multiRock).toBe(0.75);
    // A Level 1 bytes rock at depth 1 holds 120 B: 120 · 4 · 0.75 = 360.
    expect(multiRockReward(1, 4, 1)).toBe(360);
  });

  it('grows with Level, cells and depth as byte loot does', () => {
    const base = multiRockReward(3, 6, 5);
    expect(multiRockReward(4, 6, 5)).toBeGreaterThan(base);
    expect(multiRockReward(3, 9, 5)).toBeGreaterThan(base);
    expect(multiRockReward(3, 6, 6)).toBeGreaterThan(base);
  });

  it('is rounded to a whole number of bytes', () => {
    // A Level 1 bytes rock at depth 3 holds 145 B: 145 · 3 · 0.75 = 326.25.
    expect(byteLoot(1, 3)).toBe(145);
    expect(multiRockReward(1, 3, 3)).toBe(326);
  });
});
