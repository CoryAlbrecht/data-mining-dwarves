import { afterEach, describe, expect, it, vi } from 'vitest';
import { bufferCap, CLOCK, getDeviceModel, PORT_TECHS, type Block, type LevelDef, type RockBlock } from '@dmd/shared';
import { collect, dig, endDrain, produceFor } from '../state/actions.ts';
import { deviceLevels, drainKey, drains, EXIT, levels, makeLevelState, type Dwarf, type Floater, type LevelState } from '../state/world.ts';
import { cellView, deviceView, portBar, portView, type ViewContext } from './cellView.ts';
import { bigLabel, noLabel, smallLabel, type PortLabel } from './labels.ts';

/**
 * A tiny hand-built 4×3 Mine (row-major cell numbers), as in state/actions.test.ts:
 *
 *   ╔═╡▒▒╞═╗   port over columns 1–2 (hardness 240 B)
 *   ║ 0 1 2 3║  R R R R      R = 120 B rock (Level 1)
 *   ║ 4 5 6 7║  . R C C      C = buried 4004 CPU, 2×1 (120 B); 6 = Collect button, 7 = label
 *   ║ 8 9 A B║  . . . .
 *   ╚══╡ ╞══╝  Entry under column 1
 *
 * Depth 4 is the last Mine of computer 1, so it has a USB port instead.
 */
const rock = (over: Partial<RockBlock> = {}): RockBlock => ({ kind: 'rock', level: 1, size: 120, remaining: 120, loot: { kind: 'bytes', amount: 50 }, ...over });
const empty = (): Block => ({ kind: 'empty' });

function fixture(depth = 1): LevelDef {
  return {
    depth,
    computer: 0,
    computerIndex: depth - 1,
    seed: depth,
    width: 4,
    height: 3,
    entry: 1,
    blocks: [
      rock(), rock(), rock(), rock(),
      empty(), rock(), { kind: 'device', device: 0, role: 'collect', label: -1 }, { kind: 'device', device: 0, role: 'label', label: 0 },
      empty(), empty(), empty(), empty(),
    ],
    devices: [{ id: 0, model: 'cpu:4004-cpu', x: 2, y: 1, w: 2, h: 1, buried: true, level: 1, size: 120 }],
    exit: { kind: depth === 4 ? 'usb' : 'port', x: 1, width: 2, level: 1, size: 240 },
    theme: {
      name: 'Test',
      style: 'crt',
      palette: { rock: '#000', rockDark: '#000', accent: '#0f0' },
      glyphs: {
        rock: ['▓', '▒', '░'], encrypted: ['╬', '╪'], item: '¤', dwarf: ['☺'],
        wall: { h: '═', v: '║', tl: '╔', tr: '╗', bl: '╚', br: '╝' },
        gapL: '╡', gapR: '╞', portBuried: '▒', portOpen: ' ',
        collect: '⇩', spawn: '+', upgrade: '⇧',
      },
    },
  };
}

const ctx = (over: Partial<ViewContext> = {}): ViewContext => ({ dwarves: [], deviceLevels: {}, dwarvesBought: 0, bytes: 1e9, drains: new Map(), floaters: [], ...over });

function dwarf(id: number, pos: number, target: number | null = null): Dwarf {
  return { id, level: 1, depth: 1, pos, target, path: [], goal: null };
}

/** The fixture Mine with its CPU dug out, and a 2×2 layout: collect, upgrade, two labels. */
function uncovered(model = 'cpu:4004-cpu'): LevelState {
  const def = fixture();
  def.blocks[2] = { kind: 'device', device: 0, role: 'label', label: 0 };
  def.blocks[3] = { kind: 'device', device: 0, role: 'label', label: 1 };
  def.blocks[6] = { kind: 'device', device: 0, role: 'collect', label: -1 };
  def.blocks[7] = { kind: 'device', device: 0, role: 'upgrade', label: -1 };
  def.devices[0] = { id: 0, model, x: 2, y: 0, w: 2, h: 2, buried: false, level: 1, size: 120 };
  return makeLevelState(def);
}

