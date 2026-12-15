import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUG_TURN, dwarfPrice, FLOATER, getDeviceModel, mineChipPool, type Block } from '@dmd/shared';
import type { CombatEvent } from './actions.ts';
import { empty, fixture, forkFixture, rock } from './testMine.ts';

vi.mock('../api/client.ts', async () => {
  const { fixture } = await import('./testMine.ts');
  return { api: { level: async (depth: number) => fixture(depth) } };
});

const A = await import('./actions.ts');
const { advanceTo, initSimulation, resetTimers, tick } = await import('./simulation.ts');
const { MineIdMismatchError } = await import('../api/errors.ts');
const W = await import('./world.ts');
const K = await import('./keyboard.ts');
const { dwarves, inventory, levelAt, levels, message, EXIT } = W;

function dwarf(id: number, level: number, pos: number, depth = 1) {
  return { id, level, depth, pos, target: null, path: [], goal: null };
}
const get = (id: number) => dwarves.value.find((d) => d.id === id);
/** A key press on the page, with no modifiers and focus on nothing in particular. */
const press = (key: string, extra: Partial<Parameters<typeof K.handleKey>[0]> = {}) =>
  K.handleKey({ key, target: null, ctrlKey: false, metaKey: false, altKey: false, ...extra });
const run = (seconds: number) => {
  for (let t = 0; t < seconds; t++) tick(1);
};

beforeEach(async () => {
  resetTimers();
  levels.value = [];
  dwarves.value = [];
  inventory.value = {};
  W.bytes.value = 0;
  W.forkLevel.value = 1;
  W.forkDepth.value = 1;
  W.dwarvesBought.value = 0;
  message.value = null;
  A.setCombatRandom(() => {
    throw new Error('no fight expected');
  });
  await A.loadLevel(1);
  await A.loadLevel(2);
});

describe('moving and mining', () => {
  it('starts with one L1 dwarf just inside the Entry', () => {
    A.ensureStartingDwarf();
    expect(dwarves.value).toEqual([expect.objectContaining({ level: 1, pos: 9 })]);
  });

  it('moves orthogonally through holes; the Wall stops it', () => {
    dwarves.value = [dwarf(1, 1, 9)];
    A.moveDwarf(1, 'right');
    expect(get(1)!.pos).toBe(10);
    A.moveDwarf(1, 'down'); // bottom Wall, not the Entry
    expect(get(1)!.pos).toBe(10);
  });

  it('mines a rock it bumps into instead of moving', () => {
    dwarves.value = [dwarf(1, 1, 4)];
    A.moveDwarf(1, 'up');
    expect(get(1)).toMatchObject({ pos: 4, target: 0 });
  });

  it('picks the next target in WASD order (odd Levels) or DSAW order (even)', () => {
    dwarves.value = [dwarf(1, 1, 4)];
    tick(0.1);
    expect(get(1)!.target).toBe(0); // up first
    dwarves.value = [dwarf(2, 2, 4)];
    tick(0.1);
    expect(get(2)!.target).toBe(5); // right first
  });

  it('breaks a 120 B rock in 20 s for one L1 dwarf and leaves the loot on the floor', () => {
    dwarves.value = [dwarf(1, 1, 4)];
    A.moveDwarf(1, 'right');
    run(19);
    expect(levelAt(1)!.blocks.value[5]!.kind).toBe('rock');
    run(1);
    expect(levelAt(1)!.blocks.value[5]).toMatchObject({ kind: 'item' });
    expect(get(1)!.pos).toBe(4);
  });

  it('reveals a Bug hiding in a rock when the rock breaks: stunned, standing on the loot', () => {
    const loot = { kind: 'bytes', amount: 50 } as const;
    A.setBlock(levelAt(1)!, 5, {
      kind: 'rock', level: 1, size: 120, remaining: 120, loot,
      bug: { species: 'typo-locust', level: 1, chip: 'fork' },
    });
    dwarves.value = [dwarf(1, 1, 4)];
    A.moveDwarf(1, 'right');
    run(20);
    expect(levelAt(1)!.blocks.value[5]).toEqual({
      kind: 'bug', species: 'typo-locust', level: 1, revealed: true, stunned: true, chip: 'fork', item: loot,
    });
    expect(get(1)!.pos).toBe(4);
    expect(get(1)!.target).not.toBe(5);
    expect(W.bytes.value).toBe(0);
  });

  it('digs a buried Device as one mass from any side, then it is solid', () => {
    dwarves.value = [dwarf(1, 2, 10), dwarf(2, 2, 11)]; // even Levels: D,S,A,W — force them up
    A.moveDwarf(1, 'up');
    A.moveDwarf(2, 'up');
    run(5); // 2 dwarves × 12.6 B/s → 120 B in 5 s
    expect(levelAt(1)!.devices.value[0]).toEqual({ buried: false, remaining: 0 });
    A.moveDwarf(1, 'up');
    expect(get(1)!.pos).toBe(10); // solid
  });

  describe('uncovering a buried Device pays bytes', () => {
    /** Dig the fixture's buried 4004 CPU (2×1, Level 1, depth 1) out with two L2 dwarves. */
    const digOut = () => {
      // The fixture's Device has no ⇧ cell; give it one where its label is.
      A.setBlock(levelAt(1)!, 7, { kind: 'device', device: 0, role: 'upgrade', label: -1 });
      W.floaters.value = [];
      dwarves.value = [dwarf(1, 2, 10), dwarf(2, 2, 11)];
      A.moveDwarf(1, 'up');
      A.moveDwarf(2, 'up');
      run(5);
      expect(levelAt(1)!.devices.value[0]).toEqual({ buried: false, remaining: 0 });
    };
    // A Level 1 bytes rock at depth 1 holds 120 B: 120 · 2 cells · 0.75 = 180.
    const REWARD = 180;

    it('raises the bytes by exactly the reward and gives no chips', () => {
      digOut();
      expect(W.bytes.value).toBe(REWARD);
      expect(inventory.value).toEqual({});
    });

    it("floats the amount from the Device's ⇧ cell", () => {
      digOut();
      expect(W.floaters.value.map(({ depth, cell, text }) => ({ depth, cell, text }))).toEqual([
        { depth: 1, cell: 7, text: '+180 B' },
      ]);
    });

    it('names the Device and the amount on the ticker', () => {
      digOut();
      const m = getDeviceModel('cpu:4004-cpu');
      expect(message.value).toBe(`Uncovered: ${m.name}! +180 B ${m.pun}`);
    });

    it('pays in a Mine cached under an older generator, whatever Size it stored', () => {
      // The fixture's 120 B Size is the old rule's (ceil(w·h / 2) = 1 rock's worth), not multiRock's 180 B.
      expect(levelAt(1)!.def.devices[0]!.size).toBe(120);
      digOut();
      expect(W.bytes.value).toBe(REWARD);
    });

    it('breaking an ordinary bit-rock still pays only its loot, when picked up', () => {
      W.floaters.value = [];
      dwarves.value = [dwarf(1, 1, 4)];
      A.moveDwarf(1, 'right');
      run(20);
      expect(levelAt(1)!.blocks.value[5]).toEqual({ kind: 'item', loot: { kind: 'bytes', amount: 50 } });
      expect(W.bytes.value).toBe(0);
      expect(W.floaters.value).toEqual([]);
      A.tapCell(1, 5);
      expect(W.bytes.value).toBe(50);
      expect(inventory.value).toEqual({});
    });
  });

  it('picks up an item when tapped, wherever the dwarves are, and leaves the selection alone', () => {
    A.setBlock(levelAt(1)!, 4, { kind: 'item', loot: { kind: 'bytes', amount: 50 } });
    A.setBlock(levelAt(1)!, 11, { kind: 'item', loot: { kind: 'chip', chip: 'cron', count: 2 } });
    dwarves.value = [dwarf(1, 1, 9)];
    W.selectedDwarf.value = 1;
    A.tapCell(1, 4);
    expect(W.bytes.value).toBe(50);
    expect(levelAt(1)!.blocks.value[4]!.kind).toBe('empty');
    expect(message.value).toMatch(/Picked up 50 B/);
    A.tapCell(1, 11);
    expect(inventory.value.cron).toBe(2);
    expect(levelAt(1)!.blocks.value[11]!.kind).toBe('empty');
    expect(W.selectedDwarf.value).toBe(1);
    expect(get(1)).toMatchObject({ pos: 9, target: null, path: [], goal: null });
  });

  it('picks up an item when a dwarf steps onto it', () => {
    A.setBlock(levelAt(1)!, 4, { kind: 'item', loot: { kind: 'chip', chip: 'cron', count: 1 } });
    dwarves.value = [dwarf(1, 1, 8)];
    A.moveDwarf(1, 'up');
    expect(inventory.value.cron).toBe(1);
    expect(levelAt(1)!.blocks.value[4]!.kind).toBe('empty');
  });

  it("picks up an encrypted bit-rock's chips and bytes together", () => {
    A.setBlock(levelAt(1)!, 4, { kind: 'item', loot: { kind: 'chip', chip: 'fork', count: 3, bytes: 36 } });
    dwarves.value = [dwarf(1, 1, 8)];
    A.moveDwarf(1, 'up');
    expect(inventory.value.fork).toBe(3);
    expect(W.bytes.value).toBe(36);
  });

  it("shows a Bug's info card on a tap, and never harms it", () => {
    const bug = { kind: 'bug', species: 'typo-locust', level: 1, revealed: true, stunned: true, chip: 'fork' } as const;
    A.setBlock(levelAt(1)!, 8, bug);
    for (let t = 0; t < 5; t++) A.tapCell(1, 8);
    expect(levelAt(1)!.blocks.value[8]).toEqual(bug);
    expect(W.dialogSubject.value).toEqual({ kind: 'bug', depth: 1, cell: 8 });
    expect(inventory.value.fork).toBeUndefined();
    expect(W.bytes.value).toBe(0);
  });

  it('keeps a dwarf from walking into a Bug', () => {
    A.setBlock(levelAt(1)!, 4, { kind: 'bug', species: 'typo-locust', level: 1, revealed: true, stunned: true });
    dwarves.value = [dwarf(1, 1, 8)];
    const holdDice = [10, 2, 10].map((f) => (f - 0.5) / 20); // the bump is an attack: a Hold
    A.setCombatRandom(() => holdDice.shift()!);
    A.moveDwarf(1, 'up');
    expect(get(1)!.pos).toBe(8);
    expect(message.value).toContain('Typo Locust');
  });

  it('merges by moving onto a same-Level dwarf, and blocks different Levels', () => {
    dwarves.value = [dwarf(1, 1, 8), dwarf(2, 1, 9), dwarf(3, 2, 10)];
    A.moveDwarf(2, 'right');
    expect(get(2)!.pos).toBe(9);
    A.moveDwarf(1, 'right');
    expect(dwarves.value).toHaveLength(2);
    expect(get(2)!.level).toBe(2);
  });

  it('walks a dragged dwarf next to the drop target, then mines it', () => {
    dwarves.value = [dwarf(1, 1, 9)];
    A.walkTo(1, 1, 0);
    expect(get(1)!.path).toEqual([8, 4]);
    // One cell per 333 ms of game time (docs/DESIGN.md → Walking pace).
    tick(0.33);
    expect(get(1)!.pos).toBe(9);
    tick(0.01); // 0.34 s
    expect(get(1)!.pos).toBe(8);
    tick(0.32); // 0.66 s
    expect(get(1)).toMatchObject({ pos: 8, target: null });
    tick(0.01); // 0.67 s
    expect(get(1)).toMatchObject({ pos: 4, target: 0 });
  });
});

