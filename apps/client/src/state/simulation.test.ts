import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deviceRate, getDeviceModel } from '@dmd/shared';

vi.mock('../api/client.ts', async () => {
  const { fixture } = await import('./testMine.ts');
  return { api: { level: async (depth: number) => fixture(depth) } };
});

const { loadLevel } = await import('./actions.ts');
const { TEST_CPU_ID } = await import('./testMine.ts');
const { resetTimers, speedFromQuery, tick } = await import('./simulation.ts');
const { bytes, dwarves, levelAt, levels } = await import('./world.ts');

beforeEach(async () => {
  resetTimers();
  levels.value = [];
  dwarves.value = [];
  bytes.value = 0;
  await loadLevel(1);
});

describe('speedFromQuery: the dev fast-forward a page asks for', () => {
  it('reads ?speed=N in Dev mode', () => {
    expect(speedFromQuery('?speed=20', true)).toBe(20);
  });

  it('runs at 1 with no speed, or one that is not a positive number', () => {
    expect(speedFromQuery('', true)).toBe(1);
    expect(speedFromQuery('?speed=fast', true)).toBe(1);
    expect(speedFromQuery('?speed=-3', true)).toBe(1);
  });

  it('always runs at 1 in production', () => {
    expect(speedFromQuery('?speed=20', false)).toBe(1);
  });
});

describe('a cron job empties a full Buffer', () => {
  // The fixture's 4004 CPU at Level 1: its Buffer holds 300 s of output.
  const cpu = getDeviceModel(TEST_CPU_ID);
  const rate = deviceRate(cpu, 1);
  const cap = rate * 300;

  beforeEach(() => {
    const lvl = levelAt(1)!;
    lvl.devices.value = [{ buried: false, remaining: 0 }];
    lvl.buffers.value = [0];
    lvl.automated.value = [0];
  });

  it('fills the Buffer below the cap without earning', () => {
    tick(100);
    expect(levelAt(1)!.buffers.value[0]).toBeCloseTo(rate * 100);
    expect(bytes.value).toBe(0);
  });

  it('earns exactly the cap when the Buffer fills, and keeps the overflow', () => {
    tick(250);
    tick(100);
    expect(bytes.value).toBeCloseTo(cap);
    expect(levelAt(1)!.buffers.value[0]).toBeCloseTo(rate * 50);
  });

  it('earns every full Buffer over a long stretch and leaves the remainder', () => {
    tick(1000);
    expect(bytes.value).toBeCloseTo(cap * 3);
    expect(levelAt(1)!.buffers.value[0]).toBeCloseTo(rate * 100);
  });

  it('leaves a Device with no cron job capped at a full Buffer', () => {
    levelAt(1)!.automated.value = [];
    tick(1000);
    expect(bytes.value).toBe(0);
    expect(levelAt(1)!.buffers.value[0]).toBeCloseTo(cap);
  });
});
