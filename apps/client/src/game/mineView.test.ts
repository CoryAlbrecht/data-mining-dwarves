import { readFileSync } from 'node:fs';
import { batch, effect } from '@preact/signals-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bufferCap, CLOCK, DIG_CURVE, getDeviceModel, ladder, strikeDamage, commPortTechs, type Block, type MineDef, type RockBlock } from '@dmd/shared';

const TEST_CPU_ID = ladder('cpu')[0]!.id;
import { collect } from '../state/actions.ts';
import { endDrain, tick } from '../state/simulation.ts';
import {
  bytes, drainKey, drains, dwarves, dwarvesBought, EXIT, floaters, levels, makeLevelState,
  type Dwarf, type Floater, type LevelState,
} from '../state/world.ts';
import { mineView } from './mineView.ts';
import { labelCell, noLabel, type PortLabel } from './labels.ts';

/**
 * A tiny hand-built 4×3 Mine (row-major cell numbers), as in state/actions.test.ts:
 *
 *   ╔═╡▒▒╞═╗   port over columns 1–2 (hardness 240 B)
 *   ║ 0 1 2 3║  R R R R      R = 120 B rock (Level 1)
 *   ║ 4 5 6 7║  . R C C      C = buried 4004 CPU, 2×1 (120 B); 6 = Collect button, 7 = label
 *   ║ 8 9 A B║  . . . .
 *   ╚══╡ ╞══╝  Entry under column 1
 *
 * Depth 4 is the last Mine of LAN 1, so it has a USB port instead.
 */
const rock = (over: Partial<RockBlock> = {}): RockBlock => ({ kind: 'rock', level: 1, size: 120, remaining: 120, loot: { kind: 'bytes', amount: 50 }, ...over });
const empty = (): Block => ({ kind: 'empty' });

function fixture(depth = 1): MineDef {
  return {
    depth,
    lan: 0,
    lanIndex: depth - 1,
    seed: depth,
    width: 4,
    height: 3,
    entry: 1,
    blocks: [
      rock(), rock(), rock(), rock(),
      empty(), rock(), { kind: 'device', device: 0, role: 'collect', label: -1 }, { kind: 'device', device: 0, role: 'label', label: 0 },
      empty(), empty(), empty(), empty(),
    ],
    devices: [{ id: 0, model: TEST_CPU_ID, x: 2, y: 1, w: 2, h: 1, buried: true, level: 1, size: 120 }],
    exit: { kind: depth === 4 ? 'usb' : 'port', x: 1, width: 2, level: 1, size: 240 },
    theme: {
      name: 'Test',
      id: 'test',
      font: ['monospace'],
      inks: { normal: '#0f0' },
      glyphs: {
        rock: ['▓', '▒', '░'], encrypted: ['╬', '╪'], item: '¤', dwarf: ['☺'],
        wall: { h: '═', v: '║', tl: '╔', tr: '╗', bl: '╚', br: '╝' },
        gapL: '╡', gapR: '╞', portBuried: '▒', portOpen: ' ',
        collect: '⇩', spawn: '⑂', upgrade: '⇧',
      },
    },
  };
}

const cellView = (lvl: LevelState, i: number) => mineView(lvl).cell(i).value;
const deviceView = (lvl: LevelState, id: number) => mineView(lvl).device(id).value;
const portView = (lvl: LevelState, x: number) => mineView(lvl).port(x).value;
const portBar = (lvl: LevelState) => mineView(lvl).portBar.value;

/** The game state outside the Mine that its look depends on. */
interface World {
  dwarves?: Dwarf[];
  dwarvesBought?: number;
  bytes?: number;
  drains?: ReadonlyMap<string, number>;
  floaters?: Floater[];
}

/** Set the game state outside the Mine; what's left out keeps its value. */
function world(w: World): void {
  batch(() => {
    if (w.dwarves) dwarves.value = w.dwarves;
    if (w.dwarvesBought !== undefined) dwarvesBought.value = w.dwarvesBought;
    if (w.bytes !== undefined) bytes.value = w.bytes;
    if (w.drains) drains.value = w.drains;
    if (w.floaters) floaters.value = w.floaters;
  });
}

beforeEach(() => world({ dwarves: [], dwarvesBought: 0, bytes: 1e9, drains: new Map(), floaters: [] }));

function dwarf(id: number, pos: number, target: number | null = null): Dwarf {
  return { id, level: 1, depth: 1, pos, target, path: [], goal: null };
}

