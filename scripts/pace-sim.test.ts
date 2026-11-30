import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Block, LevelDef } from '@dmd/shared';

/**
 * A small hand-built 6×5 Mine (row-major cell numbers):
 *
 *   ╔══╡▒▒╞══╗   port over columns 2–3 (240 B)
 *   ║ 0  1  2  3  4  5║  R R R R R R      R = 120 B bit-rock holding 30 B
 *   ║ 6  7  8  9 10 11║  R M R R C C      M = a 2-tap Bug holding 2 fork() chips; C = buried 4004 CPU (120 B)
 *   ║12 13 14 15 16 17║  R R R R R R
 *   ║18 19 20 21 22 23║  F F . . . .      F = fork(), uncovered
 *   ║24 25 26 27 28 29║  F F . . . .
 *   ╚═══╡ ╞══╝   Entry under column 3 → dwarves arrive on cell 27
 */
const rock = (): Block => ({ kind: 'rock', level: 1, size: 120, remaining: 120, loot: { kind: 'bytes', amount: 30 } });
const empty = (): Block => ({ kind: 'empty' });
const fork = (role: 'collect' | 'upgrade' | 'label', label = -1): Block => ({ kind: 'device', device: 0, role, label });

function fixture(): LevelDef {
  return {
    depth: 1,
    computer: 0,
    computerIndex: 0,
    seed: 1,
    width: 6,
    height: 5,
    entry: 3,
    blocks: [
      rock(), rock(), rock(), rock(), rock(), rock(),
      rock(), { kind: 'monster', monster: 'bug', hp: 2, loot: { kind: 'chip', chip: 'fork', count: 2 } }, rock(), rock(),
      { kind: 'device', device: 1, role: 'collect', label: -1 }, { kind: 'device', device: 1, role: 'label', label: 0 },
      rock(), rock(), rock(), rock(), rock(), rock(),
      fork('collect'), fork('upgrade'), empty(), empty(), empty(), empty(),
      fork('label', 0), fork('label', 1), empty(), empty(), empty(), empty(),
    ],
    devices: [
      { id: 0, model: 'fork', x: 0, y: 3, w: 2, h: 2, buried: false, level: 0, size: 0 },
      { id: 1, model: 'cpu:4004-cpu', x: 4, y: 1, w: 2, h: 1, buried: true, level: 1, size: 120 },
    ],
    exit: { kind: 'port', x: 2, width: 2, level: 1, size: 240 },
    theme: {
      name: 'Test',
      style: 'crt',
      palette: { rock: '#000', rockDark: '#000', accent: '#0f0' },
      glyphs: {
        rock: ['▓', '▒', '░'], encrypted: ['╬'], item: '¤', dwarf: ['☺'],
        wall: { h: '═', v: '║', tl: '╔', tr: '╗', bl: '╚', br: '╝' },
        gapL: '╡', gapR: '╞', portBuried: '▒', portOpen: ' ',
        collect: '⇩', spawn: '+', upgrade: '⇧',
      },
    },
  };
}

const sim = await import('./pace-sim.ts');

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('pace-sim', () => {
  it.each(sim.STRATEGIES)('digs out the port of a small Mine with %s', async (strategy) => {
    const r = await sim.simulate(fixture(), strategy);
    expect(r.finished).toBe(true);
    expect(r.seconds).toBeGreaterThan(0);
    expect(r.dwarves.length).toBeGreaterThan(0);
    expect(r.bytesEarned).toBeGreaterThan(0);
    expect(r.busy).toBeGreaterThan(0);
    expect(r.busy).toBeLessThanOrEqual(1);
    expect(r.events.at(-1)?.text).toBe('dug out the port');
  });

  it('gives the same result every run', async () => {
    const a = await sim.simulate(fixture(), 'port-rush');
    const b = await sim.simulate(fixture(), 'port-rush');
    expect(b).toEqual(a);
  });

  it('plays the Monster, the fork() chips and fork() itself', async () => {
    const r = await sim.simulate(fixture(), 'monster-hunter');
    const text = r.events.map((e) => e.text);
    expect(text).toContain('squashed a bug in cell 7');
    expect(text).toContain('upgraded fork() to Level 2');
    expect(r.bought).toBeGreaterThan(0);
  });

  it('follows env overrides, as the game does', async () => {
    const before = await sim.simulate(fixture(), 'nearest');
    vi.stubEnv('DMD_DIG_CURVE__BASE_SECONDS', '5');
    vi.resetModules();
    const tuned = await import('./pace-sim.ts');
    const after = await tuned.simulate(fixture(), 'nearest');
    expect(after.finished).toBe(true);
    expect(after.seconds).toBeLessThan(before.seconds);
  });

  it('stops at the cap and says it did not finish', async () => {
    vi.stubEnv('DMD_PACE_SIM__CAP_SECONDS', '10');
    vi.resetModules();
    const capped = await import('./pace-sim.ts');
    const r = await capped.simulate(fixture(), 'port-rush');
    expect(r.finished).toBe(false);
    expect(r.seconds).toBe(10);
    expect(capped.resultRows([r])[2]).toContain('did not finish (0:10)');
  });

  it('reads depths, a strategy and --log from the command line', () => {
    expect(sim.parseArgs([])).toEqual({ from: 1, to: 1, strategies: [...sim.STRATEGIES], log: false });
    expect(sim.parseArgs(['2', '5', '--strategy', 'port-rush', '--log'])).toEqual({
      from: 2,
      to: 5,
      strategies: ['port-rush'],
      log: true,
    });
    expect(() => sim.parseArgs(['--strategy', 'yolo'])).toThrow('--strategy');
  });
});
