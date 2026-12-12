import type {
  Block,
  CommPortState,
  DeviceDef,
  ExitDef,
  Glyph,
  HiddenBug,
  LevelGlyphs,
  LevelTheme,
  Loot,
  MineDef,
} from '@dmd/shared';
import type { SaveFile } from './persistence.ts';
import type { DigState, Dwarf, SavedLevel } from './world.ts';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isInt = (v: unknown, min = -Infinity): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min;
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isNullableInt = (v: unknown): v is number | null => v === null || isInt(v);

const isRecordOf = <T>(v: unknown, check: (x: unknown) => x is T): v is Record<string, T> =>
  isRecord(v) && Object.values(v).every(check);

const isArrayOf = <T>(v: unknown, check: (x: unknown) => x is T, minLen = 0): v is T[] =>
  Array.isArray(v) && v.length >= minLen && v.every(check);

const WALL_KEYS = ['h', 'v', 'tl', 'tr', 'bl', 'br'] as const;

function isGlyph(v: unknown): v is Glyph {
  if (typeof v === 'string') return true;
  if (!isRecord(v) || typeof v.ch !== 'string') return false;
  return (v.ink === undefined || typeof v.ink === 'string') && (v.bg === undefined || typeof v.bg === 'string');
}

function isLevelGlyphs(v: unknown): v is LevelGlyphs {
  if (!isRecord(v)) return false;
  if (!isArrayOf(v.rock, isGlyph, 1) || !isArrayOf(v.encrypted, isGlyph, 1) || !isArrayOf(v.dwarf, isGlyph, 1)) {
    return false;
  }
  const singles = [v.item, v.gapL, v.gapR, v.portBuried, v.portOpen, v.collect, v.spawn, v.upgrade];
  if (!singles.every(isGlyph)) return false;
  const wall = v.wall;
  if (!isRecord(wall) || !WALL_KEYS.every((k) => isGlyph(wall[k]))) return false;
  return v.bugs === undefined || isRecordOf(v.bugs, isGlyph);
}

function isLevelTheme(v: unknown): v is LevelTheme {
  return (
    isRecord(v) &&
    isText(v.id) &&
    isText(v.name) &&
    isArrayOf(v.font, isText, 1) &&
    isRecordOf(v.inks, (c): c is string => typeof c === 'string') &&
    isLevelGlyphs(v.glyphs)
  );
}

function isLoot(v: unknown): v is Loot {
  if (!isRecord(v)) return false;
  if (v.kind === 'bytes') return isNum(v.amount);
  if (v.kind === 'chip') return isText(v.chip) && isNum(v.count) && (v.bytes === undefined || isNum(v.bytes));
  return false;
}

function isHiddenBug(v: unknown): v is HiddenBug {
  return isRecord(v) && isText(v.species) && isNum(v.level) && isText(v.chip);
}

function isBlock(v: unknown, deviceCount: number): v is Block {
  if (!isRecord(v)) return false;
  switch (v.kind) {
    case 'empty':
      return true;
    case 'item':
      return isLoot(v.loot);
    case 'rock':
      return (
        isNum(v.level) &&
        isNum(v.size) &&
        isNum(v.remaining) &&
        isLoot(v.loot) &&
        (v.encrypted === undefined || typeof v.encrypted === 'boolean') &&
        (v.bug === undefined || isHiddenBug(v.bug))
      );
    case 'bug':
      return (
        isText(v.species) &&
        isNum(v.level) &&
        typeof v.revealed === 'boolean' &&
        typeof v.stunned === 'boolean' &&
        (v.chip === undefined || typeof v.chip === 'string') &&
        (v.item === undefined || isLoot(v.item))
      );
    case 'device':
      return (
        isInt(v.device, 0) &&
        v.device < deviceCount &&
        (v.role === 'collect' || v.role === 'upgrade' || v.role === 'label') &&
        isInt(v.label)
      );
    default:
      return false;
  }
}