describe('moveDwarf says what the step did', () => {
  it("'moved' when the dwarf walks into a hole", () => {
    dwarves.value = [dwarf(1, 1, 9)];
    expect(A.moveDwarf(1, 'right')).toBe('moved');
  });

  it("'mined' when it bumps into a rock, a buried Device or the buried port", () => {
    dwarves.value = [dwarf(1, 1, 4), dwarf(2, 1, 10)];
    expect(A.moveDwarf(1, 'up')).toBe('mined');
    expect(A.moveDwarf(2, 'up')).toBe('mined');
    A.setBlock(levelAt(1)!, 1, empty());
    dwarves.value = [dwarf(3, 1, 1)];
    expect(A.moveDwarf(3, 'up')).toBe('mined');
  });

  it("'blocked' by a Wall, an uncovered Device, a dwarf of another Level, or no such dwarf", () => {
    levelAt(1)!.devices.value = [{ buried: false, remaining: 0 }];
    dwarves.value = [dwarf(1, 1, 10), dwarf(2, 2, 11)];
    expect(A.moveDwarf(1, 'down')).toBe('blocked');
    expect(A.moveDwarf(1, 'up')).toBe('blocked');
    expect(A.moveDwarf(1, 'right')).toBe('blocked');
    expect(A.moveDwarf(99, 'left')).toBe('blocked');
    expect(get(1)!.pos).toBe(10);
  });

  it("'merged' when it steps into a dwarf of its own Level", () => {
    dwarves.value = [dwarf(1, 1, 9), dwarf(2, 1, 10)];
    expect(A.moveDwarf(1, 'right')).toBe('merged');
    expect(dwarves.value).toEqual([expect.objectContaining({ id: 2, level: 2 })]);
  });

  it("'moved' through an open port to the next Mine, and back up a duplex one", () => {
    A.setBlock(levelAt(1)!, 1, empty());
    levelAt(1)!.exit.value = { buried: false, remaining: 0 };
    levelAt(1)!.port.value = { ...levelAt(1)!.port.value, duplex: true };
    dwarves.value = [dwarf(1, 1, 1)];
    expect(A.moveDwarf(1, 'up')).toBe('moved');
    expect(get(1)!.depth).toBe(2);
    expect(A.moveDwarf(1, 'down')).toBe('moved');
    expect(get(1)!.depth).toBe(1);
  });

  it("'blocked' going up through a full port or down through a half duplex one", () => {
    A.setBlock(levelAt(1)!, 1, empty());
    levelAt(1)!.exit.value = { buried: false, remaining: 0 };
    levelAt(1)!.port.value = { ...levelAt(1)!.port.value, passed: 1 };
    dwarves.value = [dwarf(1, 1, 1), dwarf(2, 1, 9, 2)];
    expect(A.moveDwarf(1, 'up')).toBe('blocked');
    expect(A.moveDwarf(2, 'down')).toBe('blocked');
  });
});

