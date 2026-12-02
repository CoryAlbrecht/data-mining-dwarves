import babel from '@rolldown/plugin-babel';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { assertKnownOverrides, LEVELS_CACHE, overridesIn } from '@dmd/shared';
import { CLEAR_SITE_DATA_PATH } from './src/state/clearSiteData.ts';

// Ports and cache dir can be moved, e.g. to run a second copy beside a developer's own `npm run dev`:
// CLIENT_PORT (default 5173), API_PORT (where /api is proxied, default 8787), VITE_CACHE_DIR.
const env = process.env;

// Tunable overrides (DMD_*, from the env files `npm run dev` loads; see packages/shared/src/tunables.ts).
// Loading @dmd/shared already threw on a malformed value; an unknown name stops startup here.
assertKnownOverrides(env);

/**
 * Dev `?reset` fetches this path to have the browser drop the origin's HTTP cache, which page
 * script cannot clear. The dev server alone serves it: no production build can wipe a player.
 */
const clearSiteData: Plugin = {
  name: 'dmd-clear-site-data',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use(CLEAR_SITE_DATA_PATH, (_req, res) => {
      res.setHeader('Clear-Site-Data', '"cache", "storage"');
      res.setHeader('Cache-Control', 'no-store');
      res.statusCode = 204;
      res.end();
    });
  },
};

export default defineConfig({
  // The client reads its overrides from this copy, written in once at startup: change a value,
  // restart `npm run dev`.
  define: { __DMD_ENV__: JSON.stringify(Object.fromEntries(overridesIn(env))) },
  ...(env.VITE_CACHE_DIR ? { cacheDir: env.VITE_CACHE_DIR } : {}),
  // Fonts stay files under /assets, never data: URLs inlined in the CSS: the production CSP's
  // font-src is 'self' only (docs/adr/0004-strict-same-origin-csp.md).
  build: { assetsInlineLimit: (file) => (/\.woff2?$/.test(file) ? false : undefined) },
  // The signals Babel transform injects `@preact/signals-react/runtime` imports that the dep scanner
  // can't see. Pre-bundle them up front, or Vite re-optimizes mid-load and the page can end up with
  // two copies of signals-core (components then never re-render, e.g. stuck on "No signal.").
  optimizeDeps: {
    include: ['@preact/signals-react', '@preact/signals-react/runtime', '@preact/signals-core'],
  },
  plugins: [
    clearSiteData,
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
      includeAssets: ['icons/icon.svg'],
      manifest: {
        name: 'Data Mining Dwarves',
        short_name: 'DataDwarves',
        description: 'Dig through the data mines. Unearth better chips. Squash bugs.',
        theme_color: '#1b1a24',
        background_color: '#1b1a24',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // A first install takes the page that installed it, so an Update applied in that page
        // reloads it the moment the new worker takes over. A later worker activates only when the
        // game asks (SKIP_WAITING), so this never puts an old page under a new worker unasked.
        clientsClaim: true,
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            // Mines are deterministic per depth and identity (generator version + overrides hash,
            // carried in the URL): cache forever so play works offline. The cache name changes with
            // the identity too, and levelCache.ts drops the old ones.
            urlPattern: ({ url }) => url.pathname.startsWith('/api/levels/'),
            handler: 'CacheFirst',
            options: { cacheName: LEVELS_CACHE, expiration: { maxEntries: 200 } },
          },
          {
            // Fonts (incl. the Unifont chunks) download on demand; keep whatever was used.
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
  ],
  server: {
    port: Number(env.CLIENT_PORT ?? 5173),
    strictPort: !!env.CLIENT_PORT, // a requested port that's taken is an error, not a silent move
    proxy: { '/api': `http://localhost:${env.API_PORT ?? 8787}` },
  },
});
