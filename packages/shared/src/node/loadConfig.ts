/**
 * Reads the config files from disk
 * (docs/adr/0007-themes-ladders-and-campaigns-are-install-config.md): Node only, so the client
 * bundle never holds it; import it as `@dmd/shared/node`. The repo's
 * `config/` holds the stock files, and the image ships them; an Install adds or replaces files
 * in its own directory, named by `CONFIG_DIR` (`/config` in the image). A file there replaces
 * the stock file of the same name.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { parseCampaign, validateCampaign, type Campaign, type ValidationResult } from '../campaigns.ts';
import { checkLadders, parseLadder, type DeviceLadder } from '../deviceLadders.ts';
import { THEME_FONTS_PATH, THEMES_CSS_PATH } from '../envScript.ts';
import { LADDERS_IN_USE, type GameConfig, type LadderInUse } from '../gameConfig.ts';
import { checkThemeLadders, parseProcedural, parseTheme, type Theme, type ThemeDevice } from '../themes.ts';
import { shortHash } from '../tunables.ts';

/** The repo's (and the image's) `config/` directory, found from this file, not the cwd. */
export const STOCK_CONFIG_DIR = resolve(import.meta.dirname, '../../../../config');

/** Where the Device ladder files sit inside a config directory. */
export const DEVICES_SUBDIR = 'devices';

/** Where the Theme files (`<id>.yaml` and `<id>.css`) sit inside a config directory. */
export const THEMES_SUBDIR = 'themes';

/** Where the Campaign files (`<id>.yaml`) sit inside a config directory. */
export const CAMPAIGNS_SUBDIR = 'campaigns';

/** Where the Themes' font files sit inside a config directory. */
export const FONTS_SUBDIR = join(THEMES_SUBDIR, 'fonts');

/** The file that lists the LANs and their Themes, inside a config directory (interim: #210). */
export const PROCEDURAL_FILE = 'procedural.yaml';

/** A config file as read: where it is, its name without its extension, and its contents. */
interface ConfigFile {
  path: string;
  name: string;
  text: string;
}

/** What the page needs of the Themes in use besides the config: their CSS and font files. */
export interface ThemeAssets {
  /** Every Theme in use's CSS, one after another, for `/themes/all.css` (THEMES_CSS_PATH). */
  css: string;
  /** The font files the Themes in use ship: file name → path on disk. */
  fonts: ReadonlyMap<string, string>;
}

/** The config the game runs on, and the Theme files the page loads. */
export interface Install {
  config: GameConfig;
  themes: ThemeAssets;
}

/** The config directories to read, lowest priority first: the stock one, then `CONFIG_DIR`'s. */
export function configDirs(env: { CONFIG_DIR?: string }): string[] {
  const own = env.CONFIG_DIR ? resolve(env.CONFIG_DIR) : undefined;
  return own && own !== STOCK_CONFIG_DIR ? [STOCK_CONFIG_DIR, own] : [STOCK_CONFIG_DIR];
}

/** The files ending in `ext` in `sub` of every one of `dirs`, by name; a later directory's file wins. */
function filesIn(dirs: readonly string[], sub: string, ext: string): Map<string, ConfigFile> {
  const files = new Map<string, ConfigFile>();
  for (const dir of dirs) {
    const at = join(dir, sub);
    if (!existsSync(at)) continue;
    for (const entry of readdirSync(at).sort()) {
      if (!entry.endsWith(ext)) continue;
      const path = join(at, entry);
      const name = entry.slice(0, -ext.length);
      files.set(name, { path, name, text: readFileSync(path, 'utf8') });
    }
  }
  return files;
}

/** The font files in `sub` of every one of `dirs`, by file name → path; a later directory's wins. */
function fontsIn(dirs: readonly string[]): Map<string, string> {
  const fonts = new Map<string, string>();
  for (const dir of dirs) {
    const at = join(dir, FONTS_SUBDIR);
    if (!existsSync(at)) continue;
    for (const entry of readdirSync(at).sort()) fonts.set(entry, join(at, entry));
  }
  return fonts;
}

/** One file's YAML, parsed. Throws naming the file. */
function yamlOf(file: ConfigFile): unknown {
  try {
    return parse(file.text);
  } catch (err) {
    throw new Error(`${file.path}: not valid YAML: ${(err as Error).message}`);
  }
}

