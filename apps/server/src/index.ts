import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { serve } from '@hono/node-server';
import { assertKnownOverrides, installConfig } from '@dmd/shared';
import { loadInstall } from '@dmd/shared/node';
import { createApp } from './app.ts';
import { listenPort } from './listenPort.ts';
import { logger } from './logger.ts';
import { tlsFiles } from './tlsFiles.ts';
import { clientDistDir, servesClient, withClient } from './withClient.ts';

// A DMD_* variable that names no tunable is a typo: stop rather than play the defaults silently.
assertKnownOverrides();
// The config files (LANs, Themes, Device ladders), read once: the stock ones and CONFIG_DIR's. An
// invalid file stops startup, naming it (docs/adr/0007-themes-ladders-and-campaigns-are-install-config.md).
const install = loadInstall(process.env);
installConfig(install.config);

const port = listenPort(process.env);
const tls = tlsFiles(process.env);
const api = createApp({ tls: Boolean(tls) });

// Production (and Dev mode, NODE_ENV=development) serves the built client from this origin too;
// under `npm run dev`, Vite serves it and proxies /api.
const { server, what, path } =
  servesClient(process.env)
    ? { server: withClient(api, clientDistDir(process.env), process.env, install.themes), what: 'game and API', path: '/' }
    : { server: api, what: 'API', path: '/api' };

// HTTPS when both TLS files are set, on the same one port. They are read once: a renewed
// certificate needs a restart.
const https = tls && {
  createServer,
  serverOptions: { cert: readFileSync(tls.cert), key: readFileSync(tls.key) },
};
const scheme = tls ? 'https' : 'http';

const listener = serve({ fetch: server.fetch, port, ...https }, (info) => {
  const host = info.family === 'IPv6' ? `[${info.address}]` : info.address;
  logger.info(`⛏  Data Mining Dwarves ${what} listening on ${scheme}://${host}:${info.port}${path}`);
});

// A stop (docker stop, Ctrl-C, the dotenvx launch forwarding either) closes the port and exits 0,
// so a supervisor sees a clean shutdown rather than a death by signal.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    logger.info(`${signal}: shutting down`);
    listener.close(() => process.exit(0));
  });
}
