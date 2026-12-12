/**
 * Game state lives in module-level signals, not component state.
 *
 * Rules of thumb for this codebase:
 *  - State = `signal()`. Derived values = `computed()`. Never mirror one signal into another.
 *  - Mutations go through action functions (state/actions.ts); wrap multi-signal updates in `batch()`.
 *  - Components just read `.value`; the signals Babel transform subscribes them automatically.
 *  - Side effects (timers, persistence) live in state/ modules, not in useEffect.
 *
 * Each Mine in the Chain owns its own signals (LevelState), so a change in one Mine only
 * re-renders that Mine. Terms follow GLOSSARY.md.
 */
import { computed, signal, type ReadonlySignal, type Signal } from '@preact/signals-react';
import {
  bufferCap,
  deviceRate,
  FORGE_ID,
  getDeviceModel,
  startTech,
  type Block,
  type DeviceDef,
  type MineDef,
  type CommPortState,
} from '@dmd/shared';

/** Target value meaning "the port in the top Wall" rather than a cell. */
export const EXIT = -1;

export interface Dwarf {
  id: number;
  level: number;
  /** Depth of the Mine this dwarf is in. */
  depth: number;
  /** Cell the dwarf stands on. One dwarf per cell. */
  pos: number;
  /** What it's mining: an adjacent cell, EXIT (the port above the top row), or null. */
  target: number | null;
  /** Cells still to walk through (from a drag), in order. */
  path: number[];
  /** What to mine once the path is walked: a cell, EXIT, or null. */
  goal: number | null;
  /**
   * How many Attacks this dwarf has been in (absent: none yet). Only its changes matter: they
   * tell a held key that a Bug attacked between steps, so the walk stops.
   */
  attacks?: number;
}

/** The changing part of a Device or port: is it still buried, and how much is left to dig. */
export interface DigState {
  buried: boolean;
  remaining: number;
}

export interface LevelState {
  def: MineDef;
  blocks: Signal<Block[]>;
  /** Indexed by Device id. */
  devices: Signal<DigState[]>;
  exit: Signal<DigState>;
  /** Uncollected bytes, indexed by Device id. */
  buffers: Signal<number[]>;
  /** Device ids with a cron job (they collect their own bytes). */
  automated: Signal<number[]>;
  /**
   * Each Device's Level, indexed by Device id: it belongs to that Device in this Mine, not to its
   * model (ADR 0008). fork()'s entry is unused: its Level is game-wide (forkLevel).
   */
  deviceLevels: Signal<number[]>;
  port: Signal<CommPortState>;
  /** Cells next to a hole or item: the ones a dwarf could be standing beside. */
  exposed: ReadonlySignal<Set<number>>;
}

/** A Mine as the save holds it: the MineDef it was generated with, and its state since. */
export interface SavedLevel {
  depth: number;
  /**
   * The Mine as generated when it was first opened. Restoring builds the Mine from this, so a
   * change to the generator or its tunables never reaches a Mine already played.
   */
  def: MineDef;
  blocks: Block[];
  devices: DigState[];
  exit: DigState;
  buffers: number[];
  automated: number[];
  deviceLevels: number[];
  port: CommPortState;
}

/** A Mine's state since it was generated: everything a SavedLevel holds besides its MineDef. */
export type MineProgress = Omit<SavedLevel, 'def'>;

// ── Core state ────────────────────────────────────────────────────────────────
export const bytes = signal(0);
export const lifetimeBytes = signal(0);
/** The current LAN's Chain, oldest Mine first. Look Mines up with levelAt(depth). */
export const levels = signal<LevelState[]>([]);
export const dwarves = signal<Dwarf[]>([]);
/** How many dwarves have been bought from fork(), the whole game; each costs more than the last. */
export const dwarvesBought = signal(0);
/** Chip counts by chip id: chips stay pooled by model, whichever Device they are spent on. */
export const inventory = signal<Record<string, number>>({});
/** fork()'s Level: game-wide, since there is only one fork(). Sneakernet drops it to 1. */
export const forkLevel = signal(1);
/**
 * Depth of the Mine fork() is in: the deepest Mine a dwarf has reached. Every other Mine's fork()
 * spot is open floor (ADR 0008).
 */
