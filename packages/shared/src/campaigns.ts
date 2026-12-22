/**
 * Shared Mine format (`AuthoredMine`) and Campaigns (`Campaign`, `config/campaigns/*.yaml`):
 * one Mine representation shared by the generator, player saves and authored Campaigns
 * (docs/adr/0007-themes-ladders-and-campaigns-are-install-config.md).
 */
import { Document, isMap, isSeq, Scalar } from 'yaml';
import { BUGS, MAX_BUG_LEVEL, type BugId } from './bugs.ts';
import { CRON_CHIP, DUPLEX_CHIP, type CommPortTechId } from './commPort.ts';
import { field, isRecord, num, onlyFields, text } from './configChecks.ts';
import type { DeviceLadder } from './deviceLadders.ts';
import { FORGE_ID, type ProducingKind } from './devices.ts';
import { rockSize } from './digging.ts';
import { PRODUCING_KINDS, type GameConfig } from './gameConfig.ts';
import { rockMedianIn } from './lans.ts';
import {
  BELL_HALF,
  buriedDeviceSize,
  FORK_FOOTPRINT,
  MINE_HEIGHT,
  MINE_WIDTH,
  placeDevice,
  portSize,
  themeSeed,
} from './layout.ts';
import { mulberry32 } from './rng.ts';
import type { Theme } from './themes.ts';
import type { Block, DeviceDef, ExitDef, LevelTheme, Loot, MineDef } from './types.ts';

/** A Bug hiding inside an authored bit-rock. */
export interface AuthoredBug {
  type: BugId;
  level: number;
  chip: string;
}

/** One rock cell (`r`, `e`, or `B`) in an Authored Mine, keyed by `"x,y"` in `cells`. */
export interface AuthoredCell {
  level: number;
  loot: Loot;
  bug?: AuthoredBug;
}

/** A producing Device in an Authored Mine. */
export interface AuthoredDevice {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Starting Level once uncovered (absent: 1). */
  level?: number;
  /** Level while buried (absent: the Mine's second-hardest ordinary rock Level). */
  buriedLevel?: number;
}

/** The port in an Authored Mine's top Wall: a Comm port, or a USB port on a LAN's last Mine. */
export type AuthoredPort =
  | { kind: 'port'; tech: CommPortTechId; x: number; width: number; level?: number; buriedLevel?: number }
  | { kind: 'usb'; x: number; width: number; buriedLevel?: number };

/**
 * One Mine in the shared Mine format: used by the generator, saves and authored Campaigns.
 * `grid` has `height + 2` lines of `width` characters:
 * - top Wall: `#` wall, `P` port
 * - interior rows (`y = 0 .. height - 1`): `.` hole, `r` rock, `e` encrypted rock, `B` hidden Bug,
 *   `D` Device footprint, `F` fork() spot
 * - bottom Wall: `#` wall, `E` entry
 */
export interface AuthoredMine {
  name?: string;
  palette?: number;
  seed?: number;
  grid: string;
  cells: Record<string, AuthoredCell>;
  devices: AuthoredDevice[];
  port: AuthoredPort;
}

/** One LAN in a Campaign: a Theme and either N generated Mines or an explicit list of Authored Mines. */
export interface CampaignLan {
  theme: string;
  mines: number | AuthoredMine[];
  forkLevel?: number;
  next?: string;
}

/** A Campaign file (`config/campaigns/<id>.yaml`). */
export interface Campaign {
  id: string;
  title: string;
  description: string;
  version: number;
  availableFrom?: string;
  availableUntil?: string;
  end?: boolean;
  lans: CampaignLan[];
}

export type ValidationCode =
  | 'bad-grid-size'
  | 'unknown-id'
  | 'no-entry'
  | 'unreachable-port'
  | 'device-overlap'
  | 'missing-usb-port'
  | 'unexpected-usb-port'
  | 'cell-mismatch'
  | 'device-outside-tier-range'
  | 'device-not-flush'
  | 'rock-level-off-curve';

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: ValidationCode;
  where: string;
  message: string;
}