describe('cellView: rocks, items and Bugs', () => {
  it('shows a bit-rock as its wear glyph with its Level as the tiny number', () => {
    const lvl = makeLevelState(fixture());
    const v = cellView(lvl, 1, ctx());
    expect(v).toMatchObject({ glyph: '▓', tiny: 1, classes: ['cell', 'cell-rock'] });
    expect(v.title).toBe('Bit-rock, Level 1: 120 B left (20s for one L1 dwarf)');
  });

  it('wears a bit-rock down through the Theme glyphs as it is dug', () => {
    const def = fixture();
    def.blocks[1] = rock({ level: 3, remaining: 50 });
    const v = cellView(makeLevelState(def), 1, ctx());
    expect(v).toMatchObject({ glyph: '▒', tiny: 3 });
    expect(v.title).toBe('Bit-rock, Level 3: 50 B left (9s for one L1 dwarf)');
  });

  it('lights a cell next to a hole', () => {
    expect(cellView(makeLevelState(fixture()), 0, ctx()).classes).toEqual(['cell', 'cell-rock', 'cell-lit']);
  });

  it('draws an encrypted bit-rock with the encrypted glyphs', () => {
    const def = fixture();
    def.blocks[1] = rock({ encrypted: true, remaining: 30 });
    const v = cellView(makeLevelState(def), 1, ctx());
    expect(v).toMatchObject({ glyph: '╪', tiny: 1 });
    expect(v.title).toMatch(/^Encrypted bit-rock, Level 1: 30 B left/);
  });

  it('draws an empty cell as a lit blank', () => {
    expect(cellView(makeLevelState(fixture()), 4, ctx())).toEqual({ glyph: '', tiny: null, title: '', classes: ['cell', 'cell-empty', 'cell-lit'] });
  });

  it('draws an Item of bytes or chips', () => {
    const def = fixture();
    def.blocks[4] = { kind: 'item', loot: { kind: 'bytes', amount: 1536 } };
    def.blocks[8] = { kind: 'item', loot: { kind: 'chip', chip: 'cron', count: 1 } };
    const lvl = makeLevelState(def);
    expect(cellView(lvl, 4, ctx())).toEqual({
      glyph: '¤', tiny: null, title: '1.5 kB: tap it or walk a dwarf onto it to pick it up', classes: ['cell', 'cell-item', 'cell-lit'], item: true,
    });
    expect(cellView(lvl, 8, ctx()).title).toBe('A chip: tap it or walk a dwarf onto it to pick it up');
  });

  it('draws a Bug with its Level, as a button that opens its info card', () => {
    const def = fixture();
    def.blocks[5] = { kind: 'bug', species: 'heisenbug-moth', level: 8, revealed: true, stunned: true };
    expect(cellView(makeLevelState(def), 5, ctx())).toMatchObject({
      glyph: '∿', tiny: 8, title: 'Heisenbug Moth, Level 8: tap for details', bug: true,
    });
  });

  it('hands over the dwarf standing on a cell', () => {
    const lvl = makeLevelState(fixture());
    const d = dwarf(1, 9);
    expect(cellView(lvl, 9, ctx({ dwarves: [d] })).dwarf).toBe(d);
    expect(cellView(lvl, 9, ctx({ dwarves: [{ ...d, depth: 2 }] })).dwarf).toBeUndefined();
  });
});