/** The fixture Mine with its CPU dug out, and a 2×2 layout: collect, upgrade, two labels. */
function uncovered(model = TEST_CPU_ID): LevelState {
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
    const v = cellView(lvl, 1);
    expect(v).toMatchObject({ glyph: '▓', tiny: 1, classes: ['cell', 'cell-rock'] });
    expect(v.title).toBe('Bit-rock, Level 1: 120 B left (20s for one L1 dwarf)');
  });

  it('wears a bit-rock down through the Theme glyphs as it is dug', () => {
    const def = fixture();
    def.blocks[1] = rock({ level: 3, remaining: 50 });
    const v = cellView(makeLevelState(def), 1);
    expect(v).toMatchObject({ glyph: '▒', tiny: 3 });
    expect(v.title).toBe('Bit-rock, Level 3: 50 B left (9s for one L1 dwarf)');
  });

  it('lights a cell next to a hole', () => {
    expect(cellView(makeLevelState(fixture()), 0).classes).toEqual(['cell', 'cell-rock', 'cell-lit']);
  });

  it('draws an encrypted bit-rock with the encrypted glyphs', () => {
    const def = fixture();
    def.blocks[1] = rock({ encrypted: true, remaining: 30 });
    const v = cellView(makeLevelState(def), 1);
    expect(v).toMatchObject({ glyph: '╪', tiny: 1 });
    expect(v.title).toMatch(/^Encrypted bit-rock, Level 1: 30 B left/);
  });

  it('draws an empty cell as a lit blank', () => {
    expect(cellView(makeLevelState(fixture()), 4)).toEqual({ glyph: '', tiny: null, title: '', classes: ['cell', 'cell-empty', 'cell-lit'] });
  });

  it('draws an Item of bytes or chips', () => {
    const def = fixture();
    def.blocks[4] = { kind: 'item', loot: { kind: 'bytes', amount: 1536 } };
    def.blocks[8] = { kind: 'item', loot: { kind: 'chip', chip: 'cron', count: 1 } };
    const lvl = makeLevelState(def);
    expect(cellView(lvl, 4)).toEqual({
      glyph: '¤', tiny: null, title: '1.5 kB: tap it or walk a dwarf onto it to pick it up', classes: ['cell', 'cell-item', 'cell-lit'], item: true,
    });
    expect(cellView(lvl, 8).title).toBe('A chip: tap it or walk a dwarf onto it to pick it up');
  });

  it('draws a Bug with its Level, as a button that opens its info card', () => {
    const def = fixture();
    def.blocks[5] = { kind: 'bug', species: 'heisenbug-moth', level: 8, revealed: true, stunned: true };
    expect(cellView(makeLevelState(def), 5)).toMatchObject({
      glyph: '∿', tiny: 8, title: 'Heisenbug Moth, Level 8: tap for details', bug: true,
    });
  });

  it('hands over the dwarf standing on a cell', () => {
    const lvl = makeLevelState(fixture());
    const d = dwarf(1, 9);
    world({ dwarves: [d] });
    expect(cellView(lvl, 9).dwarf).toBe(d);
    world({ dwarves: [{ ...d, depth: 2 }] });
    expect(cellView(lvl, 9).dwarf).toBeUndefined();
  });
});

