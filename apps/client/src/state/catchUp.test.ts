import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOCK, deviceRate, getDeviceModel } from '@dmd/shared';
import type { AwaySummary } from './world.ts';

/*
 * The 4×3 test Mine from testMine.ts (L1 rocks are 120 B; an L1 dwarf strikes 6 B/s, an L2 12.6 B/s):
 *
 *   0 1 2 3   R R R R
 *   4 5 6 7   . R C C    C = buried 4004 CPU (120 B), cells 6–7
 *   8 9 A B   . . . .
 */
vi.mock('../api/client.ts', async () => {
  const { fixture } = await import('./testMine.ts');
  return { api: { level: async (depth: number) => fixture(depth) } };
});

const A = await import('./actions.ts');
const W = await import('./world.ts');
const { catchUp } = await import('./catchUp.ts');
const { advanceTo, initSimulation } = await import('./loop.ts');
const { awayLines } = await import('../game/awayLines.ts');
const { dwarves, levelAt, levels } = W;

const cpu = getDeviceModel('cpu:4004-cpu');
const rate = deviceRate(cpu, 1);

function dwarf(id: number, level: number, pos: number) {
  return { id, level, depth: 1, pos, target: null, path: [], goal: null };
}
const block = (i: number) => levelAt(1)!.blocks.value[i];
const get = (id: number) => dwarves.value.find((d) => d.id === id)!;

beforeEach(async () => {
  levels.value = [];
  dwarves.value = [];
  W.bytes.value = 0;
  W.deviceLevels.value = {};
  W.welcomeBack.value = null;
  await A.loadLevel(1);
});

describe('catchUp: digging', () => {
  it('chains to the next adjacent rock in W,A,S,D order on an odd Level', () => {
    dwarves.value = [dwarf(1, 1, 4)]; // up = 0, right = 5
    catchUp(30);
    expect(block(0)?.kind).toBe('item');
    expect(block(5)).toMatchObject({ kind: 'rock', remaining: 60 });
    catchUp(10);
    expect(block(5)?.kind).toBe('item');
  });

  it('chains in D,S,A,W order on an even Level', () => {
    dwarves.value = [dwarf(1, 2, 4)]; // right = 5 first; 120 B takes 10 strikes
    catchUp(10);
    expect(block(5)?.kind).toBe('item');
    expect(block(0)).toMatchObject({ kind: 'rock', remaining: 120 });
  });

  it('keeps striking the target a dwarf already has', () => {
    dwarves.value = [{ ...dwarf(1, 1, 4), target: 5 }];
    catchUp(20);
    expect(block(5)?.kind).toBe('item');
    expect(block(0)).toMatchObject({ kind: 'rock', remaining: 120 });
  });

  it('adds up the Strikes of dwarves sharing a rock', () => {
    dwarves.value = [dwarf(1, 2, 4), dwarf(2, 1, 9)]; // both on 5: 18.6 B a strike → 7 strikes
    catchUp(6);
    expect(block(5)?.kind).toBe('rock');
    catchUp(1);
    expect(block(5)?.kind).toBe('item');
  });

  it('leaves a dwarf with nothing adjacent idle, where it stands', () => {
    dwarves.value = [dwarf(1, 1, 8)];
    catchUp(1000);
    expect(get(1)).toMatchObject({ pos: 8, target: null });
  });

  it('stops a dwarf when nothing is left next to it', () => {
    dwarves.value = [dwarf(1, 1, 4)];
    catchUp(10_000);
    expect(block(0)?.kind).toBe('item');
    expect(block(5)?.kind).toBe('item');
    expect(get(1)).toMatchObject({ pos: 4, target: null });
  });

  it('leaves loot on the floor and Bugs as they were', () => {
    const lvl = levelAt(1)!;
    const bug = { kind: 'bug', species: 'typo-locust', level: 1, revealed: true, stunned: false } as const;
    A.setBlock(lvl, 0, bug);
    dwarves.value = [dwarf(1, 1, 4)]; // the Bug above is skipped: it digs 5
    const summary = catchUp(1000);
    expect(block(0)).toEqual(bug);
    expect(block(5)).toEqual({ kind: 'item', loot: { kind: 'bytes', amount: 50 } });
    expect(W.bytes.value).toBe(0);
    expect(summary).toMatchObject({ rocksBroken: 1, itemsOnFloor: 1 });
  });

  it('reveals a Bug hiding in a rock it breaks, stunned and standing on the loot, and never moves it', () => {
    const loot = { kind: 'bytes', amount: 50 } as const;
    A.setBlock(levelAt(1)!, 5, {
      kind: 'rock', level: 1, size: 120, remaining: 120, loot,
      bug: { species: 'typo-locust', level: 1, chip: 'fork' },
    });
    dwarves.value = [dwarf(1, 1, 4)];
    const summary = catchUp(10_000);
    expect(block(5)).toEqual({ kind: 'bug', species: 'typo-locust', level: 1, revealed: true, stunned: true, chip: 'fork', item: loot });
    expect(get(1)).toMatchObject({ pos: 4, target: null });
    expect(summary).toMatchObject({ rocksBroken: 2 });
  });

  it('does not move a dwarf that was walking a path', () => {
    dwarves.value = [{ ...dwarf(1, 1, 4), path: [8] }];
    catchUp(1000);
    expect(get(1)).toMatchObject({ pos: 4, path: [8] });
    expect(block(0)?.kind).toBe('rock');
  });
});

