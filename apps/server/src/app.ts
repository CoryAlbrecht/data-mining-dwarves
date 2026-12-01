import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { logger } from './logger.ts';
import { requestLog } from './requestLog.ts';
import { leaderboard } from './routes/leaderboard.ts';
import { levels } from './routes/levels.ts';
import { store } from './routes/store.ts';

export const app = new Hono()
  .use(secureHeaders())
  .use(requestLog())
  .basePath('/api')
  .get('/health', (c) => c.json({ ok: true, status: 'All systems mining.' }))
  .route('/levels', levels)
  .route('/leaderboard', leaderboard)
  .route('/store', store)
  .onError((err, c) => {
    logger.error(err.message, { stack: err.stack, method: c.req.method, path: c.req.path });
    return c.json({ error: 'internal error' }, 500);
  });

export type AppType = typeof app;
