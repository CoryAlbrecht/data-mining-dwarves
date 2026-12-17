/**
 * Tunables reach the client at runtime (docs/adr/0006-tunables-served-at-runtime.md): the server,
 * or `npm run dev`, serves `/dmd-env.js`, generated from its own overrides, and index.html loads it
 * as a classic blocking script before the game's module bundle, so `currentEnv()` (tunables.ts)
 * finds the values in `globalThis.__DMD_ENV__` from the game's first line of code. The same script
 * sets `globalThis.__DMD_DEV__`, whether the server runs in Dev mode (devMode.ts,
 * docs/adr/0009-dev-mode-is-a-server-setting.md), and `globalThis.__DMD_CONFIG__`, the config
 * files in use, for `currentConfig()` (gameConfig.ts,
 * docs/adr/0007-themes-ladders-and-campaigns-are-install-config.md).
 */
import { devMode } from './devMode.ts';
import { currentConfig, type GameConfig } from './gameConfig.ts';
import { identityHash, levelsCacheName } from './layout.ts';
import { type Env, overridesIn } from './tunables.ts';

/** Where the client loads its overrides from. */
export const ENV_SCRIPT_PATH = '/dmd-env.js';

/**
 * Where the page loads the CSS of the Themes in use from, one after another (config/themes/,
 * docs/adr/0007-themes-ladders-and-campaigns-are-install-config.md). Generated like `/dmd-env.js`,
 * and precached under the same revision, which follows the config hash.
 */
export const THEMES_CSS_PATH = '/themes/all.css';

/**
 * Where the page loads the Themes' font files from: `<path><file>`. A Theme's CSS names a font as
 * `url(fonts/<file>)`, which resolves here from THEMES_CSS_PATH.
 */
export const THEME_FONTS_PATH = '/themes/fonts/';

/**
 * The body of `/dmd-env.js` for `env` and `config`: the env's `DMD_*` overrides and whether it is
 * Dev mode, nothing else of the env, and the config files in use.
 */
export function envScript(env: Env, config: GameConfig = currentConfig()): string {
  return (
    `globalThis.__DMD_ENV__ = ${JSON.stringify(Object.fromEntries(overridesIn(env)))};\n` +
    `globalThis.__DMD_DEV__ = ${devMode(env)};\n` +
    `globalThis.__DMD_CONFIG__ = ${JSON.stringify(config)};\n`
  );
}

/**
 * The precache revision of `/dmd-env.js` under a Mine identity hash of `hash` (identityHash), in
 * Dev mode or not: either change makes a new script, so it must make a new worker too.
 */
export function envScriptRevision(hash: string, dev = false): string {
  return `dmd-env-${hash || 'default'}${dev ? '-dev' : ''}`;
}

/**
 * What the build writes into sw.js, whatever env it ran in: the no-override Mines cache name and
 * `/dmd-env.js` revision (apps/client/vite.config.ts). The server patches both per its overrides.
 */
export const SW_BUILD_VALUES = { levelsCache: levelsCacheName(''), envScriptRevision: envScriptRevision('') } as const;

/**
 * URLs (matched against `url.pathname + url.search`, per Workbox's NavigationRoute) that must
 * bypass the service worker's precached `index.html` navigation fallback and go to the server
 * instead: the API and the server-rendered Theme preview page.
 */
export const SW_NAVIGATE_FALLBACK_DENYLIST: readonly RegExp[] = [/^\/api\//, /^\/preview(?:\/|\?|$)/];

/**
 * The built service worker `sw` patched for `env`'s overrides and `config`: its Mines cache name
 * and the precache revision of `/dmd-env.js` follow the Mine identity hash (identityHash), and the
 * revision follows `devMode` too. New overrides or config files, or a switch into or out of Dev
 * mode, therefore make a new worker, which reaches players as an Update
 * (docs/adr/0005-the-game-picks-when-an-update-takes-over.md), offline play included, and no
 * installed game keeps a stale dev flag. Dev mode leaves the Mines cache name alone: it changes no
 * Mine. Throws if `sw` lacks either build value, e.g. a build from older code.
 */
export function serviceWorkerFor(sw: string, env: Env, config: GameConfig = currentConfig()): string {
  const hash = identityHash(env, config);
  let out = sw;
  for (const [built, runtime] of [
    [SW_BUILD_VALUES.levelsCache, levelsCacheName(hash)],
    [SW_BUILD_VALUES.envScriptRevision, envScriptRevision(hash, devMode(env))],
  ]) {
    const quoted = JSON.stringify(built);
    if (!out.includes(quoted)) throw new Error(`the built service worker holds no ${quoted}`);
    out = out.replaceAll(quoted, JSON.stringify(runtime));
  }
  return out;
}