describe('cellView: Devices', () => {
  it('draws a buried Device as worn rock, with the Level on its upgrade cell only', () => {
    const def = fixture();
    def.blocks[7] = { kind: 'device', device: 0, role: 'upgrade', label: -1 };
    const lvl = makeLevelState(def);
    lvl.devices.value = [{ buried: true, remaining: 60 }];
    expect(cellView(lvl, 6)).toEqual({
      glyph: '▒', tiny: null, title: 'Buried hardware, Level 1: 60 B left', classes: ['cell', 'cell-device', 'cell-lit', 'cell-buried'],
    });
    expect(cellView(lvl, 7)).toMatchObject({ glyph: '▒', tiny: 1 });
  });

  it('draws an uncovered Device: Collect button, upgrade cell with Level, label cells', () => {
    const lvl = uncovered();
    lvl.buffers.value = [12];
    lvl.deviceLevels.value = [3];
    expect(cellView(lvl, 6)).toMatchObject({
      glyph: '⇩', tiny: null, title: 'Collect 12 B', classes: ['cell', 'cell-device', 'cell-lit', 'cell-hardware'],
    });
    expect(cellView(lvl, 7)).toMatchObject({
      glyph: '⇧', tiny: 3, title: 'Upgrade 4004 CPU (Level 3)', classes: ['cell', 'cell-device', 'cell-lit', 'cell-hardware'],
    });
    expect(cellView(lvl, 2)).toMatchObject({
      glyph: '⚙', tiny: null, title: '4004 CPU: tap for details', classes: ['cell', 'cell-device', 'cell-hardware', 'cell-label', 'cell-device-mark', 'cell-device-mark-square'],
    });
    expect(cellView(lvl, 3).glyph).toBe('4004');
  });

  it('pulses the full Collect button with its usual glyph', () => {
    const lvl = uncovered();
    lvl.buffers.value = [bufferCap(getDeviceModel(TEST_CPU_ID), 1) - 1];
    expect(cellView(lvl, 6).classes).not.toContain('cell-full');
    lvl.buffers.value = [bufferCap(getDeviceModel(TEST_CPU_ID), 1)];
    expect(cellView(lvl, 6)).toMatchObject({ glyph: '⇩', classes: expect.arrayContaining(['cell-full']) });
  });

  it('defines the Collect button pulse as a 1.5s four-phase ease-in-out cycle disabled under reduced motion', () => {
    const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.cell-full \.glyph \{ animation: pulse 1\.5s ease-in-out infinite; \}/);
    const keyframes = css.match(/@keyframes pulse \{(?:[^{}]*\{[^}]*\})*\s*\}/)?.[0] ?? '';
    expect(keyframes).toMatch(/0%,\s*75%,\s*100%\s*\{\s*opacity:\s*1;\s*\}/);
    expect(keyframes).toMatch(/25%,\s*50%\s*\{\s*opacity:\s*0\.45;\s*\}/);
    const reducedMotion = css.match(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/)?.[0] ?? '';
    expect(reducedMotion).toMatch(/\.cell-full \.glyph \{ animation: none; \}/);
  });

  it('marks an automated Device ⟳ and never as full', () => {
    const lvl = uncovered();
    lvl.buffers.value = [bufferCap(getDeviceModel(TEST_CPU_ID), 1)];
    expect(cellView(lvl, 6).tinyCron).toBeUndefined();
    lvl.automated.value = [0];
    const v = cellView(lvl, 6);
    expect(v).toMatchObject({ glyph: '⇩', tiny: '⟳', tinyCron: true });
    expect(v.classes).not.toContain('cell-full');
    expect(cellView(lvl, 7).tinyCron).toBeUndefined();
    expect(cellView(lvl, 0).tinyCron).toBeUndefined();
  });

  it('gives the cron badge a transparent background and bright ink in CGA, EGA, and VGA', () => {
    for (const id of ['CGA', 'EGA', 'VGA']) {
      const css = readFileSync(new URL(`../../../../config/themes/${id}.css`, import.meta.url), 'utf8');
      expect(css).toMatch(
        new RegExp(`\\.theme-${id} \\.tiny\\.tiny-cron \\{[^}]*background:\\s*transparent;[^}]*color:\\s*var\\(--ink-bright-white\\);`),
      );
      expect(css).not.toMatch(new RegExp(`\\.theme-${id} \\.tiny \\{[^}]*background:\\s*transparent`));
    }
  });

  it("draws fork() with a spawn button and 🯅 / next dwarf's price labels", () => {
    const lvl = uncovered('fork');
    expect(cellView(lvl, 6)).toMatchObject({ glyph: '⑂', tiny: null, title: 'Spawn a dwarf' });
    expect([cellView(lvl, 2).glyph, cellView(lvl, 3).glyph]).toEqual(['🯅', '50 B']);
    world({ dwarvesBought: 1 });
    expect(cellView(lvl, 3).glyph).toBe('63 B');
    world({ dwarvesBought: 14 });
    expect(cellView(lvl, 3).glyph).toBe('1.11 kB');
    world({ dwarvesBought: 0 });
    expect(cellView(lvl, 3).glyph).toBe('50 B'); // after Sneakernet
    expect(cellView(lvl, 7)).toMatchObject({ glyph: '⇧', title: 'Upgrade fork() (Level 1)' });
  });

  it("dims fork()'s price label only while the player can't afford the next dwarf", () => {
    const lvl = uncovered('fork');
    const dimmed = (w: World) => {
      world(w);
      return cellView(lvl, 3).classes.includes('cell-unaffordable');
    };
    expect(dimmed({ bytes: 49 })).toBe(true);
    expect(dimmed({ bytes: 50 })).toBe(false);
    expect(dimmed({ bytes: 50, dwarvesBought: 1 })).toBe(true);
    expect(dimmed({ bytes: 63, dwarvesBought: 1 })).toBe(false);
    world({ bytes: 0 });
    for (const i of [2, 6, 7]) expect(cellView(lvl, i).classes).not.toContain('cell-unaffordable');
  });

  it("draws fork()'s 🯅 and CPU's ⚙ marks big, and no other label cell", () => {
    const fork = uncovered('fork');
    expect(cellView(fork, 2).classes).toContain('cell-device-mark');
    expect(cellView(fork, 2).classes).toContain('cell-device-mark-square');
    expect(cellView(fork, 3).classes).not.toContain('cell-device-mark');
    const cpu = uncovered();
    expect(cellView(cpu, 2).classes).toContain('cell-device-mark');
    expect(cellView(cpu, 2).classes).toContain('cell-device-mark-square');
    expect(cellView(cpu, 3).classes).not.toContain('cell-device-mark');
    const dram = uncovered('dram:64-kb-dram');
    expect(cellView(dram, 2).classes).toContain('cell-device-mark');
    expect(cellView(dram, 2).classes).toContain('cell-device-mark-small');
    expect(cellView(dram, 2).classes).not.toContain('cell-device-mark-square');
    const vram = uncovered('vram:16-kb-cga-vram');
    expect(cellView(vram, 2).classes).toContain('cell-device-mark');
    expect(cellView(vram, 2).classes).toContain('cell-device-mark-small');
    expect(cellView(vram, 2).classes).not.toContain('cell-device-mark-square');
    const disk = uncovered('storage:8-80-kb-floppy');
    for (const i of [2, 3]) expect(cellView(disk, i).classes).not.toContain('cell-device-mark');
  });

  it("never dims a producing Device's labels", () => {
    const lvl = uncovered();
    world({ bytes: 0 });
    for (const i of [2, 3]) expect(cellView(lvl, i).classes).not.toContain('cell-unaffordable');
  });

  it('never highlights a Device: the view takes no open dialog', () => {
    const lvl = uncovered();
    for (const i of [2, 3, 6, 7]) expect(cellView(lvl, i).classes.filter((c) => c.includes('selected'))).toEqual([]);
  });
});