/** Loaded ladders, Themes and their backing files for `dirs`. */
export interface LoadedConfigs {
  ladderFiles: Map<string, ConfigFile>;
  ladderByName: Map<string, DeviceLadder>;
  themeFiles: Map<string, ConfigFile>;
  cssFiles: Map<string, ConfigFile>;
  fontFiles: Map<string, string>;
  themes: Map<string, Theme>;
}

function loadLaddersAndThemes(dirs: readonly string[]): LoadedConfigs {
  const ladderFiles = filesIn(dirs, DEVICES_SUBDIR, '.yaml');
  const ladders = [...ladderFiles.values()].map((f) => [f.path, parseLadder(f.path, f.name, yamlOf(f))] as const);
  checkLadders(ladders);
  const ladderByName = new Map(ladders.map(([, l]) => [l.name, l]));

  const themeFiles = filesIn(dirs, THEMES_SUBDIR, '.yaml');
  const cssFiles = filesIn(dirs, THEMES_SUBDIR, '.css');
  const fontFiles = fontsIn(dirs);
  const themes = new Map<string, Theme>();
  for (const file of themeFiles.values()) {
    const theme = parseTheme(file.path, file.name, yamlOf(file));
    checkThemeLadders(file.path, theme, ladderByName);
    if (!cssFiles.has(theme.id)) throw new Error(`${file.path}: no ${theme.id}.css beside it; every Theme has its CSS`);
    for (const font of theme.fonts) {
      if (!fontFiles.has(font.file)) throw new Error(`${file.path}: font "${font.file}" is not in ${FONTS_SUBDIR}/`);
    }
    themes.set(theme.id, theme);
  }
  return { ladderFiles, ladderByName, themeFiles, cssFiles, fontFiles, themes };
}

/**
 * Reads, checks and hashes the config files of `dirs` (default: the stock ones and `env`'s
 * `CONFIG_DIR`). Every ladder, Theme and Campaign file is checked, used or not; only the ones in
 * use reach the game and its hash: the Themes `procedural.yaml` lists, and the ladders and fonts
 * they name. Throws on the first bad file, naming it.
 */
export function loadInstall(env: { CONFIG_DIR?: string } = {}, dirs: readonly string[] = configDirs(env)): Install {
  const { ladderFiles, ladderByName, themeFiles, cssFiles, fontFiles, themes } = loadLaddersAndThemes(dirs);

  const campaignFiles = filesIn(dirs, CAMPAIGNS_SUBDIR, '.yaml');
  const campaignIds = new Set(campaignFiles.keys());
  for (const file of campaignFiles.values()) {
    const campaign = parseCampaign(file.path, yamlOf(file), file.name);
    const { errors } = validateCampaign(file.path, campaign, { themes, ladders: ladderByName, campaigns: campaignIds });
    if (errors.length > 0) throw new Error(`${errors[0]!.where}: ${errors[0]!.message}`);
  }

  const proceduralPath = dirs.map((d) => join(d, PROCEDURAL_FILE)).filter((p) => existsSync(p)).at(-1);
  if (!proceduralPath) throw new Error(`${join(dirs[0]!, PROCEDURAL_FILE)}: missing; it lists the LANs`);
  const procedural = { path: proceduralPath, name: 'procedural', text: readFileSync(proceduralPath, 'utf8') };
  const lans = parseProcedural(procedural.path, yamlOf(procedural), new Set(themes.keys()));

  // The Themes in use, in the order the LANs first name them, and what they use.
  const inUse = [...new Set(lans.map((l) => l.theme))].map((id) => themes.get(id)!);
  const ladderUse = {} as Partial<Record<LadderInUse, { theme: Theme; use: ThemeDevice }>>;
  for (const theme of inUse) {
    for (const type of LADDERS_IN_USE) {
      const use = theme.devices[type];
      if (!use) continue;
      const seen = ladderUse[type];
      if (seen && seen.use.ladder !== use.ladder) {
        throw new Error(
          `${themeFiles.get(theme.id)!.path}: devices.${type} uses ladder "${use.ladder}", but Theme ${seen.theme.id} uses "${seen.use.ladder}"; ` +
            'for now every Theme in use must use the same ladder for a type',
        );
      }
      ladderUse[type] ??= { theme, use };
    }
  }

  let hashed = `${PROCEDURAL_FILE}\n${procedural.text}\n`;
  const inUseLadders = {} as Partial<Record<LadderInUse, DeviceLadder>>;
  for (const type of LADDERS_IN_USE) {
    const name = ladderUse[type]?.use.ladder;
    if (!name) continue;
    inUseLadders[type] = ladderByName.get(name)!;
    hashed += `${DEVICES_SUBDIR}/${name}.yaml\n${ladderFiles.get(name)!.text}\n`;
  }
  let css = '';
  const fonts = new Map<string, string>();
  for (const theme of inUse) {
    const yaml = themeFiles.get(theme.id)!;
    const style = cssFiles.get(theme.id)!;
    hashed += `${THEMES_SUBDIR}/${theme.id}.yaml\n${yaml.text}\n${THEMES_SUBDIR}/${theme.id}.css\n${style.text}\n`;
    css += `/* ${THEMES_SUBDIR}/${theme.id}.css */\n${style.text}\n`;
    for (const { file } of theme.fonts) {
      const path = fontFiles.get(file)!;
      if (!fonts.has(file)) hashed += `${FONTS_SUBDIR}/${file}\n${shortHash(readFileSync(path).toString('base64'))}\n`;
      fonts.set(file, path);
    }
  }

  return {
    config: {
      hash: shortHash(hashed),
      ladders: inUseLadders as GameConfig['ladders'],
      themes: Object.fromEntries(inUse.map((t) => [t.id, t])),
      lans,
    },
    themes: { css, fonts },
  };
}