export interface ValidationResult {
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export interface ValidationContext {
  themes: ReadonlyMap<string, Theme> | Readonly<Record<string, Theme>>;
  ladders: ReadonlyMap<string, DeviceLadder> | Readonly<Partial<Record<string, DeviceLadder>>>;
  campaigns?: ReadonlySet<string>;
}

const CAMPAIGN_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const CELL_KEY = /^(\d+),(\d+)$/;
const TOP_CHARS = new Set(['#', 'P']);
const INTERIOR_CHARS = new Set(['.', 'r', 'e', 'B', 'D', 'F']);
const BOTTOM_CHARS = new Set(['#', 'E']);

const json = (v: unknown) => JSON.stringify(v);
const cellKey = (x: number, y: number) => `${x},${y}`;

function splitGridLines(grid: string): string[] {
  const clean = grid.endsWith('\n') ? grid.slice(0, -1) : grid;
  return clean === '' ? [] : clean.split('\n');
}

function defaultBuriedLevels(ordinaryLevels: readonly number[]): { hardest: number; second: number } {
  const distinct = [...new Set(ordinaryLevels)].sort((a, b) => b - a);
  const hardest = distinct[0] ?? 1;
  const second = distinct[1] ?? hardest;
  return { hardest, second };
}

function isFullTheme(theme: Theme | LevelTheme): theme is Theme {
  return 'devices' in theme;
}

function sameInks(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

function matchingPalette(theme: Theme | undefined, inks: Record<string, string>): number | undefined {
  if (!theme?.palettes) return undefined;
  const index = theme.palettes.findIndex((p) => sameInks({ ...theme.inks, ...p }, inks));
  return index >= 0 ? index : undefined;
}

/**
 * Losslessly converts a `MineDef` (generated or played) into the shared `AuthoredMine` format.
 * Pass the Mine's full `Theme` when known so `palette` index can be recovered cleanly.
 */
export function toAuthoredMine(def: MineDef, theme?: Theme): AuthoredMine {
  const W = def.width;
  const H = def.height;
  const top = Array.from({ length: W }, (_, x) => (x >= def.exit.x && x < def.exit.x + def.exit.width ? 'P' : '#')).join('');
  const bottom = Array.from({ length: W }, (_, x) => (x === def.entry ? 'E' : '#')).join('');

  const cells: Record<string, AuthoredCell> = {};
  const ordinaryLevels: number[] = [];
  const rows: string[] = [];

  for (let y = 0; y < H; y++) {
    let row = '';
    for (let x = 0; x < W; x++) {
      const b = def.blocks[y * W + x];
      if (!b || b.kind === 'empty') {
        row += '.';
      } else if (b.kind === 'device') {
        const d = def.devices[b.device];
        row += d?.model === FORGE_ID ? 'F' : 'D';
      } else if (b.kind === 'rock') {
        if (!b.encrypted) ordinaryLevels.push(b.level);
        if (b.bug) {
          row += 'B';
          cells[cellKey(x, y)] = {
            level: b.level,
            loot: b.loot,
            bug: { type: b.bug.species, level: b.bug.level, chip: b.bug.chip },
          };
        } else {
          row += b.encrypted ? 'e' : 'r';
          cells[cellKey(x, y)] = { level: b.level, loot: b.loot };
        }
      } else {
        row += '.';
      }
    }
    rows.push(row);
  }

  const { hardest, second } = defaultBuriedLevels(ordinaryLevels);
  const devices: AuthoredDevice[] = def.devices
    .filter((d) => d.model !== FORGE_ID)
    .map((d) => ({
      id: d.model,
      x: d.x,
      y: d.y,
      w: d.w,
      h: d.h,
      ...(d.startLevel !== undefined && d.startLevel !== 1 ? { level: d.startLevel } : {}),
      ...(d.buried && d.level !== second ? { buriedLevel: d.level } : {}),
    }));

  const port: AuthoredPort =
    def.exit.kind === 'usb' ?
      {
        kind: 'usb',
        x: def.exit.x,
        width: def.exit.width,
        ...(def.exit.level !== hardest ? { buriedLevel: def.exit.level } : {}),
      }
    : {
        kind: 'port',
        tech: def.exit.tech!,
        x: def.exit.x,
        width: def.exit.width,
        ...(def.exit.startLevel !== undefined && def.exit.startLevel !== 1 ? { level: def.exit.startLevel } : {}),
        ...(def.exit.level !== hardest ? { buriedLevel: def.exit.level } : {}),
      };

  const palette = matchingPalette(theme, def.theme.inks);
  return {
    name: def.theme.name,
    ...(palette !== undefined ? { palette } : {}),
    seed: def.seed,
    grid: [top, ...rows, bottom].join('\n'),
    cells,
    devices,
    port,
  };
}

function findForkRect(rows: readonly string[], width: number): { x: number; y: number; w: number; h: number } | undefined {
  let minX = Infinity;
  let maxX = -1;
  let minY = Infinity;
  let maxY = -1;
  let count = 0;
  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < width; x++) {
      if (rows[y]![x] === 'F') {
        count++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (count === 0) return undefined;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function resolveLevelTheme(authored: AuthoredMine, theme: Theme | LevelTheme, seed: number): LevelTheme {
  if (!isFullTheme(theme)) {
    return {
      ...theme,
      name: authored.name ?? theme.name,
      inks: { ...theme.inks },
    };
  }
  const rand = mulberry32(themeSeed(seed));
  const name = authored.name ?? (theme.mineNames ? theme.mineNames[Math.floor(rand() * theme.mineNames.length)]! : theme.name);
  const palette = authored.palette !== undefined ? (theme.palettes?.[authored.palette] ?? {}) : {};
  return {
    id: theme.id,
    name,
    font: theme.font,
    inks: { ...theme.inks, ...palette },
    glyphs: theme.glyphs,
  };
}

/**
 * Compiles an `AuthoredMine` into a playable `MineDef`. Uses current digging tunables
 * (`rockSize`, `buriedDeviceSize`, `portSize`) so non-generation tunables apply to authored LANs.
 */
export function compileMine(
  authored: AuthoredMine,
  ctx: { depth: number; lan: number; lanIndex: number; theme: Theme | LevelTheme },
): MineDef {
  const lines = splitGridLines(authored.grid);
  if (lines.length < 3) throw new Error(`Mine at depth ${ctx.depth}: grid must have walls and at least one row`);
  const width = lines[0]!.length;
  const rows = lines.slice(1, -1);
  const height = rows.length;
  const bottom = lines[lines.length - 1]!;
  const entry = bottom.indexOf('E');
  if (entry < 0) throw new Error(`Mine at depth ${ctx.depth}: missing Entry (E) in bottom wall`);

  const ordinaryLevels: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ch = rows[y]![x];
      if (ch === 'r' || ch === 'B') {
        const cell = authored.cells[cellKey(x, y)];
        if (cell) ordinaryLevels.push(cell.level);
      }
    }
  }
  const { hardest, second } = defaultBuriedLevels(ordinaryLevels);

  const blocks: Block[] = Array.from({ length: width * height }, () => ({ kind: 'empty' }));
  const devices: DeviceDef[] = [];

  const fork = findForkRect(rows, width);
  if (fork) {
    const forkDef: DeviceDef = {
      id: 0,
      model: FORGE_ID,
      x: fork.x,
      y: fork.y,
      w: fork.w,
      h: fork.h,
      buried: false,
      level: 0,
      size: 0,
    };
    devices.push(forkDef);
    placeDevice(blocks, forkDef, width);
  }

  for (const d of authored.devices) {
    const level = d.buriedLevel ?? second;
    const def: DeviceDef = {
      id: devices.length,
      model: d.id,
      x: d.x,
      y: d.y,
      w: d.w,
      h: d.h,
      buried: true,
      level,
      size: buriedDeviceSize(level, d.w, d.h),
      ...(d.level !== undefined && d.level !== 1 ? { startLevel: d.level } : {}),
    };
    devices.push(def);
    placeDevice(blocks, def, width);
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ch = rows[y]![x];
      if (ch !== 'r' && ch !== 'e' && ch !== 'B') continue;
      const cell = authored.cells[cellKey(x, y)];
      if (!cell) throw new Error(`Mine at depth ${ctx.depth}: missing cell data for (${x},${y})`);
      const size = rockSize(cell.level);
      blocks[y * width + x] = {
        kind: 'rock',
        level: cell.level,
        size,
        remaining: size,
        ...(ch === 'e' ? { encrypted: true } : {}),
        loot: cell.loot,
        ...(ch === 'B' && cell.bug ? { bug: { species: cell.bug.type, level: cell.bug.level, chip: cell.bug.chip } } : {}),
      };
    }
  }

  const portLevel = authored.port.buriedLevel ?? hardest;
  const exit: ExitDef = {
    kind: authored.port.kind,
    x: authored.port.x,
    width: authored.port.width,
    level: portLevel,
    size: portSize(portLevel, authored.port.width),
    ...(authored.port.kind === 'port' ?
      {
        tech: authored.port.tech,
        ...(authored.port.level !== undefined && authored.port.level !== 1 ? { startLevel: authored.port.level } : {}),
      }
    : {}),
  };

  const seed = authored.seed ?? 0;
  return {
    depth: ctx.depth,
    lan: ctx.lan,
    lanIndex: ctx.lanIndex,
    seed,
    width,
    height,
    entry,
    blocks,
    devices,
    exit,
    theme: resolveLevelTheme(authored, ctx.theme, seed),
  };
}

export interface CampaignMeta {
  id: string;
  title: string;
  description: string;
  version: number;
  availableFrom?: string;
  availableUntil?: string;
  end?: boolean;
}

/**
 * Exports a sequence of played or generated `MineDef`s (ordered by depth) as an authored `Campaign`
 * that replays the exact same Mines.
 */
export function exportCampaign(
  mines: readonly MineDef[],
  meta: CampaignMeta,
  themes?: Readonly<Record<string, Theme>>,
): Campaign {
  const lans: CampaignLan[] = [];
  for (const mine of mines) {
    const authored = toAuthoredMine(mine, themes?.[mine.theme.id]);
    const prev = lans.at(-1);
    if (prev && prev.theme === mine.theme.id && mine.lanIndex > 0) {
      (prev.mines as AuthoredMine[]).push(authored);
    } else {
      lans.push({ theme: mine.theme.id, mines: [authored] });
    }
  }
  return {
    id: meta.id,
    title: meta.title,
    description: meta.description,
    version: meta.version,
    ...(meta.availableFrom !== undefined ? { availableFrom: meta.availableFrom } : {}),
    ...(meta.availableUntil !== undefined ? { availableUntil: meta.availableUntil } : {}),
    ...(meta.end !== undefined ? { end: meta.end } : {}),
    lans,
  };
}

function parseLoot(raw: unknown, where: string): Loot {
  if (!isRecord(raw)) throw new Error(`${where}: expected { kind, ... }`);
  const kind = text(raw, 'kind', where, true);
  if (kind === 'bytes') {
    onlyFields(raw, ['kind', 'amount'], where);
    return { kind: 'bytes', amount: num(raw, 'amount', where, { required: true, min: 0 })! };
  }
  if (kind === 'chip') {
    onlyFields(raw, ['kind', 'chip', 'count', 'bytes'], where);
    const chip = text(raw, 'chip', where, true);
    const count = num(raw, 'count', where, { required: true, min: 1, integer: true })!;
    const bytes = num(raw, 'bytes', where, { required: false, min: 0 });
    return { kind: 'chip', chip, count, ...(bytes !== undefined ? { bytes } : {}) };
  }
  throw new Error(`${where}: unknown loot kind ${json(kind)}`);
}

function parseBug(raw: unknown, where: string): AuthoredBug {
  if (!isRecord(raw)) throw new Error(`${where}: expected { type, level, chip }`);
  onlyFields(raw, ['type', 'level', 'chip'], where);
  const type = text(raw, 'type', where, true) as BugId;
  const level = num(raw, 'level', where, { required: true, min: 1, integer: true })!;
  if (level > MAX_BUG_LEVEL) throw new Error(`${where}: "level" must be at most ${MAX_BUG_LEVEL}, not ${level}`);
  const chip = text(raw, 'chip', where, true);
  return { type, level, chip };
}

function parseAuthoredDevice(raw: unknown, where: string): AuthoredDevice {
  if (!isRecord(raw)) throw new Error(`${where}: expected { id, x, y, w, h }`);
  onlyFields(raw, ['id', 'x', 'y', 'w', 'h', 'level', 'buriedLevel'], where);
  const id = text(raw, 'id', where, true);
  const x = num(raw, 'x', where, { required: true, min: 0, integer: true })!;
  const y = num(raw, 'y', where, { required: true, min: 0, integer: true })!;
  const w = num(raw, 'w', where, { required: true, min: 1, integer: true })!;
  const h = num(raw, 'h', where, { required: true, min: 1, integer: true })!;
  const level = num(raw, 'level', where, { required: false, min: 1, integer: true });
  const buriedLevel = num(raw, 'buriedLevel', where, { required: false, min: 1, integer: true });
  return {
    id,
    x,
    y,
    w,
    h,
    ...(level !== undefined ? { level } : {}),
    ...(buriedLevel !== undefined ? { buriedLevel } : {}),
  };
}

function parseAuthoredPort(raw: unknown, where: string): AuthoredPort {
  if (!isRecord(raw)) throw new Error(`${where}: expected { kind, x, width, ... }`);
  const kind = text(raw, 'kind', where, true);
  if (kind === 'usb') {
    onlyFields(raw, ['kind', 'x', 'width', 'buriedLevel'], where);
    const x = num(raw, 'x', where, { required: true, min: 0, integer: true })!;
    const width = num(raw, 'width', where, { required: true, min: 1, integer: true })!;
    const buriedLevel = num(raw, 'buriedLevel', where, { required: false, min: 1, integer: true });
    return { kind: 'usb', x, width, ...(buriedLevel !== undefined ? { buriedLevel } : {}) };
  }
  if (kind === 'port') {
    onlyFields(raw, ['kind', 'tech', 'x', 'width', 'level', 'buriedLevel'], where);
    const tech = text(raw, 'tech', where, true);
    const x = num(raw, 'x', where, { required: true, min: 0, integer: true })!;
    const width = num(raw, 'width', where, { required: true, min: 1, integer: true })!;
    const level = num(raw, 'level', where, { required: false, min: 1, integer: true });
    const buriedLevel = num(raw, 'buriedLevel', where, { required: false, min: 1, integer: true });
    return {
      kind: 'port',
      tech,
      x,
      width,
      ...(level !== undefined ? { level } : {}),
      ...(buriedLevel !== undefined ? { buriedLevel } : {}),
    };
  }
  throw new Error(`${where}: "kind" must be "port" or "usb", not ${json(kind)}`);
}

function parseAuthoredMine(raw: unknown, where: string): AuthoredMine {
  if (!isRecord(raw)) throw new Error(`${where}: expected { grid, cells, devices, port }`);
  onlyFields(raw, ['name', 'palette', 'seed', 'grid', 'cells', 'devices', 'port'], where);
  const name = text(raw, 'name', where, false);
  const palette = num(raw, 'palette', where, { required: false, min: 0, integer: true });
  const seed = num(raw, 'seed', where, { required: false, min: 0, integer: true });
  const gridRaw = field(raw, 'grid', where, true);
  if (typeof gridRaw !== 'string' || gridRaw.trim() === '') {
    throw new Error(`${where}: "grid" must be non-empty text`);
  }

  const cellsRaw = field(raw, 'cells', where, true);
  if (!isRecord(cellsRaw)) throw new Error(`${where}: "cells" must map "x,y" to { level, loot }`);
  const cells: Record<string, AuthoredCell> = {};
  for (const [k, v] of Object.entries(cellsRaw)) {
    const cWhere = `${where}: cells["${k}"]`;
    if (!CELL_KEY.test(k)) throw new Error(`${cWhere}: cell key must be "x,y", not ${json(k)}`);
    if (!isRecord(v)) throw new Error(`${cWhere}: expected { level, loot }`);
    onlyFields(v, ['level', 'loot', 'bug'], cWhere);
    const level = num(v, 'level', cWhere, { required: true, min: 1, integer: true })!;
    const loot = parseLoot(field(v, 'loot', cWhere, true), `${cWhere}.loot`);
    const bug = v.bug !== undefined && v.bug !== null ? parseBug(v.bug, `${cWhere}.bug`) : undefined;
    cells[k] = { level, loot, ...(bug ? { bug } : {}) };
  }

  const devicesRaw = field(raw, 'devices', where, true);
  if (!Array.isArray(devicesRaw)) throw new Error(`${where}: "devices" must be a list`);
  const devices = devicesRaw.map((d, i) => parseAuthoredDevice(d, `${where}: device #${i + 1}`));

  const port = parseAuthoredPort(field(raw, 'port', where, true), `${where}: port`);

  return {
    ...(name !== undefined ? { name } : {}),
    ...(palette !== undefined ? { palette } : {}),
    ...(seed !== undefined ? { seed } : {}),
    grid: gridRaw.endsWith('\n') ? gridRaw.slice(0, -1) : gridRaw,
    cells,
    devices,
    port,
  };
}

/**
 * Parses a Campaign YAML object and verifies its structure/types (without checking Theme/ladder ids).
 * Throws naming `where` on malformed fields.
 */
export function parseCampaign(where: string, raw: unknown, expectedId?: string): Campaign {
  if (!isRecord(raw)) throw new Error(`${where}: expected a Campaign object, not ${json(raw)}`);
  onlyFields(raw, ['id', 'title', 'description', 'version', 'availableFrom', 'availableUntil', 'end', 'lans'], where);

  const id = text(raw, 'id', where, true);
  if (!CAMPAIGN_ID.test(id)) {
    throw new Error(`${where}: "id" must be letters, digits, _ and -, starting with a letter or digit, not ${json(id)}`);
  }
  if (expectedId !== undefined && id !== expectedId) {
    throw new Error(`${where}: "id" (${json(id)}) must match file name ${json(expectedId)}`);
  }
  const title = text(raw, 'title', where, true);
  const description = text(raw, 'description', where, true);
  const version = num(raw, 'version', where, { required: true, min: 1, integer: true })!;
  const availableFrom = text(raw, 'availableFrom', where, false);
  const availableUntil = text(raw, 'availableUntil', where, false);

  let end: boolean | undefined;
  if (raw.end !== undefined && raw.end !== null) {
    if (typeof raw.end !== 'boolean') throw new Error(`${where}: "end" must be true or false`);
    end = raw.end;
  }

  const lansRaw = field(raw, 'lans', where, true);
  if (!Array.isArray(lansRaw) || lansRaw.length === 0) {
    throw new Error(`${where}: "lans" must be a list of at least one LAN`);
  }

  const lans = lansRaw.map((lan, i): CampaignLan => {
    const lWhere = `${where}: LAN #${i + 1}`;
    if (!isRecord(lan)) throw new Error(`${lWhere}: expected { theme, mines }`);
    onlyFields(lan, ['theme', 'mines', 'forkLevel', 'next'], lWhere);
    const theme = text(lan, 'theme', lWhere, true);
    const forkLevel = num(lan, 'forkLevel', lWhere, { required: false, min: 1, integer: true });
    const next = text(lan, 'next', lWhere, false);

    const minesRaw = field(lan, 'mines', lWhere, true);
    let mines: number | AuthoredMine[];
    if (typeof minesRaw === 'number') {
      mines = num(lan, 'mines', lWhere, { required: true, min: 1, integer: true })!;
    } else if (Array.isArray(minesRaw) && minesRaw.length > 0) {
      mines = minesRaw.map((m, j) => parseAuthoredMine(m, `${lWhere}: Mine #${j + 1}`));
    } else {
      throw new Error(`${lWhere}: "mines" must be a whole number >= 1 or a non-empty list of Mines`);
    }

    return {
      theme,
      mines,
      ...(forkLevel !== undefined ? { forkLevel } : {}),
      ...(next !== undefined ? { next } : {}),
    };
  });

  return {
    id,
    title,
    description,
    version,
    ...(availableFrom !== undefined ? { availableFrom } : {}),
    ...(availableUntil !== undefined ? { availableUntil } : {}),
    ...(end !== undefined ? { end } : {}),
    lans,
  };
}

/** Normalizes themes and ladders from either a `GameConfig` or `loadInstall`'s full maps. */
function normalizeValidationContext(ctx: ValidationContext) {
  const themes: ReadonlyMap<string, Theme> =
    ctx.themes instanceof Map ? ctx.themes : new Map(Object.entries(ctx.themes));
  const ladders: ReadonlyMap<string, DeviceLadder> =
    ctx.ladders instanceof Map ?
      ctx.ladders
    : new Map(
        Object.values(ctx.ladders)
          .filter((l): l is DeviceLadder => l !== undefined)
          .map((l) => [l.name, l]),
      );

  const producing = new Map<string, { ladder: string; kind: ProducingKind; tier: number }[]>();
  const comm = new Map<string, { ladder: string; tier: number }[]>();
  const chips = new Set<string>([FORGE_ID, DUPLEX_CHIP, CRON_CHIP]);
  const producingKinds = new Set<string>(PRODUCING_KINDS);

  for (const ladder of ladders.values()) {
    for (const dev of ladder.devices) {
      chips.add(dev.id);
      if (ladder.type === 'comm') {
        const list = comm.get(dev.id) ?? [];
        list.push({ ladder: ladder.name, tier: dev.tier });
        comm.set(dev.id, list);
      } else if (producingKinds.has(ladder.type)) {
        const list = producing.get(dev.id) ?? [];
        list.push({ ladder: ladder.name, kind: ladder.type as ProducingKind, tier: dev.tier });
        producing.set(dev.id, list);
      }
    }
  }

  return { themes, producing, comm, chips, bugs: new Set<string>(BUGS.map((b) => b.id)) };
}

type NormalizedCtx = ReturnType<typeof normalizeValidationContext>;

function canReachPort(rows: readonly string[], entryX: number, portX: number, portWidth: number): boolean {
  const H = rows.length;
  const W = rows[0]!.length;
  const walkable = (x: number, y: number) => {
    const ch = rows[y]?.[x];
    return ch === '.' || ch === 'r' || ch === 'e' || ch === 'B';
  };
  if (!walkable(entryX, H - 1)) return false;

  const isTarget = (x: number, y: number) => y === 0 && x >= portX && x < portX + portWidth;
  const seen = new Set<number>([(H - 1) * W + entryX]);
  const queue: number[] = [(H - 1) * W + entryX];

  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head]!;
    const cx = cur % W;
    const cy = Math.floor(cur / W);
    if (isTarget(cx, cy)) return true;
    for (const [nx, ny] of [
      [cx - 1, cy],
      [cx + 1, cy],
      [cx, cy - 1],
      [cx, cy + 1],
    ] as const) {
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      if (!walkable(nx, ny)) continue;
      const ni = ny * W + nx;
      if (seen.has(ni)) continue;
      seen.add(ni);
      queue.push(ni);
    }
  }
  return false;
}