describe('Bugs step toward the nearest dwarf after each dwarf step', () => {
  const BUG = { kind: 'bug', species: 'typo-locust', level: 1, revealed: true, stunned: false } as const;

  /**
   * An 8×3 Mine in depth 1's place: a Bug at the start of a corridor along the top row that only
   * opens into the bottom row at its far end.
   *
   *   B . . . . . . .
   *   # # # # # # # .
   *   . . . . . . . .
   */
  function corridor() {
    const blocks = [
      BUG, empty(), empty(), empty(), empty(), empty(), empty(), empty(),
      rock(), rock(), rock(), rock(), rock(), rock(), rock(), empty(),
      empty(), empty(), empty(), empty(), empty(), empty(), empty(), empty(),
    ];
    const def = { ...fixture(1), width: 8, height: 3, blocks, devices: [] };
    levels.value = [W.makeLevelState(def), ...levels.value.slice(1)];
  }

  it('a 5-cell drag is 5 Bug turns', () => {
    corridor();
    dwarves.value = [dwarf(1, 1, 17)];
    A.walkTo(1, 1, 22);
    expect(get(1)!.path).toHaveLength(5);
    run(2);
    expect(get(1)!.pos).toBe(22);
    expect(levelAt(1)!.blocks.value[5]).toEqual(BUG);
    expect(levelAt(1)!.blocks.value.filter((b) => b.kind === 'bug')).toHaveLength(1);
  });

  it('a key step is a Bug turn, and so is a step that merges', () => {
    corridor();
    dwarves.value = [dwarf(1, 1, 16), dwarf(2, 1, 18)];
    A.moveDwarf(1, 'right');
    expect(levelAt(1)!.blocks.value[1]).toEqual(BUG);
    A.moveDwarf(1, 'right'); // merges into dwarf 2
    expect(dwarves.value).toHaveLength(1);
    expect(levelAt(1)!.blocks.value[2]).toEqual(BUG);
  });

  it('only Bugs in the Mine where the dwarf stepped move', () => {
    A.setBlock(levelAt(2)!, 4, BUG);
    dwarves.value = [dwarf(1, 1, 8), dwarf(2, 1, 11, 2)];
    A.moveDwarf(1, 'right');
    expect(levelAt(2)!.blocks.value[4]).toEqual(BUG);
  });

  it('a blocked step, digging and idling are not Bug turns', () => {
    A.setBlock(levelAt(1)!, 4, BUG);
    dwarves.value = [dwarf(1, 1, 11)];
    A.moveDwarf(1, 'down'); // into the bottom Wall
    A.moveDwarf(1, 'up'); // the buried Device: starts digging instead
    run(BUG_TURN.idleSeconds - 1);
    expect(levelAt(1)!.blocks.value[4]).toEqual(BUG);
  });

  it('a stunned Bug only shakes off its stun on its first turn', () => {
    A.setBlock(levelAt(1)!, 4, { ...BUG, stunned: true });
    dwarves.value = [dwarf(1, 1, 10)];
    A.moveDwarf(1, 'right');
    expect(levelAt(1)!.blocks.value[4]).toEqual(BUG);
    A.moveDwarf(1, 'left');
    expect(levelAt(1)!.blocks.value[8]).toEqual(BUG);
    expect(levelAt(1)!.blocks.value[4]).toEqual({ kind: 'empty' });
  });
});

describe('Bugs move on their own after BUG_TURN.idleSeconds with no dwarf step', () => {
  const BUG = { kind: 'bug', species: 'typo-locust', level: 1, revealed: true, stunned: false } as const;
  const idle = BUG_TURN.idleSeconds;

  it('a Bug two cells from a dwarf that stands still steps next to it', () => {
    A.setBlock(levelAt(1)!, 8, BUG);
    dwarves.value = [dwarf(1, 1, 10)];
    run(idle - 1);
    expect(levelAt(1)!.blocks.value[8]).toEqual(BUG);
    run(1);
    expect(levelAt(1)!.blocks.value[9]).toEqual(BUG);
    expect(levelAt(1)!.blocks.value[8]).toEqual({ kind: 'empty' });
  });

  it('takes another idle turn every BUG_TURN.idleSeconds, and its attack is fought', () => {
    A.setBlock(levelAt(1)!, 8, BUG);
    dwarves.value = [dwarf(1, 1, 10)];
    run(idle); // 8 → 9, next to the dwarf
    const faces = [10, 10, 10]; // the Bug's two d20, then the dwarf's: 10 against 10 is a Hold
    A.setCombatRandom(() => (faces.shift()! - 0.5) / 20);
    run(idle);
    expect(faces).toEqual([]);
    expect(levelAt(1)!.blocks.value[9]).toEqual(BUG);
    expect(get(1)).toMatchObject({ pos: 10, level: 1 });
  });

  it('a dwarf step restarts the wait', () => {
    A.setBlock(levelAt(1)!, 4, BUG);
    dwarves.value = [dwarf(1, 1, 10)];
    run(idle - 1);
    A.moveDwarf(1, 'left'); // 10 → 9: a Bug turn, and the Bug steps 4 → 8
    expect(levelAt(1)!.blocks.value[8]).toEqual(BUG);
    run(idle - 1);
    expect(levelAt(1)!.blocks.value[8]).toEqual(BUG);
    expect(get(1)!.pos).toBe(9);
  });

  it('a stunned Bug stays stunned and put', () => {
    A.setBlock(levelAt(1)!, 4, { ...BUG, stunned: true });
    dwarves.value = [dwarf(1, 1, 10)];
    run(idle * 3);
    expect(levelAt(1)!.blocks.value[4]).toEqual({ ...BUG, stunned: true });
  });

  it('a catch-up takes no idle turns', () => {
    A.setBlock(levelAt(1)!, 8, BUG);
    dwarves.value = [dwarf(1, 1, 10)];
    W.lastSimulatedAt.value = 0;
    advanceTo((idle * 10) * 1000);
    expect(levelAt(1)!.blocks.value[8]).toEqual(BUG);
  });
});

describe('Comm port in the top Wall', () => {
  function openTopRow() {
    A.setBlock(levelAt(1)!, 1, empty());
    A.setBlock(levelAt(1)!, 2, empty());
  }

  it('is dug from the top row under it, then walking up goes to the next Mine', () => {
    openTopRow();
    dwarves.value = [dwarf(1, 1, 1), dwarf(2, 1, 2)];
    A.moveDwarf(1, 'up');
    expect(get(1)!.target).toBe(EXIT);
    run(20); // 240 B, two L1 dwarves at 6 B/s
    expect(levelAt(1)!.exit.value.buried).toBe(false);
    A.moveDwarf(1, 'up');
    expect(get(1)).toMatchObject({ depth: 2, pos: 9 });
  });

  describe('opening the port pays bytes', () => {
    /** Dig the fixture's buried port (Level 1, width 2, over columns 1–2) open with two L1 dwarves. */
    const digOpen = () => {
      openTopRow();
      W.floaters.value = [];
      dwarves.value = [dwarf(1, 1, 1), dwarf(2, 1, 2)];
      A.moveDwarf(1, 'up');
      A.moveDwarf(2, 'up');
      run(20);
      expect(levelAt(1)!.exit.value.buried).toBe(false);
    };
    // A Level 1 bytes rock at depth 1 holds 120 B: 120 · 2 cells · 0.75 = 180.
    const REWARD = 180;

    it('raises the bytes by exactly the reward and gives no chips', () => {
      digOpen();
      expect(W.bytes.value).toBe(REWARD);
      expect(inventory.value).toEqual({});
    });

    it("floats the amount from the port's Level cell in the top Wall", () => {
      digOpen();
      // A 4-wide Mine's middle is column 1, which the port covers.
      expect(W.floaters.value.map(({ depth, cell, text }) => ({ depth, cell, text }))).toEqual([
        { depth: 1, cell: { wall: 'top', x: 1 }, text: '+180 B' },
      ]);
    });

    it('puts the amount on the break-through ticker line', () => {
      digOpen();
      expect(message.value).toMatch(/^Broke through to the Comm port! \+180 B\b/);
    });
  });

  it('passes a dwarf only if its Level is within the Bandwidth and the port has room', () => {
    openTopRow();
    levelAt(1)!.port.value = { tech: 'comm:serial-300', level: 1, duplex: false, passed: 0 };
    levelAt(1)!.exit.value = { buried: false, remaining: 0 };
    A.setBlock(levelAt(1)!, 3, empty());
    dwarves.value = [dwarf(1, 2, 1), dwarf(2, 1, 2), dwarf(3, 1, 3)];
    A.moveDwarf(1, 'up'); // a Level 1 300 bps port passes L1 dwarves only
    expect(get(1)!.depth).toBe(1);
    expect(message.value).toMatch(/Not enough Bandwidth.*up to L1, not L2/);
    A.moveDwarf(2, 'up');
    expect(get(2)!.depth).toBe(2);
    A.moveDwarf(3, 'left'); // into cell 2, under the port
    A.moveDwarf(3, 'up'); // and it has room for 1
    expect(get(3)).toMatchObject({ depth: 1, pos: 2 });
    expect(message.value).toMatch(/port is full/);
  });

  it('passes an L2 dwarf once a 300 bps port reaches Level 5 (Bandwidth L2, room for 3)', () => {
    openTopRow();
    levelAt(1)!.exit.value = { buried: false, remaining: 0 };
    levelAt(1)!.port.value = { tech: 'comm:serial-300', level: 4, duplex: false, passed: 0 };
    dwarves.value = [dwarf(1, 2, 1)];
    A.moveDwarf(1, 'up');
    expect(get(1)!.depth).toBe(1);
    levelAt(1)!.port.value = { ...levelAt(1)!.port.value, level: 5 };
    A.moveDwarf(1, 'up');
    expect(get(1)!.depth).toBe(2);
    expect(message.value).toMatch(/\(1\/3 through\)/);
  });

  it('lets dwarves walk back down through the Entry only with duplex', () => {
    openTopRow();
    levelAt(1)!.port.value = { tech: 'comm:serial-300', level: 1, duplex: false, passed: 1 };
    dwarves.value = [dwarf(1, 1, 9, 2)];
    A.moveDwarf(1, 'down');
    expect(get(1)!.depth).toBe(2);
    inventory.value = { duplex: 1 };
    A.installDuplex(1);
    A.moveDwarf(1, 'down');
    expect(get(1)).toMatchObject({ depth: 1, pos: 1 });
    expect(levelAt(1)!.port.value.passed).toBe(0);
  });

  it('upgrading raises the Level; rewiring to the next technology resets it to Level 1', () => {
    levelAt(1)!.port.value = { tech: 'comm:serial-300', level: 1, duplex: false, passed: 0 };
    inventory.value = { 'comm:serial-300': 10, 'comm:serial-1200': 2 };
    A.upgradeCommPort(1);
    expect(levelAt(1)!.port.value.level).toBe(2);
    expect(message.value).toMatch(/Level 2: Bandwidth L1, room for 2/);
    A.rewireCommPort(1);
    expect(levelAt(1)!.port.value).toMatchObject({ tech: 'comm:serial-1200', level: 1 });
    expect(message.value).toMatch(/1200 bps Serial Port.*Bandwidth L2, room for 2/);
  });
});

