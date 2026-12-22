import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  bufferCap,
  chipsToUpgrade,
  deviceModels,
  deviceRate,
  dwarfPrice,
  getDeviceModel,
  ladder,
  modelAt,
  topTier,
} from './devices.ts';
import { chipName } from './chips.ts';
import type { LadderDevice } from './deviceLadders.ts';
import { currentConfig, installConfig, type GameConfig } from './gameConfig.ts';

describe('economy', () => {
  it('needs more chips for each upgrade', () => {
    expect([1, 2, 3, 4, 5].map(chipsToUpgrade)).toEqual([2, 3, 5, 7, 11]);
  });

  it('makes higher device levels produce more', () => {
    const cpu = ladder('cpu')[0]!;
    expect(deviceRate(cpu, 2)).toBeGreaterThan(deviceRate(cpu, 1));
  });

  it('raises the price of each dwarf', () => {
    expect(dwarfPrice(1)).toBeGreaterThan(dwarfPrice(0));
  });

  it('has unique ids', () => {
    expect(new Set(deviceModels().map((m) => m.id)).size).toBe(deviceModels().length);
    expect(chipName('storage:8-80-kb-floppy')).toBe('8″ 80 kB Floppy chip');
  });

  it('preserves Buffer duration across Levels and keeps default-buffer Devices at 300 s', () => {
    const ladders = currentConfig().ladders;
    for (const m of deviceModels()) {
      if (m.kind === 'forge') continue;
      const rawLadder = ladders[m.kind]!;
      const raw = rawLadder.devices.find((d) => d.id === m.id)!;
      for (const level of [1, 4, 9]) {
        expect(bufferCap(m, level) / deviceRate(m, level)).toBeCloseTo(m.buffer / m.fillRate, 6);
        if (raw.fillRate === undefined && raw.buffer === undefined) {
          expect(bufferCap(m, level)).toBeCloseTo(deviceRate(m, level) * (rawLadder.baseBuffer / rawLadder.baseFillRate), 6);
        }
      }
    }
  });
});

describe('a ladder with overrides and shared tiers', () => {
  let stock: GameConfig;
  beforeEach(() => {
    stock = currentConfig();
  });
  afterEach(() => installConfig(stock));

  /** Installs the stock config with its CPU ladder's devices replaced by `devices`. */
  const useCpus = (devices: LadderDevice[]) =>
    installConfig({ ...stock, ladders: { ...stock.ladders, cpu: { ...stock.ladders.cpu!, devices } } });
  const cpu = (id: string, tier: number, more: Partial<LadderDevice> = {}): LadderDevice => ({ id, name: id, pun: 'p', tier, weight: 1, ...more });

  it("takes a device's own Level 1 fill rate and Buffer over the ladder's, with the same Level growth", () => {
    useCpus([cpu('a', 0), cpu('b', 1, { fillRate: 5, buffer: 7 })]);
    const a = getDeviceModel('a');
    const b = getDeviceModel('b');
    // CPUs.yaml: baseFillRate 1, baseBuffer 300, doubling per tier.
    expect([a.fillRate, a.buffer]).toEqual([1, 300]);
    expect([deviceRate(b, 1), bufferCap(b, 1)]).toEqual([5, 7]);
    expect([deviceRate(b, 3), bufferCap(b, 3)]).toEqual([5 * 1.5 ** 2, 7 * 1.5 ** 2]);
  });

  it('picks among models sharing a tier by weight, and clamps a tier to the ladder', () => {
    useCpus([cpu('a', 0), cpu('b', 1, { weight: 1 }), cpu('c', 1, { weight: 3 })]);
    expect(ladder('cpu').map((m) => m.id)).toEqual(['a', 'b', 'c']);
    expect(topTier('cpu')).toBe(1);
    expect(modelAt('cpu', 1, 0.24).id).toBe('b');
    expect(modelAt('cpu', 1, 0.26).id).toBe('c');
    expect(modelAt('cpu', 9, 0).id).toBe('b');
    expect(modelAt('cpu', -1, 0.99).id).toBe('a');
  });
});
