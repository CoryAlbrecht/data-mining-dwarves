import { afterEach, describe, expect, it, vi } from 'vitest';
import { chipName } from './chips.ts';
import {
  COMM_PORT_TECHS,
  commPortBandwidth,
  commPortCapacity,
  commPortTechAt,
  commPortTier,
  nextCommPortTech,
} from './commPort.ts';
import { startTech } from './layout.ts';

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
    expect(COMM_PORT_TECHS).toHaveLength(13);
    expect(new Set(COMM_PORT_TECHS.map((t) => t.id)).size).toBe(13);
    expect(chipName('comm:serial-1200')).toBe('1200 bps Serial Port chip');
    expect(chipName('comm:gigabit')).toBe('Gigabit Ethernet chip');
  });

  it('rewire through every technology in order, then stop', () => {
    const walked = [COMM_PORT_TECHS[0].id as string];
    for (let t = nextCommPortTech(COMM_PORT_TECHS[0].id); t; t = nextCommPortTech(t.id)) walked.push(t.id);
    expect(walked).toEqual(COMM_PORT_TECHS.map((t) => t.id));
    expect(commPortTier('comm:gigabit')).toBe(12);
    expect(commPortTechAt(99)).toBe('comm:gigabit');
  });

  it('start one technology further along per Computer: C1 at 300 bps, C2 at 1200 bps, C3 at 2400 bps', () => {
    expect([0, 1, 2].map((c) => startTech(c))).toEqual(['comm:serial-300', 'comm:serial-1200', 'comm:serial-2400']);
  });
});