describe('catchUp: Devices', () => {
  it('a Device uncovered on the way produces only from the moment it was uncovered', () => {
    dwarves.value = [dwarf(1, 1, 10)]; // up = 6, the buried CPU: 20 s
    const summary = catchUp(100);
    expect(levelAt(1)!.devices.value[0]).toEqual({ buried: false, remaining: 0 });
    expect(levelAt(1)!.buffers.value[0]).toBeCloseTo(rate * 80);
    expect(summary).toMatchObject({ devicesUncovered: 1, rocksBroken: 0 });
    expect(summary.bufferedBytes).toBeCloseTo(rate * 80);
  });

  it('a cron job on a Device uncovered on the way earns every full Buffer from then on', () => {
    levelAt(1)!.automated.value = [0];
    dwarves.value = [dwarf(1, 1, 10)];
    const summary = catchUp(20 + 300 + 50); // the Buffer holds 300 s of output
    // Plus 180 B for uncovering the Device: 120 B · 2 cells · multiRock 0.75.
    expect(W.bytes.value).toBeCloseTo(rate * 300 + 180);
    expect(levelAt(1)!.buffers.value[0]).toBeCloseTo(rate * 50);
    expect(summary.cronBytes).toBeCloseTo(rate * 300);
  });
});

describe('catchUp: uncover reward', () => {
  // A Level 1 bytes rock at depth 1 holds 120 B: 120 · 2 cells · multiRock 0.75 = 180, for the
  // 2×1 CPU and for the 2-wide port alike.
  const REWARD = 180;
  const away = CLOCK.welcomeBackSeconds + 1;
  /** Clear the top row of the Mine at `depth`, so a dwarf on cell 1 stands under its port. */
  const openTopRow = (depth = 1) => {
    for (const i of [0, 1, 2, 3]) A.setBlock(levelAt(depth)!, i, { kind: 'empty' });
  };

  it('time away that uncovers a Device credits its reward, on its own line and not as cron jobs', () => {
    dwarves.value = [dwarf(1, 1, 10)]; // up = 6, the buried CPU: 20 s
    const summary = catchUp(away);
    expect(W.bytes.value).toBe(REWARD);
    expect(summary).toMatchObject({ devicesUncovered: 1, portsOpened: 0, uncoverBytes: REWARD, cronBytes: 0 });
    const lines = awayLines(W.welcomeBack.value!);
    expect(lines).toContain('Uncovering hardware paid 180 B.');
    expect(lines.some((l) => l.startsWith('Cron jobs'))).toBe(false);
  });

  it('time away that opens a port credits its reward and counts the port', () => {
    openTopRow();
    dwarves.value = [dwarf(1, 1, 1)]; // up = the port: 240 B, 40 s
    const summary = catchUp(away);
    expect(levelAt(1)!.exit.value.buried).toBe(false);
    expect(W.bytes.value).toBe(REWARD);
    expect(summary).toMatchObject({ portsOpened: 1, devicesUncovered: 0, uncoverBytes: REWARD, cronBytes: 0 });
    const lines = awayLines(W.welcomeBack.value!);
    expect(lines).toContain('Uncovering hardware paid 180 B.');
    expect(lines).toContain('1 port opened.');
    expect(lines.some((l) => l.startsWith('Cron jobs'))).toBe(false);
  });

  it('time away that opens a USB port credits its reward and counts the port', async () => {
    levels.value = [];
    await A.loadLevel(4);
    openTopRow(4);
    dwarves.value = [{ ...dwarf(1, 1, 1), depth: 4 }];
    const summary = catchUp(away);
    expect(levelAt(4)!.exit.value.buried).toBe(false);
    expect(summary.portsOpened).toBe(1);
    expect(summary.uncoverBytes).toBeGreaterThan(0);
    expect(summary.cronBytes).toBe(0);
    expect(W.bytes.value).toBe(summary.uncoverBytes);
  });

  it('a summary still open adds up the reward totals', () => {
    dwarves.value = [dwarf(1, 1, 10)];
    catchUp(away); // uncovers the CPU
    openTopRow();
    dwarves.value = [dwarf(2, 1, 1)];
    catchUp(away); // opens the port
    expect(W.welcomeBack.value).toMatchObject({ devicesUncovered: 1, portsOpened: 1, uncoverBytes: 2 * REWARD });
  });

  it('leaves no Floaters from what it uncovered, and keeps the ones already on screen', () => {
    const already = { id: -1, depth: 1, cell: 0, text: '+2 chips', ttl: 1 };
    W.floaters.value = [already];
    A.setBlock(levelAt(1)!, 1, { kind: 'empty' });
    dwarves.value = [dwarf(1, 1, 10), dwarf(2, 1, 1)]; // uncovers the CPU and opens the port
    const summary = catchUp(away);
    expect(summary).toMatchObject({ devicesUncovered: 1, portsOpened: 1 });
    expect(W.floaters.value).toEqual([already]);
  });
});

