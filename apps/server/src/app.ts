import { resolve } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { mineIdentity, THEME_FONTS_PATH, THEMES_CSS_PATH } from '@dmd/shared';
import { loadInstall, themeFile, type ThemeAssets } from '@dmd/shared/node';
import { secureHeaders } from 'hono/secure-headers';
import { logger } from './logger.ts';
import { requestLog } from './requestLog.ts';
import { leaderboard } from './routes/leaderboard.ts';
import { levels } from './routes/levels.ts';
import { previewRoutes } from './routes/preview.ts';
import { store } from './routes/store.ts';

/**
 * The Content Security Policy on every response, API and client alike: everything from our own
 * origin, nothing inline, nothing from elsewhere. Why it is this strict, and what loosening it
 * takes: docs/adr/0004-strict-same-origin-csp.md.
 *
 * `upgrade-insecure-requests` (and HSTS) are added only when the server is running with TLS or
 * the request arrived over HTTPS (`X-Forwarded-Proto: https`), so plain HTTP over a LAN address
 * does not force browsers to upgrade subresources to `https://`. Without TLS of its own, every
 * response therefore sends `Vary: X-Forwarded-Proto`, so a shared cache keeps the two variants
 * apart (#202). Why the header is trusted from any client: ADR 0004.
 */
export const CONTENT_SECURITY_POLICY = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'"],
  workerSrc: ["'self'"],
  manifestSrc: ["'self'"],
  imgSrc: ["'self'", 'data:'],
  objectSrc: ["'none'"],
  baseUri: ["'self'"],
  frameAncestors: ["'none'"],
};

const HTTPS_CONTENT_SECURITY_POLICY = {
  ...CONTENT_SECURITY_POLICY,
  upgradeInsecureRequests: [] as string[],
};

/** The request header that says which scheme reached a TLS-terminating proxy. */
const FORWARDED_PROTO = 'X-Forwarded-Proto';

function isForwardedHttps(c: Context): boolean {
  const proto = c.req.header(FORWARDED_PROTO)?.split(',')[0]?.trim().toLowerCase();
  return proto === 'https';
}

/**
 * Adds `name` to the response's `Vary`, keeping the names already there; leaves a `Vary: *` or
 * one that already names it (in any case) as it is.
 */
export function addVary(headers: Headers, name: string): void {
  const current = headers.get('vary');
  if (!current?.trim()) {
    headers.set('Vary', name);
    return;
  }
  const names = current.split(',').map((n) => n.trim().toLowerCase());
  if (names.includes('*') || names.includes(name.toLowerCase())) return;
  headers.set('Vary', `${current}, ${name}`);
}

/** The body of a 404 under `/api`: always JSON, never a page. */
export const API_NOT_FOUND = { error: 'not found' } as const;

/**
 * Creates the API Hono app under `/api`. Tests call `createApp()` (or `app`) in memory;
 * production wraps it with `withClient` (withClient.ts) to serve the built client from the same origin.
 */
const UNIFONT_ROOT = resolve(import.meta.dirname, '../../client/public');

export function createApp({ tls = false, themes }: { tls?: boolean; themes?: ThemeAssets } = {}) {
  const install = loadInstall(process.env as { CONFIG_DIR?: string });
  const resolvedThemes = themes ?? install.themes;
  const httpHeaders = secureHeaders({
    contentSecurityPolicy: CONTENT_SECURITY_POLICY,
    strictTransportSecurity: false,
  });
  const httpsHeaders = secureHeaders({
    contentSecurityPolicy: HTTPS_CONTENT_SECURITY_POLICY,
  });

  const serveTheme = (path: string, c: Context, next: () => Promise<void>) => {
    const file = themeFile(resolvedThemes, path);
    if (!file) return next();
    c.header('Content-Type', file.type);
    c.header('Cache-Control', path.startsWith(THEME_FONTS_PATH) ? 'public, max-age=86400' : 'no-cache');
    return c.body(typeof file.body === 'string' ? file.body : new Uint8Array(file.body));
  };

  return new Hono()
    .use(async (c, next) => {
      // With its own TLS every request is HTTPS and X-Forwarded-Proto changes nothing.
      if (tls) return httpsHeaders(c, next);
      await (isForwardedHttps(c) ? httpsHeaders : httpHeaders)(c, next);
      addVary(c.res.headers, FORWARDED_PROTO);
    })
    .use(requestLog())
    .route('/preview', previewRoutes(install.config.themes))
    .get(THEMES_CSS_PATH, (c, next) => serveTheme(c.req.path, c, next))
    .get(`${THEME_FONTS_PATH}*`, (c, next) => serveTheme(c.req.path, c, next))
    .use('/fonts/unifont/*', async (c, next) => {
      const res = await serveStatic({ root: UNIFONT_ROOT })(c, next);
      if (res?.ok) res.headers.set('Cache-Control', 'public, max-age=86400');
      return res;
    })
    .basePath('/api')
    // Docker's HEALTHCHECK calls this; `mineId` shows an operator which Mine identity this Install serves.
    .get('/health', (c) => c.json({ ok: true, mineId: mineIdentity(), status: 'All systems mining.' }))
    .route('/levels', levels)
    .route('/leaderboard', leaderboard)
    .route('/store', store)
    .notFound((c) => c.json(API_NOT_FOUND, 404))
    .onError((err, c) => {
      logger.error(err.message, { stack: err.stack, method: c.req.method, path: c.req.path });
      return c.json({ error: 'internal error' }, 500);
    });
}

export const app = createApp();

export type AppType = typeof app;