describe('Devices', () => {
  it('collects with E from an adjacent dwarf', () => {
    const lvl = levelAt(1)!;
    lvl.devices.value = [{ buried: false, remaining: 0 }];
    lvl.buffers.value = [42];
    dwarves.value = [dwarf(1, 1, 10)];
    A.useAdjacentDevice(1);
    expect(W.bytes.value).toBe(42);
  });

  describe('a Level belongs to one Device in its Mine (ADR 0008)', () => {
    const CPU = 'cpu:4004-cpu';
    /** Mine 1 with a second 4004 CPU (device 1) over cells 2–3, and Mine 2 as usual; all uncovered. */
    function twoCpusInMine1() {
      const def = fixture(1);
      def.blocks[2] = { kind: 'device', device: 1, role: 'collect', label: -1 };
      def.blocks[3] = { kind: 'device', device: 1, role: 'label', label: 0 };
      def.devices.push({ ...def.devices[0]!, id: 1, x: 2, y: 0 });
      levels.value = [W.makeLevelState(def), W.makeLevelState(fixture(2))];
      for (const lvl of levels.value) lvl.devices.value = lvl.def.devices.map(() => ({ buried: false, remaining: 0 }));
    }

    it('upgrading a Device raises only it: the same model elsewhere in its Mine or in another Mine is unchanged', () => {
      twoCpusInMine1();
      inventory.value = { [CPU]: 5 };
      A.upgradeDevice(1, 0);
      expect(levelAt(1)!.deviceLevels.value).toEqual([2, 1]);
      expect(levelAt(2)!.deviceLevels.value).toEqual([1]);
      expect(inventory.value[CPU]).toBe(3); // chipsToUpgrade(1) = 2, from the one pool
      A.upgradeDevice(2, 0);
      expect(levelAt(2)!.deviceLevels.value).toEqual([2]);
      expect(levelAt(1)!.deviceLevels.value).toEqual([2, 1]);
      expect(inventory.value[CPU]).toBe(1);
    });

    it("costs chipsToUpgrade of that Device's own Level", () => {
      twoCpusInMine1();
      levelAt(1)!.deviceLevels.value = [3, 1];
      inventory.value = { [CPU]: 4 };
      A.upgradeDevice(1, 0); // Level 3 → 4 costs ceil(2 · 1.5²) = 5
      expect(levelAt(1)!.deviceLevels.value).toEqual([3, 1]);
      A.upgradeDevice(1, 1); // Level 1 → 2 costs 2
      expect(levelAt(1)!.deviceLevels.value).toEqual([3, 2]);
    });

    it('the upgrade cell upgrades the Device it belongs to', () => {
      twoCpusInMine1();
      A.setBlock(levelAt(1)!, 3, { kind: 'device', device: 1, role: 'upgrade', label: -1 });
      inventory.value = { [CPU]: 2 };
      A.tapCell(1, 3);
      expect(levelAt(1)!.deviceLevels.value).toEqual([1, 2]);
    });

    it("a Device starts at its Mine's starting Level, else Level 1", () => {
      const def = fixture(1);
      def.devices[0] = { ...def.devices[0]!, startLevel: 4 };
      expect(W.makeLevelState(def).deviceLevels.value).toEqual([4]);
      expect(W.makeLevelState(fixture(1)).deviceLevels.value).toEqual([1]);
    });
  });
});

/** fork()'s cells (14, 15) in forkFixture's Mine at `depth`. */
const FORK = [14, 15];
const forkBlocks = (depth: number) => FORK.map((c) => levelAt(depth)!.blocks.value[c]!);
const isForkCell = (b: Block) => b.kind === 'device' && b.device === 1;

