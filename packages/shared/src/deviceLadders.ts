/**
 * Device ladders: the YAML files in `config/devices/`, one ladder per file
 * (docs/adr/0007-themes-ladders-and-campaigns-are-install-config.md). This module checks a
 * file's parsed contents and turns them into a `DeviceLadder`; reading and parsing the files is
 * `loadConfig`'s job (node/loadConfig.ts), and the game reads the ladders in use from
 * `currentConfig()` (gameConfig.ts). Fields and formulas: docs/FORMULAS.md §7 and §8.
 */

/** Every Device type a ladder file may hold: the producing types, then Comm Port Technologies. */
export const LADDER_TYPES = ['cpu', 'dram', 'storage', 'vram', 'coprocessor', 'comm'] as const;

export type LadderType = (typeof LADDER_TYPES)[number];

/** One device of a ladder file, as checked. Optional fields are absent when the file leaves them out. */
export interface LadderDevice {
  /** Also the id of the chips that upgrade it; the same device in every ladder that lists it. */
  id: string;
  name: string;
  pun: string;
  /** Rung on this ladder (formulas and config only: never shown to the player). */
  tier: number;
  /** Odds of being picked among the devices on the same tier. */
  weight: number;
  /** Producing types: B/s at Level 1, in place of `baseFillRate · 2^tier`. */
  fillRate?: number;
  /** Producing types: Buffer cap in B at Level 1, in place of `baseBuffer · 2^tier`. */
  buffer?: number;
  /** Comm: the technology's speed, e.g. `1200 bps`. Cosmetic. */
  speed?: string;
  /** Comm: Comm port capacity at Level 1, in place of the tier's. */
  capacity?: number;
  /** Comm: Bandwidth at Level 1, in place of the tier's. */
  bandwidth?: number;
  /** Comm: short name on the port's label cell. */
  label?: string;
}

/** One ladder file, as checked: its devices in file order. */
export interface DeviceLadder {
  /** The file's name without `.yaml`, e.g. `CPUs`. */
  name: string;
  type: LadderType;
  /** Producing types: B/s at tier 0, Level 1. 0 for Comm. */
  baseFillRate: number;
  /** Producing types: Buffer cap in B at tier 0, Level 1. 0 for Comm. */
  baseBuffer: number;
  devices: LadderDevice[];
}

/** The fields a ladder file holds at its top, by whether its type is Comm. */
const LADDER_FIELDS = { producing: ['type', 'baseFillRate', 'baseBuffer', 'devices'], comm: ['type', 'devices'] };

/** The fields a device may hold, by whether its ladder is Comm. */
const DEVICE_FIELDS = {
  producing: ['id', 'name', 'pun', 'tier', 'weight', 'fillRate', 'buffer'],
  comm: ['id', 'name', 'pun', 'tier', 'weight', 'speed', 'capacity', 'bandwidth', 'label'],
};

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Refuses `obj`'s fields that are not in `allowed`, naming them after `where`. */
function onlyFields(obj: Record<string, unknown>, allowed: readonly string[], where: string): void {
  const extra = Object.keys(obj).filter((k) => !allowed.includes(k));
  if (extra.length) throw new Error(`${where}: unknown field${extra.length > 1 ? 's' : ''} ${extra.map((k) => `"${k}"`).join(', ')}`);
}

/**
 * `obj[key]`, or undefined when the field is absent and not `required`. Refuses an absent required
 * field, naming it after `where`.
 */
function field(obj: Record<string, unknown>, key: string, where: string, required: boolean): unknown {
  const v = obj[key];
  if ((v === undefined || v === null) && required) throw new Error(`${where}: missing required field "${key}"`);
  return v ?? undefined;
}

function text(obj: Record<string, unknown>, key: string, where: string, required: true): string;
function text(obj: Record<string, unknown>, key: string, where: string, required: false): string | undefined;
function text(obj: Record<string, unknown>, key: string, where: string, required: boolean): string | undefined {
  const v = field(obj, key, where, required);
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.trim() === '') throw new Error(`${where}: "${key}" must be non-empty text`);
  return v;
}

/** A number field: finite, and at least `min` (or above it when `above`). */
function num(
  obj: Record<string, unknown>,
  key: string,
  where: string,
  { required, min = 0, above = false, integer = false }: { required: boolean; min?: number; above?: boolean; integer?: boolean },
): number | undefined {
  const v = field(obj, key, where, required);
  if (v === undefined) return undefined;
  const ok = typeof v === 'number' && Number.isFinite(v) && (above ? v > min : v >= min) && (!integer || Number.isInteger(v));
  if (!ok) {
    const kind = integer ? 'a whole number' : 'a number';
    throw new Error(`${where}: "${key}" must be ${kind} ${above ? 'above' : 'of at least'} ${min}, not ${JSON.stringify(v)}`);
  }
  return v as number;
}

/**
 * Checks one ladder file's parsed YAML and returns it as a `DeviceLadder`. `file` names the file
 * in every refusal, e.g. `config/devices/CPUs.yaml`, and `name` is its name without `.yaml`.
 * Refuses an unknown type, a missing or malformed required field, an unknown field, a duplicate
 * id, and a gap in the tiers (they must run from the lowest one up without a hole).
 */
