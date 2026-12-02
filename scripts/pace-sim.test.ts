import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Block, LevelDef } from '@dmd/shared';

/**
 * A small hand-built 6×5 Mine (row-major cell numbers):
 *
 *   ╔══╡▒▒╞══╗   port over columns 2–3 (240 B)
 *   ║ 0  1  2  3  4  5║  R R R R R R      R = 120 B bit-rock holding 30 B
 *   ║ 6  7  8  9 10 11║  R B R R C C      B = a Bug; C = buried 4004 CPU (120 B)
 *   ║12 13 14 15 16 17║  R R K R R R      K = bit-rock holding 2 fork() chips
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
      rock(), { kind: 'bug', species: 'typo-locust', level: 1, revealed: true, stunned: true, chip: 'fork' }, rock(), rock(),
      { kind: 'device', device: 1, role: 'collect', label: -1 }, { kind: 'device', device: 1, role: 'label', label: 0 },
      rock(), rock(), { kind: 'rock', level: 1, size: 120, remaining: 120, loot: { kind: 'chip', chip: 'fork', count: 2 } }, rock(), rock(), rock(),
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

  it('plays the fork() chips and fork() itself with a Bug in the Mine', async () => {
    const r = await sim.simulate(fixture(), 'nearest');
    const text = r.events.map((e) => e.text);
    expect(text).toContain('upgraded fork() to Level 2');
    expect(r.bought).toBeGreaterThan(0);
    expect(r.finished).toBe(true);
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

  // Vitest always defines `import.meta.env`, so only the real tsx run catches client code that
  // reads it without `?.` (#133).
  it('runs under tsx, with no import.meta.env, to the end of its table', { timeout: 60_000 }, async () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const { stdout } = await promisify(execFile)(
      'node_modules/.bin/tsx',
      ['scripts/pace-sim.ts', '1', '1', '--strategy', 'port-rush'],
      { cwd: root },
    );
    expect(stdout).toMatch(/^\| 1 \| port-rush \| \d+:\d\d \|/m);
  });
});