/** The config the game runs on: `loadInstall`'s, without the Theme files the page loads. */
export function loadConfig(env: { CONFIG_DIR?: string } = {}, dirs: readonly string[] = configDirs(env)): GameConfig {
  return loadInstall(env, dirs).config;
}

/**
 * Loads all Device ladders, Themes and Campaign ids (not only those in `procedural.yaml`) so
 * Campaigns can be validated or authored against any installed Theme, ladder or chained Campaign.
 */
export function loadCampaignContext(
  env: { CONFIG_DIR?: string } = {},
  dirs: readonly string[] = configDirs(env),
): { themes: Map<string, Theme>; ladders: Map<string, DeviceLadder>; campaigns: Set<string>; config: GameConfig } {
  const { ladderByName, themes } = loadLaddersAndThemes(dirs);
  const campaigns = new Set(filesIn(dirs, CAMPAIGNS_SUBDIR, '.yaml').keys());
  return { themes, ladders: ladderByName, campaigns, config: loadConfig(env, dirs) };
}

/** Reads, parses and validates a Campaign YAML file against the loaded Themes, ladders and Campaigns. */
export function loadCampaignFile(
  filePath: string,
  ctx: { themes: ReadonlyMap<string, Theme>; ladders: ReadonlyMap<string, DeviceLadder>; campaigns?: ReadonlySet<string> } = loadCampaignContext(),
): { campaign: Campaign; result: ValidationResult } {
  const text = readFileSync(filePath, 'utf8');
  const expectedId = filePath.endsWith('.yaml') ? basename(filePath, '.yaml') : undefined;
  const campaign = parseCampaign(filePath, yamlOf({ path: filePath, name: filePath, text }), expectedId);
  const campaigns = new Set(ctx.campaigns);
  const siblingDir = dirname(filePath);
  if (existsSync(siblingDir)) {
    for (const entry of readdirSync(siblingDir)) {
      if (entry.endsWith('.yaml')) campaigns.add(entry.slice(0, -'.yaml'.length));
    }
  }
  const result = validateCampaign(filePath, campaign, { ...ctx, campaigns });
  return { campaign, result };
}

/** Font Content-Types by file extension. */
const FONT_TYPES: Record<string, string> = { woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf' };

/**
 * The response for URL path `path` if it is a Theme file the page loads: THEMES_CSS_PATH, or a font
 * of a Theme in use under THEME_FONTS_PATH. Undefined for any other path. The server and
 * `npm run dev` both answer with it.
 */
export function themeFile(themes: ThemeAssets, path: string): { type: string; body: string | Buffer } | undefined {
  if (path === THEMES_CSS_PATH) return { type: 'text/css; charset=utf-8', body: themes.css };
  if (!path.startsWith(THEME_FONTS_PATH)) return undefined;
  const file = themes.fonts.get(path.slice(THEME_FONTS_PATH.length));
  if (!file) return undefined;
  return { type: FONT_TYPES[file.split('.').at(-1)!] ?? 'application/octet-stream', body: readFileSync(file) };
}