describe('deviceView: Device fill', () => {
  const cap = bufferCap(getDeviceModel(TEST_CPU_ID), 1);
  const fill = (lvl: LevelState) => deviceView(lvl, 0).fill;

  it('spans the whole Device footprint with one fill', () => {
    const lvl = uncovered();
    expect(deviceView(lvl, 0)).toEqual({ x: 2, y: 0, w: 2, h: 2, fill: 0 });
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

  it("reads the cap at the Device's own Level", () => {
    const lvl = uncovered();
    lvl.buffers.value = [cap];
    const cap2 = bufferCap(getDeviceModel(TEST_CPU_ID), 2);
    lvl.deviceLevels.value = [2];
    expect(fill(lvl)).toBeCloseTo(cap / cap2);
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
    tick(100); // a third of the 300 s Buffer
    expect(fill(lvl)).toBeCloseTo(1 / 3);
    levels.value = [];
  });

  it('holds the fill at the level it drains from while the Device is in drains, whatever its Buffer', () => {
    const lvl = uncovered();
    lvl.buffers.value = [cap / 2];
    world({ drains: new Map([[drainKey(1, 0), 1]]) });
    expect(deviceView(lvl, 0)).toMatchObject({ fill: 1, draining: true });
    world({ drains: new Map([[drainKey(2, 0), 1]]) });
    expect(deviceView(lvl, 0)).toMatchObject({ fill: 0.5 });
    expect(deviceView(lvl, 0).draining).toBeUndefined();
  });

  it('never fills fork(), which is not a producing Device, nor a buried Device', () => {
    expect(fill(uncovered('fork'))).toBeUndefined();
    const lvl = makeLevelState(fixture());
    lvl.buffers.value = [cap];
    expect(fill(lvl)).toBeUndefined();
  });
});

describe('drains', () => {
  const cap = bufferCap(getDeviceModel(TEST_CPU_ID), 1);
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
    expect(deviceView(lvl, 0).fill).toBe(0);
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
    lvl.automated.value = [0];
    lvl.buffers.value = [cap / 2];
    tick(1);
    expect(drains.value.has(key)).toBe(false);
    lvl.buffers.value = [cap - 0.01];
    tick(1);
    expect(drains.value.get(key)).toBe(1);
  });
});

