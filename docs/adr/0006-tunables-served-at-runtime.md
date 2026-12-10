# Tunables reach the client at runtime, from `/dmd-env.js`, and a change is an Update

Supersedes the "written into the client by Vite" part of
[ADR 0002](0002-tunables-from-env-overrides.md); its "defaults in code, overrides from env" stays.

Under ADR 0002, Vite wrote the `DMD_*` overrides into the client bundle at build time. An Install
that changed `config/.env` and only restarted the server ran a client and a server with different
Mine identities, and every Mine request was refused. A Docker image (#164) makes that the normal
case: one image, many Installs, each with its own Tunables. So the client now gets them from its
server at runtime, and a build holds none. (Amended for #198 by
[ADR 0009](0009-dev-mode-is-a-server-setting.md): `/dmd-env.js` also sets
`globalThis.__DMD_DEV__`, whether the server runs in Dev mode, and its precache revision follows
that too, so switching Dev mode on or off is an Update. The Mine identity does not.)

- **`/dmd-env.js`.** The server generates it once at startup from its own `process.env`
  (`globalThis.__DMD_ENV__ = {…}`, only the `DMD_*` entries; `envScript` in
  `packages/shared/src/envScript.ts`). `index.html` loads it as a classic, blocking, same-origin
  script before the module bundle, so `currentEnv()` finds the values from the game's first line
  of code and module-level constants such as `MINE_ID` stay as they are. The strict CSP
  ([ADR 0004](0004-strict-same-origin-csp.md)) allows it: it is a file from our own origin, not an
  inline script. `npm run dev` (and `npm run preview`) serve it from a Vite middleware with the
  same generator; the `define: { __DMD_ENV__ }` is gone, so dev and production take one path.
- **A change is an Update** ([ADR 0005](0005-the-game-picks-when-an-update-takes-over.md)). The
  build writes the no-override values into `sw.js`: the Mines cache name and the precache
  revision of `/dmd-env.js`. At startup the server patches both from its overrides hash
  (`serviceWorkerFor`) and serves the patched copy. New Tunables therefore change `sw.js`, the
  browser installs a new worker that precaches the new `/dmd-env.js`, and the existing Update flow
  takes over: at a resume, at a tap, or at once when a Mine request is refused (409) because the
  identity changed. An installed game starts offline from the precached `/dmd-env.js`. A built
  `sw.js` that lacks either value stops startup, naming the file.
- **Read once.** The server still reads Tunables only at startup: a change needs a restart, and
  nothing watches the env files.

## Considered Options

- **Serve `/dmd-env.js` without patching `sw.js`**: rejected. An installed PWA would keep its
  precached `index.html` and its old Mines cache, and nothing would tell it to update: it would
  stay on the old Tunables, refused on every new Mine.
- **An async `/api/config`**: rejected for the reasons in ADR 0002. A synchronous script before
  the bundle has none of them.
- **Rewrite the values into the built files at startup** (index.html or the bundle): rejected.
  Content-hashed files would no longer match their names, and the build would carry a placeholder
  that only the server can fill.
