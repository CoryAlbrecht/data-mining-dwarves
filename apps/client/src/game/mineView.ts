import { computed, type ReadonlySignal } from '@preact/signals-react';
import { bufferCap, bugGlyph, getBug, getDeviceModel, portLevelColumn, secondsToDig, type Block, type Glyph } from '@dmd/shared';
import {
  bytes, deviceLevel, drainKey, drains, dwarves, dwarvesBought, EXIT, fillFraction, floaters,
  type Dwarf, type Floater, type FloaterCell, type LevelState,
} from '../state/world.ts';
import { formatBytes, formatDuration } from './format.ts';
import { deviceLabels, noLabel, portLabels, smallLabel, type PortLabel } from './labels.ts';

/**
 * How one Mine is drawn, read straight from the game state: one view signal per Mine cell, port
 * cell and Device, and one for the port's dig bar. Each signal changes only when what it draws
 * changes, so a component reading it redraws only then: a Floater, a step or a byte earned
 * redraws the few cells it touches, not the whole grid.
 */
export interface MineView {
  /** Mine cell `i`. */
  cell(i: number): ReadonlySignal<CellView>;
  /** The port's cell at column `x` of the top Wall (x inside the port's stretch). */
  port(x: number): ReadonlySignal<CellView>;
  /** What spans Device `id`'s whole footprint: its fill or its dig bar. */
  device(id: number): ReadonlySignal<DeviceView>;
  /** The port's one dig bar while a dwarf digs it; null otherwise. */
  portBar: ReadonlySignal<BarView | null>;
}

const views = new WeakMap<LevelState, MineView>();

/** The view of Mine `lvl`: the same one each time for the same Mine. */
export function mineView(lvl: LevelState): MineView {
  let view = views.get(lvl);
  if (!view) {
    const cells = new Map<number, ReadonlySignal<CellView>>();
    const ports = new Map<number, ReadonlySignal<CellView>>();
    const devices = new Map<number, ReadonlySignal<DeviceView>>();
    const once = <T>(m: Map<number, ReadonlySignal<T>>, k: number, draw: () => T) => {
      let s = m.get(k);
      if (!s) m.set(k, (s = steady(draw)));
      return s;
    };
    view = {
      cell: (i) => once(cells, i, () => cellView(lvl, i)),
      port: (x) => once(ports, x, () => portView(lvl, x)),
      device: (id) => once(devices, id, () => deviceView(lvl, id)),
      portBar: steady(() => portBar(lvl)),
    };
    views.set(lvl, view);
  }
  return view;
}

/** A computed signal of `draw` that keeps its old value while a redraw comes out the same. */
function steady<T>(draw: () => T): ReadonlySignal<T> {
  let last: T | undefined;
  let drawn = false;
  return computed(() => {
    const next = draw();
    if (drawn && same(last, next)) return last as T;
    drawn = true;
    return (last = next);
  });
}

/** Whether two views draw the same: equal plain data, compared all the way down. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * What to draw in one Mine cell or one port cell of the top Wall. The grid renders only this, with
 * a DeviceView and the port's BarView for what spans a whole Device or the whole port.
 */
export interface CellView {
  /** The Theme's glyph, or plain text (a Device label). */
  glyph: Glyph;
  /** Small number or mark in the bottom-right corner, if any. */
  tiny: string | number | null;
  /** True when `tiny` is the ⟳ cron indicator on an automated Collect cell (keeps full badge size in CGA). */
  tinyCron?: true;
  /** Hover text; '' for none. */
  title: string;
  classes: string[];
  /** The dwarf standing on the cell; when set, the grid draws it instead of glyph and tiny. */
  dwarf?: Dwarf;
  /** Label text drawn in place of the glyph (a dug-out port's cells). */
  label?: PortLabel;
  /** Small mark in the top-right corner (⇅ on a port with duplex). */
  corner?: string;
  /** An Item lies here: the grid draws a button that picks it up (tap, click, Enter or Space). */
  item?: true;
  /** A revealed Bug is here: the grid draws a button that opens its info card. */
  bug?: true;
  /** Dig bar: the fraction (remaining / size) left of the rock; set only while a dwarf digs it. */
  digBar?: number;
  /** The Floaters rising from this cell, oldest first; set only when there are some. */
  floaters?: Floater[];
}

