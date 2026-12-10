# Dev mode is a server setting, told to the game by `/dmd-env.js`

Amends [ADR 0006](0006-tunables-served-at-runtime.md): `/dmd-env.js` carries one value beyond the
`DMD_*` overrides, and its precache revision follows that value too.

The dev URL flags, `?reset` and `?speed=N`, were on only under `npm run dev`, gated on Vite's
compile-time `import.meta.env.DEV`. Every build, the Docker image included, had them off for good,
so a developer testing the image (#198) could neither wipe a test game nor fast-forward it. Dev
mode is now also a runtime setting of the server: `NODE_ENV=development`, exactly.

- **The server serves the game in Dev mode.** Under `NODE_ENV=production` or `development` it
  serves the built client beside the API (`servesClient`); otherwise, as under `npm run dev`, it
  serves the API alone and Vite serves the client.
- **`/dmd-env.js` tells the game.** It sets `globalThis.__DMD_DEV__`, `true` or `false`
  (`envScript`); no other non-`DMD_*` value reaches the client. The game turns the flags on when
  `import.meta.env.DEV || servedInDevMode()`.
- **Switching is an Update.** The precache revision of `/dmd-env.js` gains `-dev` in Dev mode
  (`envScriptRevision`), so a server restarted into or out of Dev mode serves a new `sw.js`. An
  installed game never keeps a precached `__DMD_DEV__ = true` after its server leaves Dev mode.
  Dev mode changes no Mine, so the Mines cache name and the Mine identity stay as they were.
- **`?reset` can clear the HTTP cache.** A server in Dev mode answers `/__dmd/clear-site-data`
  with `Clear-Site-Data: "cache", "storage"`, as `npm run dev` does. Outside Dev mode the path is
  a 404.
- **Not for players.** `?reset` wipes a visitor's game, so Dev mode is for test Installs only.
  `npm start` and the Docker image default to `NODE_ENV=production`.

## Considered Options

- **A `DMD_DEV` variable**: rejected. `DMD_*` names are Tunables: an unknown one stops startup, and
  each one changes the overrides hash and so the Mine identity, which Dev mode must not.
- **A separate dev build of the image**: rejected. The point is to test the image players get.
- **Leave the `/dmd-env.js` revision alone**: rejected. An installed game would keep the
  precached script, and with it the dev flags, after its server went back to production.