describe('cellView: Devices', () => {
  it('draws a buried Device as worn rock, with the Level on its upgrade cell only', () => {
    const def = fixture();
    def.blocks[7] = { kind: 'device', device: 0, role: 'upgrade', label: -1 };
    const lvl = makeLevelState(def);
    lvl.devices.value = [{ buried: true, remaining: 60 }];
    expect(cellView(lvl, 6, ctx())).toEqual({
      glyph: '▒', tiny: null, title: 'Buried hardware, Level 1: 60 B left', classes: ['cell', 'cell-device', 'cell-lit', 'cell-buried'],
    });
    expect(cellView(lvl, 7, ctx())).toMatchObject({ glyph: '▒', tiny: 1 });
  });

  it('draws an uncovered Device: Collect button, upgrade cell with Level, label cells', () => {
    const lvl = uncovered();
    lvl.buffers.value = [12];
    const levels = { 'cpu:4004-cpu': 3 };
    expect(cellView(lvl, 6, ctx({ deviceLevels: levels }))).toMatchObject({
      glyph: '⇩', tiny: null, title: 'Collect 12 B', classes: ['cell', 'cell-device', 'cell-lit', 'cell-hardware'],
    });
    expect(cellView(lvl, 7, ctx({ deviceLevels: levels }))).toMatchObject({
      glyph: '⇧', tiny: 3, title: 'Upgrade 4004 CPU (Level 3)', classes: ['cell', 'cell-device', 'cell-lit', 'cell-hardware'],
    });
    expect(cellView(lvl, 2, ctx())).toMatchObject({
      glyph: 'CPU', tiny: null, title: '4004 CPU: tap for details', classes: ['cell', 'cell-device', 'cell-hardware', 'cell-label'],
    });
    expect(cellView(lvl, 3, ctx()).glyph).toBe('4004');
  });

  it('pulses the full Collect button with its usual glyph', () => {
    const lvl = uncovered();
    lvl.buffers.value = [bufferCap(getDeviceModel('cpu:4004-cpu'), 1) - 1];
    expect(cellView(lvl, 6, ctx()).classes).not.toContain('cell-full');
    lvl.buffers.value = [bufferCap(getDeviceModel('cpu:4004-cpu'), 1)];
    expect(cellView(lvl, 6, ctx())).toMatchObject({ glyph: '⇩', classes: expect.arrayContaining(['cell-full']) });
  });

  it('marks an automated Device ⟳ and never as full', () => {
    const lvl = uncovered();
    lvl.buffers.value = [bufferCap(getDeviceModel('cpu:4004-cpu'), 1)];
    lvl.automated.value = [0];
    const v = cellView(lvl, 6, ctx());
    expect(v).toMatchObject({ glyph: '⇩', tiny: '⟳' });
    expect(v.classes).not.toContain('cell-full');
  });

  it("draws fork() with a spawn button and ⑂ / next dwarf's price labels", () => {
    const lvl = uncovered('fork');
    expect(cellView(lvl, 6, ctx())).toMatchObject({ glyph: '+', tiny: null, title: 'Spawn a dwarf' });
    expect([cellView(lvl, 2, ctx()).glyph, cellView(lvl, 3, ctx()).glyph]).toEqual(['⑂', '50B']);
    expect(cellView(lvl, 3, ctx({ dwarvesBought: 1 })).glyph).toBe('63B');
    expect(cellView(lvl, 3, ctx({ dwarvesBought: 14 })).glyph).toBe('1.11kB');
    expect(cellView(lvl, 3, ctx({ dwarvesBought: 0 })).glyph).toBe('50B'); // after Sneakernet
    expect(cellView(lvl, 7, ctx())).toMatchObject({ glyph: '⇧', title: 'Upgrade fork() (Level 1)' });
  });

  it("dims fork()'s price label only while the player can't afford the next dwarf", () => {
    const lvl = uncovered('fork');
    const dimmed = (c: Partial<ViewContext>) => cellView(lvl, 3, ctx(c)).classes.includes('cell-unaffordable');
    expect(dimmed({ bytes: 49 })).toBe(true);
    expect(dimmed({ bytes: 50 })).toBe(false);
    expect(dimmed({ bytes: 50, dwarvesBought: 1 })).toBe(true);
    expect(dimmed({ bytes: 63, dwarvesBought: 1 })).toBe(false);
    for (const i of [2, 6, 7]) expect(cellView(lvl, i, ctx({ bytes: 0 })).classes).not.toContain('cell-unaffordable');
  });

  it("draws fork()'s ⑂ mark big, and no other label cell", () => {
    const fork = uncovered('fork');
    expect(cellView(fork, 2, ctx()).classes).toContain('cell-fork-mark');
    expect(cellView(fork, 3, ctx()).classes).not.toContain('cell-fork-mark');
    const cpu = uncovered();
    for (const i of [2, 3]) expect(cellView(cpu, i, ctx()).classes).not.toContain('cell-fork-mark');
  });

  it("never dims a producing Device's labels", () => {
    const lvl = uncovered();
    for (const i of [2, 3]) expect(cellView(lvl, i, ctx({ bytes: 0 })).classes).not.toContain('cell-unaffordable');
  });

  it('never highlights a Device: the view takes no open dialog', () => {
    const lvl = uncovered();
    for (const i of [2, 3, 6, 7]) expect(cellView(lvl, i, ctx()).classes.filter((c) => c.includes('selected'))).toEqual([]);
  });
});