describe('catchUp: time', () => {
  beforeEach(() => {
    const lvl = levelAt(1)!;
    lvl.devices.value = [{ buried: false, remaining: 0 }];
    lvl.automated.value = [0];
  });

  it(`credits at most CLOCK.maxOfflineSeconds (${CLOCK.maxOfflineSeconds / 3600} h)`, () => {
    expect(CLOCK.maxOfflineSeconds).toBe(12 * 60 * 60);
    const capped = catchUp(CLOCK.maxOfflineSeconds + 3600);
    const bytesAtCap = W.bytes.value;
    W.bytes.value = 0;
    levelAt(1)!.buffers.value = [0];
    catchUp(CLOCK.maxOfflineSeconds);
    expect(capped).toMatchObject({ seconds: CLOCK.maxOfflineSeconds, capped: true });
    expect(W.bytes.value).toBeCloseTo(bytesAtCap);
  });

  it('counts time below 0 as 0', () => {
    dwarves.value = [dwarf(1, 1, 4)];
    const summary = catchUp(-500);
    expect(summary).toMatchObject({ seconds: 0, capped: false, cronBytes: 0, rocksBroken: 0 });
    expect(block(0)).toMatchObject({ remaining: 120 });
    expect(W.welcomeBack.value).toBeNull();
  });

  it(`opens the welcome-back summary only after more than ${CLOCK.welcomeBackSeconds / 60} minutes away`, () => {
    expect(CLOCK.welcomeBackSeconds).toBe(600);
    catchUp(CLOCK.welcomeBackSeconds);
    expect(W.welcomeBack.value).toBeNull();
    catchUp(CLOCK.welcomeBackSeconds + 1);
    expect(W.welcomeBack.value).toMatchObject({ seconds: CLOCK.welcomeBackSeconds + 1 });
  });

  it('a summary still open adds up the next absence', () => {
    catchUp(1000);
    catchUp(2000);
    expect(W.welcomeBack.value?.seconds).toBe(3000);
    expect(W.welcomeBack.value?.cronBytes).toBeCloseTo(rate * 300 * 10);
  });
});

