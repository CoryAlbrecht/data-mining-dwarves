import { resolve } from 'node:path';
import babel from '@rolldown/plugin-babel';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import {
  assertKnownOverrides,
  CLEAR_SITE_DATA_HEADERS,
  CLEAR_SITE_DATA_PATH,
  ENV_SCRIPT_PATH,
  envScript,
  installConfig,
  SW_BUILD_VALUES,
  SW_NAVIGATE_FALLBACK_DENYLIST,
  THEMES_CSS_PATH,
} from '@dmd/shared';
import { loadInstall, themeFile } from '@dmd/shared/node';

// Ports and cache dir can be moved, e.g. to run a second copy beside a developer's own `npm run dev`:
// CLIENT_PORT (default 5173), API_PORT (where /api is proxied, default 8787), VITE_CACHE_DIR.
const env = process.env;

// Tunable overrides (DMD_*, from the env files `npm run dev` loads; see packages/shared/src/tunables.ts).
// Loading @dmd/shared already threw on a malformed value; an unknown name stops startup here.
assertKnownOverrides(env);
// The config files (LANs, Themes, Device ladders), as the server reads them: an invalid file stops
// startup here.
const install = loadInstall(env);
installConfig(install.config);

/**
 * The client reads its overrides and config files from `/dmd-env.js`, as in production, where the
 * server generates it (docs/adr/0006-tunables-served-at-runtime.md). Here Vite does, once at
 * startup from its own env and config files: change one, restart `npm run dev`. Nothing of either
 * goes into a build.
 */
const envScriptPlugin: Plugin = {
  name: 'dmd-env-script',
  configureServer(server) {
    server.middlewares.use(ENV_SCRIPT_PATH, serveEnvScript);
    server.middlewares.use(serveThemeFile);
  },
  configurePreviewServer(server) {
    server.middlewares.use(ENV_SCRIPT_PATH, serveEnvScript);
    server.middlewares.use(serveThemeFile);
  },
};
const script = envScript(env);
function serveEnvScript(_req: unknown, res: import('node:http').ServerResponse) {
  res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.end(script);
}

/** The Themes' CSS and fonts (THEMES_CSS_PATH), from the config files read at startup, as the server serves them. */
function serveThemeFile(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: () => void) {
  const file = themeFile(install.themes, new URL(req.url ?? '/', 'http://x').pathname);
  if (!file) return next();
  res.setHeader('Content-Type', file.type);
  res.setHeader('Cache-Control', 'no-cache');
  res.end(file.body);
}

/**
 * Dev `?reset` fetches this path to have the browser drop the origin's HTTP cache, which page
 * script cannot clear. The dev server serves it; of the rest, only a server in Dev mode does
 * (apps/server/src/withClient.ts), so no production deployment can wipe a player.
 */
const clearSiteData: Plugin = {
  name: 'dmd-clear-site-data',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use(CLEAR_SITE_DATA_PATH, (_req, res) => {
      for (const [name, value] of Object.entries(CLEAR_SITE_DATA_HEADERS)) res.setHeader(name, value);
      res.statusCode = 204;
      res.end();
    });
  },
};

/**
 * Mirrors production MPA route canonicalization and clean URLs in Vite dev and preview servers.
 */
const mpaRoutesPlugin: Plugin = {
  name: 'dmd-mpa-routes',
  configureServer(server) {
    server.middlewares.use(mpaRouteMiddleware);
  },
  configurePreviewServer(server) {
    server.middlewares.use(mpaRouteMiddleware);
  },
};
function mpaRouteMiddleware(
  req: import('node:http').IncomingMessage,
  res: import('node:http').ServerResponse,
  next: () => void,
) {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/game') {
    res.statusCode = 301;
    res.setHeader('Location', `/game/${url.search}`);
    res.end();
    return;
  }
  if (url.pathname === '/instructions/' || url.pathname === '/about/') {
    res.statusCode = 301;
    res.setHeader('Location', `${url.pathname.slice(0, -1)}${url.search}`);
    res.end();
    return;
  }
  if (url.pathname === '/instructions' || url.pathname === '/about') {
    req.url = `${url.pathname}.html${url.search}`;
  }
  next();
}

/**
 * Strips the PWA manifest link from non-game HTML pages so only `/game/` is installable.
 */
