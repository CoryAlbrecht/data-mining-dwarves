import { Hono } from 'hono';
import { MINE_ID } from '@dmd/shared';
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
  upgradeInsecureRequests: [],
};

/** The body of a 404 under `/api`: always JSON, never a page. */
export const API_NOT_FOUND = { error: 'not found' } as const;

/**
 * The API alone, under `/api`. Tests call it in memory; production wraps it with `withClient`
 * (withClient.ts) to serve the built client from the same origin.
 */
export const app = new Hono()
  .use(secureHeaders({ contentSecurityPolicy: CONTENT_SECURITY_POLICY }))
  .use(requestLog())
  .basePath('/api')
  // Docker's HEALTHCHECK calls this; `mineId` shows an operator which Mine identity this Install serves.
  .get('/health', (c) => c.json({ ok: true, mineId: MINE_ID, status: 'All systems mining.' }))
  .route('/levels', levels)
  .route('/leaderboard', leaderboard)
  .route('/store', store)
  .notFound((c) => c.json(API_NOT_FOUND, 404))
  .onError((err, c) => {
    logger.error(err.message, { stack: err.stack, method: c.req.method, path: c.req.path });
    return c.json({ error: 'internal error' }, 500);
  });

export type AppType = typeof app;
