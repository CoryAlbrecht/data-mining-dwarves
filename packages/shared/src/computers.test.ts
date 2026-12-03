import { afterEach, describe, expect, it, vi } from 'vitest';
import { cpuTier, encryptedMedian, firstDepthOf, hardwareFor, placeOf, rockMedian } from './computers.ts';

describe('computers', () => {
  it('splits depths into computers of 4, 8, 16… levels (placeholder rule)', () => {
    expect(placeOf(1)).toMatchObject({ computer: 0, index: 0, last: false });
    expect(placeOf(4)).toMatchObject({ computer: 0, index: 3, last: true });
    expect(placeOf(5)).toMatchObject({ computer: 1, index: 0, firstDepth: 5 });
    expect(placeOf(12)).toMatchObject({ computer: 1, index: 7, last: true });
    expect(firstDepthOf(2)).toBe(13);
  });

  it('keeps the CPU fixed within a computer and jumps 2–3 models between computers', () => {
    const cpus = (c: number) => {
      const first = firstDepthOf(c);
      return new Set(Array.from({ length: 4 }, (_, k) => hardwareFor(first + k)[0]!.id));
    };
    expect(cpus(0).size).toBe(1);
    expect(cpus(1).size).toBe(1);
    expect(hardwareFor(1)[0]!.name).toBe('4004 CPU');
    const jump = cpuTier(1) - cpuTier(0);
    expect(jump === 2 || jump === 3).toBe(true); // 8080 or Z80
  });

  it('grows RAM every level, and drops storage back (but not to the start) on a new computer', () => {
    const dram = (d: number) => hardwareFor(d).find((m) => m.kind === 'dram')!.tier;
    const disk = (d: number) => hardwareFor(d).find((m) => m.kind === 'storage')!.tier;
    expect(dram(2)).toBe(dram(1) + 1);
    expect(disk(4)).toBeGreaterThan(disk(5)); // last level of computer 1 vs first of computer 2
    expect(disk(5)).toBeGreaterThan(disk(1));
  });

  it('raises the Rock curve median a quarter Level every Mine', () => {
    expect([1, 2, 3, 4].map(rockMedian)).toEqual([3, 3.25, 3.5, 3.75]);
  });

  it('starts each new Computer a quarter of the way up the last one', () => {
    // Computer 1 runs 3 → 3.75, so Computer 2 starts at 3.1875 and runs 8 Mines to 4.9375.
    expect(rockMedian(5)).toBeCloseTo(3.1875);
    expect(rockMedian(12)).toBeCloseTo(4.9375);
    // Computer 3: 3.1875 + (4.9375 − 3.1875) / 4 = 3.625, then 16 Mines to 7.375.
    expect(rockMedian(13)).toBeCloseTo(3.625);
    expect(rockMedian(28)).toBeCloseTo(7.375);
    // Computer 4: 3.625 + (7.375 − 3.625) / 4 = 4.5625, then 32 Mines to 12.3125.
    expect(rockMedian(29)).toBeCloseTo(4.5625);
    expect(rockMedian(60)).toBeCloseTo(12.3125);
  });
});

import { rockLevelCounts, rockLevels, holeChance, portWidth } from './layout.ts';

describe('layout rules', () => {
  it('spreads rock Levels in a bell curve that adds up', () => {
    const counts = rockLevelCounts(32, 4);
    expect(counts.map(([l]) => l)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(counts.reduce((a, [, c]) => a + c, 0)).toBe(32);
    const peak = counts.find(([l]) => l === 4)![1];
    expect(peak).toBeGreaterThan(counts.find(([l]) => l === 2)![1]);
  });

  it('shifts the bell curve by half-steps for a half-Level median', () => {
    // Enough rocks that rounding the bell's thin ends doesn't pull the mean off.
    const n = 640;
    const mean = (median: number) => {
      const counts = rockLevelCounts(n, median);
      expect(counts.reduce((a, [, c]) => a + c, 0)).toBe(n);
      expect(counts.every(([l]) => Number.isInteger(l))).toBe(true);
      return counts.reduce((a, [l, c]) => a + l * c, 0) / n;
    };
    expect(mean(4.5)).toBeGreaterThan(mean(4));
    expect(mean(4.5)).toBeLessThan(mean(5));
    expect(mean(4.5)).toBeCloseTo(4.5, 1);
  });

  it('lists each rock Level once per rock, easiest first', () => {
    expect(rockLevels(16, 1)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 3]);
  });

  it('folds Levels below 1 into Level 1', () => {
    expect(rockLevelCounts(16, 1)).toEqual([
      [1, 11],
      [2, 4],
      [3, 1],
    ]);
  });

  it('starts the bottom row empty, then 60% down to 12% holes', () => {
    expect(holeChance(0)).toBe(1);
    expect(holeChance(1)).toBeCloseTo(0.6);
    expect(holeChance(6)).toBeCloseTo(0.36); // halfway up the straight line: (0.6 + 0.12) / 2
    expect(holeChance(11)).toBeCloseTo(0.12);
  });

  it('widens the port with each computer, up to 4', () => {
    expect([0, 1, 2, 5].map(portWidth)).toEqual([2, 3, 4, 4]);
  });
});

describe('Encrypted curve median', () => {
  it('starts a Level above the Rock curve and climbs 0.35 a Mine', () => {
    expect(encryptedMedian(1)).toBeCloseTo(4);
    expect(encryptedMedian(4)).toBeCloseTo(5.05);
  });

  it('starts each new Computer a quarter of the way up the last one, like the Rock curve', () => {
    // Computer 1 runs 4 → 5.05, so Computer 2 starts at 4 + 3 · 0.35 · 0.25.
    expect(encryptedMedian(5)).toBeCloseTo(4.2625);
  });

  describe('with overrides', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.resetModules();
    });

    /** The curves' medians at `depth`, as a process started with `env` computes them. */
    async function mediansWith(env: Record<string, string>, depth: number) {
      vi.unstubAllEnvs();
      vi.resetModules();
      for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
      const fresh = await import('./computers.ts');
      return { rock: fresh.rockMedian(depth), encrypted: fresh.encryptedMedian(depth) };
    }

    it('follows the Rock curve\'s first median: FIRST_MEDIAN=4.5 starts the Encrypted curve at 5.5', async () => {
      expect((await mediansWith({ DMD_ROCK_CURVE__FIRST_MEDIAN: '4.5' }, 1)).encrypted).toBeCloseTo(5.5);
      // Computer 2 starts 1.5 higher too: 4.2625 + 1.5.
      expect((await mediansWith({ DMD_ROCK_CURVE__FIRST_MEDIAN: '4.5' }, 5)).encrypted).toBeCloseTo(5.7625);
    });

    it('follows the Rock curve\'s per-Mine rise: PER_MINE=0.5 climbs 0.6 a Mine', async () => {
      expect((await mediansWith({ DMD_ROCK_CURVE__PER_MINE: '0.5' }, 4)).encrypted).toBeCloseTo(5.8);
    });

    it('moves only the Encrypted curve when an …ABOVE key is set', async () => {
      const higher = await mediansWith({ DMD_ROCK_CURVE__ENCRYPTED_MEDIAN_ABOVE: '2' }, 4);
      expect(higher).toEqual({ rock: expect.closeTo(3.75), encrypted: expect.closeTo(6.05) });
      const faster = await mediansWith({ DMD_ROCK_CURVE__ENCRYPTED_PER_MINE_ABOVE: '0.25' }, 4);
      expect(faster).toEqual({ rock: expect.closeTo(3.75), encrypted: expect.closeTo(5.5) });
    });
  });
});
