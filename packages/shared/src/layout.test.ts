import { describe, expect, it } from 'vitest';
import { rockSize } from './digging.ts';
import { buriedDeviceSize, deviceFootprint, LAYOUT, multiRockReward, portSize, portWidth } from './layout.ts';
import { byteLoot } from './loot.ts';

// Worked examples from FORMULAS.md §4 "Hardness of Devices and ports", at the default multiRock.
describe('Size of a multi-rock', () => {
  it("a buried Device holds 3, 4.5 and 6.75 rocks' worth on Computers 1, 2 and 3+", () => {
    const rocks = [3, 4.5, 6.75];
    rocks.forEach((worth, computer) => {
      const { w, h } = deviceFootprint(computer);
      expect(buriedDeviceSize(6, w, h)).toBe(Math.round(rockSize(6) * worth));
    });
  });

  it("a port holds 1.5, 2.25 and 3 rocks' worth on Computers 1, 2 and 3+", () => {
    const rocks = [1.5, 2.25, 3];
    rocks.forEach((worth, computer) => {
      expect(portSize(7, portWidth(computer))).toBe(Math.round(rockSize(7) * worth));
    });
  });

  it('is rounded to a whole number of bytes', () => {
    // A Level 2 rock is 301 B: 301 · 6 · 0.75 = 1354.5 and 301 · 3 · 0.75 = 677.25.
    expect(rockSize(2)).toBe(301);
    expect(buriedDeviceSize(2, 2, 3)).toBe(1355);
    expect(portSize(2, 3)).toBe(677);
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
