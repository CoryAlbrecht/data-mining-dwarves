/**
 * Dev mode (docs/adr/0009-dev-mode-is-a-server-setting.md): `npm run dev`, or a server started with
 * `NODE_ENV=development`. It turns on the dev URL flags, `?reset` and `?speed=N`, and the
 * Clear-Site-Data path `?reset` fetches. A built client learns it from `/dmd-env.js` (envScript.ts).
 * It must never be on where real players play: `?reset` wipes the visitor's game.
 */
import type { Env } from './tunables.ts';

/** Whether a server started with `env` runs in Dev mode: `NODE_ENV=development`, exactly. */
export function devMode(env: Env): boolean {
  return env.NODE_ENV === 'development';
}

/** Whether `/dmd-env.js` said its server runs in Dev mode. False before it ran, and outside a page. */
export function servedInDevMode(): boolean {
  return (globalThis as { __DMD_DEV__?: unknown }).__DMD_DEV__ === true;
}

/**
 * The path that answers with `CLEAR_SITE_DATA_HEADERS`, for `?reset` to drop the origin's HTTP
 * cache, which page script cannot clear. Only in Dev mode: `npm run dev` serves it
 * (apps/client/vite.config.ts), and so does a server in Dev mode (apps/server/src/withClient.ts).
 */
export const CLEAR_SITE_DATA_PATH = '/__dmd/clear-site-data';

/** The headers of the 204 at `CLEAR_SITE_DATA_PATH`, the same from either server. */
export const CLEAR_SITE_DATA_HEADERS: Readonly<Record<string, string>> = {
  'Clear-Site-Data': '"cache", "storage"',
  'Cache-Control': 'no-store',
};