describe('fork() travels with the dwarves (ADR 0008)', () => {
  beforeEach(async () => {
    initSimulation({ fetchMine: async (depth) => forkFixture(depth) });
    levels.value = [];
    await A.loadLevel(1);
    await A.loadLevel(2);
  });
  afterEach(() => initSimulation({}));

  /** Open Mine `depth`'s port and walk dwarf `id` (Level 1) up through it from under the port. */
  function through(depth: number, id = 1) {
    const lvl = levelAt(depth)!;
    A.setBlock(lvl, 1, empty());
    lvl.exit.value = { buried: false, remaining: 0 };
    lvl.port.value = { ...lvl.port.value, level: 20 };
    dwarves.value = [...dwarves.value.filter((d) => d.id !== id), dwarf(id, 1, 1, depth)];
    A.moveDwarf(id, 'up');
  }

  it('is only in the first Mine at the start; the next Mine reserves its spot as open floor', () => {
    expect(forkBlocks(1).every(isForkCell)).toBe(true);
    expect(forkBlocks(2)).toEqual([empty(), empty()]);
  });

  it('moves into the deepest Mine when the first dwarf arrives; its old cells become walkable floor', () => {
    through(1);
    expect(get(1)!.depth).toBe(2);
    expect(W.forkDepth.value).toBe(2);
    expect(forkBlocks(2).every(isForkCell)).toBe(true);
    expect(forkBlocks(1)).toEqual([empty(), empty()]);
    // A dwarf in Mine 1 walks onto where fork() stood.
    dwarves.value = [...dwarves.value, dwarf(2, 1, 13)];
    expect(A.moveDwarf(2, 'right')).toBe('moved');
    expect(get(2)!.pos).toBe(14);
  });

  it('stays put when a dwarf comes back up, and when another follows into the same Mine', () => {
    through(1);
    levelAt(1)!.port.value = { ...levelAt(1)!.port.value, duplex: true };
    A.moveDwarf(1, 'down'); // back up through the Entry into Mine 1
    expect(get(1)!.depth).toBe(1);
    expect(W.forkDepth.value).toBe(2);
    through(1, 2);
    expect(get(2)!.depth).toBe(2);
    expect(W.forkDepth.value).toBe(2);
    expect(forkBlocks(2).every(isForkCell)).toBe(true);
    expect(forkBlocks(1)).toEqual([empty(), empty()]);
  });

  it('closes a dialog open on the fork() it left', () => {
    W.dialogSubject.value = { kind: 'device', depth: 1, device: 1 };
    through(1);
    expect(W.dialogSubject.value).toBeNull();
  });

  it("new dwarves appear on the free cell nearest the Entry in fork()'s Mine, at its Level", () => {
    W.bytes.value = 1000;
    A.buyDwarf(1);
    // Entry is under column 1 -> arrivalCell 13 (bottom row, right by the Entry).
    expect(dwarves.value.at(-1)).toMatchObject({ depth: 1, pos: 13, level: 1 });
    through(1);
    W.forkLevel.value = 3;
    // Dwarf 1 is on cell 13 in Mine 2: neighbors are 9 and 12; lowest cell index (9) wins.
    A.buyDwarf(2);
    expect(dwarves.value.at(-1)).toMatchObject({ depth: 2, pos: 9, level: 3 });
    // Now 13 and 9 are occupied: 12 (bottom row) is the next free neighbor.
    A.buyDwarf(2);
    expect(dwarves.value.at(-1)).toMatchObject({ depth: 2, pos: 12, level: 3 });
  });

  it('refuses to sell a dwarf before taking bytes when no free cell is reachable from the Entry', () => {
    W.bytes.value = 1000;
    const lvl = levelAt(1)!;
    // Block the Entry (13) and its neighbors (9, 12) with rocks.
    A.setBlock(lvl, 13, rock());
    A.setBlock(lvl, 9, rock());
    A.setBlock(lvl, 12, rock());
    const before = dwarves.value.length;
    A.buyDwarf(1);
    expect(dwarves.value).toHaveLength(before);
    expect(W.bytes.value).toBe(1000);
    expect(message.value).toBe('No room near the Entry for a new dwarf. Move someone out of the way.');
  });

  it('sells no dwarf from a Mine it has left', () => {
    through(1);
    W.bytes.value = 1000;
    const before = dwarves.value.length;
    A.buyDwarf(1);
    expect(dwarves.value).toHaveLength(before);
    expect(W.bytes.value).toBe(1000);
    expect(message.value).toBe('fork() has moved on to Mine 2. Buy dwarves there.');
  });

  it('upgrading fork() raises its game-wide Level with fork() chips, and it keeps it as it travels', () => {
    inventory.value = { fork: 2 };
    A.upgradeDevice(1, 1);
    expect(W.forkLevel.value).toBe(2);
    through(1);
    expect(W.deviceLevel(levelAt(2)!, 1)).toBe(2);
  });
});

describe('sneakernet', () => {
  it('keeps held chips and bytes; loses every Device Level; fork() goes to Level 1 at an unchanged price', async () => {
    initSimulation({ fetchMine: async (depth) => forkFixture(depth) });
    levels.value = [];
    W.forkDepth.value = 4;
    for (let d = 1; d <= 4; d++) await A.loadLevel(d);
    const last = levelAt(4)!;
    last.exit.value = { buried: false, remaining: 0 };
    A.setBlock(last, 1, empty());
    for (const lvl of levels.value) lvl.deviceLevels.value = [5, 1];
    W.forkLevel.value = 4;
    W.dwarvesBought.value = 7;
    W.bytes.value = 900;
    inventory.value = { 'cpu:4004-cpu': 6, fork: 3 };
    dwarves.value = [dwarf(1, 4, 1, 4)];

    await A.sneakernet(4);
    initSimulation({});
    expect(levels.value.map((l) => l.def.depth)).toEqual([5]);
    expect(W.bytes.value).toBe(900);
    expect(inventory.value).toEqual({ 'cpu:4004-cpu': 6, fork: 3 });
    expect(levelAt(5)!.deviceLevels.value).toEqual([1, 1]);
    expect(W.forkLevel.value).toBe(1);
    expect(W.forkDepth.value).toBe(5);
    expect(forkBlocks(5).every(isForkCell)).toBe(true);
    // The price carries on from the dwarves already bought.
    expect(W.dwarvesBought.value).toBe(7);
    A.buyDwarf(5);
    expect(dwarves.value.at(-1)).toMatchObject({ depth: 5, level: 1 });
    expect(W.bytes.value).toBe(900 - dwarfPrice(7));
  });

  it('needs a dwarf under the open USB port, then leaves the old LAN behind', async () => {
    levels.value = [];
    for (let d = 1; d <= 4; d++) await A.loadLevel(d);
    const last = levelAt(4)!;
    last.exit.value = { buried: false, remaining: 0 };
    W.bytes.value = 500;
    inventory.value = { cron: 2 };
    dwarves.value = [dwarf(1, 3, 9, 4)];

    await A.sneakernet(4);
    expect(message.value).toMatch(/Walk a dwarf under the USB port/);

    A.setBlock(last, 1, empty());
    dwarves.value = [dwarf(1, 3, 1, 4), dwarf(2, 2, 9, 2)];
    await A.sneakernet(4);
    expect(levels.value.map((l) => l.def.depth)).toEqual([5]);
    expect(dwarves.value).toEqual([expect.objectContaining({ level: 1, depth: 5, pos: 9 })]);
    expect(W.bytes.value).toBe(500);
    expect(inventory.value.cron).toBe(2);
  });

  it('opening the USB port pays bytes, and they carry into the next LAN', async () => {
    levels.value = [];
    for (let d = 1; d <= 4; d++) await A.loadLevel(d);
    const last = levelAt(4)!;
    A.setBlock(last, 1, empty());
    A.setBlock(last, 2, empty());
    W.floaters.value = [];
    dwarves.value = [dwarf(1, 1, 1, 4), dwarf(2, 1, 2, 4)];
    A.moveDwarf(1, 'up');
    A.moveDwarf(2, 'up');
    run(20);
    expect(last.exit.value.buried).toBe(false);
    // A Level 1 bytes rock at depth 4 holds round(120 · 1.1³) = 160 B: 160 · 2 cells · 0.75 = 240.
    expect(W.bytes.value).toBe(240);
    expect(inventory.value).toEqual({});
    expect(W.floaters.value.map(({ depth, cell, text }) => ({ depth, cell, text }))).toEqual([
      { depth: 4, cell: { wall: 'top', x: 1 }, text: '+240 B' },
    ]);
    expect(message.value).toMatch(/^Broke through to a USB port! \+240 B\b/);

    await A.sneakernet(4);
    expect(levels.value.map((l) => l.def.depth)).toEqual([5]);
    expect(W.bytes.value).toBe(240);
  });
});

