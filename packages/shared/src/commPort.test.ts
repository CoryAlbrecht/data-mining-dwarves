import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chipName } from './chips.ts';
import {
  commPortBandwidth,
  commPortBandwidthOf,
  commPortCapacity,
  commPortCapacityOf,
  commPortTechAt,
  commPortTechs,
  commPortTier,
  nextCommPortTech,
} from './commPort.ts';
import type { LadderDevice } from './deviceLadders.ts';
import { currentConfig, installConfig, type GameConfig } from './gameConfig.ts';
import { startTech } from './lans.ts';

describe('Comm port formulas', () => {
  // The ticket's table (#178): capacity / Bandwidth by tier and Level, at the defaults.
  const expected: [tier: number, byLevel: Record<number, [capacity: number, bandwidth: number]>][] = [
    [0, { 1: [1, 1], 3: [2, 1], 5: [3, 2], 8: [5, 4], 10: [6, 7] }],
    [1, { 1: [2, 2], 3: [3, 3], 5: [4, 4], 8: [5, 9], 10: [6, 14] }],
    [8, { 1: [5, 9], 3: [6, 14], 5: [7, 21], 8: [9, 42], 10: [10, 67] }],
    [12, { 1: [7, 13], 3: [8, 20], 5: [9, 31], 8: [11, 61], 10: [12, 96] }],
  ];

  it.each(expected)('gives tier %i the capacity and Bandwidth of the defaults table', (tier, byLevel) => {
    for (const [level, [capacity, bandwidth]] of Object.entries(byLevel)) {
      expect(commPortCapacity(Number(level), tier), `capacity at L${level}`).toBe(capacity);
      expect(commPortBandwidth(Number(level), tier), `Bandwidth at L${level}`).toBe(bandwidth);
    }
  });

  describe('with overrides', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.resetModules();
    });

    it('reads COMM_PORT', async () => {
      vi.stubEnv('DMD_COMM_PORT__CAPACITY_DIVISOR', '1');
      vi.stubEnv('DMD_COMM_PORT__BANDWIDTH_GROWTH', '2');
      vi.resetModules();
      const m = await import('./commPort.ts');
      expect(m.commPortCapacity(1, 0)).toBe(3);
      expect(m.commPortBandwidth(3, 1)).toBe(8);
    });
  });
});

describe('Comm Port Technologies', () => {
  it('are 13, each with its own chip', () => {
    expect(commPortTechs()).toHaveLength(13);
    expect(new Set(commPortTechs().map((t) => t.id)).size).toBe(13);
    expect(chipName('comm:serial-1200')).toBe('1200 bps Serial Port chip');
    expect(chipName('comm:gigabit')).toBe('Gigabit Ethernet chip');
  });

  it('rewire through every tier in order, then stop', () => {
    const walked = [commPortTechs()[0]!.id];
    for (let t = nextCommPortTech(walked[0]!); t; t = nextCommPortTech(t.id)) walked.push(t.id);
    expect(walked.map(commPortTier)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(walked.at(-1)).toBe('comm:serial-115200');
    expect(commPortTier('comm:gigabit')).toBe(6);
    expect(commPortTechAt(99)).toBe('comm:serial-115200');
  });

  it("start each Mine at a technology from its Theme's Comm tiers", () => {
    for (const d of [1, 2, 3, 4]) {
      const tier = commPortTier(startTech(d));
      expect(tier).toBeGreaterThanOrEqual(0);
      expect(tier).toBeLessThanOrEqual(5);
    }
    for (const d of [5, 6, 7, 8, 9, 10, 11, 12]) {
      const tier = commPortTier(startTech(d));
      expect(tier).toBeGreaterThanOrEqual(1);
      expect(tier).toBeLessThanOrEqual(3);
    }
  });
});

describe('a Comm ladder with overrides and shared tiers', () => {
  let stock: GameConfig;
  beforeEach(() => {
    stock = currentConfig();
  });
  afterEach(() => installConfig(stock));

  /** Installs the stock config with its Comm ladder's devices replaced by `devices`. */
  const useComm = (devices: LadderDevice[]) =>
    installConfig({ ...stock, ladders: { ...stock.ladders, comm: { ...stock.ladders.comm, devices } } });
  const tech = (id: string, tier: number, more: Partial<LadderDevice> = {}): LadderDevice => ({
    id,
    name: id,
    pun: 'p',
    tier,
    weight: 1,
    speed: '1 bps',
    ...more,
  });

  it("takes a technology's own Level 1 capacity and Bandwidth over its tier's, and grows them per Level", () => {
    useComm([tech('a', 0), tech('b', 1, { capacity: 4, bandwidth: 10 })]);
    const port = (id: string, level: number) => ({ tech: id, level, duplex: false, passed: 0 });
    // Without overrides, the tier's formula.
    expect(commPortCapacityOf(port('a', 3))).toBe(commPortCapacity(3, 0));
    expect(commPortBandwidthOf(port('a', 3))).toBe(commPortBandwidth(3, 0));
    // capacity 4 at L1, growing as tier 1's does (2, 2, 3, 4 at L1, 2, 3, 5); Bandwidth 10 · 1.25^(L−1).
    expect([1, 2, 3, 5].map((l) => commPortCapacityOf(port('b', l)))).toEqual([4, 4, 5, 6]);
    expect([1, 2, 3].map((l) => commPortBandwidthOf(port('b', l)))).toEqual([10, 12, 15]);
    // An override equal to its tier's own Level 1 value changes nothing at any Level.
    useComm([tech('a', 0, { capacity: commPortCapacity(1, 0) })]);
    for (const l of [1, 2, 3, 4, 7]) expect(commPortCapacityOf(port('a', l))).toBe(commPortCapacity(l, 0));
  });

  it('picks among technologies sharing a tier by weight, and always rewires the same way', () => {
    useComm([tech('a', 0), tech('b', 1, { weight: 1 }), tech('c', 1, { weight: 3 })]);
    expect(commPortTechAt(1, 0.2)).toBe('b');
    expect(commPortTechAt(1, 0.3)).toBe('c');
    expect(commPortTechAt(5, 0.9)).toBe('c');
    const next = nextCommPortTech('a')!.id;
    expect(['b', 'c']).toContain(next);
    expect(nextCommPortTech('a')!.id).toBe(next);
    expect(nextCommPortTech('b')).toBeUndefined();
  });

  it('can start above tier 0, clamping lower tiers to its lowest', () => {
    useComm([tech('x', 2), tech('y', 3)]);
    expect(commPortTechAt(0)).toBe('x');
    expect(commPortTier('y')).toBe(3);
  });
});