describe('portView', () => {
  it('draws a buried Comm port as rock with its Level and the bytes in the way', () => {
    expect(portView(makeLevelState(fixture()), 1)).toEqual({
      glyph: '▒', tiny: 1, title: 'Comm port, Level 1: 240 B of rock in the way', classes: ['wall', 'wall-port'],
    });
  });

  it('draws an open Comm port', () => {
    const lvl = makeLevelState(fixture());
    lvl.port.value = { ...lvl.port.value, tech: 'comm:serial-300' };
    lvl.exit.value = { buried: false, remaining: 0 };
    expect(portView(lvl, 2)).toEqual({
      glyph: '', tiny: null, title: 'Comm port', classes: ['wall', 'wall-port', 'wall-port-open'], label: labelCell('0/1', '≤L1'),
    });
  });

  it('labels a dug-out 2-wide Comm port with its technology, then in use/Comm port capacity stacked over Bandwidth', () => {
    const lvl = makeLevelState(fixture());
    lvl.port.value = { ...lvl.port.value, tech: 'comm:serial-300' };
    lvl.exit.value = { buried: false, remaining: 0 };
    expect([1, 2].map((x) => portView(lvl, x).label)).toEqual([labelCell('RS-232', '300 bps'), labelCell('0/1', '≤L1')]);
    expect(portView(lvl, 1).glyph).toBe('');
  });

  /** The fixture Mine with a dug-out Comm port `width` cells wide (columns 0 up). */
  function openPort(width: number): LevelState {
    const def = fixture();
    def.exit = { ...def.exit, x: 0, width };
    const lvl = makeLevelState(def);
    lvl.port.value = { ...lvl.port.value, tech: 'comm:serial-300' };
    lvl.exit.value = { buried: false, remaining: 0 };
    return lvl;
  }
  const cellsOf = (lvl: LevelState) => Array.from({ length: lvl.def.exit.width }, (_, k) => portView(lvl, lvl.def.exit.x + k).label!);
  /** Each cell's text, its lines joined by a space. */
  const labels = (lvl: LevelState) => cellsOf(lvl).map((l: PortLabel) => l.lines.join(' '));

  it('spreads the labels over a 3-wide port', () => {
    expect(cellsOf(openPort(3))).toEqual([labelCell('RS-232'), labelCell('300 bps'), labelCell('0/1', '≤L1')]);
  });

  it('spreads a labeled technology over 2-, 3-, and 4-wide ports', () => {
    for (const width of [2, 3, 4] as const) {
      const lvl = openPort(width);
      lvl.port.value = { ...lvl.port.value, tech: 'comm:gigabit', level: 3, passed: 2 };
      if (width === 2) expect(cellsOf(lvl)).toEqual([labelCell('GbE'), labelCell('2/5', '≤L10')]);
      if (width === 3) expect(cellsOf(lvl)).toEqual([labelCell('GbE'), labelCell('1 Gbps'), labelCell('2/5', '≤L10')]);
      if (width === 4) expect(cellsOf(lvl)).toEqual([labelCell('GbE'), labelCell('1 Gbps'), labelCell('2/5'), labelCell('≤L10')]);
    }
  });

  it("adds the technology's speed on a 4-wide port, the same at every Level", () => {
    const lvl = openPort(4);
    expect(cellsOf(lvl)).toEqual([labelCell('RS-232'), labelCell('300 bps'), labelCell('0/1'), labelCell('≤L1')]);
    lvl.port.value = { ...lvl.port.value, level: 5 };
    expect(labels(lvl)).toEqual(['RS-232', '300 bps', '0/3', '≤L2']);
  });

  it('gives every Comm Port Technology its short name and, at Level 1, a Bandwidth of its tier + 1', () => {
    const lvl = openPort(4);
    const seen = commPortTechs().map(({ id }) => {
      lvl.port.value = { ...lvl.port.value, tech: id };
      const [name, speed, , max] = labels(lvl);
      return `${name} ${speed} ${max}`;
    });
    expect(seen).toEqual([
      'RS-232 300 bps ≤L1',
      'RS-232 1200 bps ≤L2',
      'RS-232 2400 bps ≤L3',
      '1Mb ETH 1 Mbps ≤L3',
      'RS-232 9600 bps ≤L4',
      'TOKEN 2 Mbps ≤L4',
      'RS-232 19.2 kbps ≤L5',
      '10BASE-T 10 Mbps ≤L5',
      'RS-232 38.4 kbps ≤L6',
      'FAST ETH 100 Mbps ≤L6',
      'RS-232 57.6 kbps ≤L7',
      'GbE 1 Gbps ≤L7',
      'RS-232 115.2 kbps ≤L8',
    ]);
  });

  it('counts dwarves through against the Comm port capacity of the port Level and technology', () => {
    const lvl = openPort(3);
    lvl.port.value = { ...lvl.port.value, passed: 1 };
    expect(cellsOf(lvl)[2]!.lines[0]).toBe('1/1');
    lvl.port.value = { ...lvl.port.value, level: 3, passed: 2 };
    expect(cellsOf(lvl)[2]!.lines[0]).toBe('2/2');
    lvl.port.value = { ...lvl.port.value, passed: 0 };
    expect(cellsOf(lvl)[2]!.lines[0]).toBe('0/2');
  });

  it('marks duplex with ⇅ in the leftmost cell only', () => {
    const lvl = openPort(3);
    expect([0, 1, 2].map((x) => portView(lvl, x).corner)).toEqual([undefined, undefined, undefined]);
    lvl.port.value = { ...lvl.port.value, duplex: true };
    expect([0, 1, 2].map((x) => portView(lvl, x).corner)).toEqual(['⇅', undefined, undefined]);
  });

  it('shows no labels or duplex mark on a buried port', () => {
    const lvl = makeLevelState(fixture());
    lvl.port.value = { ...lvl.port.value, duplex: true };
    for (const x of [1, 2]) {
      const v = portView(lvl, x);
      expect(v.label).toBeUndefined();
      expect(v.corner).toBeUndefined();
      expect(v.glyph).toBe('▒');
    }
  });

  it('labels a dug-out USB port only with USB', () => {
    const lvl = makeLevelState(fixture(4));
    lvl.port.value = { ...lvl.port.value, duplex: true, passed: 1 };
    expect([1, 2].map((x) => portView(lvl, x).label)).toEqual([undefined, undefined]);
    lvl.exit.value = { buried: false, remaining: 0 };
    const views = [1, 2].map((x) => portView(lvl, x));
    expect(views.map((v) => v.label)).toEqual([labelCell('USB'), noLabel()]);
    expect(views.map((v) => v.corner)).toEqual([undefined, undefined]);
  });

  it('titles a USB port for sneakernet', () => {
    const lvl = makeLevelState(fixture(4));
    expect(portView(lvl, 1).title).toBe('USB port, Level 1: 240 B of rock in the way');
    lvl.exit.value = { buried: false, remaining: 0 };
    expect(portView(lvl, 1).title).toBe('USB port: walk a dwarf under it to sneakernet');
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
    Array.from({ length: lvl.def.exit.width }, (_, k) => portView(lvl, lvl.def.exit.x + k).tiny);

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
    expect([3, 4].map((x) => portView(net, x).title)).toEqual([
      'Comm port, Level 7: 240 B of rock in the way',
      'Comm port, Level 7: 240 B of rock in the way',
    ]);
    expect(portView(portAt(3, 2, 4), 4).title).toBe('USB port, Level 7: 240 B of rock in the way');
  });

  it('shows no Level on an open port, and its titles name none', () => {
    const net = portAt(3, 2);
    net.exit.value = { buried: false, remaining: 0 };
    expect(tinies(net)).toEqual([null, null]);
    expect(portView(net, 3).title).toBe('Comm port');
    const usb = portAt(3, 2, 4);
    usb.exit.value = { buried: false, remaining: 0 };
    expect(tinies(usb)).toEqual([null, null]);
    expect(portView(usb, 3).title).toBe('USB port: walk a dwarf under it to sneakernet');
  });

  it('never blinks the port: the view takes no open dialog', () => {
    const lvl = makeLevelState(fixture());
    lvl.exit.value = { buried: false, remaining: 0 };
    expect(portView(lvl, 1).classes).toEqual(['wall', 'wall-port', 'wall-port-open']);
  });
});