/** Validates one `AuthoredMine` against structural rules (errors) and style rules (warnings). */
export function validateMine(
  where: string,
  mine: AuthoredMine,
  opts: {
    theme?: Theme;
    isLastInLan: boolean;
    median: number;
    ctx: ValidationContext;
  },
): ValidationResult {
  return validateMineWith(where, mine, { ...opts, norm: normalizeValidationContext(opts.ctx) });
}

function validateMineWith(
  where: string,
  mine: AuthoredMine,
  opts: { theme?: Theme; isLastInLan: boolean; median: number; norm: NormalizedCtx },
): ValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const err = (code: ValidationCode, msg: string, at = where) => errors.push({ severity: 'error', code, where: at, message: msg });
  const warn = (code: ValidationCode, msg: string, at = where) => warnings.push({ severity: 'warning', code, where: at, message: msg });
  const { theme, isLastInLan, median, norm } = opts;

  if (isLastInLan && mine.port.kind !== 'usb') {
    err('missing-usb-port', "a LAN's last Mine must end with a USB port (port.kind: usb)");
  } else if (!isLastInLan && mine.port.kind === 'usb') {
    err('unexpected-usb-port', 'only the last Mine of a LAN may have a USB port');
  }

  if (mine.palette !== undefined && theme) {
    const count = theme.palettes?.length ?? 0;
    if (mine.palette < 0 || mine.palette >= count) {
      err('unknown-id', `palette index ${mine.palette} is outside Theme "${theme.id}" (${count} palettes)`);
    }
  }

  for (const [di, d] of mine.devices.entries()) {
    const dWhere = `${where}: device #${di + 1} (${d.id})`;
    if (d.id === FORGE_ID) {
      err('unknown-id', `fork() goes in the grid as "F", not in devices`, dWhere);
    } else {
      const models = norm.producing.get(d.id);
      if (!models || models.length === 0) {
        err('unknown-id', `unknown Device model "${d.id}"`, dWhere);
      } else if (theme) {
        const kind = models[0]!.kind;
        const use = theme.devices[kind];
        const onThemeLadder = use ? models.find((m) => m.ladder === use.ladder) : undefined;
        if (!use || !onThemeLadder || onThemeLadder.tier < use.tiers[0] || onThemeLadder.tier > use.tiers[1]) {
          const reported = onThemeLadder ?? models[0]!;
          warn(
            'device-outside-tier-range',
            `Device "${d.id}" (tier ${reported.tier} on ${reported.ladder}) is outside Theme "${theme.id}"'s tiers for ${kind}`,
            dWhere,
          );
        }
      }
    }
    if (d.x !== 0 && d.x + d.w !== MINE_WIDTH) {
      warn('device-not-flush', `Device "${d.id}" at x=${d.x}..${d.x + d.w - 1} is not flush to a side wall`, dWhere);
    }
  }

  if (mine.port.kind === 'port') {
    const techs = norm.comm.get(mine.port.tech);
    if (!techs || techs.length === 0) {
      err('unknown-id', `unknown Comm Port Technology "${mine.port.tech}"`, `${where}: port`);
    } else if (theme) {
      const use = theme.devices.comm;
      const onThemeLadder = techs.find((t) => t.ladder === use.ladder);
      if (!onThemeLadder || onThemeLadder.tier < use.tiers[0] || onThemeLadder.tier > use.tiers[1]) {
        const reported = onThemeLadder ?? techs[0]!;
        warn(
          'device-outside-tier-range',
          `Comm Port Technology "${mine.port.tech}" (tier ${reported.tier} on ${reported.ladder}) is outside Theme "${theme.id}"'s comm tiers [${use.tiers[0]}, ${use.tiers[1]}]`,
          `${where}: port`,
        );
      }
    }
  }

  for (const [k, cell] of Object.entries(mine.cells)) {
    const cWhere = `${where}: cells["${k}"]`;
    if (cell.loot.kind === 'chip' && !norm.chips.has(cell.loot.chip)) {
      err('unknown-id', `unknown chip "${cell.loot.chip}"`, cWhere);
    }
    if (cell.bug) {
      if (!norm.bugs.has(cell.bug.type)) err('unknown-id', `unknown Bug species "${cell.bug.type}"`, cWhere);
      if (!norm.chips.has(cell.bug.chip)) err('unknown-id', `unknown Bug chip "${cell.bug.chip}"`, cWhere);
    }
  }

  const lines = splitGridLines(mine.grid);
  const expectedLines = MINE_HEIGHT + 2;
  let badGrid = lines.length !== expectedLines || lines.some((l) => l.length !== MINE_WIDTH);
  if (badGrid) {
    err(
      'bad-grid-size',
      `grid must be ${MINE_WIDTH} columns by ${expectedLines} lines (top wall, ${MINE_HEIGHT} rows, bottom wall), got ${lines.length} lines`,
    );
  } else {
    const top = lines[0]!;
    const rows = lines.slice(1, -1);
    const bottom = lines[lines.length - 1]!;
    const badTop = [...top].find((c) => !TOP_CHARS.has(c));
    const badRow = rows.findIndex((r) => [...r].some((c) => !INTERIOR_CHARS.has(c)));
    const badBot = [...bottom].find((c) => !BOTTOM_CHARS.has(c));
    if (badTop || badRow >= 0 || badBot) {
      badGrid = true;
      err(
        'bad-grid-size',
        badTop ?
          `top wall has invalid character "${badTop}" (allowed: # P)`
        : badBot ?
          `bottom wall has invalid character "${badBot}" (allowed: # E)`
        : `row ${badRow} has an invalid character (allowed: . r e B D F)`,
      );
    }
  }

  if (!badGrid) {
    const top = lines[0]!;
    const rows = lines.slice(1, -1);
    const bottom = lines[lines.length - 1]!;

    const entries = [...bottom].flatMap((c, x) => (c === 'E' ? [x] : []));
    if (entries.length !== 1) {
      err('no-entry', `bottom wall must have exactly one Entry (E), found ${entries.length}`);
    }

    const pCols = [...top].flatMap((c, x) => (c === 'P' ? [x] : []));
    const contiguousP = pCols.length > 0 && pCols.every((c, i) => c === pCols[0]! + i);
    const portAligned = contiguousP && pCols[0] === mine.port.x && pCols.length === mine.port.width;
    if (!portAligned) {
      err(
        'unreachable-port',
        `top wall port (P) at columns [${pCols.join(',')}] does not match port x=${mine.port.x}, width=${mine.port.width}`,
      );
    } else if (entries.length === 1 && !canReachPort(rows, entries[0]!, mine.port.x, mine.port.width)) {
      err(
        'unreachable-port',
        `port at x=${mine.port.x}..${mine.port.x + mine.port.width - 1} cannot be reached from Entry at x=${entries[0]}`,
      );
    }

    // Check fork() rectangle, Device footprints, and D cells.
    const fCells: [number, number][] = [];
    for (let y = 0; y < MINE_HEIGHT; y++) {
      for (let x = 0; x < MINE_WIDTH; x++) {
        if (rows[y]![x] === 'F') fCells.push([x, y]);
      }
    }
    if (fCells.length > 0) {
      const fRect = findForkRect(rows, MINE_WIDTH)!;
      if (fCells.length !== fRect.w * fRect.h || fRect.w < FORK_FOOTPRINT.w || fRect.h < FORK_FOOTPRINT.h) {
        err('device-overlap', 'fork() cells (F) must form a contiguous rectangle at least 2×2');
      }
    }

    const claimed = new Map<string, number>();
    for (const [di, d] of mine.devices.entries()) {
      const dWhere = `${where}: device #${di + 1} (${d.id})`;
      if (d.x < 0 || d.y < 0 || d.x + d.w > MINE_WIDTH || d.y + d.h > MINE_HEIGHT) {
        err('device-overlap', `Device "${d.id}" (${d.x},${d.y} ${d.w}×${d.h}) extends outside the ${MINE_WIDTH}×${MINE_HEIGHT} grid`, dWhere);
        continue;
      }
      let reportedOverlap = false;
      for (let cy = d.y; cy < d.y + d.h; cy++) {
        for (let cx = d.x; cx < d.x + d.w; cx++) {
          const k = cellKey(cx, cy);
          const ch = rows[cy]![cx]!;
          if (claimed.has(k)) {
            if (!reportedOverlap) err('device-overlap', `Device "${d.id}" overlaps Device #${claimed.get(k)! + 1} at (${cx},${cy})`, dWhere);
            reportedOverlap = true;
          } else if (ch === 'F') {
            if (!reportedOverlap) err('device-overlap', `Device "${d.id}" overlaps fork() at (${cx},${cy})`, dWhere);
            reportedOverlap = true;
          } else if (ch !== 'D') {
            if (!reportedOverlap) err('device-overlap', `Device "${d.id}" covers (${cx},${cy}) which is "${ch}" in grid instead of "D"`, dWhere);
            reportedOverlap = true;
          }
          claimed.set(k, di);
        }
      }
    }
    for (let y = 0; y < MINE_HEIGHT; y++) {
      for (let x = 0; x < MINE_WIDTH; x++) {
        if (rows[y]![x] === 'D' && !claimed.has(cellKey(x, y))) {
          err('device-overlap', `grid cell (${x},${y}) is "D" but no Device covers it`);
        }
      }
    }

    // Check cells map matches r / e / B cells and Rock curve bounds.
    const minCurve = Math.max(1, Math.floor(median) - BELL_HALF);
    const maxCurve = Math.ceil(median) + BELL_HALF;
    for (let y = 0; y < MINE_HEIGHT; y++) {
      for (let x = 0; x < MINE_WIDTH; x++) {
        const ch = rows[y]![x]!;
        if (ch !== 'r' && ch !== 'e' && ch !== 'B') continue;
        const k = cellKey(x, y);
        const cell = mine.cells[k];
        if (!cell) {
          err('cell-mismatch', `grid cell (${x},${y}) is "${ch}" but has no entry in cells`);
          continue;
        }
        if (ch === 'B' && !cell.bug) {
          err('cell-mismatch', `grid cell (${x},${y}) is "B" but cells["${k}"] has no bug`);
        } else if ((ch === 'r' || ch === 'e') && cell.bug) {
          err('cell-mismatch', `grid cell (${x},${y}) is "${ch}" but cells["${k}"] defines a bug`);
        }
        if ((ch === 'r' || ch === 'B') && (cell.level < minCurve || cell.level > maxCurve)) {
          warn(
            'rock-level-off-curve',
            `ordinary rock at (${x},${y}) has Level ${cell.level}, outside the Rock curve range ${minCurve}–${maxCurve} (median ${median.toFixed(2)})`,
            `${where}: cells["${k}"]`,
          );
        }
      }
    }
    for (const k of Object.keys(mine.cells)) {
      const m = CELL_KEY.exec(k);
      if (!m) continue;
      const x = Number(m[1]);
      const y = Number(m[2]);
      if (x < 0 || x >= MINE_WIDTH || y < 0 || y >= MINE_HEIGHT) {
        err('cell-mismatch', `cells["${k}"] is outside the ${MINE_WIDTH}×${MINE_HEIGHT} grid`);
      } else {
        const ch = rows[y]![x]!;
        if (ch !== 'r' && ch !== 'e' && ch !== 'B') {
          err('cell-mismatch', `cells["${k}"] exists, but grid cell (${x},${y}) is "${ch}" rather than r, e or B`);
        }
      }
    }
  }

  return { errors, warnings };
}

