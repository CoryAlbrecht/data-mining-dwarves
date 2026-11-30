/**
 * Dev-server path that answers with `Clear-Site-Data: "cache", "storage"`. Shared by the Vite
 * plugin that serves it (vite.config.ts) and the `?reset` that fetches it (main.tsx), so it must
 * stay free of browser globals: the Vite config runs in Node.
 */
export const CLEAR_SITE_DATA_PATH = '/__dmd/clear-site-data';
