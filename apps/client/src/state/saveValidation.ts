import type {
  AuthoredBug,
  AuthoredCell,
  AuthoredDevice,
  AuthoredMine,
  AuthoredPort,
  Block,
  CommPortState,
  HiddenBug,
  Loot,
} from '@dmd/shared';
import type { SaveFile, SavedMineEntry } from './persistence.ts';
import type { DigState, Dwarf } from './world.ts';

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

function isAuthoredBug(v: unknown): v is AuthoredBug {
  return isRecord(v) && isText(v.type) && isNum(v.level) && isText(v.chip);
}

function isAuthoredCell(v: unknown): v is AuthoredCell {
  return (
    isRecord(v) &&
    isNum(v.level) &&
    isLoot(v.loot) &&
    (v.bug === undefined || isAuthoredBug(v.bug))
  );
}

function isAuthoredDevice(v: unknown): v is AuthoredDevice {
  return (
    isRecord(v) &&
    isText(v.id) &&
    isInt(v.x) &&
    isInt(v.y) &&
    isInt(v.w, 1) &&
    isInt(v.h, 1) &&
    (v.level === undefined || isNum(v.level)) &&
    (v.buriedLevel === undefined || isNum(v.buriedLevel))
  );
}

function isAuthoredPort(v: unknown): v is AuthoredPort {
  if (!isRecord(v) || !isInt(v.x) || !isInt(v.width, 1)) return false;
  if (v.buriedLevel !== undefined && !isNum(v.buriedLevel)) return false;
  if (v.kind === 'port') return isText(v.tech) && (v.level === undefined || isNum(v.level));
  return v.kind === 'usb';
}

interface AuthoredMineDims {
  width: number;
  height: number;
  deviceCount: number;
}

function parseValidAuthoredMine(v: unknown): AuthoredMineDims | null {
  if (!isRecord(v)) return null;
  if (v.name !== undefined && typeof v.name !== 'string') return null;
  if (v.palette !== undefined && !isNum(v.palette)) return null;
  if (v.seed !== undefined && !isNum(v.seed)) return null;
  if (typeof v.grid !== 'string') return null;

  const clean = v.grid.endsWith('\n') ? v.grid.slice(0, -1) : v.grid;
  const lines = clean.split('\n');
  if (lines.length < 3) return null;
  const width = lines[0]!.length;
  if (width < 1 || !lines.every((line) => line.length === width)) return null;
  const bottom = lines[lines.length - 1]!;
  if (!bottom.includes('E')) return null;

  if (!isRecordOf(v.cells, isAuthoredCell)) return null;
  if (!isArrayOf(v.devices, isAuthoredDevice)) return null;
  if (!isAuthoredPort(v.port)) return null;

  const rows = lines.slice(1, -1);
  const height = rows.length;
  let hasFork = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ch = rows[y]![x];
      if (ch === 'F') hasFork = true;
      else if ((ch === 'r' || ch === 'e' || ch === 'B') && v.cells[`${x},${y}`] === undefined) {
        return null;
      }
    }
  }

  return { width, height, deviceCount: v.devices.length + (hasFork ? 1 : 0) };
}

function isDigState(v: unknown): v is DigState {
  return isRecord(v) && typeof v.buried === 'boolean' && isNum(v.remaining);
}

function isCommPortState(v: unknown): v is CommPortState {
  return isRecord(v) && isText(v.tech) && isNum(v.level) && typeof v.duplex === 'boolean' && isNum(v.passed);
}

function isSavedMineEntry(v: unknown): v is SavedMineEntry {
  if (!isRecord(v) || !isInt(v.depth, 1) || !isInt(v.lan, 0) || !isInt(v.lanIndex, 0) || !isText(v.themeId)) {
    return false;
  }
  const dims = parseValidAuthoredMine(v.mine);
  if (!dims) return false;
  const nd = dims.deviceCount;
  return (
    isArrayOf(v.blocks, (b): b is Block => isBlock(b, nd)) &&
    v.blocks.length === dims.width * dims.height &&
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
    isArrayOf(value.levels, isSavedMineEntry)
  );
}
