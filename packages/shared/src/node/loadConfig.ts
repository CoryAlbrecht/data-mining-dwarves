/**
 * Reads the config files from disk
 * (docs/adr/0007-themes-ladders-and-campaigns-are-install-config.md): Node only, so the client
 * bundle never holds it; import it as `@dmd/shared/node`. The repo's
 * `config/` holds the stock files, and the image ships them; an Install adds or replaces files
 * in its own directory, named by `CONFIG_DIR` (`/config` in the image). A file there replaces
 * the stock file of the same name.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { checkLadders, parseLadder, type DeviceLadder } from '../deviceLadders.ts';
import { LADDER_FILE_IN_USE, LADDERS_IN_USE, type GameConfig, type LadderInUse } from '../gameConfig.ts';
import { shortHash } from '../tunables.ts';

/** The repo's (and the image's) `config/` directory, found from this file, not the cwd. */
export const STOCK_CONFIG_DIR = resolve(import.meta.dirname, '../../../../config');

/** Where the Device ladder files sit inside a config directory. */
export const DEVICES_SUBDIR = 'devices';

/** A config file as read: where it is, its name without `.yaml`, and its text. */
interface ConfigFile {
  path: string;
  name: string;
  text: string;
}

/** The config directories to read, lowest priority first: the stock one, then `CONFIG_DIR`'s. */
export function configDirs(env: { CONFIG_DIR?: string }): string[] {
  const own = env.CONFIG_DIR ? resolve(env.CONFIG_DIR) : undefined;
  return own && own !== STOCK_CONFIG_DIR ? [STOCK_CONFIG_DIR, own] : [STOCK_CONFIG_DIR];
}

/** The `.yaml` files of `sub` in every one of `dirs`, by name; a later directory's file wins. */
function filesIn(dirs: readonly string[], sub: string): Map<string, ConfigFile> {
  const files = new Map<string, ConfigFile>();
  for (const dir of dirs) {
    const at = join(dir, sub);
    if (!existsSync(at)) continue;
    for (const entry of readdirSync(at).sort()) {
      if (!entry.endsWith('.yaml')) continue;
      const path = join(at, entry);
      files.set(entry.slice(0, -'.yaml'.length), { path, name: entry.slice(0, -'.yaml'.length), text: readFileSync(path, 'utf8') });
    }
  }
  return files;
}

/** One file's ladder: its YAML parsed and checked. Throws naming the file. */
function ladderOf(file: ConfigFile): DeviceLadder {
  let data: unknown;
  try {
    data = parse(file.text);
  } catch (err) {
    throw new Error(`${file.path}: not valid YAML: ${(err as Error).message}`);
  }
  return parseLadder(file.path, file.name, data);
}

/**
 * Reads, checks and hashes the config files of `dirs` (default: the stock ones and `env`'s
 * `CONFIG_DIR`). Every ladder file is checked, used or not; only the ones in use
 * (`LADDER_FILE_IN_USE`) reach the game and its hash. Throws on the first bad file, naming it.
 */
export function loadConfig(env: { CONFIG_DIR?: string } = {}, dirs: readonly string[] = configDirs(env)): GameConfig {
  const files = filesIn(dirs, DEVICES_SUBDIR);
  const ladders = [...files.values()].map((f) => [f.path, ladderOf(f)] as const);
  checkLadders(ladders);
  const byName = new Map(ladders.map(([, l]) => [l.name, l]));

  const inUse = {} as Record<LadderInUse, DeviceLadder>;
  let hashed = '';
  for (const type of LADDERS_IN_USE) {
    const name = LADDER_FILE_IN_USE[type];
    const ladder = byName.get(name);
    if (!ladder) throw new Error(`${join(dirs[0]!, DEVICES_SUBDIR, `${name}.yaml`)}: missing; it is the ${type} ladder in use`);
    const file = files.get(name)!;
    if (ladder.type !== type) throw new Error(`${file.path}: is the ${type} ladder in use, but has type ${ladder.type}`);
    inUse[type] = ladder;
    hashed += `${DEVICES_SUBDIR}/${name}.yaml\n${file.text}\n`;
  }
  return { hash: shortHash(hashed), ladders: inUse };
}