describe('advanceTo', () => {
  it('ticks a short gap and catches up a long one from lastSimulatedAt', () => {
    dwarves.value = [dwarf(1, 1, 4)];
    W.lastSimulatedAt.value = 1_000_000;
    advanceTo(1_000_000 + 30_000); // 30 s away: rock 0 (20 s), then 10 s into rock 5
    expect(block(0)?.kind).toBe('item');
    expect(block(5)).toMatchObject({ remaining: 60 });
    expect(W.lastSimulatedAt.value).toBe(1_030_000);
  });

  it('credits nothing when the clock went backwards', () => {
    dwarves.value = [dwarf(1, 1, 4)];
    W.lastSimulatedAt.value = 1_000_000;
    advanceTo(900_000);
    expect(block(0)).toMatchObject({ remaining: 120 });
    expect(W.lastSimulatedAt.value).toBe(900_000);
  });

  it('runs a short gap at the speed the simulation was started with', () => {
    initSimulation({ speed: 10 });
    try {
      dwarves.value = [dwarf(1, 1, 4)];
      W.lastSimulatedAt.value = 1_000_000;
      advanceTo(1_000_000 + 2_000); // 2 s at ×10: rock 0 takes 20 game seconds
      expect(block(0)?.kind).toBe('item');
    } finally {
      initSimulation({ speed: 1 });
    }
  });
});

describe('awayLines', () => {
  const none: AwaySummary = {
    seconds: 3600,
    capped: false,
    cronBytes: 0,
    bufferedBytes: 0,
    rocksBroken: 0,
    itemsOnFloor: 0,
    devicesUncovered: 0,
    portsOpened: 0,
    uncoverBytes: 0,
  };

  it('has one line per thing that happened, leaving zeros out', () => {
    expect(awayLines({ ...none, cronBytes: 2048, rocksBroken: 3, devicesUncovered: 1 })).toEqual([
      'Cron jobs collected 2 kB.',
      '3 bit-rocks broken.',
      '1 Device uncovered.',
    ]);
    expect(awayLines({ ...none, bufferedBytes: 100, itemsOnFloor: 2 })).toEqual([
      '100 B waiting in Buffers.',
      '2 Items waiting on the floor.',
    ]);
  });

  it('gives the uncover reward its own line, and counts opened ports', () => {
    expect(awayLines({ ...none, uncoverBytes: 4300, devicesUncovered: 2, portsOpened: 1 })).toEqual([
      'Uncovering hardware paid 4.2 kB.',
      '2 Devices uncovered.',
      '1 port opened.',
    ]);
    expect(awayLines({ ...none, portsOpened: 2 })).toEqual(['2 ports opened.']);
  });

  it('adds a friendly line when away longer than the cap', () => {
    const lines = awayLines({ ...none, seconds: CLOCK.maxOfflineSeconds, capped: true, rocksBroken: 1 });
    expect(lines.at(-1)).toBe('Your dwarves clocked out after 12h. Even data miners need sleep.');
    expect(awayLines({ ...none, rocksBroken: 1 }).some((l) => l.includes('clocked out'))).toBe(false);
    // Two long absences on one open summary still clocked out at the cap.
    const twice = awayLines({ ...none, seconds: 2 * CLOCK.maxOfflineSeconds, capped: true });
    expect(twice.at(-1)).toBe('Your dwarves clocked out after 12h. Even data miners need sleep.');
  });
});