/** Validates an entire `Campaign` against the loaded Themes and Device ladders. */
export function validateCampaign(where: string, campaign: Campaign, ctx: ValidationContext): ValidationResult {
  const norm = normalizeValidationContext(ctx);
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const lengths = campaign.lans.map((l) => (typeof l.mines === 'number' ? l.mines : l.mines.length));
  let depth = 1;

  for (const [li, lan] of campaign.lans.entries()) {
    const lWhere = `${where}: LAN #${li + 1}`;
    const theme = norm.themes.get(lan.theme);
    if (!theme) {
      errors.push({
        severity: 'error',
        code: 'unknown-id',
        where: lWhere,
        message: `unknown Theme "${lan.theme}"`,
      });
    }
    if (lan.next !== undefined && ctx.campaigns && !ctx.campaigns.has(lan.next)) {
      errors.push({
        severity: 'error',
        code: 'unknown-id',
        where: lWhere,
        message: `unknown next Campaign "${lan.next}"`,
      });
    }
    if (typeof lan.mines === 'number') {
      depth += lan.mines;
      continue;
    }
    for (const [mi, mine] of lan.mines.entries()) {
      const res = validateMineWith(`${lWhere}: Mine #${mi + 1}`, mine, {
        theme,
        isLastInLan: mi === lan.mines.length - 1,
        median: rockMedianIn(lengths, depth),
        norm,
      });
      errors.push(...res.errors);
      warnings.push(...res.warnings);
      depth++;
    }
  }

  return { errors, warnings };
}

