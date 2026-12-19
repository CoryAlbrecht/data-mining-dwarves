import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commPortTier } from './commPort.ts';
import { currentConfig, installConfig, type GameConfig } from './gameConfig.ts';
import {
  encryptedMedian,
  firstDepthOfLan,
  hardwareFor,
  lanLength,
  placeOf,
  rockMedian,
  startTech,
  themeOfLan,
  tierFor,
} from './lans.ts';
import type { Theme } from './themes.ts';

describe('LANs', () => {
  it('splits depths into the LANs of config/procedural.yaml', () => {
    const { lans } = currentConfig();
    const m0 = lans[0]!.mines;
    const m1 = lans[1]!.mines;
    expect(placeOf(1)).toMatchObject({ lan: 0, index: 0, last: m0 === 1 });
    expect(placeOf(m0)).toMatchObject({ lan: 0, index: m0 - 1, last: true });
    expect(placeOf(m0 + 1)).toMatchObject({ lan: 1, index: 0, firstDepth: m0 + 1 });
    expect(placeOf(m0 + m1)).toMatchObject({ lan: 1, index: m1 - 1, last: true });
    expect(firstDepthOfLan(2)).toBe(m0 + m1 + 1);
  });

  it('repeats the last LAN of config/procedural.yaml for every LAN after it', () => {
    const { lans } = currentConfig();
    const last = lans.length - 1;
    expect(lanLength(last + 1)).toBe(lans[last]!.mines);
    expect(lanLength(last + 5)).toBe(lans[last]!.mines);
    expect(themeOfLan(last + 5).id).toBe(lans[last]!.theme);
  });

  it('gives the first LAN VT-100, the second CGA, the third EGA, the fourth VGA, and the ones after it the classic placeholder', () => {
    expect(themeOfLan(0).id).toBe('VT-100');
    expect(themeOfLan(1).id).toBe('CGA');
    expect(themeOfLan(2).id).toBe('EGA');
    expect(themeOfLan(3).id).toBe('VGA');
    expect(themeOfLan(4).id).toBe('classic');
  });

  it('draws Mine 1 CPU and Comm from VT-100 tiers, with no VRAM or coprocessor before Mine 3', () => {
    expect(hardwareFor(1)[0]!.kind).toBe('cpu');
    expect(hardwareFor(1)[0]!.tier).toBeLessThanOrEqual(4);
    expect(commPortTier(startTech(1))).toBeLessThanOrEqual(5);
    expect(hardwareFor(2).some((m) => m.kind === 'vram')).toBe(false);
    expect(hardwareFor(3).some((m) => m.kind === 'vram')).toBe(true);
    expect(hardwareFor(2).some((m) => m.kind === 'coprocessor')).toBe(false);
    expect(hardwareFor(3).some((m) => m.kind === 'coprocessor')).toBe(true);
    expect(tierFor('vram', 2)).toBeUndefined();
    expect(tierFor('vram', 3)).toBe(0);
    expect(tierFor('coprocessor', 2)).toBeUndefined();
    expect(tierFor('coprocessor', 3)).toBeGreaterThanOrEqual(2);
  });
});

describe('tierFor: a Theme picks the tiers its Mines draw from', () => {
  let stock: GameConfig;
  beforeEach(() => {
    stock = currentConfig();
  });
  afterEach(() => installConfig(stock));

  /** The stock config with one LAN of `mines` Mines whose Theme draws `kind` from `tiers`. */
  const oneLan = (mines: number, devices: Partial<Theme['devices']>) => {
    const theme = { ...stock.themes['VT-100']!, devices: { ...stock.themes['VT-100']!.devices, ...devices } };
    installConfig({ ...stock, themes: { 'VT-100': theme }, lans: [{ theme: 'VT-100', mines }] });
  };

  it('rises from the first tier toward the last across a LAN, within ±1, clamped to the range', () => {
    oneLan(9, { dram: { ladder: 'DRAM', tiers: [2, 10] } });
    // The straight line from 2 to 10 over 9 Mines is one tier a Mine.
    for (let index = 0; index < 9; index++) {
      const tier = tierFor('dram', 1 + index)!;
      expect(Math.abs(tier - (2 + index)), `Mine ${index + 1}`).toBeLessThanOrEqual(1);
      expect(tier).toBeGreaterThanOrEqual(2);
      expect(tier).toBeLessThanOrEqual(10);
    }
  });

  it('holds a type with one tier on it, and keeps a type out before its firstMine', () => {
    oneLan(6, { cpu: { ladder: 'CPUs', tiers: [4, 4] }, vram: { ladder: 'VRAM', tiers: [0, 3], firstMine: 3 } });
    expect([1, 2, 3, 4, 5, 6].map((d) => tierFor('cpu', d))).toEqual([4, 4, 4, 4, 4, 4]);
    expect([1, 2, 3].map((d) => tierFor('vram', d))).toEqual([undefined, undefined, undefined]);
    // From its first Mine on, VRAM's line runs 0 → 3 over the LAN's last three Mines.
    expect(tierFor('vram', 4)!).toBeLessThanOrEqual(1);
    expect(tierFor('vram', 6)!).toBeGreaterThanOrEqual(2);
  });

  it('leaves out a producing type the Theme does not name', () => {
    const { vram: _, ...devices } = stock.themes['VT-100']!.devices;
    const theme = { ...stock.themes['VT-100']!, devices };
    installConfig({ ...stock, themes: { 'VT-100': theme }, lans: [{ theme: 'VT-100', mines: 4 }] });
    expect(hardwareFor(4).map((m) => m.kind)).toEqual(['cpu', 'dram', 'storage', 'coprocessor']);
  });

  it('caps each Mine at 4 producing Devices, always keeping CPU and picking deterministically', () => {
    const seen = new Set<string>();
    for (let depth = 1; depth <= 200; depth++) {
      const hw = hardwareFor(depth);
      expect(hw.length).toBeLessThanOrEqual(4);
      expect(hw.some((m) => m.kind === 'cpu')).toBe(true);
      expect(hardwareFor(depth)).toEqual(hw);
      for (const m of hw) seen.add(m.kind);
    }
    expect([...seen].sort()).toEqual(['coprocessor', 'cpu', 'dram', 'storage', 'vram']);
  });
});