describe('Mines come through the Mine-fetch adapter the simulation was started with', () => {
  afterEach(() => {
    initSimulation({});
    vi.restoreAllMocks();
  });

  it('loads a Mine from an in-memory adapter', async () => {
    const asked: number[] = [];
    initSimulation({
      fetchMine: async (depth) => {
        asked.push(depth);
        return fixture(depth);
      },
    });
    expect(await A.loadLevel(3)).toBe(true);
    expect(asked).toEqual([3]);
    expect(levelAt(3)?.def.depth).toBe(3);
  });

  it('in Dev mode, explains a Mine identity mismatch', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    initSimulation({ dev: true, fetchMine: async () => Promise.reject(new MineIdMismatchError('v1 ≠ v2')) });
    expect(await A.loadLevel(3)).toBe(false);
    expect(message.value).toMatch(/^Blueprint mismatch/);
    expect(console.error).toHaveBeenCalledWith('v1 ≠ v2');
  });

  it('outside Dev mode, says the connection was lost when a fetch fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    initSimulation({ fetchMine: async () => Promise.reject(new Error('offline')) });
    expect(await A.loadLevel(3)).toBe(false);
    expect(message.value).toBe('Connection lost. The mine shaft is buffering…');
    expect(console.error).not.toHaveBeenCalled();
  });
});

describe('keyboard drives the Selected dwarf', () => {

  beforeEach(() => {
    dwarves.value = [dwarf(1, 1, 8)];
    W.selectedDwarf.value = 1;
  });

  it('moves on every key in a row: D, D, A, ← (regression for #2)', () => {
    const cells = ['d', 'd', 'a', 'ArrowLeft'].map((k) => (press(k), get(1)!.pos));
    expect(cells).toEqual([9, 10, 9, 8]);
  });

  it('listens on the page and stops arrow keys from scrolling it', () => {
    const page = new EventTarget();
    K.startKeyboard(page);
    const keydown = (key: string) =>
      Object.assign(new Event('keydown', { cancelable: true }), { key, ctrlKey: false, metaKey: false, altKey: false });
    const arrow = keydown('ArrowRight');
    page.dispatchEvent(arrow);
    expect(arrow.defaultPrevented).toBe(true);
    page.dispatchEvent(keydown('ArrowRight'));
    expect(get(1)!.pos).toBe(10);
    const escape = keydown('Escape');
    page.dispatchEvent(escape);
    expect(W.selectedDwarf.value).toBeNull();
    expect(escape.defaultPrevented).toBe(false); // the browser keeps its own Escape (popups, fullscreen)
  });

  it('leaves keys alone while typing in a text field', () => {
    expect(press('d', { target: { tagName: 'INPUT' } })).toBe(false);
    expect(get(1)!.pos).toBe(8);
  });

  it('leaves shortcuts with Ctrl, Cmd or Alt to the browser', () => {
    expect(press('d', { ctrlKey: true })).toBe(false);
    expect(get(1)!.pos).toBe(8);
  });

  it('Escape clears the selection, and then keys do nothing', () => {
    press('Escape');
    expect(W.selectedDwarf.value).toBeNull();
    expect(press('d')).toBe(false);
    expect(get(1)!.pos).toBe(8);
  });

  it('E uses a Device next to the Selected dwarf', () => {
    levelAt(1)!.devices.value = [{ buried: false, remaining: 0 }];
    levelAt(1)!.buffers.value = [42];
    dwarves.value = [dwarf(1, 1, 10)];
    press('e');
    expect(W.bytes.value).toBe(42);
  });
});

describe('the Selected dwarf follows merges and Mine changes', () => {
  it('selects the merged dwarf after a merge', () => {
    dwarves.value = [dwarf(1, 1, 8), dwarf(2, 1, 9)];
    W.selectedDwarf.value = 1;
    press('d');
    expect(dwarves.value).toEqual([expect.objectContaining({ id: 2, level: 2 })]);
    expect(W.selectedDwarf.value).toBe(2);
  });

  it('stays selected going up through the port and back down through the Entry', () => {
    A.setBlock(levelAt(1)!, 1, empty());
    levelAt(1)!.exit.value = { buried: false, remaining: 0 };
    inventory.value = { duplex: 1 };
    A.installDuplex(1);
    dwarves.value = [dwarf(1, 1, 1)];
    W.selectedDwarf.value = 1;
    press('w');
    expect(get(1)).toMatchObject({ depth: 2, pos: 9 });
    expect(W.selectedDwarf.value).toBe(1);
    press('s');
    expect(get(1)).toMatchObject({ depth: 1, pos: 1 });
    expect(W.selectedDwarf.value).toBe(1);
  });
});

describe('holding a key walks the Selected dwarf', () => {
  const release = (key: string) => K.handleKeyUp({ key });

  beforeEach(() => {
    release('d'); // no key left held over from another test
    dwarves.value = [dwarf(1, 1, 8)];
    W.selectedDwarf.value = 1;
  });

  it('steps at once, then one cell per 333 ms, ignoring key auto-repeat', () => {
    press('d');
    expect(get(1)!.pos).toBe(9);
    for (let i = 0; i < 5; i++) press('d', { repeat: true }); // the OS repeats much faster
    expect(get(1)!.pos).toBe(9);
    tick(0.33);
    expect(get(1)!.pos).toBe(9);
    tick(0.01);
    expect(get(1)!.pos).toBe(10);
    tick(0.333);
    expect(get(1)!.pos).toBe(11);
  });

  it('paces a held key by real time, not the dev fast-forward (?speed=N)', () => {
    press('d'); // 8 → 9
    tick(2, 0.1); // 2 game seconds pass in a 100 ms real tick: still a tap
    expect(get(1)!.pos).toBe(9);
    tick(2, 0.24); // 0.34 real seconds held: one more step, not six
    expect(get(1)!.pos).toBe(10);
  });

  it('ends the walk when it bumps into a rock and starts mining it, even if the key stays down', () => {
    press('w'); // 8 → 4 (a hole)
    expect(get(1)!.pos).toBe(4);
    tick(0.34); // up from 4 is rock 0: mine it instead of moving
    expect(get(1)).toMatchObject({ pos: 4, target: 0 });
    run(30); // the rock breaks after 20 s and leaves its loot on the floor
    expect(levelAt(1)!.blocks.value[0]!.kind).toBe('item');
    expect(get(1)!.pos).toBe(4); // dwarves never step onto loot by themselves
  });

  it('stops when the key is released on the page', () => {
    const page = new EventTarget();
    K.startKeyboard(page);
    const key = (type: string, k: string) =>
      Object.assign(new Event(type), { key: k, ctrlKey: false, metaKey: false, altKey: false, repeat: false });
    page.dispatchEvent(key('keydown', 'd'));
    expect(get(1)!.pos).toBe(9);
    page.dispatchEvent(key('keyup', 'd'));
    tick(1);
    expect(get(1)!.pos).toBe(9);
  });

  it('turns when another direction is pressed while holding, at the same pace', () => {
    dwarves.value = [dwarf(1, 1, 9)];
    press('d'); // 9 → 10
    press('a'); // 10 → 9, now walking left
    release('d'); // letting go of the old key doesn't stop the new walk
    tick(0.34);
    expect(get(1)!.pos).toBe(8);
  });

  it('stops when the selection is cleared mid-walk', () => {
    press('d'); // 8 → 9
    press('Escape');
    W.selectedDwarf.value = 1; // picked again, key still physically down
    tick(1);
    expect(get(1)!.pos).toBe(9);
  });
});