export const forkDepth = signal(1);
/** The dwarf keyboard moves apply to (follows focus / tap). */
export const selectedDwarf = signal<number | null>(null);
/** What a dialog over the page is showing: one Device's, one port's or one Bug's details. */
export type DialogSubject =
  | { kind: 'device'; depth: number; device: number }
  | { kind: 'port'; depth: number }
  | { kind: 'bug'; depth: number; cell: number };
/** The one open dialog, if any. */
export const dialogSubject = signal<DialogSubject | null>(null);
/** A dwarf being dragged with mouse or touch, and where the pointer is. */
export const drag = signal<{ id: number; x: number; y: number } | null>(null);
export const message = signal<string | null>(null);

/** A cell of the top Wall, by Mine column `x`: where the port sits. */
export interface TopWallCell {
  wall: 'top';
  x: number;
}
/** Where a Floater rises: a Mine cell by its index, or a cell of the top Wall. */
export type FloaterCell = number | TopWallCell;

/** A Floater over one cell, such as a fight's `+2 chips`, until its time runs out. */
export interface Floater {
  id: number;
  depth: number;
  cell: FloaterCell;
  text: string;
  /** Real seconds left on screen. */
  ttl: number;
}
/** The Floaters on screen, oldest first. */
export const floaters = signal<Floater[]>([]);
/**
 * Devices whose fill is draining after a collect, by drainKey(depth, id), each with the fill level
 * (0..1) it drains from. Display state only: game rules never read it. While a Device is listed its
 * fill drains to empty over CLOCK.drainMs and ignores its Buffer, so a refill can't cut the drain
 * short; then the fill follows the Buffer again. Changed by startDrain and endDrain (simulation.ts).
 */
export const drains = signal<ReadonlyMap<string, number>>(new Map());
/** A Device's key in drains. */
export const drainKey = (depth: number, id: number) => `${depth}:${id}`;
export const loading = signal(false);
/** Wall-clock time (ms since epoch) the game has been simulated up to. Saved with the game. */
export const lastSimulatedAt = signal(Date.now());

/** What happened while the player was away, for the welcome-back summary. */
export interface AwaySummary {
  /** Time credited, at most CLOCK.maxOfflineSeconds. */
  seconds: number;
  /** Away longer than the cap. */
  capped: boolean;
  /** Bytes cron jobs collected. */
  cronBytes: number;
  /** Bytes paid for uncovering Devices and opening ports. */
  uncoverBytes: number;
  /** Bytes waiting in Buffers now. */
  bufferedBytes: number;
  rocksBroken: number;
  /** Items lying on the floor now. */
  itemsOnFloor: number;
  devicesUncovered: number;
  /** Network and USB ports opened. */
  portsOpened: number;
}
/** The welcome-back summary on screen, if any. */
export const welcomeBack = signal<AwaySummary | null>(null);

// ── Lookups ───────────────────────────────────────────────────────────────────
export function levelAt(depth: number): LevelState | undefined {
  const first = levels.value[0]?.def.depth;
  return first === undefined ? undefined : levels.value[depth - first];
}

/** Holes and items are walkable. Devices are solid, even once uncovered. */
export function isWalkable(b: Block | undefined): boolean {
  return !!b && (b.kind === 'empty' || b.kind === 'item');
}

/** Can a dwarf mine this cell? Rocks, and cells of a still-buried Device. */
export function isMinable(lvl: LevelState, i: number): boolean {
  const b = lvl.blocks.value[i];
  if (b?.kind === 'rock') return true;
  return b?.kind === 'device' && (lvl.devices.value[b.device]?.buried ?? false);
}

/** The Level Device `def` starts at: what its Mine says, else 1. */
export function startLevel(def: DeviceDef): number {
  return def.startLevel ?? 1;
}

/** Device `id`'s Level in `lvl`: its own Level, or for fork() the game-wide forkLevel. */
export function deviceLevel(lvl: LevelState, id: number): number {
  const def = lvl.def.devices[id]!;
  if (def.model === FORGE_ID) return forkLevel.value;
  return lvl.deviceLevels.value[id]!;
}