const CURVE_FIXTURE_LANS = [
  { theme: 'VT-100', mines: 4 },
  { theme: 'CGA', mines: 8 },
  { theme: 'EGA', mines: 16 },
  { theme: 'VGA', mines: 32 },
];

describe('Rock curve', () => {
  let stock: GameConfig;
  beforeEach(() => {
    stock = currentConfig();
    installConfig({ ...stock, lans: CURVE_FIXTURE_LANS });
  });
  afterEach(() => installConfig(stock));

  it('raises the Rock curve median 1 Level every Mine', () => {
    expect([1, 2, 3, 4].map(rockMedian)).toEqual([3, 4, 5, 6]);
  });

  it('starts each new LAN a quarter of the way up the last one', () => {
    // LAN 1 runs 3 → 6, so LAN 2 starts at 3.75 and runs 8 Mines to 10.75.
    expect(rockMedian(5)).toBeCloseTo(3.75);
    expect(rockMedian(12)).toBeCloseTo(10.75);
    // LAN 3: 3.75 + (10.75 − 3.75) / 4 = 5.5, then 16 Mines to 20.5.
    expect(rockMedian(13)).toBeCloseTo(5.5);
    expect(rockMedian(28)).toBeCloseTo(20.5);
    // LAN 4: 5.5 + (20.5 − 5.5) / 4 = 9.25, then 32 Mines to 40.25.
    expect(rockMedian(29)).toBeCloseTo(9.25);
    expect(rockMedian(60)).toBeCloseTo(40.25);
  });
});

import { rockLevelCounts, portWidth } from './layout.ts';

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

  it('folds Levels below 1 into Level 1', () => {
    expect(rockLevelCounts(16, 1)).toEqual([
      [1, 11],
      [2, 4],
      [3, 1],
    ]);
  });

  it('widens the port with each LAN, up to 4', () => {
    expect([0, 1, 2, 5].map(portWidth)).toEqual([2, 3, 4, 4]);
  });
});

describe('Encrypted curve median', () => {
  let stock: GameConfig;
  beforeEach(() => {
    stock = currentConfig();
    installConfig({ ...stock, lans: CURVE_FIXTURE_LANS });
  });
  afterEach(() => installConfig(stock));

  it('starts 2.5 Levels above the Rock curve and climbs 1.1 a Mine', () => {
    expect(encryptedMedian(1)).toBeCloseTo(5.5);
    expect(encryptedMedian(4)).toBeCloseTo(8.8);
  });

  it('starts each new LAN a quarter of the way up the last one, like the Rock curve', () => {
    // LAN 1 runs 5.5 → 8.8, so LAN 2 starts at 5.5 + 3 · 1.1 · 0.25 = 6.325.
    expect(encryptedMedian(5)).toBeCloseTo(6.325);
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
      const freshConfig = await import('./gameConfig.ts');
      freshConfig.installConfig({ ...stock, lans: CURVE_FIXTURE_LANS });
      const fresh = await import('./lans.ts');
      return { rock: fresh.rockMedian(depth), encrypted: fresh.encryptedMedian(depth) };
    }

    it('follows the Rock curve\'s first median: FIRST_MEDIAN=4.5 starts the Encrypted curve at 7.0', async () => {
      expect((await mediansWith({ DMD_ROCK_CURVE__FIRST_MEDIAN: '4.5' }, 1)).encrypted).toBeCloseTo(7.0);
      // LAN 2 starts 1.5 higher too: 6.325 + 1.5.
      expect((await mediansWith({ DMD_ROCK_CURVE__FIRST_MEDIAN: '4.5' }, 5)).encrypted).toBeCloseTo(7.825);
    });

    it('follows the Rock curve\'s per-Mine rise: PER_MINE=0.5 climbs 0.6 a Mine', async () => {
      expect((await mediansWith({ DMD_ROCK_CURVE__PER_MINE: '0.5' }, 4)).encrypted).toBeCloseTo(7.3);
    });

    it('moves only the Encrypted curve when an …ABOVE key is set', async () => {
      const higher = await mediansWith({ DMD_ROCK_CURVE__ENCRYPTED_MEDIAN_ABOVE: '2' }, 4);
      expect(higher).toEqual({ rock: expect.closeTo(6), encrypted: expect.closeTo(8.3) });
      const faster = await mediansWith({ DMD_ROCK_CURVE__ENCRYPTED_PER_MINE_ABOVE: '0.25' }, 4);
      expect(faster).toEqual({ rock: expect.closeTo(6), encrypted: expect.closeTo(9.25) });
    });
  });
});