describe('Device and port dialogs', () => {
  beforeEach(() => {
    A.closeDialog();
    W.selectedDwarf.value = null;
  });
  const uncover = (depth: number) => (levelAt(depth)!.devices.value = [{ buried: false, remaining: 0 }]);

  it("opens an uncovered Device's dialog from its label", () => {
    uncover(1);
    A.tapCell(1, 7);
    expect(W.dialogSubject.value).toEqual({ kind: 'device', depth: 1, device: 0 });
  });

  it('opens nothing for a buried Device, just the ticker hint', () => {
    A.tapCell(1, 7);
    expect(W.dialogSubject.value).toBeNull();
    expect(message.value).toMatch(/Buried hardware/);
  });

  it('still collects in one tap from the Collect button, without a dialog', () => {
    uncover(1);
    levelAt(1)!.buffers.value = [42];
    A.tapCell(1, 6);
    expect(W.bytes.value).toBe(42);
    expect(W.dialogSubject.value).toBeNull();
  });

  it("opens the port's dialog, and only one dialog at a time", () => {
    A.tapExit(1);
    expect(W.dialogSubject.value).toEqual({ kind: 'port', depth: 1 });
    uncover(2);
    A.tapCell(2, 7);
    expect(W.dialogSubject.value).toEqual({ kind: 'device', depth: 2, device: 0 });
  });

  it('ignores game keys while a dialog is open', () => {
    dwarves.value = [dwarf(1, 1, 9)];
    W.selectedDwarf.value = 1;
    A.tapExit(1);
    expect(press('d')).toBe(false);
    expect(press('ArrowLeft')).toBe(false);
    expect(get(1)!.pos).toBe(9);
  });

  it('closes the dialog on Escape and keeps the dwarf selected', () => {
    dwarves.value = [dwarf(1, 1, 9)];
    W.selectedDwarf.value = 1;
    A.tapExit(1);
    press('Escape');
    expect(W.dialogSubject.value).toBeNull();
    expect(W.selectedDwarf.value).toBe(1);
    press('d');
    expect(get(1)!.pos).toBe(10); // keys work again
  });
});