export function parseLadder(file: string, name: string, data: unknown): DeviceLadder {
  if (!isRecord(data)) throw new Error(`${file}: expected a ladder (type, devices, …), not ${JSON.stringify(data)}`);
  const type = data.type;
  if (type === undefined) throw new Error(`${file}: missing required field "type"`);
  if (!LADDER_TYPES.includes(type as LadderType)) {
    throw new Error(`${file}: unknown type ${JSON.stringify(type)}; expected one of ${LADDER_TYPES.join(', ')}`);
  }
  const comm = type === 'comm';
  onlyFields(data, comm ? LADDER_FIELDS.comm : LADDER_FIELDS.producing, file);
  const baseFillRate = comm ? 0 : num(data, 'baseFillRate', file, { required: true })!;
  const baseBuffer = comm ? 0 : num(data, 'baseBuffer', file, { required: true })!;
  const list = data.devices;
  if (list === undefined) throw new Error(`${file}: missing required field "devices"`);
  if (!Array.isArray(list) || list.length === 0) throw new Error(`${file}: "devices" must be a list of at least one device`);

  const seen = new Set<string>();
  const devices = list.map((raw, i): LadderDevice => {
    const at = `${file}: device #${i + 1}`;
    if (!isRecord(raw)) throw new Error(`${at}: expected a device (id, name, pun, tier, …)`);
    const id = text(raw, 'id', at, true);
    const where = `${file}: device "${id}"`;
    if (seen.has(id)) throw new Error(`${where}: duplicate id in this file`);
    seen.add(id);
    onlyFields(raw, comm ? DEVICE_FIELDS.comm : DEVICE_FIELDS.producing, where);
    const optional = (key: string, opts: Parameters<typeof num>[3]) => {
      const v = num(raw, key, where, opts);
      return v === undefined ? {} : { [key]: v };
    };
    const label = comm ? text(raw, 'label', where, false) : undefined;
    return {
      id,
      name: text(raw, 'name', where, true),
      pun: text(raw, 'pun', where, true),
      tier: num(raw, 'tier', where, { required: true, integer: true })!,
      weight: num(raw, 'weight', where, { required: false, above: true }) ?? 1,
      ...(comm ?
        {
          speed: text(raw, 'speed', where, true),
          ...optional('capacity', { required: false, min: 1, integer: true }),
          ...optional('bandwidth', { required: false, above: true }),
          ...(label !== undefined && { label }),
        }
      : { ...optional('fillRate', { required: false, above: true }), ...optional('buffer', { required: false, above: true }) }),
    };
  });

  const tiers = [...new Set(devices.map((d) => d.tier))].sort((a, b) => a - b);
  const gap = tiers.findIndex((t, i) => i > 0 && t !== tiers[i - 1]! + 1);
  if (gap > 0) throw new Error(`${file}: tiers skip from ${tiers[gap - 1]} to ${tiers[gap]}; a ladder's tiers must have no gaps`);

  return { name, type: type as LadderType, baseFillRate, baseBuffer, devices };
}

/**
 * Refuses ladders that disagree about a device: an id is the same device in every ladder that
 * lists it, so its name, pun and type must match wherever it appears. `ladders` pairs each with
 * the file it came from, which every refusal names.
 */
export function checkLadders(ladders: readonly (readonly [file: string, ladder: DeviceLadder])[]): void {
  const first = new Map<string, { file: string; type: LadderType; device: LadderDevice }>();
  for (const [file, ladder] of ladders) {
    for (const device of ladder.devices) {
      const seen = first.get(device.id);
      if (!seen) {
        first.set(device.id, { file, type: ladder.type, device });
        continue;
      }
      for (const key of ['name', 'pun'] as const) {
        if (seen.device[key] !== device[key]) {
          throw new Error(
            `${file}: device "${device.id}" has ${key} ${JSON.stringify(device[key])}, but ${seen.file} gives it ${JSON.stringify(seen.device[key])}; ` +
              'a device must have the same name and pun in every ladder',
          );
        }
      }
      if (seen.type !== ladder.type) {
        throw new Error(`${file}: device "${device.id}" is a ${ladder.type} here, but a ${seen.type} in ${seen.file}`);
      }
    }
  }
}

/**
 * Of the devices of `ladder` on `tier`, the one `roll` (uniform 0–1) picks, each in proportion to
 * its weight; `tier` is clamped into the ladder's tiers first. With one device on the tier, that
 * device whatever the roll.
 */
export function pickOnTier<T extends { tier: number; weight: number }>(ladder: readonly T[], tier: number, roll: number): T {
  const tiers = ladder.map((d) => d.tier);
  const t = Math.max(Math.min(...tiers), Math.min(Math.max(...tiers), tier));
  const on = ladder.filter((d) => d.tier === t);
  let r = roll * on.reduce((sum, d) => sum + d.weight, 0);
  for (const d of on) {
    r -= d.weight;
    if (r < 0) return d;
  }
  return on.at(-1)!;
}
