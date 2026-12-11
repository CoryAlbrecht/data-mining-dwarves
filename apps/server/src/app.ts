import { Hono, type Context } from 'hono';
import { mineIdentity } from '@dmd/shared';
import { secureHeaders } from 'hono/secure-headers';
import { logger } from './logger.ts';
import { requestLog } from './requestLog.ts';
import { leaderboard } from './routes/leaderboard.ts';
import { levels } from './routes/levels.ts';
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
export function createApp({ tls = false }: { tls?: boolean } = {}) {
  const httpHeaders = secureHeaders({
    contentSecurityPolicy: CONTENT_SECURITY_POLICY,
    strictTransportSecurity: false,
  });
  const httpsHeaders = secureHeaders({
    contentSecurityPolicy: HTTPS_CONTENT_SECURITY_POLICY,
  });

  return new Hono()
    .use(async (c, next) => {
      // With its own TLS every request is HTTPS and X-Forwarded-Proto changes nothing.
      if (tls) return httpsHeaders(c, next);
      await (isForwardedHttps(c) ? httpsHeaders : httpHeaders)(c, next);
      addVary(c.res.headers, FORWARDED_PROTO);
    })
    .use(requestLog())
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
