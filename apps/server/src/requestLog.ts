import type { MiddlewareHandler } from 'hono';
import { logger } from './logger.ts';

/** Logs one `info` entry per request, once the handler has run: method, path, status, duration. */
export const requestLog = (): MiddlewareHandler => async (c, next) => {
  const start = performance.now();
  await next();
  const durationMs = Math.round((performance.now() - start) * 10) / 10;
  logger.info('request', { method: c.req.method, path: c.req.path, status: c.res.status, durationMs });
};