/** Set Device `id`'s Level in `lvl` to `level`: its own Level, or for fork() the game-wide forkLevel. */
export function setDeviceLevel(lvl: LevelState, id: number, level: number) {
  if (lvl.def.devices[id]!.model === FORGE_ID) {
    forkLevel.value = level;
    return;
  }
  const next = lvl.deviceLevels.value.slice();
  next[id] = level;
  lvl.deviceLevels.value = next;
}

/** How full Device `id`'s Buffer is, as a fraction 0..1: its Buffer over its cap at its Level. */
export function fillFraction(lvl: LevelState, id: number): number {
  const cap = bufferCap(getDeviceModel(lvl.def.devices[id]!.model), deviceLevel(lvl, id));
  return Math.min(1, Math.max(0, (lvl.buffers.value[id] ?? 0) / cap));
}

/** fork()'s Device id in Mine `def`, if the Mine has a fork() spot. */
export function forkId(def: MineDef): number | undefined {
  const i = def.devices.findIndex((d) => d.model === FORGE_ID);
  return i < 0 ? undefined : i;
}

/** The cells of Device `id`'s Footprint in `def`, in cell-index order. */
export function footprint(def: MineDef, id: number): number[] {
  const { x, y, w, h } = def.devices[id]!;
  const cells: number[] = [];
  for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) cells.push(r * def.width + c);
  return cells;
}

/** Cell just inside the Entry, where dwarves arrive. */
export function arrivalCell(def: MineDef): number {
  return (def.height - 1) * def.width + def.entry;
}

/** Is cell i in the top row, directly under the port's stretch of Wall? */
export function underExit(def: MineDef, i: number): boolean {
  const x = i % def.width;
  return i < def.width && x >= def.exit.x && x < def.exit.x + def.exit.width;
}

export function deviceDef(lvl: LevelState, id: number): DeviceDef {
  return lvl.def.devices[id]!;
}

export function makeLevelState(def: MineDef, saved?: MineProgress): LevelState {
  const n = def.blocks.length;
  const fits = <T,>(xs: T[] | undefined, len: number): xs is T[] => xs?.length === len;
  const blocks = signal(fits(saved?.blocks, n) ? saved.blocks : def.blocks);
  const nd = def.devices.length;
  const exposed = computed(() => {
    const bs = blocks.value;
    const { width, height } = def;
    const out = new Set<number>();
    bs.forEach((b, i) => {
      if (isWalkable(b)) return;
      const x = i % width;
      const y = Math.floor(i / width);
      const open = (nx: number, ny: number) =>
        nx >= 0 && nx < width && ny >= 0 && ny < height && isWalkable(bs[ny * width + nx]);
      if (open(x - 1, y) || open(x + 1, y) || open(x, y - 1) || open(x, y + 1)) out.add(i);
    });
    return out;
  });
  return {
    def,
    blocks,
    devices: signal(
      fits(saved?.devices, nd) ? saved.devices : def.devices.map((d) => ({ buried: d.buried, remaining: d.size })),
    ),
    exit: signal(saved?.exit ?? { buried: true, remaining: def.exit.size }),
    buffers: signal(fits(saved?.buffers, nd) ? saved.buffers : Array<number>(nd).fill(0)),
    automated: signal(saved?.automated ?? []),
    deviceLevels: signal(fits(saved?.deviceLevels, nd) ? saved.deviceLevels : def.devices.map(startLevel)),
    port: signal(saved?.port ?? { tech: def.exit.tech ?? startTech(def.depth), level: def.exit.startLevel ?? 1, duplex: false, passed: 0 }),
    exposed,
  };
}

// ── Derived state ─────────────────────────────────────────────────────────────
/** Total bytes/second from every uncovered producing Device in the Chain. */
export const totalRate = computed(() => {
  let sum = 0;
  for (const lvl of levels.value) {
    lvl.def.devices.forEach((d, id) => {
      if (!lvl.devices.value[id]?.buried) sum += deviceRate(getDeviceModel(d.model), deviceLevel(lvl, id));
    });
  }
  return sum;
});

/** Dwarf standing on each cell, keyed "depth:pos". */
export const occupancy = computed(() => {
  const map = new Map<string, Dwarf>();
  for (const d of dwarves.value) map.set(`${d.depth}:${d.pos}`, d);
  return map;
});

export function dwarfAt(depth: number, pos: number): Dwarf | undefined {
  return occupancy.value.get(`${depth}:${pos}`);
}
