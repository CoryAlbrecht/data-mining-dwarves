import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import {
  CLEAR_SITE_DATA_HEADERS,
  CLEAR_SITE_DATA_PATH,
  currentEnv,
  devMode,
  ENV_SCRIPT_PATH,
  envScript,
  serviceWorkerFor,
  THEME_FONTS_PATH,
  THEMES_CSS_PATH,
  type Env,
} from '@dmd/shared';
import { loadInstall, themeFile, type ThemeAssets } from '@dmd/shared/node';
import { Hono, type MiddlewareHandler } from 'hono';
import { API_NOT_FOUND, type AppType } from './app.ts';

/** Where `npm run build` puts the client: apps/client/dist, found from this file, not the cwd. */
export const DEFAULT_CLIENT_DIST = resolve(import.meta.dirname, '../../client/dist');

/** The client dist directory to serve: `CLIENT_DIST` when set, else the build's own. */
export const clientDistDir = (env: { CLIENT_DIST?: string }): string =>
  env.CLIENT_DIST ? resolve(env.CLIENT_DIST) : DEFAULT_CLIENT_DIST;

/**
 * Whether the server serves the built client beside the API: with `NODE_ENV=production`, or
 * `development` (Dev mode: a built game with the dev URL flags, e.g. to test a Docker image).
 * Otherwise, as under `npm run dev`, it serves the API alone and Vite serves the client.
 */
export const servesClient = (env: Env): boolean => env.NODE_ENV === 'production' || devMode(env);

const IMMUTABLE = 'public, max-age=31536000, immutable';
const ONE_DAY = 'public, max-age=86400';
const NO_CACHE = 'no-cache';

/**
 * The Cache-Control for a client file, by its URL path. Content-hashed files under /assets keep
 * forever; fonts and icons keep for a day (their names carry no hash); everything else, the
 * page, the service worker and its runtime included, is revalidated on every load so a deploy
 * reaches players.
 */
export function clientCacheControl(path: string): string {
  if (path.startsWith('/assets/')) return IMMUTABLE;
  if (path.startsWith('/fonts/') || path.startsWith('/icons/') || path.startsWith(THEME_FONTS_PATH)) return ONE_DAY;
  return NO_CACHE;
}

const isApi = (path: string) => path === '/api' || path.startsWith('/api/');

/** Serves the client's files with their cache headers. Leaves `/api` paths to the API. */
const clientFiles = (distDir: string): MiddlewareHandler => {
  const files = serveStatic({ root: distDir });
  return async (c, next) => {
    if (isApi(c.req.path)) return next();
    const res = await files(c, next);
    if (res?.ok) res.headers.set('Cache-Control', clientCacheControl(c.req.path));
    return res;
  };
};

/**
 * Wraps the API with the built client from `distDir`, for production: one origin serves both.
 * Static MPA pages are served at `/`, `/instructions`, `/about`, and `/game/` (with `/game`
 * redirecting to `/game/`, and `/instructions/` and `/about/` redirecting to their slashless
 * paths); any other path outside `/api` is a plain-text 404 (the service worker at `/game/sw.js`
 * answers offline navigations under `/game/` itself); a missing `/api` path stays a JSON 404.
 * The API's security headers and request log cover the client's responses too.
 *
 * `/dmd-env.js` is generated, not a file: it hands the client the `DMD_*` overrides in `env`, the
 * ones the server itself started with (docs/adr/0006-tunables-served-at-runtime.md). So is
 * THEMES_CSS_PATH, the CSS of the Themes in use, and under THEME_FONTS_PATH their fonts, both from
 * `themes` (default: read from `env`'s config directories, as loadInstall reads them). `/game/sw.js`
 * is the built worker patched once, here, for those overrides (`serviceWorkerFor`), so a restart
 * with new ones reaches installed players as an Update.
 *
 * In Dev mode (`devMode`) `/dmd-env.js` says so, which turns on the client's `?reset` and
 * `?speed=N`, and `CLEAR_SITE_DATA_PATH` answers with `Clear-Site-Data` for `?reset`. Outside Dev
 * mode that path is a 404 like any other missing file.
 *
 * Throws if `distDir` holds no index.html, so a server started before `npm run build` stops
 * instead of serving 404s, or if its sw.js cannot be patched.
 */
export function withClient(
  api: AppType,
  distDir: string,
  env: Env = currentEnv(),
  themes: ThemeAssets = loadInstall(env as { CONFIG_DIR?: string }).themes,
): Hono {
  const index = join(distDir, 'index.html');
  if (!existsSync(index)) {
    throw new Error(`No built client at ${index}. Run \`npm run build\` first, or point CLIENT_DIST at a build.`);
  }
  const generated = new Hono().route('/', api);
  const serveScript = (path: string, body: string) =>
    generated.get(path, (c) => {
      c.header('Content-Type', 'text/javascript; charset=utf-8');
      c.header('Cache-Control', clientCacheControl(path));
      return c.body(body);
    });
  serveScript(ENV_SCRIPT_PATH, envScript(env));
  generated.get(`${THEME_FONTS_PATH}*`, (c, next) => serveTheme(c.req.path, c, next));
  generated.get(THEMES_CSS_PATH, (c, next) => serveTheme(c.req.path, c, next));
  function serveTheme(path: string, c: import('hono').Context, next: () => Promise<void>) {
    const file = themeFile(themes, path);
    if (!file) return next();
    c.header('Content-Type', file.type);
    c.header('Cache-Control', clientCacheControl(path));
    return c.body(typeof file.body === 'string' ? file.body : new Uint8Array(file.body));
  }
  if (devMode(env)) {
    generated.get(CLEAR_SITE_DATA_PATH, (c) => {
      for (const [name, value] of Object.entries(CLEAR_SITE_DATA_HEADERS)) c.header(name, value);
      return c.body(null, 204);
    });
  }
  const swFile = join(distDir, 'game', 'sw.js');
  if (existsSync(swFile)) {
    try {
      serveScript('/game/sw.js', serviceWorkerFor(readFileSync(swFile, 'utf8'), env));
    } catch (err) {
      throw new Error(`${swFile}: ${(err as Error).message}. Rebuild the client with \`npm run build\`.`);
    }
  }
  const serveHtmlPage = (path: string, fileName: string) => {
    const filePath = join(distDir, fileName);
    generated.get(path, (c, next) => {
      if (!existsSync(filePath)) return next();
      c.header('Content-Type', 'text/html; charset=utf-8');
      c.header('Cache-Control', NO_CACHE);
      return c.body(readFileSync(filePath, 'utf8'));
    });
  };
  generated.get('/game', (c) => c.redirect(`/game/${new URL(c.req.url).search}`, 301));
  generated.get('/instructions/', (c) => c.redirect(`/instructions${new URL(c.req.url).search}`, 301));
  generated.get('/about/', (c) => c.redirect(`/about${new URL(c.req.url).search}`, 301));
  serveHtmlPage('/instructions', 'instructions.html');
  serveHtmlPage('/about', 'about.html');
  return generated
    .use('*', clientFiles(distDir))
    .notFound((c) => (isApi(c.req.path) ? c.json(API_NOT_FOUND, 404) : c.text('not found', 404)));
}
