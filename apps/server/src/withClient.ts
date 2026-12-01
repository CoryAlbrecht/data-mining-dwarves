import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type MiddlewareHandler } from 'hono';
import { API_NOT_FOUND, type AppType } from './app.ts';

/** Where `npm run build` puts the client: apps/client/dist, found from this file, not the cwd. */
export const DEFAULT_CLIENT_DIST = resolve(import.meta.dirname, '../../client/dist');

/** The client dist directory to serve: `CLIENT_DIST` when set, else the build's own. */
export const clientDistDir = (env: { CLIENT_DIST?: string }): string =>
  env.CLIENT_DIST ? resolve(env.CLIENT_DIST) : DEFAULT_CLIENT_DIST;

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
  if (path.startsWith('/fonts/') || path.startsWith('/icons/')) return ONE_DAY;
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
 * A file that exists is served as is (`/` is index.html); any other path outside `/api` is a
 * plain-text 404 (the game has no client routes, and the service worker answers offline
 * navigations itself); a missing `/api` path stays a JSON 404. The API's security headers and
 * request log cover the client's responses too.
 *
 * Throws if `distDir` holds no index.html, so a server started before `npm run build` stops
 * instead of serving 404s.
 */
export function withClient(api: AppType, distDir: string): Hono {
  const index = join(distDir, 'index.html');
  if (!existsSync(index)) {
    throw new Error(`No built client at ${index}. Run \`npm run build\` first, or point CLIENT_DIST at a build.`);
  }
  return new Hono()
    .route('/', api)
    .use('*', clientFiles(distDir))
    .notFound((c) => (isApi(c.req.path) ? c.json(API_NOT_FOUND, 404) : c.text('not found', 404)));
}
