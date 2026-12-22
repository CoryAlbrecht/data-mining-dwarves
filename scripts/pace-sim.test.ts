import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ladder, type Block, type MineDef } from '@dmd/shared';

const TEST_CPU_ID = ladder('cpu')[0]!.id;
import type { PaceResult } from './pace-sim.ts';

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
      { id: 1, model: TEST_CPU_ID, x: 4, y: 1, w: 2, h: 1, buried: true, level: 1, size: 120 },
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
    expect(r.chipsUsed['fork() chip']).toBe(2);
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

  it('moves blocking non-fitting dwarves out of a 1-wide corridor so a fitting dwarf can cross', async () => {
    // 4×3 Mine: col 3 (cells 3, 7, 11) is a 1-wide corridor; cells 9 and 10 at the bottom are open.
    // d1 digs cell 7 (50 B -> buys d2), merges with d2 to L2 (exceeds comm:serial-300 L1),
    // digs cell 3 (50 B -> buys d3 L1 at entry 11) and uncovers the port while L2 sits in the corridor.
    // L2 must step out of the corridor (to 10/9) so d3 (L1) can reach EXIT and cross into Mine 2.
    const m1: MineDef = {
      ...fixture(),
      width: 4,
      height: 3,
      entry: 3,
      blocks: [
        fork('collect'), fork('upgrade'), rock(), { kind: 'rock', level: 1, size: 120, remaining: 120, loot: { kind: 'bytes', amount: 80 } },
        fork('label', 0), fork('label', 1), empty(), { kind: 'rock', level: 1, size: 60, remaining: 60, loot: { kind: 'bytes', amount: 50 } },
        empty(), empty(), empty(), empty(),
      ],
      devices: [{ id: 0, model: 'fork', x: 0, y: 0, w: 2, h: 2, buried: false, level: 0, size: 0 }],
      exit: { kind: 'port', x: 3, width: 1, level: 1, size: 60, tech: 'comm:serial-300' },
    };
    const m2 = mine2Fixture();

    const results = await sim.simulateChain([m1, m2], 'port-rush', 0);
    expect(results).toHaveLength(2);
    expect(results[0]!.finished).toBe(true);
    expect(results[0]!.stuck).toBe(false);
    expect(results[0]!.sentThrough).toEqual([1]);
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
    expect(r.reboots).toBeGreaterThan(0);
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

  it('records def.seed and chipsGained from both Item pickups and Bug defeats', async () => {
    const m1 = fixture();
    m1.seed = 5;
    // Cell 14 (on port-rush path 27->26->20->14->8->2) has 1200-bps chips;
    // stepping onto 14 attacks the stunned L1 Bug at cell 13 (4004 CPU chips).
    m1.blocks[13] = { kind: 'bug', species: 'typo-locust', level: 1, revealed: true, stunned: true, chip: TEST_CPU_ID };
    m1.blocks[14] = { kind: 'rock', level: 1, size: 120, remaining: 120, loot: { kind: 'chip', chip: 'comm:serial-1200', count: 1 } };

    const r = await sim.simulate(m1, 'port-rush', 0);
    expect(r.seed).toBe(5);
    expect(r.chipsGained['4004 CPU chip']).toBeGreaterThanOrEqual(2);
    expect(r.chipsGained['1200 bps Serial Port chip']).toBeGreaterThanOrEqual(1);
  });

  it('attacks a reachable revealed Bug immediately even when off the port-rush path', async () => {
    vi.stubEnv('DMD_PACE_SIM__CAP_SECONDS', '5');
    vi.resetModules();
    const capped = await import('./pace-sim.ts');
    const m1 = fixture();
    // Cell 29 is bottom-right (reachable via 27 -> 28), off the port-rush path (27 -> 26 -> 20 -> 14 -> 8 -> 2).
    m1.blocks[29] = { kind: 'bug', species: 'typo-locust', level: 1, revealed: true, stunned: true, chip: TEST_CPU_ID };

    const r = await capped.simulate(m1, 'port-rush', 0);
    expect(r.fights).toBeGreaterThan(0);
    expect(r.chipsGained['4004 CPU chip']).toBeGreaterThanOrEqual(2);
  });

  it('installs cron job chips on the highest-output uncovered non-automated Device and records chipsUsed', async () => {
    const m1 = fixture();
    // Uncover the 4004 CPU at (4, 1) so it is eligible for automation, and drop a cron job chip on cell 14.
    m1.devices[1] = { id: 1, model: TEST_CPU_ID, x: 4, y: 1, w: 2, h: 1, buried: false, level: 1, size: 0 };
    m1.blocks[14] = { kind: 'rock', level: 1, size: 120, remaining: 120, loot: { kind: 'chip', chip: 'cron', count: 1 } };

    const r = await sim.simulate(m1, 'port-rush', 0);
    expect(r.chipsGained['cron job']).toBe(1);
    expect(r.chipsUsed['cron job']).toBe(1);
    expect(r.events.some((e) => e.text.includes('automated 4004 CPU'))).toBe(true);
  });

  it('records Comm port rewire and upgrade chip costs in chipsUsed', async () => {
    const m1 = fixture();
    // Port-rush path is 27 -> 26 -> 20 -> 14 -> 8 -> 2 -> EXIT; Mine 1 starts at 1200 bps, so 2400 bps rewires it.
    m1.blocks[14] = { kind: 'rock', level: 1, size: 120, remaining: 120, loot: { kind: 'chip', chip: 'comm:serial-2400', count: 2 } };

    const r = await sim.simulate(m1, 'port-rush', 0);
    expect(r.port.rewired).toBe(true);
    expect(r.chipsUsed['2400 bps Serial Port chip']).toBe(2);

    // Also verify upgrade-only case: 2 × 1200 bps chips upgrade L1 -> L2.
    const m2 = fixture();
    m2.blocks[14] = { kind: 'rock', level: 1, size: 120, remaining: 120, loot: { kind: 'chip', chip: 'comm:serial-1200', count: 2 } };
    const r2 = await sim.simulate(m2, 'port-rush', 0);
    expect(r2.port.upgraded).toBe(true);
    expect(r2.chipsUsed['1200 bps Serial Port chip']).toBe(2);
  });

  it('sorts main table and per-Mine breakdown by strategy then depth, and reports seed and averaged chipsGained', () => {
    const base = (overrides: Partial<PaceResult>): PaceResult => ({
      depth: 1,
      seed: 101,
      strategy: 'nearest',
      finished: true,
      stuck: false,
      seconds: 60,
      dwarves: [2],
      uncoverDwarves: [2],
      sentThrough: [2],
      port: { kind: 'port', tech: 'comm:serial-300', level: 1, upgraded: false, rewired: false },
      deviceUpgrades: {},
      chipsGained: {},
      chipsUsed: {},
      bought: 1,
      bytesEarned: 100,
      busy: 0.1,
      fights: 0,
      crashes: 0,
      levelsLost: 0,
      reboots: 0,
      events: [],
      ...overrides,
    });

    const chains: PaceResult[][] = [
      // Pass port-rush before nearest to verify canonical STRATEGIES order.
      [
        base({
          depth: 1,
          seed: 101,
          strategy: 'port-rush',
          port: { kind: 'port', tech: 'comm:serial-1200', level: 5, upgraded: true, rewired: false },
          chipsGained: { 'fork() chip': 2, '4004 CPU chip': 1 },
          chipsUsed: { 'fork() chip': 2 },
          levelsLost: 3,
          reboots: 1,
        }),
        base({ depth: 2, seed: 202, strategy: 'port-rush', chipsGained: { 'fork() chip': 4 }, chipsUsed: { 'fork() chip': 3 } }),
      ],
      [
        base({ depth: 1, seed: 101, strategy: 'port-rush', chipsGained: { 'fork() chip': 1 }, levelsLost: 2, reboots: 0 }),
        base({ depth: 2, seed: 202, strategy: 'port-rush', chipsGained: {} }),
      ],
      [
        base({ depth: 1, seed: 101, strategy: 'nearest', chipsGained: {} }),
        base({ depth: 2, seed: 202, strategy: 'nearest', chipsGained: { '1200 bps Serial Port chip': 3 } }),
      ],
    ];

    const lines = sim.formatSummary(chains);
    const tableRows = lines.filter((l) => l.startsWith('| ') && !l.startsWith('| Depth') && !l.startsWith('| ---:'));
    expect(tableRows.map((l) => l.split('|').slice(1, 3).map((s) => s.trim()))).toEqual([
      ['1', 'nearest'],
      ['2', 'nearest'],
      ['1', 'port-rush'],
      ['2', 'port-rush'],
    ]);

    const breakdownHeaders = lines.filter((l) => l.startsWith('Mine '));
    expect(breakdownHeaders).toEqual([
      'Mine 1 (nearest, seed 101):',
      'Mine 2 (nearest, seed 202):',
      'Mine 1 (port-rush, seed 101):',
      'Mine 2 (port-rush, seed 202):',
    ]);

    const portLines = lines.filter((l) => l.startsWith('  Port'));
    expect(portLines).toEqual([
      '  Port: 300 bps Serial Port L1 (max 1 dwarf, max L1)',
      '  Port: 300 bps Serial Port L1 (max 1 dwarf, max L1)',
      '  Port (seed 0 of 2): 1200 bps Serial Port L5 (upgraded, max 4 dwarves, max L4)',
      '  Port (seed 0 of 2): 300 bps Serial Port L1 (max 1 dwarf, max L1)',
    ]);

    const lossLines = lines.filter((l) => l.startsWith('  Combat losses:'));
    expect(lossLines).toEqual([
      '  Combat losses: 0 levels lost, 0 reboots',
      '  Combat losses: 0 levels lost, 0 reboots',
      '  Combat losses: 2.5 levels lost, 0.5 reboots',
      '  Combat losses: 0 levels lost, 0 reboots',
    ]);

    const chipLines = lines.filter((l) => l.startsWith('  Chips gained:') || l.startsWith('    '));
    expect(chipLines).toEqual([
      '  Chips gained: none',
      '  Chips gained:',
      '    1200 bps Serial Port chip ×3 (0 used)',
      '  Chips gained:',
      '    fork() chip ×1.5 (1 used)',
      '    4004 CPU chip ×0.5 (0 used)',
      '  Chips gained:',
      '    fork() chip ×2 (1.5 used)',
    ]);

    // Blank line between each Mine's breakdown block.
    const secondMineIdx = lines.indexOf('Mine 2 (nearest, seed 202):');
    expect(lines[secondMineIdx - 1]).toBe('');
  });
});
