/**
 * Themes: the YAML files in `config/themes/`, each with a CSS file of the same name and fonts in
 * `config/themes/fonts/` (docs/adr/0007-themes-ladders-and-campaigns-are-install-config.md), and
 * the interim `config/procedural.yaml` that lists the LANs and their Themes. This module checks a
 * file's parsed contents; reading the files is `loadConfig`'s job (node/loadConfig.ts), and the
 * game reads the Themes in use from `currentConfig()` (gameConfig.ts). What each field means:
 * "Themes" in docs/DESIGN.md; how a Theme's tiers become a Mine's models: FORMULAS.md §7.
 */
import { BUGS } from './bugs.ts';
import { isRecord, num, onlyFields, text } from './configChecks.ts';
import type { DeviceLadder, LadderType } from './deviceLadders.ts';
import type { Glyph, LevelGlyphs } from './types.ts';

/** Every Device type a Theme may name a ladder for: the producing types the game draws, and Comm. */
export const THEME_DEVICE_TYPES = ['cpu', 'dram', 'storage', 'vram', 'coprocessor', 'comm'] as const satisfies readonly LadderType[];

export type ThemeDeviceType = (typeof THEME_DEVICE_TYPES)[number];

/** The ladder a Theme uses for one Device type, and the tiers its Mines draw from. */
export interface ThemeDevice {
  /** The ladder file's name without `.yaml`, in `config/devices/`. */
  ladder: string;
  /** The lowest and highest tier, inclusive: a LAN's Mines rise from the first toward the second. */
  tiers: [from: number, to: number];
  /** The 0-based Mine of each LAN from which the type appears; before it the type is absent. */
  firstMine?: number;
}

/** A font file a Theme ships in `config/themes/fonts/`, with the licence that lets us share it. */
export interface ThemeFont {
  file: string;
  licence: string;
}

/** One Theme file, as checked. Optional fields are absent when the file leaves them out. */
export interface Theme {
  /** The file's name without `.yaml`, e.g. `VT-100`. */
  id: string;
  /** Its display name. */
  name: string;
  /** Font families, first choice first. */
  font: string[];
  fonts: ThemeFont[];
  /** Named inks: name → CSS colour. */
  inks: Record<string, string>;
  /** Ink maps; each Mine takes one, at random, over `inks`. */
  palettes?: Record<string, string>[];
  glyphs: LevelGlyphs;
  /** Mine names; each Mine takes one at random. */
  mineNames?: string[];
  /** Reserved for UI wording: read, kept, and not used yet. */
  strings?: Record<string, string>;
  /** The ladder and tiers for each Device type the Theme uses. Comm is required. */
  devices: Partial<Record<ThemeDeviceType, ThemeDevice>> & { comm: ThemeDevice };
}

/** One LAN of `config/procedural.yaml`: its Theme's id and its number of Mines. */
export interface LanPlan {
  theme: string;
  mines: number;
}

const THEME_FIELDS = ['name', 'font', 'fonts', 'inks', 'palettes', 'glyphs', 'mineNames', 'strings', 'devices'];
const SINGLE_GLYPHS = ['item', 'gapL', 'gapR', 'portBuried', 'portOpen', 'collect', 'spawn', 'upgrade'] as const;
const LIST_GLYPHS = ['rock', 'encrypted', 'dwarf'] as const;
const WALL_GLYPHS = ['h', 'v', 'tl', 'tr', 'bl', 'br'] as const;
const GLYPH_FIELDS = [...LIST_GLYPHS, ...SINGLE_GLYPHS, 'wall', 'bugs'];