const gameOnlyManifestPlugin: Plugin = {
  name: 'dmd-game-only-manifest',
  enforce: 'post',
  transformIndexHtml: {
    order: 'post',
    handler(html, ctx) {
      if (ctx.filename.replace(/\\/g, '/').endsWith('/game/index.html')) return html;
      return html.replace(/<link\s+rel=["']manifest["'][^>]*>\s*/gi, '');
    },
  },
};

export default defineConfig({
  ...(env.VITE_CACHE_DIR ? { cacheDir: env.VITE_CACHE_DIR } : {}),
  // Fonts stay files under /assets, never data: URLs inlined in the CSS: the production CSP's
  // font-src is 'self' only (docs/adr/0004-strict-same-origin-csp.md).
  build: {
    assetsInlineLimit: (file) => (/\.woff2?$/.test(file) ? false : undefined),
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        game: resolve(import.meta.dirname, 'game/index.html'),
        instructions: resolve(import.meta.dirname, 'instructions.html'),
        about: resolve(import.meta.dirname, 'about.html'),
      },
    },
  },
  // The signals Babel transform injects `@preact/signals-react/runtime` imports that the dep scanner
  // can't see. Pre-bundle them up front, or Vite re-optimizes mid-load and the page can end up with
  // two copies of signals-core (components then never re-render, e.g. stuck on "No signal.").
  optimizeDeps: {
    include: ['@preact/signals-react', '@preact/signals-react/runtime', '@preact/signals-core'],
  },
  plugins: [
    mpaRoutesPlugin,
    clearSiteData,
    envScriptPlugin,
    react(),
    // Auto-tracks `signal.value` reads inside components, so they re-render on change
    // without useSignals() boilerplate or useState/useEffect plumbing.
    babel({
      plugins: [['module:@preact/signals-react-transform']],
      // Only our own TSX/TS needs the transform.
      include: /\/src\/.*\.[jt]sx?$/,
    }),
    VitePWA({
      // A new deploy's worker installs and waits; the game picks when it takes over and reloads
      // the page with it (src/state/update.ts, docs/adr/0005-the-game-picks-when-an-update-takes-over.md).
      // The worker is registered from main.tsx, so no registerSW.js is injected.
      registerType: 'prompt',
      injectRegister: false,
      scope: '/game/',
      filename: 'game/sw.js',
      manifestFilename: 'game/manifest.webmanifest',
      includeAssets: ['icons/icon.svg'],
      manifest: {
        name: 'Data Mining Dwarves',
        short_name: 'DataDwarves',
        description: 'Dig through the data mines. Unearth better chips. Squash bugs.',
        theme_color: '#1b1a24',
        background_color: '#1b1a24',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/game/',
        scope: '/game/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // A first install takes the page that installed it, so an Update applied in that page
        // reloads it the moment the new worker takes over. A later worker activates only when the
        // game asks (SKIP_WAITING), so this never puts an old page under a new worker unasked.
        clientsClaim: true,
        navigateFallback: '/game/index.html',
        navigateFallbackDenylist: [...SW_NAVIGATE_FALLBACK_DENYLIST],
        globIgnores: ['index.html', 'instructions.html', 'about.html', 'assets/vt100-*.css'],
        manifestTransforms: [
          (entries) => ({
            manifest: entries.map((e) => ({
              ...e,
              url: e.url.startsWith('/') ? e.url : `/${e.url}`,
            })),
          }),
        ],
        // Precached so an installed game starts offline. Its revision, like the Mines cache name
        // below, is the no-override value here; the server patches both per its own overrides
        // (serviceWorkerFor, packages/shared/src/envScript.ts), so new overrides are an Update.
        // The Themes' CSS is generated from the same config files, so it shares the revision.
        additionalManifestEntries: [
          { url: ENV_SCRIPT_PATH, revision: SW_BUILD_VALUES.envScriptRevision },
          { url: THEMES_CSS_PATH, revision: SW_BUILD_VALUES.envScriptRevision },
        ],
        runtimeCaching: [
          {
            // Mines are deterministic per depth and identity (generator version + overrides hash,
            // carried in the URL): cache forever so play works offline. The cache name changes with
            // the identity too (the server patches it in), and levelCache.ts drops the old ones.
            urlPattern: ({ url }) => url.pathname.startsWith('/api/levels/'),
            handler: 'CacheFirst',
            options: { cacheName: SW_BUILD_VALUES.levelsCache, expiration: { maxEntries: 200 } },
          },
          {
            // Fonts (incl. the Unifont chunks and the Themes' fonts) download on demand; keep whatever was used.
            urlPattern: ({ url }) => /\.woff2?$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'dmd-fonts', expiration: { maxEntries: 120 } },
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
            handler: 'NetworkFirst',
            options: { cacheName: 'dmd-api', networkTimeoutSeconds: 4 },
          },
        ],
      },
    }),
    gameOnlyManifestPlugin,
  ],
  server: {
    port: Number(env.CLIENT_PORT ?? 5173),
    strictPort: !!env.CLIENT_PORT, // a requested port that's taken is an error, not a silent move
    proxy: { '/api': `http://localhost:${env.API_PORT ?? 8787}` },
  },
});
