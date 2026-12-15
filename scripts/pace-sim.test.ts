import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Block, MineDef } from '@dmd/shared';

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

function fixture(): MineDef {
  return {
    depth: 1,
    lan: 0,
    lanIndex: 0,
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
      id: 'test',
      font: ['monospace'],
      inks: { normal: '#0f0' },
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

  it('reads depths, a strategy, --seeds and --log from the command line', () => {
    expect(sim.parseArgs([])).toEqual({ from: 1, to: 1, strategies: [...sim.STRATEGIES], seeds: 10, log: false });
    expect(sim.parseArgs(['2', '5', '--strategy', 'port-rush', '--seeds', '3', '--log'])).toEqual({
      from: 2,
      to: 5,
      strategies: ['port-rush'],
      seeds: 3,
      log: true,
    });
    expect(() => sim.parseArgs(['--strategy', 'yolo'])).toThrow('--strategy');
    expect(() => sim.parseArgs(['--seeds', '0'])).toThrow('--seeds');
    expect(() => sim.parseArgs(['--seeds', 'abc'])).toThrow('--seeds');
  });

  // Vitest always defines `import.meta.env`, so only the real tsx run catches client code that
  // reads it without `?.` (#133).
  it('runs under tsx, with no import.meta.env, to the end of its table', { timeout: 60_000 }, async () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const { stdout } = await promisify(execFile)(
      'node_modules/.bin/tsx',
      ['scripts/pace-sim.ts', '1', '1', '--strategy', 'port-rush', '--seeds', '1'],
      { cwd: root },
    );
    expect(stdout).toMatch(/^\| 1 \| port-rush \| \d+:\d\d \|/m);
  });
});

