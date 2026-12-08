import { describe, expect, it } from 'vitest';
import { rockSize } from './digging.ts';
import { buriedDeviceSize, deviceFootprint, holeChance, portSize, portWidth } from './layout.ts';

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

describe('holeChance', () => {
  it('runs in a straight line from 60% just above the bottom row to 12% at the top', () => {
    expect(holeChance(0)).toBe(1);
    expect(holeChance(1)).toBeCloseTo(0.6);
    expect(holeChance(6)).toBeCloseTo(0.36); // halfway up the straight line: (0.6 + 0.12) / 2
    expect(holeChance(11)).toBeCloseTo(0.12);
  });
});