/** Serializes a `Campaign` to YAML with literal `|` blocks for `grid` and compact flow entries for cells/devices/port. */
export function stringifyCampaign(campaign: Campaign): string {
  const doc = new Document(campaign);
  const lans = doc.get('lans', true);
  if (isSeq(lans)) {
    for (const lanNode of lans.items) {
      if (!isMap(lanNode)) continue;
      const mines = lanNode.get('mines', true);
      if (!isSeq(mines)) continue;
      for (const mineNode of mines.items) {
        if (!isMap(mineNode)) continue;
        const grid = mineNode.get('grid', true);
        if (grid instanceof Scalar) grid.type = Scalar.BLOCK_LITERAL;
        const port = mineNode.get('port', true);
        if (isMap(port)) port.flow = true;
        const devices = mineNode.get('devices', true);
        if (isSeq(devices)) {
          for (const d of devices.items) if (isMap(d)) d.flow = true;
        }
        const cells = mineNode.get('cells', true);
        if (isMap(cells)) {
          for (const pair of cells.items) {
            if (isMap(pair.value)) pair.value.flow = true;
          }
        }
      }
    }
  }
  return doc.toString({ lineWidth: 120 });
}

/** Renders an `AuthoredMine` as an ASCII preview for the `campaign render` CLI. */
export function renderMineAscii(mine: AuthoredMine, opts: { depth?: number; theme?: string } = {}): string {
  const lines = splitGridLines(mine.grid);
  const headerParts: string[] = [];
  if (opts.depth !== undefined) headerParts.push(`Mine ${opts.depth}`);
  if (mine.name) headerParts.push(mine.name);
  if (opts.theme) headerParts.push(`[${opts.theme}]`);
  const header = headerParts.length ? `${headerParts.join(' — ')}\n` : '';

  const width = lines[0]?.length ?? MINE_WIDTH;
  const top = lines[0] ?? '';
  const rows = lines.slice(1, -1);
  const bottom = lines.at(-1) ?? '';

  const frameTop = `╔${[...top].map((c) => (c === 'P' ? (mine.port.kind === 'usb' ? 'U' : 'P') : '═')).join('')}╗`;
  const frameRows = rows.map((r, y) => `║${r}║ ${String(y).padStart(2, ' ')}`);
  const frameBot = `╚${[...bottom].map((c) => (c === 'E' ? 'E' : '═')).join('')}╝`;
  const colAxis = ` ${Array.from({ length: width }, (_, x) => x % 10).join('')}`;

  const levels = Object.values(mine.cells).map((c) => c.level);
  const levelSpan = levels.length ? `${Math.min(...levels)}–${Math.max(...levels)}` : 'none';
  const bugs = Object.entries(mine.cells)
    .filter(([, c]) => c.bug)
    .map(([k, c]) => `${c.bug!.type}@${k}(L${c.bug!.level})`);
  const devices = mine.devices.map(
    (d) => `${d.id}(${d.x},${d.y} ${d.w}×${d.h}${d.level && d.level > 1 ? ` L${d.level}` : ''})`,
  );
  const portLine =
    mine.port.kind === 'usb' ?
      `USB port: x=${mine.port.x}..${mine.port.x + mine.port.width - 1}`
    : `Comm port: ${mine.port.tech} at x=${mine.port.x}..${mine.port.x + mine.port.width - 1}${mine.port.level && mine.port.level > 1 ? ` (L${mine.port.level})` : ''}`;

  return [
    `${header}${frameTop}`,
    ...frameRows,
    frameBot,
    colAxis,
    `Legend: . hole  r bit-rock  e encrypted  B bug  D device  F fork()  P/U Comm/USB port  E entry`,
    portLine,
    `Devices: ${devices.length ? devices.join(', ') : 'none'}`,
    `Bit-rocks: ${Object.keys(mine.cells).length} (Levels ${levelSpan})${bugs.length ? ` | Bugs: ${bugs.join(', ')}` : ''}`,
  ].join('\n');
}