describe('Floaters', () => {
  const floater = (id: number, cell: Floater['cell'], text: string, depth = 1): Floater => ({ id, depth, cell, text, ttl: 1 });

  it('a Mine cell carries the Floaters over it, oldest first, and lets them rise out of it', () => {
    const lvl = makeLevelState(fixture());
    const fs = [floater(1, 9, '+2 chips'), floater(2, 8, 'Hold'), floater(3, 9, '−1 Lv'), floater(4, 9, 'elsewhere', 2)];
    world({ floaters: fs });
    const v = cellView(lvl, 9);
    expect(v.floaters).toEqual([fs[0], fs[2]]);
    expect(v.classes).toContain('cell-floating');
  });

  it('a cell with no Floater has none and stays clipped', () => {
    world({ floaters: [floater(1, { wall: 'top', x: 1 }, '+180 B')] });
    const v = cellView(makeLevelState(fixture()), 9);
    expect(v.floaters).toBeUndefined();
    expect(v.classes).not.toContain('cell-floating');
  });

  it("a port cell of the top Wall carries a Floater on that Wall cell, and only that one", () => {
    const lvl = makeLevelState(fixture());
    lvl.exit.value = { buried: false, remaining: 0 };
    const reward = floater(1, { wall: 'top', x: 1 }, '+180 B');
    const hold = floater(2, 1, 'Hold');
    world({ floaters: [reward, hold, floater(3, { wall: 'top', x: 1 }, '+9 B', 2)] });
    expect(portView(lvl, 1)).toMatchObject({ floaters: [reward], classes: ['wall', 'wall-port', 'wall-port-open', 'cell-floating'] });
    expect(portView(lvl, 2).floaters).toBeUndefined();
    expect(portView(lvl, 2).classes).not.toContain('cell-floating');
    // Mine cell 1 sits under the port's column 1: the Wall cell's Floater is not on it.
    expect(cellView(lvl, 1).floaters).toEqual([hold]);
  });
});