describe('deviceView: Device fill', () => {
  const cap = bufferCap(getDeviceModel('cpu:4004-cpu'), 1);
  const fill = (lvl: LevelState, c = ctx()) => deviceView(lvl, 0, c).fill;

  it('spans the whole Device footprint with one fill', () => {
    const lvl = uncovered();
    expect(deviceView(lvl, 0, ctx())).toEqual({ x: 2, y: 0, w: 2, h: 2, fill: 0 });
  });

  it('draws the level as Buffer / cap, clamped to full past the cap', () => {
    const lvl = uncovered();
    lvl.buffers.value = [cap / 4];
    expect(fill(lvl)).toBe(0.25);
    lvl.buffers.value = [(cap * 3) / 4];
    expect(fill(lvl)).toBe(0.75);
    lvl.buffers.value = [cap];
    expect(fill(lvl)).toBe(1);
    lvl.buffers.value = [cap * 2];
    expect(fill(lvl)).toBe(1);
  });

  it('reads the cap at the model\'s Level', () => {
    const lvl = uncovered();
    lvl.buffers.value = [cap];
    const cap2 = bufferCap(getDeviceModel('cpu:4004-cpu'), 2);
    expect(fill(lvl, ctx({ deviceLevels: { 'cpu:4004-cpu': 2 } }))).toBeCloseTo(cap / cap2);
  });

  it('fills an automated Device too', () => {
    const lvl = uncovered();
    lvl.buffers.value = [cap / 2];
    lvl.automated.value = [0];
    expect(fill(lvl)).toBe(0.5);
  });

  it('shows a producing automated Device filling up before its cron job empties it', () => {
    const lvl = uncovered();
    lvl.automated.value = [0];
    levels.value = [lvl];
    deviceLevels.value = {};
    produceFor(100); // a third of the 300 s Buffer
    expect(fill(lvl)).toBeCloseTo(1 / 3);
    levels.value = [];
  });

  it('holds the fill at the level it drains from while the Device is in drains, whatever its Buffer', () => {
    const lvl = uncovered();
    lvl.buffers.value = [cap / 2];
    const c = ctx({ drains: new Map([[drainKey(1, 0), 1]]) });
    expect(deviceView(lvl, 0, c)).toMatchObject({ fill: 1, draining: true });
    expect(deviceView(lvl, 0, ctx({ drains: new Map([[drainKey(2, 0), 1]]) }))).toMatchObject({ fill: 0.5 });
    expect(deviceView(lvl, 0, ctx()).draining).toBeUndefined();
  });

  it('never fills fork(), which is not a producing Device, nor a buried Device', () => {
    expect(fill(uncovered('fork'))).toBeUndefined();
    const lvl = makeLevelState(fixture());
    lvl.buffers.value = [cap];
    expect(fill(lvl)).toBeUndefined();
  });
});