describe('pace-sim chained Mines, Comm ports, and combat metrics', () => {
  const mine2Fixture = (overrides: Partial<MineDef> = {}): MineDef => ({
    ...fixture(),
    depth: 2,
    lan: 0,
    lanIndex: 1,
    blocks: [
      rock(), rock(), rock(), rock(), rock(), rock(),
      rock(), rock(), rock(), rock(), rock(), rock(),
      rock(), rock(), rock(), rock(), rock(), rock(),
      fork('collect'), fork('upgrade'), empty(), empty(), empty(), empty(),
      fork('label', 0), fork('label', 1), empty(), empty(), empty(), empty(),
    ],
    devices: [{ id: 0, model: 'fork', x: 0, y: 3, w: 2, h: 2, buried: true, level: 0, size: 0 }],
    exit: { kind: 'port', x: 2, width: 2, level: 1, size: 120 },
    ...overrides,
  });

  it('chains Mines, carries over state, upgrades/rewires Comm port, and walks fitting dwarves into depth + 1', async () => {
    // Mine 1 has a bit-rock with a 300-bps chip (so it can upgrade Comm port to L2, room for 2)
    // and we put it on the port-rush path so it gets picked up before uncovering the port.
    const m1 = fixture();
    m1.blocks[15] = { kind: 'rock', level: 1, size: 120, remaining: 120, loot: { kind: 'chip', chip: 'comm:serial-1200', count: 2 } };
    const m2 = mine2Fixture();

    const results = await sim.simulateChain([m1, m2], 'port-rush', 0);
    expect(results).toHaveLength(2);
    const r1 = results[0]!;
    const r2 = results[1]!;
    expect(r1.depth).toBe(1);
    expect(r1.finished).toBe(true);
    expect(r1.stuck).toBe(false);
    expect(r1.port.upgraded || r1.port.rewired).toBe(true);
    expect(r1.sentThrough.length).toBeGreaterThan(0);
    expect(r1.uncoverDwarves.length).toBeGreaterThan(0);
    expect(r2.depth).toBe(2);
    expect(r2.finished).toBe(true);
    expect(r2.seconds).toBeGreaterThan(0);
  });

  it('stops promptly and reports stuck when no dwarf fits Comm port, forkLevel > bandwidth, and no rocks/Bugs remain', async () => {
    // 3×3 Mine with only one corridor (col 2): cell 5 (50 B) -> buys d2; d2 waits while d1 digs
    // cell 2 (2 fork() chips); when cell 2 breaks, d1 and d2 are both idle and merge to L2, fork()
    // upgrades to L2 (> Bandwidth L1), and the L2 dwarf digs the comm:serial-300 port -> stuck!
    const m1: MineDef = {
      ...fixture(),
      width: 3,
      height: 3,
      entry: 2,
      blocks: [
        fork('collect'), fork('upgrade'), { kind: 'rock', level: 1, size: 60, remaining: 60, loot: { kind: 'chip', chip: 'fork', count: 2 } },
        fork('label', 0), fork('label', 1), { kind: 'rock', level: 1, size: 60, remaining: 60, loot: { kind: 'bytes', amount: 50 } },
        empty(), empty(), empty(),
      ],
      devices: [{ id: 0, model: 'fork', x: 0, y: 0, w: 2, h: 2, buried: false, level: 0, size: 0 }],
      exit: { kind: 'port', x: 2, width: 1, level: 1, size: 60, tech: 'comm:serial-300' },
    };
    const m2 = mine2Fixture();

    const results = await sim.simulateChain([m1, m2], 'port-rush', 0);
    // If Mine 1 got stuck, it should stop before capSeconds (14400s) and NOT run Mine 2.
    expect(results[0]!.finished).toBe(false);
    expect(results[0]!.stuck).toBe(true);
    expect(results[0]!.seconds).toBeLessThan(600);
    expect(results).toHaveLength(1);
  });

  it('crosses a USB port with sneakernet when depth < to and stops when depth === to', async () => {
    const m1: MineDef = {
      ...fixture(),
      exit: { kind: 'usb', x: 2, width: 2, level: 1, size: 60 },
    };
    const m2 = mine2Fixture({ lan: 1, lanIndex: 0, exit: { kind: 'usb', x: 2, width: 2, level: 1, size: 60 } });

    const results = await sim.simulateChain([m1, m2], 'port-rush', 0);
    expect(results).toHaveLength(2);
    expect(results[0]!.finished).toBe(true);
    expect(results[0]!.port.kind).toBe('usb');
    expect(results[1]!.finished).toBe(true);
    expect(results[1]!.port.kind).toBe('usb');
  });

  it('tracks combat fights, crashes, levelsLost, and logs crashes distinctly from merges', async () => {
    const m1 = fixture();
    // Put a high-level Bug right above the Entry (cell 21, above 27) so combat is guaranteed.
    m1.blocks[21] = { kind: 'bug', species: 'typo-locust', level: 10, revealed: true, stunned: false, chip: 'fork' };
    const r = await sim.simulate(m1, 'port-rush');
    expect(r.fights).toBeGreaterThan(0);
    expect(r.crashes).toBeGreaterThan(0);
    expect(r.levelsLost).toBeGreaterThanOrEqual(r.crashes);
    const crashLogs = r.events.filter((e) => e.text.includes('crashed'));
    expect(crashLogs.length).toBeGreaterThan(0);
  });

  it('aggregates multi-seed chains and formats the main table, chain totals, and per-depth breakdown', async () => {
    const m1 = fixture();
    const m2 = mine2Fixture();
    const chain0 = await sim.simulateChain([m1, m2], 'port-rush', 0);
    const chain1 = await sim.simulateChain([m1, m2], 'port-rush', 1);
    const summary = sim.formatSummary([chain0, chain1]);
    const text = summary.join('\n');

    expect(text).toContain('| Depth | Strategy | Port | Fights | Crashes | Levels lost | Bought | Bytes earned | Busy |');
    expect(text).toContain('Total chain time');
    expect(text).toContain('port-rush');
    expect(text).toContain('Uncover dwarves (seed 0 of 2):');
    expect(text).toContain('Port (seed 0 of 2):');
    expect(text).toContain('Sent through (seed 0 of 2):');
    expect(text).toContain('Device upgrades:');
  });
});