describe('dig bar', () => {
  it('shows no bar on a rock with no dwarf', () => {
    expect(cellView(makeLevelState(fixture()), 1).digBar).toBeUndefined();
  });

  it('shows no bar on a rock a dwarf stands next to but is not digging', () => {
    const lvl = makeLevelState(fixture());
    world({ dwarves: [dwarf(1, 4, 5)] });
    expect(cellView(lvl, 0).digBar).toBeUndefined();
  });

  it('shows remaining / size on a rock a dwarf is digging', () => {
    const def = fixture();
    def.blocks[0] = rock({ remaining: 30 });
    world({ dwarves: [dwarf(1, 4, 0)] });
    expect(cellView(makeLevelState(def), 0).digBar).toBe(0.25);
  });

  it('shows the bar on an encrypted bit-rock being dug', () => {
    const def = fixture();
    def.blocks[0] = rock({ encrypted: true, remaining: 60 });
    world({ dwarves: [dwarf(1, 4, 0)] });
    expect(cellView(makeLevelState(def), 0).digBar).toBe(0.5);
  });

  it('adds up the strikes of several dwarves digging the same rock', () => {
    const lvl = makeLevelState(fixture());
    levels.value = [lvl];
    world({ dwarves: [dwarf(1, 4, 5), dwarf(2, 9, 5)] });
    // Both strike the 120 B rock until 60 B are gone.
    tick((60 / (2 * strikeDamage(1))) * DIG_CURVE.strikeSeconds);
    expect(cellView(lvl, 5).digBar).toBe(0.5);
    levels.value = [];
  });

  it('shows one bar for a buried Device, across its footprint, when any of its cells is targeted', () => {
    const lvl = makeLevelState(fixture());
    lvl.devices.value = [{ buried: true, remaining: 90 }];
    world({ dwarves: [dwarf(1, 11, 7)] });
    expect(deviceView(lvl, 0)).toEqual({ x: 2, y: 1, w: 2, h: 1, digBar: 0.75 });
    expect([6, 7].map((i) => cellView(lvl, i).digBar)).toEqual([undefined, undefined]);
    world({ dwarves: [] });
    expect(deviceView(lvl, 0).digBar).toBeUndefined();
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
    def.devices[0] = { id: 0, model: TEST_CPU_ID, x: 0, y: 0, w, h, buried: true, level: 1, size: 120 };
    const lvl = makeLevelState(def);
    lvl.devices.value = [{ buried: true, remaining: 30 }];
    world({ dwarves: [dwarf(1, 2, (h - 1) * 3 + w - 1)] });
    const v = deviceView(lvl, 0);
    expect(v).toEqual({ x: 0, y: 0, w, h, digBar: 0.25 });
  });

  it('shows no bar on a dug-out Device', () => {
    const lvl = uncovered();
    world({ dwarves: [dwarf(1, 10, 6)] });
    expect(deviceView(lvl, 0).digBar).toBeUndefined();
  });

  it('shows one bar across all of the port\'s Wall cells while a dwarf digs the port', () => {
    const lvl = makeLevelState(fixture());
    lvl.exit.value = { buried: true, remaining: 60 };
    world({ dwarves: [dwarf(1, 1, EXIT)] });
    expect(portBar(lvl)).toEqual({ x: 1, y: -1, w: 2, h: 1, digBar: 0.25 });
    expect([1, 2].map((x) => portView(lvl, x).digBar)).toEqual([undefined, undefined]);
    world({ dwarves: [] });
    expect(portBar(lvl)).toBeNull();
  });

  it('shows the bar on the USB port while it is dug, and none once it is open', () => {
    const lvl = makeLevelState(fixture(4));
    world({ dwarves: [{ ...dwarf(1, 1, EXIT), depth: 4 }] });
    expect(portBar(lvl)?.digBar).toBe(1);
    lvl.exit.value = { buried: false, remaining: 0 };
    expect(portBar(lvl)).toBeNull();
  });

  it('ignores dwarves digging the same cell in another Mine', () => {
    const lvl = makeLevelState(fixture());
    world({ dwarves: [{ ...dwarf(1, 4, 0), depth: 2 }] });
    expect(cellView(lvl, 0).digBar).toBeUndefined();
  });

  it('drops the bar once the dwarf leaves a half-dug rock, keeping the wear glyph', () => {
    const def = fixture();
    def.blocks[0] = rock({ remaining: 50 });
    const lvl = makeLevelState(def);
    world({ dwarves: [dwarf(1, 4, 0)] });
    expect(cellView(lvl, 0).digBar).toBeCloseTo(50 / 120);
    world({ dwarves: [dwarf(1, 8, null)] });
    const v = cellView(lvl, 0);
    expect(v.digBar).toBeUndefined();
    expect(v.glyph).toBe('▒');
  });
});