function isDeviceDef(v: unknown): v is DeviceDef {
  return (
    isRecord(v) &&
    isInt(v.id, 0) &&
    isText(v.model) &&
    isInt(v.x) &&
    isInt(v.y) &&
    isInt(v.w, 1) &&
    isInt(v.h, 1) &&
    typeof v.buried === 'boolean' &&
    isNum(v.level) &&
    isNum(v.size) &&
    (v.startLevel === undefined || isNum(v.startLevel))
  );
}

function isExitDef(v: unknown): v is ExitDef {
  return (
    isRecord(v) &&
    (v.kind === 'port' || v.kind === 'usb') &&
    isInt(v.x) &&
    isInt(v.width, 1) &&
    isNum(v.level) &&
    isNum(v.size)
  );
}

function isMineDef(v: unknown): v is MineDef {
  if (!isRecord(v)) return false;
  if (
    !isInt(v.depth, 1) ||
    !isInt(v.lan, 0) ||
    !isInt(v.lanIndex, 0) ||
    !isNum(v.seed) ||
    !isInt(v.width, 1) ||
    !isInt(v.height, 1) ||
    !isInt(v.entry, 0) ||
    v.entry >= v.width
  ) {
    return false;
  }
  if (!isArrayOf(v.devices, isDeviceDef)) return false;
  const devicesLen = v.devices.length;
  return (
    isArrayOf(v.blocks, (b): b is Block => isBlock(b, devicesLen)) &&
    v.blocks.length === v.width * v.height &&
    isExitDef(v.exit) &&
    isLevelTheme(v.theme)
  );
}

function isDigState(v: unknown): v is DigState {
  return isRecord(v) && typeof v.buried === 'boolean' && isNum(v.remaining);
}

function isCommPortState(v: unknown): v is CommPortState {
  return isRecord(v) && isText(v.tech) && isNum(v.level) && typeof v.duplex === 'boolean' && isNum(v.passed);
}

function isSavedLevel(v: unknown): v is SavedLevel {
  if (!isRecord(v) || !isInt(v.depth, 1) || !isMineDef(v.def) || v.def.depth !== v.depth) return false;
  const nd = v.def.devices.length;
  return (
    isArrayOf(v.blocks, (b): b is Block => isBlock(b, nd)) &&
    v.blocks.length === v.def.width * v.def.height &&
    isArrayOf(v.devices, isDigState) &&
    v.devices.length === nd &&
    isDigState(v.exit) &&
    isArrayOf(v.buffers, isNum) &&
    v.buffers.length === nd &&
    isArrayOf(v.automated, (id): id is number => isInt(id, 0) && id < nd) &&
    isArrayOf(v.deviceLevels, isNum) &&
    v.deviceLevels.length === nd &&
    isCommPortState(v.port)
  );
}

function isDwarf(v: unknown): v is Dwarf {
  return (
    isRecord(v) &&
    isInt(v.id) &&
    isInt(v.level, 1) &&
    isInt(v.depth, 1) &&
    isInt(v.pos, 0) &&
    isNullableInt(v.target) &&
    isArrayOf(v.path, isInt) &&
    isNullableInt(v.goal) &&
    (v.attacks === undefined || isInt(v.attacks))
  );
}

/**
 * Validates a parsed save object before `initPersistence()` populates game state, so a corrupt or
 * outdated save sharing the current `format` number falls back cleanly to a fresh game instead of
 * throwing during restore or render.
 */
export function isValidSave(value: unknown, expectedFormat: number): value is SaveFile {
  return (
    isRecord(value) &&
    value.format === expectedFormat &&
    isNum(value.bytes) &&
    isNum(value.lifetimeBytes) &&
    isNum(value.lastSimulatedAt) &&
    isInt(value.dwarvesBought, 0) &&
    isInt(value.forkLevel, 1) &&
    isInt(value.forkDepth, 1) &&
    isRecordOf(value.inventory, isNum) &&
    isArrayOf(value.dwarves, isDwarf) &&
    isArrayOf(value.levels, isSavedLevel)
  );
}