/** A Theme id is its file name, and the page's CSS class `theme-<id>`: so a CSS-safe name. */
const THEME_ID = /^[A-Za-z][A-Za-z0-9_-]*$/;
/** An ink name becomes the CSS variable `--ink-<name>`. */
const INK_NAME = /^[A-Za-z][A-Za-z0-9-]*$/;
/** An ink is a hex CSS colour: #rgb, #rgba, #rrggbb or #rrggbbaa. */
const INK_COLOUR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
/** A font family name: text that cannot break out of a CSS string. */
const FONT_NAME = /^[^'"\\;{}<>]+$/;
/** A font file: a plain file name in `fonts/`, no folders. */
const FONT_FILE = /^[A-Za-z0-9_.-]+\.(?:woff2?|ttf|otf)$/;

const json = (v: unknown) => JSON.stringify(v);

/** A list field of non-empty text. */
function textList(obj: Record<string, unknown>, key: string, where: string, required: boolean, ok?: RegExp): string[] | undefined {
  const v = obj[key];
  if (v === undefined || v === null) {
    if (required) throw new Error(`${where}: missing required field "${key}"`);
    return undefined;
  }
  if (!Array.isArray(v) || v.length === 0) throw new Error(`${where}: "${key}" must be a list of at least one entry`);
  return v.map((item, i) => {
    if (typeof item !== 'string' || item.trim() === '' || (ok && !ok.test(item))) {
      throw new Error(`${where}: "${key}" entry #${i + 1} is not allowed: ${json(item)}`);
    }
    return item;
  });
}

/** An ink map: names → hex colours. `known`, when given, is the set of inks a name must be in. */
function inkMap(v: unknown, where: string, known?: ReadonlySet<string>): Record<string, string> {
  if (!isRecord(v) || Object.keys(v).length === 0) throw new Error(`${where}: expected a map of ink names to colours`);
  for (const [name, colour] of Object.entries(v)) {
    if (!INK_NAME.test(name)) throw new Error(`${where}: ink name ${json(name)} must be letters, digits and dashes`);
    if (known && !known.has(name)) throw new Error(`${where}: unknown ink "${name}"`);
    if (typeof colour !== 'string' || !INK_COLOUR.test(colour)) {
      throw new Error(`${where}: ink "${name}" must be a hex colour like "#5dff7a", not ${json(colour)}`);
    }
  }
  return v as Record<string, string>;
}

/** One glyph: bare text, or `{ ch, ink, bg }` whose inks must be among `inks`. */
function glyph(v: unknown, where: string, inks: ReadonlySet<string>): Glyph {
  if (typeof v === 'string') {
    if (v === '') throw new Error(`${where}: a glyph must not be empty`);
    return v;
  }
  if (!isRecord(v)) throw new Error(`${where}: expected a glyph (text, or { ch, ink, bg }), not ${json(v)}`);
  onlyFields(v, ['ch', 'ink', 'bg'], where);
  const ch = text(v, 'ch', where, true);
  const out: Glyph = { ch };
  for (const key of ['ink', 'bg'] as const) {
    const name = text(v, key, where, false);
    if (name === undefined) continue;
    if (!inks.has(name)) throw new Error(`${where}: unknown ink "${name}"; this Theme's inks are ${[...inks].join(', ')}`);
    out[key] = name;
  }
  return out;
}

function glyphs(v: unknown, where: string, inks: ReadonlySet<string>): LevelGlyphs {
  if (!isRecord(v)) throw new Error(`${where}: expected the glyphs (rock, encrypted, item, …)`);
  onlyFields(v, GLYPH_FIELDS, where);
  const need = (key: string) => {
    if (v[key] === undefined || v[key] === null) throw new Error(`${where}: missing glyph "${key}"`);
    return v[key];
  };
  const list = (key: string) => {
    const xs = need(key);
    if (!Array.isArray(xs) || xs.length === 0) throw new Error(`${where}: "${key}" must be a list of at least one glyph`);
    return xs.map((g, i) => glyph(g, `${where}: ${key} #${i + 1}`, inks));
  };
  const wall = need('wall');
  if (!isRecord(wall)) throw new Error(`${where}: "wall" must hold the glyphs ${WALL_GLYPHS.join(', ')}`);
  onlyFields(wall, WALL_GLYPHS, `${where}: wall`);
  const walls = Object.fromEntries(
    WALL_GLYPHS.map((k) => {
      if (wall[k] === undefined || wall[k] === null) throw new Error(`${where}: missing glyph "wall.${k}"`);
      return [k, glyph(wall[k], `${where}: wall.${k}`, inks)];
    }),
  ) as LevelGlyphs['wall'];
  let bugs: Record<string, Glyph> | undefined;
  if (v.bugs !== undefined && v.bugs !== null) {
    if (!isRecord(v.bugs)) throw new Error(`${where}: "bugs" must map Bug ids to glyphs`);
    const ids = new Set<string>(BUGS.map((b) => b.id));
    bugs = {};
    for (const [id, g] of Object.entries(v.bugs)) {
      if (!ids.has(id)) throw new Error(`${where}: bugs: unknown Bug "${id}"`);
      bugs[id] = glyph(g, `${where}: bugs.${id}`, inks);
    }
  }
  return {
    rock: list('rock'),
    encrypted: list('encrypted'),
    dwarf: list('dwarf'),
    ...(Object.fromEntries(SINGLE_GLYPHS.map((k) => [k, glyph(need(k), `${where}: ${k}`, inks)])) as Pick<LevelGlyphs, (typeof SINGLE_GLYPHS)[number]>),
    wall: walls,
    ...(bugs && { bugs }),
  };
}

function themeDevice(v: unknown, where: string): ThemeDevice {
  if (!isRecord(v)) throw new Error(`${where}: expected { ladder, tiers, firstMine }`);
  onlyFields(v, ['ladder', 'tiers', 'firstMine'], where);
  const ladder = text(v, 'ladder', where, true);
  const tiers = v.tiers;
  if (tiers === undefined || tiers === null) throw new Error(`${where}: missing required field "tiers"`);
  if (
    !Array.isArray(tiers) ||
    tiers.length !== 2 ||
    !tiers.every((t) => typeof t === 'number' && Number.isInteger(t) && t >= 0) ||
    tiers[0] > tiers[1]
  ) {
    throw new Error(`${where}: "tiers" must be [from, to], two whole numbers with from ≤ to, not ${json(tiers)}`);
  }
  const firstMine = num(v, 'firstMine', where, { required: false, integer: true });
  return { ladder, tiers: [tiers[0], tiers[1]], ...(firstMine !== undefined && { firstMine }) };
}

/**
 * Checks one Theme file's parsed YAML and returns it as a `Theme`. `file` names the file in every
 * refusal, e.g. `config/themes/VT-100.yaml`, and `id` is its name without `.yaml`. Refuses a bad
 * id, a missing or malformed field, an unknown field, an unknown ink (in a glyph or a palette) and
 * a missing glyph. Its ladders are checked against the ladder files by `checkThemeLadders`.
 */
export function parseTheme(file: string, id: string, data: unknown): Theme {
  if (!THEME_ID.test(id)) throw new Error(`${file}: a Theme's file name must be letters, digits, _ and -, starting with a letter`);
  if (!isRecord(data)) throw new Error(`${file}: expected a Theme (name, font, inks, glyphs, devices, …), not ${json(data)}`);
  onlyFields(data, THEME_FIELDS, file);
  const name = text(data, 'name', file, true);
  const font = textList(data, 'font', file, true, FONT_NAME)!;

  const fonts = data.fonts ?? [];
  if (!Array.isArray(fonts)) throw new Error(`${file}: "fonts" must be a list of { file, licence }`);
  const fontFiles = fonts.map((f, i): ThemeFont => {
    const at = `${file}: font #${i + 1}`;
    if (!isRecord(f)) throw new Error(`${at}: expected { file, licence }`);
    onlyFields(f, ['file', 'licence'], at);
    const name = text(f, 'file', at, true);
    if (!FONT_FILE.test(name)) throw new Error(`${at}: "file" must be a .woff2, .woff, .ttf or .otf file name with no folder, not ${json(name)}`);
    return { file: name, licence: text(f, 'licence', at, true) };
  });

  if (data.inks === undefined || data.inks === null) throw new Error(`${file}: missing required field "inks"`);
  const inks = inkMap(data.inks, `${file}: inks`);
  const known = new Set(Object.keys(inks));

  let palettes: Record<string, string>[] | undefined;
  if (data.palettes !== undefined && data.palettes !== null) {
    if (!Array.isArray(data.palettes) || data.palettes.length === 0) throw new Error(`${file}: "palettes" must be a list of at least one ink map`);
    palettes = data.palettes.map((p, i) => inkMap(p, `${file}: palette #${i + 1}`, known));
  }

  if (data.glyphs === undefined || data.glyphs === null) throw new Error(`${file}: missing required field "glyphs"`);
  const glyphSet = glyphs(data.glyphs, `${file}: glyphs`, known);
  const mineNames = textList(data, 'mineNames', file, false);

  let strings: Record<string, string> | undefined;
  if (data.strings !== undefined && data.strings !== null) {
    if (!isRecord(data.strings) || !Object.values(data.strings).every((s) => typeof s === 'string')) {
      throw new Error(`${file}: "strings" must map names to text`);
    }
    strings = data.strings as Record<string, string>;
  }

  const devs = data.devices;
  if (devs === undefined || devs === null) throw new Error(`${file}: missing required field "devices"`);
  if (!isRecord(devs)) throw new Error(`${file}: "devices" must map Device types to { ladder, tiers }`);
  onlyFields(devs, THEME_DEVICE_TYPES, `${file}: devices`);
  if (devs.comm === undefined || devs.comm === null) throw new Error(`${file}: devices: missing required field "comm"`);
  const devices = Object.fromEntries(
    Object.entries(devs).map(([type, d]) => [type, themeDevice(d, `${file}: devices.${type}`)]),
  ) as Theme['devices'];

  return {
    id,
    name,
    font,
    fonts: fontFiles,
    inks,
    ...(palettes && { palettes }),
    glyphs: glyphSet,
    ...(mineNames && { mineNames }),
    ...(strings && { strings }),
    devices,
  };
}

/**
 * Refuses a Theme whose ladders do not fit: a ladder file that does not exist, one of another
 * Device type, or a tier range outside the ladder's tiers. `ladders` holds every ladder file by
 * name; `file` is the Theme's, which every refusal names.
 */
export function checkThemeLadders(file: string, theme: Theme, ladders: ReadonlyMap<string, DeviceLadder>): void {
  for (const [type, use] of Object.entries(theme.devices) as [ThemeDeviceType, ThemeDevice][]) {
    const where = `${file}: devices.${type}`;
    const ladder = ladders.get(use.ladder);
    if (!ladder) throw new Error(`${where}: no ladder file "${use.ladder}.yaml" in config/devices`);
    if (ladder.type !== type) throw new Error(`${where}: ladder "${use.ladder}" is a ${ladder.type} ladder, not ${type}`);
    const tiers = ladder.devices.map((d) => d.tier);
    const [lo, hi] = [Math.min(...tiers), Math.max(...tiers)];
    const [from, to] = use.tiers;
    if (from < lo || to > hi) throw new Error(`${where}: tiers [${from}, ${to}] are outside ladder "${use.ladder}", whose tiers run ${lo}–${hi}`);
  }
}

/**
 * Checks `config/procedural.yaml`'s parsed YAML: a list of LANs, each a Theme in `themes` and a
 * whole number of Mines (at least 1). `file` names the file in every refusal.
 */
export function parseProcedural(file: string, data: unknown, themes: ReadonlySet<string>): LanPlan[] {
  if (!isRecord(data)) throw new Error(`${file}: expected { lans: [...] }, not ${json(data)}`);
  onlyFields(data, ['lans'], file);
  const lans = data.lans;
  if (lans === undefined || lans === null) throw new Error(`${file}: missing required field "lans"`);
  if (!Array.isArray(lans) || lans.length === 0) throw new Error(`${file}: "lans" must be a list of at least one LAN`);
  return lans.map((lan, i): LanPlan => {
    const at = `${file}: LAN #${i + 1}`;
    if (!isRecord(lan)) throw new Error(`${at}: expected { theme, mines }`);
    onlyFields(lan, ['theme', 'mines'], at);
    const theme = text(lan, 'theme', at, true);
    if (!themes.has(theme)) throw new Error(`${at}: no Theme "${theme}" in config/themes`);
    return { theme, mines: num(lan, 'mines', at, { required: true, min: 1, integer: true })! };
  });
}
