import { serve } from '@hono/node-server';
import { assertKnownOverrides } from '@dmd/shared';
import { app } from './app.ts';
import { listenPort } from './listenPort.ts';
import { logger } from './logger.ts';
import { clientDistDir, withClient } from './withClient.ts';

// A DMD_* variable that names no tunable is a typo: stop rather than play the defaults silently.
assertKnownOverrides();

const port = listenPort(process.env);

// Production serves the built client from this origin too; in dev, Vite serves it and proxies /api.
const { server, what, path } =
  process.env.NODE_ENV === 'production'
    ? { server: withClient(app, clientDistDir(process.env)), what: 'game and API', path: '/' }
    : { server: app, what: 'API', path: '/api' };

serve({ fetch: server.fetch, port }, (info) => {
  logger.info(`⛏  Data Mining Dwarves ${what} listening on http://localhost:${info.port}${path}`);
});