describe('drains', () => {
  const cap = bufferCap(getDeviceModel('cpu:4004-cpu'), 1);
  const key = drainKey(1, 0);
  afterEach(() => {
    endDrain(1, 0);
    vi.useRealTimers();
    levels.value = [];
  });

  it('drains a Device from its level when the player collects it, even a nearly empty Buffer', () => {
    const lvl = uncovered();
    levels.value = [lvl];
    lvl.buffers.value = [cap / 4];
    collect(1, 0);
    expect(drains.value.get(key)).toBe(0.25);
    lvl.buffers.value = [1];
    collect(1, 0);
    expect(drains.value.get(key)).toBeCloseTo(1 / cap);
  });

  it('ends the drain when the drawn drain ends', () => {
    const lvl = uncovered();
    levels.value = [lvl];
    lvl.buffers.value = [cap];
    collect(1, 0);
    endDrain(1, 0);
    expect(drains.value.has(key)).toBe(false);
    expect(deviceView(lvl, 0, ctx({ drains: drains.value })).fill).toBe(0);
  });

  it('ends a drain that is never drawn after twice CLOCK.drainMs, not before', () => {
    vi.useFakeTimers();
    const lvl = uncovered();
    levels.value = [lvl];
    lvl.buffers.value = [cap];
    collect(1, 0);
    vi.advanceTimersByTime(CLOCK.drainMs * 2 - 1);
    expect(drains.value.has(key)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(drains.value.has(key)).toBe(false);
  });

  it('drains a Device from full when its cron job empties a full Buffer, and not before', () => {
    const lvl = uncovered();
    levels.value = [lvl];
    deviceLevels.value = {};
    lvl.automated.value = [0];
    lvl.buffers.value = [cap / 2];
    produceFor(1);
    expect(drains.value.has(key)).toBe(false);
    lvl.buffers.value = [cap - 0.01];
    produceFor(1);
    expect(drains.value.get(key)).toBe(1);
  });
});

describe('portView', () => {
  it('draws a buried Network port as rock with its Level and the bytes in the way', () => {
    expect(portView(makeLevelState(fixture()), 1, ctx())).toEqual({
      glyph: '▒', tiny: 1, title: 'Network port, Level 1: 240 B of rock in the way', classes: ['wall', 'wall-port'],
    });
  });

  it('draws an open Network port', () => {
    const lvl = makeLevelState(fixture());
    lvl.exit.value = { buried: false, remaining: 0 };
    expect(portView(lvl, 2, ctx())).toEqual({
      glyph: '', tiny: null, title: 'Network port', classes: ['wall', 'wall-port', 'wall-port-open'], label: bigLabel('0/1', '≤L4'),
    });
  });

  it('labels a dug-out 2-wide Network port with its technology, then in use/Port capacity stacked over highest Level', () => {
    const lvl = makeLevelState(fixture());
    lvl.exit.value = { buried: false, remaining: 0 };
    expect([1, 2].map((x) => portView(lvl, x, ctx()).label)).toEqual([smallLabel('RS-232'), bigLabel('0/1', '≤L4')]);
    expect(portView(lvl, 1, ctx()).glyph).toBe('');
  });

  /** The fixture Mine with a dug-out Network port `width` cells wide (columns 0 up). */
  function openPort(width: number): LevelState {
    const def = fixture();
    def.exit = { ...def.exit, x: 0, width };
    const lvl = makeLevelState(def);
    lvl.exit.value = { buried: false, remaining: 0 };
    return lvl;
  }
  const cellsOf = (lvl: LevelState) => Array.from({ length: lvl.def.exit.width }, (_, k) => portView(lvl, lvl.def.exit.x + k, ctx()).label!);
  /** Each cell's text, its lines joined by a space. */
  const labels = (lvl: LevelState) => cellsOf(lvl).map((l: PortLabel) => l.lines.join(' '));

  it('spreads the labels over a 3-wide port', () => {
    expect(cellsOf(openPort(3))).toEqual([smallLabel('RS-232'), bigLabel('0/1'), bigLabel('≤L4')]);
  });

  it('adds the port speed on a 4-wide port', () => {
    const lvl = openPort(4);
    expect(cellsOf(lvl)).toEqual([smallLabel('RS-232'), smallLabel('300 baud'), bigLabel('0/1'), bigLabel('≤L4')]);
    lvl.port.value = { ...lvl.port.value, level: 4 };
    expect(labels(lvl)).toEqual(['RS-232', '9600 baud', '0/3', '≤L4']);
  });

  it('gives every Port technology its short name and highest dwarf Level', () => {
    const lvl = openPort(3);
    const seen = PORT_TECHS.map(({ id }) => {
      lvl.port.value = { ...lvl.port.value, tech: id };
      const [name, , max] = labels(lvl);
      return `${name} ${max}`;
    });
    expect(seen).toEqual(['RS-232 ≤L4', '1Mb ETH ≤L5', 'TOKEN ≤L6', '10BASE-T ≤L7', 'FAST ETH ≤L8', 'GbE ≤L9']);
  });

  it('counts dwarves through against the Port capacity of the port Level', () => {
    const lvl = openPort(3);
    lvl.port.value = { ...lvl.port.value, passed: 1 };
    expect(labels(lvl)[1]).toBe('1/1');
    lvl.port.value = { ...lvl.port.value, level: 3, passed: 2 };
    expect(labels(lvl)[1]).toBe('2/2');
    lvl.port.value = { ...lvl.port.value, passed: 0 };
    expect(labels(lvl)[1]).toBe('0/2');
  });

  it('marks duplex with ⇅ in the leftmost cell only', () => {
    const lvl = openPort(3);
    expect([0, 1, 2].map((x) => portView(lvl, x, ctx()).corner)).toEqual([undefined, undefined, undefined]);
    lvl.port.value = { ...lvl.port.value, duplex: true };
    expect([0, 1, 2].map((x) => portView(lvl, x, ctx()).corner)).toEqual(['⇅', undefined, undefined]);
  });

  it('shows no labels or duplex mark on a buried port', () => {
    const lvl = makeLevelState(fixture());
    lvl.port.value = { ...lvl.port.value, duplex: true };
    for (const x of [1, 2]) {
      const v = portView(lvl, x, ctx());
      expect(v.label).toBeUndefined();
      expect(v.corner).toBeUndefined();
      expect(v.glyph).toBe('▒');
    }
  });

  it('labels a dug-out USB port only with USB', () => {
    const lvl = makeLevelState(fixture(4));
    lvl.port.value = { ...lvl.port.value, duplex: true, passed: 1 };
    expect([1, 2].map((x) => portView(lvl, x, ctx()).label)).toEqual([undefined, undefined]);
    lvl.exit.value = { buried: false, remaining: 0 };
    const views = [1, 2].map((x) => portView(lvl, x, ctx()));
    expect(views.map((v) => v.label)).toEqual([smallLabel('USB'), noLabel()]);
    expect(views.map((v) => v.corner)).toEqual([undefined, undefined]);
  });

  it('titles a USB port for sneakernet', () => {
    const lvl = makeLevelState(fixture(4));
    expect(portView(lvl, 1, ctx()).title).toBe('USB port, Level 1: 240 B of rock in the way');
    lvl.exit.value = { buried: false, remaining: 0 };
    expect(portView(lvl, 1, ctx()).title).toBe('USB port: walk a dwarf under it to sneakernet');
  });

  /**
   * The fixture Mine widened to 8 columns (centre line between columns 3 and 4), with a port
   * `width` cells wide from column `x`, on Mine `depth` (4 has a USB port).
   */
  function portAt(x: number, width: number, depth = 1): LevelState {
    const def = fixture(depth);
    def.width = 8;
    def.exit = { ...def.exit, x, width, level: 7 };
    return makeLevelState(def);
  }
  /** The tiny of each of the port's cells, left to right. */
  const tinies = (lvl: LevelState) =>
    Array.from({ length: lvl.def.exit.width }, (_, k) => portView(lvl, lvl.def.exit.x + k, ctx()).tiny);

  it("puts a buried port's Level on its rightmost cell when it lies wholly left of centre", () => {
    expect(tinies(portAt(0, 2))).toEqual([null, 7]);
    expect(tinies(portAt(0, 3))).toEqual([null, null, 7]);
  });

  it("puts a buried port's Level on its leftmost cell when it lies wholly right of centre", () => {
    expect(tinies(portAt(4, 2))).toEqual([7, null]);
    expect(tinies(portAt(5, 3))).toEqual([7, null, null]);
  });

  it("puts a straddling buried port's Level on the cell nearest the centre, the left one on a tie", () => {
    expect(tinies(portAt(3, 2))).toEqual([7, null]);
    expect(tinies(portAt(2, 4))).toEqual([null, 7, null, null]);
    expect(tinies(portAt(2, 3))).toEqual([null, 7, null]);
    expect(tinies(portAt(3, 3))).toEqual([7, null, null]);
  });

  it("shows a buried USB port's Level the same way", () => {
    expect(tinies(portAt(0, 2, 4))).toEqual([null, 7]);
    expect(tinies(portAt(3, 2, 4))).toEqual([7, null]);
  });

  it("names a buried port's Level in every cell's tooltip", () => {
    const net = portAt(3, 2);
    expect([3, 4].map((x) => portView(net, x, ctx()).title)).toEqual([
      'Network port, Level 7: 240 B of rock in the way',
      'Network port, Level 7: 240 B of rock in the way',
    ]);
    expect(portView(portAt(3, 2, 4), 4, ctx()).title).toBe('USB port, Level 7: 240 B of rock in the way');
  });

  it('shows no Level on an open port, and its titles name none', () => {
    const net = portAt(3, 2);
    net.exit.value = { buried: false, remaining: 0 };
    expect(tinies(net)).toEqual([null, null]);
    expect(portView(net, 3, ctx()).title).toBe('Network port');
    const usb = portAt(3, 2, 4);
    usb.exit.value = { buried: false, remaining: 0 };
    expect(tinies(usb)).toEqual([null, null]);
    expect(portView(usb, 3, ctx()).title).toBe('USB port: walk a dwarf under it to sneakernet');
  });

  it('never blinks the port: the view takes no open dialog', () => {
    const lvl = makeLevelState(fixture());
    lvl.exit.value = { buried: false, remaining: 0 };
    expect(portView(lvl, 1, ctx()).classes).toEqual(['wall', 'wall-port', 'wall-port-open']);
  });
});

describe('Floaters', () => {
  const floater = (id: number, cell: Floater['cell'], text: string, depth = 1): Floater => ({ id, depth, cell, text, ttl: 1 });

  it('a Mine cell carries the Floaters over it, oldest first, and lets them rise out of it', () => {
    const lvl = makeLevelState(fixture());
    const fs = [floater(1, 9, '+2 chips'), floater(2, 8, 'Hold'), floater(3, 9, '−1 Lv'), floater(4, 9, 'elsewhere', 2)];
    const v = cellView(lvl, 9, ctx({ floaters: fs }));
    expect(v.floaters).toEqual([fs[0], fs[2]]);
    expect(v.classes).toContain('cell-floating');
  });

  it('a cell with no Floater has none and stays clipped', () => {
    const v = cellView(makeLevelState(fixture()), 9, ctx({ floaters: [floater(1, { wall: 'top', x: 1 }, '+180 B')] }));
    expect(v.floaters).toBeUndefined();
    expect(v.classes).not.toContain('cell-floating');
  });

  it("a port cell of the top Wall carries a Floater on that Wall cell, and only that one", () => {
    const lvl = makeLevelState(fixture());
    lvl.exit.value = { buried: false, remaining: 0 };
    const reward = floater(1, { wall: 'top', x: 1 }, '+180 B');
    const c = ctx({ floaters: [reward, floater(2, 1, 'Hold'), floater(3, { wall: 'top', x: 1 }, '+9 B', 2)] });
    expect(portView(lvl, 1, c)).toMatchObject({ floaters: [reward], classes: ['wall', 'wall-port', 'wall-port-open', 'cell-floating'] });
    expect(portView(lvl, 2, c).floaters).toBeUndefined();
    expect(portView(lvl, 2, c).classes).not.toContain('cell-floating');
    // Mine cell 1 sits under the port's column 1: the Wall cell's Floater is not on it.
    expect(cellView(lvl, 1, c).floaters).toEqual([c.floaters[1]]);
  });
});

describe('dig bar', () => {
  it('shows no bar on a rock with no dwarf', () => {
    expect(cellView(makeLevelState(fixture()), 1, ctx()).digBar).toBeUndefined();
  });

  it('shows no bar on a rock a dwarf stands next to but is not digging', () => {
    const lvl = makeLevelState(fixture());
    expect(cellView(lvl, 0, ctx({ dwarves: [dwarf(1, 4, 5)] })).digBar).toBeUndefined();
  });

  it('shows remaining / size on a rock a dwarf is digging', () => {
    const def = fixture();
    def.blocks[0] = rock({ remaining: 30 });
    expect(cellView(makeLevelState(def), 0, ctx({ dwarves: [dwarf(1, 4, 0)] })).digBar).toBe(0.25);
  });

  it('shows the bar on an encrypted bit-rock being dug', () => {
    const def = fixture();
    def.blocks[0] = rock({ encrypted: true, remaining: 60 });
    expect(cellView(makeLevelState(def), 0, ctx({ dwarves: [dwarf(1, 4, 0)] })).digBar).toBe(0.5);
  });

  it('adds up the strikes of several dwarves digging the same rock', () => {
    const lvl = makeLevelState(fixture());
    const diggers = ctx({ dwarves: [dwarf(1, 4, 5), dwarf(2, 9, 5)] });
    dig(lvl, 5, 30);
    dig(lvl, 5, 30);
    expect(cellView(lvl, 5, diggers).digBar).toBe(0.5);
  });

  it('shows one bar for a buried Device, across its footprint, when any of its cells is targeted', () => {
    const lvl = makeLevelState(fixture());
    lvl.devices.value = [{ buried: true, remaining: 90 }];
    const c = ctx({ dwarves: [dwarf(1, 11, 7)] });
    expect(deviceView(lvl, 0, c)).toEqual({ x: 2, y: 1, w: 2, h: 1, digBar: 0.75 });
    expect([6, 7].map((i) => cellView(lvl, i, c).digBar)).toEqual([undefined, undefined]);
    expect(deviceView(lvl, 0, ctx()).digBar).toBeUndefined();
  });

  it.each([
    [2, 2],
    [2, 3],
    [3, 3],
  ])('gives a buried %i×%i Device one bar as wide as the Device', (w, h) => {
    const def = fixture();
    def.width = 3;
    def.height = 3;
    def.blocks = Array.from({ length: 9 }, (_, i): Block =>
      i % 3 < w && Math.floor(i / 3) < h ? { kind: 'device', device: 0, role: 'label', label: 0 } : empty(),
    );
    def.devices[0] = { id: 0, model: 'cpu:4004-cpu', x: 0, y: 0, w, h, buried: true, level: 1, size: 120 };
    const lvl = makeLevelState(def);
    lvl.devices.value = [{ buried: true, remaining: 30 }];
    const v = deviceView(lvl, 0, ctx({ dwarves: [dwarf(1, 2, (h - 1) * 3 + w - 1)] }));
    expect(v).toEqual({ x: 0, y: 0, w, h, digBar: 0.25 });
  });

  it('shows no bar on a dug-out Device', () => {
    const lvl = uncovered();
    expect(deviceView(lvl, 0, ctx({ dwarves: [dwarf(1, 10, 6)] })).digBar).toBeUndefined();
  });

  it('shows one bar across all of the port\'s Wall cells while a dwarf digs the port', () => {
    const lvl = makeLevelState(fixture());
    lvl.exit.value = { buried: true, remaining: 60 };
    const c = ctx({ dwarves: [dwarf(1, 1, EXIT)] });
    expect(portBar(lvl, c)).toEqual({ x: 1, y: -1, w: 2, h: 1, digBar: 0.25 });
    expect([1, 2].map((x) => portView(lvl, x, c).digBar)).toEqual([undefined, undefined]);
    expect(portBar(lvl, ctx())).toBeNull();
  });

  it('shows the bar on the USB port while it is dug, and none once it is open', () => {
    const lvl = makeLevelState(fixture(4));
    const c = ctx({ dwarves: [{ ...dwarf(1, 1, EXIT), depth: 4 }] });
    expect(portBar(lvl, c)?.digBar).toBe(1);
    lvl.exit.value = { buried: false, remaining: 0 };
    expect(portBar(lvl, c)).toBeNull();
  });

  it('ignores dwarves digging the same cell in another Mine', () => {
    const lvl = makeLevelState(fixture());
    expect(cellView(lvl, 0, ctx({ dwarves: [{ ...dwarf(1, 4, 0), depth: 2 }] })).digBar).toBeUndefined();
  });

  it('drops the bar once the dwarf leaves a half-dug rock, keeping the wear glyph', () => {
    const def = fixture();
    def.blocks[0] = rock({ remaining: 50 });
    const lvl = makeLevelState(def);
    expect(cellView(lvl, 0, ctx({ dwarves: [dwarf(1, 4, 0)] })).digBar).toBeCloseTo(50 / 120);
    const v = cellView(lvl, 0, ctx({ dwarves: [dwarf(1, 8, null)] }));
    expect(v.digBar).toBeUndefined();
    expect(v.glyph).toBe('▒');
  });
});
