# Multi-page routes and /game/ PWA scope

`apps/client` is a Vite multi-page app (MPA) serving zero-JS static HTML+CSS pages at `/`, `/instructions`, and `/about`, while the React game and its PWA (manifest, service worker at `/game/sw.js`, offline cache, Update flow, and Dev mode URL flags) are scoped strictly to `/game/`. `/game` redirects (301) to `/game/` preserving query strings so `/game/sw.js` controls `/game/` natively without `Service-Worker-Allowed`; `/instructions/` and `/about/` redirect (301) to slashless `/instructions` and `/about`.

## Considered Options

- **Single-page React app with client router and `scope: '/'`**: rejected. Keeps non-game pages zero-JS and isolated from game boot, tab-lock, and service worker precache.
- **Server-rendered pages in `apps/server`**: rejected. Keeps all client pages in one Vite dev server and build.
- **Slashless `/game` canonical URL**: rejected. A service worker at `/game/sw.js` cannot control `/game` without `Service-Worker-Allowed`.

## Consequences

- `/instructions` and `/about` are outside the PWA (not cached offline; opened in a new tab from `/game/`).