describe('dwarves and Bugs fight', () => {
  const BUG = { kind: 'bug', species: 'typo-locust', level: 1, revealed: true, stunned: false, chip: 'fork' } as const;
  const DUCK = { ...BUG, species: 'rubber-duck-herald' } as const;
  const LOOT = { kind: 'bytes', amount: 50 } as const;
  /** Scripted d20 faces, in the order they are rolled: the attacker's two dice, then the defender's. */
  const dice = (...faces: number[]) => {
    const q = faces.map((f) => (f - 0.5) / 20);
    A.setCombatRandom(() => {
      if (!q.length) throw new Error('out of dice');
      return q.shift()!;
    });
  };
  const WIN = [4, 11, 10]; // at equal Levels: 11 > 10
  const HOLD = [10, 2, 10]; // 10 = 10
  const FUMBLE = [5, 1, 20]; // 5 ≤ 20 − 10
  const cell = (i: number, depth = 1) => levelAt(depth)!.blocks.value[i];
  const labels = () => W.floaters.value.map(({ depth, cell, text }) => ({ depth, cell, text }));

  beforeEach(() => {
    W.floaters.value = [];
    W.selectedDwarf.value = null;
    dice(); // no fight expected unless a test scripts one
  });

  it('a dwarf stepping next to a Bug attacks it; a Win defeats it, pays its chips and leaves its Item', () => {
    A.setBlock(levelAt(1)!, 8, { ...BUG, stunned: true, item: LOOT });
    dwarves.value = [dwarf(1, 1, 10)];
    dice(...WIN);
    A.moveDwarf(1, 'left');
    expect(get(1)!.pos).toBe(9);
    expect(cell(8)).toEqual({ kind: 'item', loot: LOOT });
    expect(inventory.value.fork).toBe(2); // ceil(1/2 + 1)
    expect(labels()).toEqual([{ depth: 1, cell: 8, text: '+2 chips' }]);
    expect(message.value).toContain('Typo Locust');
  });

  it('attacks each Bug next to the new cell, in cell-index order', () => {
    A.setBlock(levelAt(1)!, 5, { ...BUG, stunned: true });
    A.setBlock(levelAt(1)!, 8, { ...DUCK, stunned: true });
    dwarves.value = [dwarf(1, 1, 10)];
    dice(...HOLD, ...WIN); // Hold against 5, then Win against 8
    A.moveDwarf(1, 'left');
    expect(cell(5)).toMatchObject({ kind: 'bug', stunned: true });
    expect(cell(8)).toEqual({ kind: 'empty' });
    expect(labels()).toEqual([
      { depth: 1, cell: 5, text: 'Hold' },
      { depth: 1, cell: 8, text: '+2 chips' },
    ]);
  });

  it('a Bug that fought during the step skips its move', () => {
    A.setBlock(levelAt(1)!, 8, BUG);
    dwarves.value = [dwarf(1, 1, 10)];
    dice(...HOLD); // one fight only: a Bug attack after it would run out of dice
    A.moveDwarf(1, 'left');
    expect(cell(8)).toEqual(BUG);
  });

  it("a step is 'fought' when the dwarf bumps a Bug or attacks one next to its new cell", () => {
    A.setBlock(levelAt(1)!, 4, BUG);
    dwarves.value = [dwarf(1, 1, 8)];
    dice(...HOLD);
    expect(A.moveDwarf(1, 'up')).toBe('fought'); // the bump
    A.setBlock(levelAt(1)!, 4, empty());
    A.setBlock(levelAt(1)!, 8, { ...BUG, stunned: true });
    dwarves.value = [dwarf(1, 1, 10)];
    dice(...HOLD);
    expect(A.moveDwarf(1, 'left')).toBe('fought'); // 10 → 9, next to the Bug at 8
    expect(get(1)!.pos).toBe(9);
  });

  it('a step that crashes the dwarf in a fight is still fought', () => {
    A.setBlock(levelAt(1)!, 4, BUG);
    dwarves.value = [dwarf(1, 1, 8), dwarf(2, 1, 11)];
    dice(...FUMBLE);
    expect(A.moveDwarf(1, 'up')).toBe('fought');
    expect(get(1)).toBeUndefined();
  });

  it('a held key stops walking when a Bug attacks its dwarf between steps', () => {
    K.handleKeyUp({ key: 'a' });
    dwarves.value = [dwarf(1, 1, 11)];
    W.selectedDwarf.value = 1;
    press('a'); // 11 → 10
    expect(get(1)!.pos).toBe(10);
    A.setBlock(levelAt(1)!, 9, BUG);
    dice(...HOLD);
    tick(BUG_TURN.idleSeconds, 0); // no real time for the key; the Bug at 9 goes for the dwarf at 10: an attack, held off
    expect(get(1)!.pos).toBe(10);
    tick(1); // no more steps, so no bump into the Bug (which would need more dice)
    expect(get(1)!.pos).toBe(10);
    K.handleKeyUp({ key: 'a' });
  });

  it('bumping into a Bug by key attacks it, and is not a Bug turn', () => {
    A.setBlock(levelAt(1)!, 4, BUG);
    A.setBlock(levelAt(1)!, 11, DUCK);
    dwarves.value = [dwarf(1, 1, 8)];
    dice(...HOLD);
    A.moveDwarf(1, 'up');
    expect(get(1)!.pos).toBe(8);
    expect(cell(4)).toEqual(BUG);
    expect(cell(11)).toEqual(DUCK);
    expect(labels()).toEqual([{ depth: 1, cell: 4, text: 'Hold' }]);
  });

  it('a drag dropped on a Bug next to the dwarf attacks it', () => {
    A.setBlock(levelAt(1)!, 4, BUG);
    dwarves.value = [dwarf(1, 1, 8)];
    dice(...WIN);
    A.walkTo(1, 1, 4);
    expect(cell(4)).toEqual({ kind: 'empty' });
    expect(get(1)).toMatchObject({ pos: 8, path: [], goal: null });
  });

  it('a drag dropped on a farther Bug walks up to it, attacks, and stops there', () => {
    A.setBlock(levelAt(1)!, 4, { ...BUG, stunned: true });
    dwarves.value = [dwarf(1, 1, 10)];
    A.walkTo(1, 1, 4);
    expect(get(1)!.path).toEqual([9, 8]);
    dice(...HOLD);
    run(2);
    expect(get(1)).toMatchObject({ pos: 8, path: [], goal: null });
  });

  it('a fumbling dwarf loses a Level', () => {
    A.setBlock(levelAt(1)!, 4, BUG);
    dwarves.value = [dwarf(1, 2, 8)];
    dice(...FUMBLE); // 5 + 2 = 7 ≤ 20 − 10
    A.moveDwarf(1, 'up');
    expect(get(1)!.level).toBe(1);
    expect(cell(4)).toEqual(BUG);
    expect(labels()).toEqual([{ depth: 1, cell: 8, text: 'Fumble! −1 Lv' }]);
  });

  it("a Bug whose move would enter a dwarf's cell attacks it; a Win costs the dwarf a Level", () => {
    A.setBlock(levelAt(1)!, 8, BUG);
    dwarves.value = [dwarf(1, 2, 9), dwarf(2, 1, 11)];
    dice(15, 1, 10); // 15 − 2 = 13 > 10
    A.moveDwarf(2, 'left'); // 11 → 10: a Bug turn, and the Bug at 8 goes for dwarf 1 at 9
    expect(get(1)!.level).toBe(1);
    expect(cell(8)).toEqual(BUG);
    expect(labels()).toEqual([{ depth: 1, cell: 9, text: '−1 Lv' }]);
  });

  it('a Bug that fumbles itself to Level 0 is defeated and pays chips for its Level before', () => {
    A.setBlock(levelAt(1)!, 8, { ...BUG, item: LOOT });
    dwarves.value = [dwarf(1, 1, 9), dwarf(2, 1, 11)];
    dice(...FUMBLE);
    A.moveDwarf(2, 'left');
    expect(cell(8)).toEqual({ kind: 'item', loot: LOOT });
    expect(inventory.value.fork).toBe(2); // ceil(1/2 + 1), not Level 0's 1
    expect(labels()).toEqual([
      { depth: 1, cell: 8, text: 'Fumble! −1 Lv' },
      { depth: 1, cell: 8, text: '+2 chips' },
    ]);
    expect(get(1)!.level).toBe(1);
  });

  it("a Bug from an old save with no chip pays one from its Mine's local chip pool", () => {
    const { chip: _, ...noChip } = BUG;
    A.setBlock(levelAt(1)!, 4, noChip);
    dwarves.value = [dwarf(1, 1, 8)];
    dice(...WIN, 1); // the draw after the dice picks the chip
    A.moveDwarf(1, 'up');
    const paid = Object.entries(inventory.value);
    expect(paid).toHaveLength(1);
    expect(mineChipPool(1)).toContain(paid[0]![0]);
    expect(paid[0]![1]).toBe(2);
  });

  it('a Level 1 dwarf that loses a Level crashes: removed, its port place freed, no longer selected', () => {
    levelAt(1)!.port.value = { ...levelAt(1)!.port.value, passed: 1 };
    A.setBlock(levelAt(2)!, 4, BUG);
    dwarves.value = [dwarf(1, 1, 8, 2), dwarf(2, 1, 11)];
    W.selectedDwarf.value = 1;
    dice(...FUMBLE);
    A.moveDwarf(1, 'up');
    expect(get(1)).toBeUndefined();
    expect(levelAt(1)!.port.value.passed).toBe(0);
    expect(W.selectedDwarf.value).toBeNull();
    expect(dwarves.value.map((d) => d.id)).toEqual([2]);
    expect(message.value).toMatch(/crash/i);
  });

  it("a crash of the last dwarf anywhere gives a free Level 1 dwarf at the first Mine's Entry", () => {
    A.setBlock(levelAt(2)!, 4, BUG);
    dwarves.value = [dwarf(7, 1, 8, 2)];
    dice(...FUMBLE);
    A.moveDwarf(7, 'up');
    expect(dwarves.value).toEqual([expect.objectContaining({ level: 1, depth: 1, pos: 9 })]);
  });

  it('a held key stops walking when its dwarf fights', () => {
    K.handleKeyUp({ key: 'd' });
    A.setBlock(levelAt(1)!, 11, { ...BUG, stunned: true });
    dwarves.value = [dwarf(1, 1, 8)];
    W.selectedDwarf.value = 1;
    press('d'); // 8 → 9: no Bug next to it; the Bug shakes off its stun
    expect(get(1)!.pos).toBe(9);
    dice(...HOLD);
    tick(0.34); // 9 → 10, next to the Bug at 11: a fight
    expect(get(1)!.pos).toBe(10);
    tick(1);
    expect(get(1)!.pos).toBe(10);
    K.handleKeyUp({ key: 'd' });
  });

  it('a Floater lasts FLOATER.seconds, then fades', () => {
    A.setBlock(levelAt(1)!, 4, BUG);
    dwarves.value = [dwarf(1, 1, 8)];
    dice(...HOLD);
    A.moveDwarf(1, 'up');
    expect(W.floaters.value).toHaveLength(1);
    tick(FLOATER.seconds - 0.1); // all of it less than BUG_TURN.idleSeconds, so the Bug takes no idle turn
    expect(W.floaters.value).toHaveLength(1);
    tick(0.1);
    expect(W.floaters.value).toHaveLength(0);
  });

  it('reports fight outcomes to the combat observer, including level loss, crash, and last-dwarf reboot', () => {
    const events: CombatEvent[] = [];
    A.setCombatObserver((e) => events.push(e));
    try {
      A.setBlock(levelAt(1)!, 4, { ...BUG, level: 2 });
      dwarves.value = [dwarf(1, 2, 8), dwarf(2, 1, 11)];
      dice(...HOLD, ...FUMBLE, 4, 20, 1);
      A.moveDwarf(1, 'up'); // L2 vs L2 hold
      A.moveDwarf(1, 'up'); // L2 vs L2 fumbles -> -1 Lv (no crash)
      A.moveDwarf(1, 'up'); // L1 vs L2 wins (20+1 > 1+2) -> Bug defeated

      A.setBlock(levelAt(1)!, 4, BUG);
      dice(...FUMBLE);
      A.moveDwarf(1, 'up'); // L1 dwarf crashes, dwarf 2 still alive -> no reboot

      A.setBlock(levelAt(1)!, 10, BUG);
      dice(...FUMBLE);
      A.moveDwarf(2, 'left'); // last L1 dwarf crashes -> reboot

      expect(events).toEqual([
        { attacker: 'dwarf', result: 'hold', dwarfLostLevel: false, crashed: false, rebooted: false },
        { attacker: 'dwarf', result: 'fumble', dwarfLostLevel: true, crashed: false, rebooted: false },
        { attacker: 'dwarf', result: 'win', dwarfLostLevel: false, crashed: false, rebooted: false },
        { attacker: 'dwarf', result: 'fumble', dwarfLostLevel: true, crashed: true, rebooted: false },
        { attacker: 'dwarf', result: 'fumble', dwarfLostLevel: true, crashed: true, rebooted: true },
      ]);
    } finally {
      A.setCombatObserver(null);
    }
  });

  it('reports chip gains from Item pickups and Bug defeats to the chip observer', () => {
    const gained: Array<{ chip: string; count: number }> = [];
    A.setChipObserver((chip, count) => gained.push({ chip, count }));
    try {
      const lvl = levelAt(1)!;
      A.setBlock(lvl, 5, { kind: 'item', loot: { kind: 'chip', chip: 'cpu:4004-cpu', count: 2 } });
      A.tapCell(1, 5);

      A.setBlock(lvl, 4, { ...BUG, level: 1, chip: 'fork' });
      dwarves.value = [dwarf(1, 1, 8)];
      dice(...WIN);
      A.moveDwarf(1, 'up'); // L1 dwarf beats L1 Bug -> 2 fork chips

      expect(gained).toEqual([
        { chip: 'cpu:4004-cpu', count: 2 },
        { chip: 'fork', count: 2 },
      ]);
    } finally {
      A.setChipObserver(null);
    }
  });
});