describe('mineView: each cell redraws only on its own change', () => {
  /** How many times `read` runs as state changes: once at first, then once per change it sees. */
  function watch(read: () => unknown): { runs: number; stop: () => void } {
    const w = { runs: 0, stop: () => {} };
    w.stop = effect(() => {
      read();
      w.runs++;
    });
    return w;
  }

  it('gives the same view signal for the same cell of the same Mine', () => {
    const lvl = makeLevelState(fixture());
    expect(mineView(lvl).cell(1)).toBe(mineView(lvl).cell(1));
  });

  it('leaves a cell alone when a Floater rises from another cell, and redraws the cell it rises from', () => {
    const lvl = makeLevelState(fixture());
    const here = watch(() => mineView(lvl).cell(9).value);
    const there = watch(() => mineView(lvl).cell(0).value);
    world({ floaters: [{ id: 1, depth: 1, cell: 9, text: '+2 chips', ttl: 1 }] });
    expect([here.runs, there.runs]).toEqual([2, 1]);
    here.stop();
    there.stop();
  });

  it("leaves the Mine alone when the player's bytes change, except a fork() price label it dims", () => {
    const lvl = uncovered('fork');
    const rockCell = watch(() => mineView(lvl).cell(1).value);
    const price = watch(() => mineView(lvl).cell(3).value);
    const fill = watch(() => mineView(lvl).device(0).value);
    world({ bytes: 1e9 + 1 });
    expect([rockCell.runs, price.runs, fill.runs]).toEqual([1, 1, 1]);
    world({ bytes: 0 });
    expect([rockCell.runs, price.runs, fill.runs]).toEqual([1, 2, 1]);
    for (const w of [rockCell, price, fill]) w.stop();
  });

  it('redraws only the cells a dwarf walks between, and the port bar only when its digging starts', () => {
    const lvl = makeLevelState(fixture());
    world({ dwarves: [dwarf(1, 8)] });
    const from = watch(() => mineView(lvl).cell(8).value);
    const to = watch(() => mineView(lvl).cell(9).value);
    const other = watch(() => mineView(lvl).cell(11).value);
    const bar = watch(() => mineView(lvl).portBar.value);
    world({ dwarves: [dwarf(1, 9)] });
    expect([from.runs, to.runs, other.runs, bar.runs]).toEqual([2, 2, 1, 1]);
    world({ dwarves: [dwarf(1, 9, EXIT)] });
    expect([from.runs, other.runs, bar.runs]).toEqual([2, 1, 2]);
    for (const w of [from, to, other, bar]) w.stop();
  });
});