/** A stretch of whole cells, in Mine cell coordinates: row -1 is the top Wall. */
export interface Footprint {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What to draw across one Device's whole footprint, over or under its cells. */
export interface DeviceView extends Footprint {
  /**
   * A producing Device's Buffer level over its cap, 0..1: one level across the footprint, rising
   * from the bottom row like a tank. While it drains, the level it drains from.
   */
  fill?: number;
  /** The fill is draining to empty after a collect (over CLOCK.drainMs); Buffer changes wait. */
  draining?: true;
  /** A buried Device's dig bar (remaining / size), along its top row; set only while a dwarf digs it. */
  digBar?: number;
}

/** One dig bar along the top edge of a footprint, as wide as it: the fraction left of what's being dug. */
export interface BarView extends Footprint {
  digBar: number;
}

/** Pick a wear glyph: untouched → nearly dug out. */
function worn(glyphs: readonly Glyph[], remaining: number, size: number): Glyph {
  const used = 1 - remaining / size;
  return glyphs[Math.min(glyphs.length - 1, Math.floor(used * glyphs.length))]!;
}

/** Whether any dwarf in this Mine is digging a target that `hit` accepts (a cell number or EXIT). */
const beingDug = (lvl: LevelState, hit: (target: number) => boolean) =>
  dwarves.value.some((d) => d.depth === lvl.def.depth && d.target !== null && hit(d.target));

/** Same cell? Mine cells by index, Wall cells by their Wall and column. */
const sameCell = (a: FloaterCell, b: FloaterCell) =>
  typeof a === 'number' || typeof b === 'number' ? a === b : a.wall === b.wall && a.x === b.x;

/** Give `v` the Floaters rising from `cell` of `lvl`, and let them rise out of it. */
function addFloaters(lvl: LevelState, cell: FloaterCell, v: CellView): void {
  const here = floaters.value.filter((f) => f.depth === lvl.def.depth && sameCell(f.cell, cell));
  if (here.length === 0) return;
  v.floaters = here;
  v.classes.push('cell-floating');
}

/** How to draw Mine cell `i`. */
function cellView(lvl: LevelState, i: number): CellView {
  const depth = lvl.def.depth;
  const g = lvl.def.theme.glyphs;
  const b = lvl.blocks.value[i]!;
  const dwarf = dwarves.value.find((d) => d.depth === depth && d.pos === i);
  const v: CellView = { glyph: '', tiny: null, title: '', classes: ['cell', `cell-${b.kind}`] };
  if (dwarf) v.dwarf = dwarf;
  if (lvl.exposed.value.has(i) || b.kind === 'empty' || b.kind === 'item') v.classes.push('cell-lit');

  switch (b.kind) {
    case 'empty':
      break;
    case 'item':
      v.glyph = g.item;
      v.title = `${
        b.loot.kind === 'bytes'
          ? formatBytes(b.loot.amount)
          : b.loot.bytes
            ? `Chips and ${formatBytes(b.loot.bytes)}`
            : 'A chip'
      }: tap it or walk a dwarf onto it to pick it up`;
      v.item = true;
      break;
    case 'rock':
      v.glyph = worn(b.encrypted ? g.encrypted : g.rock, b.remaining, b.size);
      v.tiny = b.level;
      if (beingDug(lvl, (t) => t === i)) v.digBar = b.remaining / b.size;
      v.title = `${b.encrypted ? 'Encrypted bit-rock' : 'Bit-rock'}, Level ${b.level}: ${formatBytes(b.remaining)} left (${formatDuration(secondsToDig(1, b.remaining))} for one L1 dwarf)`;
      break;
    case 'bug': {
      if (!b.revealed) break;
      const bug = getBug(b.species);
      v.glyph = bugGlyph(lvl.def.theme, b.species);
      v.tiny = b.level;
      v.title = `${bug.name}, Level ${b.level}: tap for details`;
      v.bug = true;
      break;
    }
    case 'device':
      deviceCell(lvl, b, v);
      break;
  }
  addFloaters(lvl, i, v);
  return v;
}

function deviceCell(lvl: LevelState, b: Extract<Block, { kind: 'device' }>, v: CellView): void {
  const g = lvl.def.theme.glyphs;
  const def = lvl.def.devices[b.device]!;
  const state = lvl.devices.value[b.device]!;
  if (state.buried) {
    v.glyph = worn(g.rock, state.remaining, def.size);
    if (b.role === 'upgrade') v.tiny = def.level;
    v.title = `Buried hardware, Level ${def.level}: ${formatBytes(state.remaining)} left`;
    v.classes.push('cell-buried');
    return;
  }
  v.classes.push('cell-hardware');
  const model = getDeviceModel(def.model);
  const level = deviceLevel(lvl, b.device);
  const buffer = lvl.buffers.value[b.device] ?? 0;
  const cap = bufferCap(model, level);
  if (b.role === 'collect') {
    if (model.kind === 'forge') v.glyph = g.spawn;
    else {
      const full = buffer >= cap - 1e-6;
      const auto = lvl.automated.value.includes(b.device);
      v.glyph = g.collect;
      if (full && !auto) v.classes.push('cell-full');
      if (auto) {
        v.tiny = '⟳';
        v.tinyCron = true;
      }
    }
    v.title = model.kind === 'forge' ? 'Spawn a dwarf' : `Collect ${formatBytes(buffer)}`;
  } else if (b.role === 'upgrade') {
    v.glyph = g.upgrade;
    v.tiny = level;
    v.title = `Upgrade ${model.name} (Level ${level})`;
  } else {
    const n = lvl.blocks.value.filter((c) => c.kind === 'device' && c.device === b.device && c.role === 'label').length;
    const forge = model.kind === 'forge';
    const label = deviceLabels(def.model, n, forge ? { dwarvesBought: dwarvesBought.value, bytes: bytes.value } : undefined)[b.label];
    v.glyph = label?.text ?? '';
    v.classes.push('cell-label', ...(label?.classes ?? []));
    v.title = `${model.name}: tap for details`;
  }
}

/**
 * How to draw Device `id` across its whole footprint: a buried Device's one dig bar while it's
 * dug, or a producing Device's one fill level. fork() produces nothing, so it has neither.
 */
function deviceView(lvl: LevelState, id: number): DeviceView {
  const def = lvl.def.devices[id]!;
  const state = lvl.devices.value[id]!;
  const v: DeviceView = { x: def.x, y: def.y, w: def.w, h: def.h };
  if (state.buried) {
    const ofThisDevice = (t: number) => {
      const c = lvl.blocks.value[t];
      return c?.kind === 'device' && c.device === id;
    };
    if (beingDug(lvl, ofThisDevice)) v.digBar = state.remaining / def.size;
    return v;
  }
  const model = getDeviceModel(def.model);
  if (model.kind === 'forge') return v;
  const from = drains.value.get(drainKey(lvl.def.depth, id));
  if (from !== undefined) {
    v.fill = from;
    v.draining = true;
  } else {
    v.fill = fillFraction(lvl, id);
  }
  return v;
}

/** How to draw the port's cell at column `x` of the top Wall (x is inside the port's stretch). */
function portView(lvl: LevelState, x: number): CellView {
  const { def } = lvl;
  const g = def.theme.glyphs;
  const exit = lvl.exit.value;
  const name = def.exit.kind === 'usb' ? 'USB port' : 'Comm port';
  const title = exit.buried
    ? `${name}, Level ${def.exit.level}: ${formatBytes(exit.remaining)} of rock in the way`
    : def.exit.kind === 'usb'
      ? `${name}: walk a dwarf under it to sneakernet`
      : name;
  const classes = ['wall', 'wall-port'];
  if (!exit.buried) classes.push('wall-port-open');
  const v: CellView = {
    glyph: exit.buried ? worn([g.portBuried, g.portBuried, g.portBuried], exit.remaining, def.exit.size) : g.portOpen,
    tiny: exit.buried && x === portLevelColumn(def.exit, def.width) ? def.exit.level : null,
    title,
    classes,
  };
  if (!exit.buried) portLabel(lvl, x - def.exit.x, v);
  addFloaters(lvl, { wall: 'top', x }, v);
  return v;
}

/** The port's one dig bar across all of its Wall cells, while a dwarf digs it; null otherwise. */
function portBar(lvl: LevelState): BarView | null {
  const exit = lvl.exit.value;
  if (!exit.buried || !beingDug(lvl, (t) => t === EXIT)) return null;
  const { x, width, size } = lvl.def.exit;
  return { x, y: -1, w: width, h: 1, digBar: exit.remaining / size };
}

/** A dug-out port's label text (and duplex mark) for its cell `k` from the left. */
function portLabel(lvl: LevelState, k: number, v: CellView): void {
  const { exit } = lvl.def;
  const port = lvl.port.value;
  v.glyph = '';
  if (exit.kind === 'usb') {
    v.label = k === 0 ? smallLabel('USB') : noLabel();
    return;
  }
  v.label = portLabels(port, exit.width)[k] ?? noLabel();
  if (k === 0 && port.duplex) v.corner = '⇅';
}
