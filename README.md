# Data Mining Dwarves

An idle mining game with a few roguelike touches. Dwarves dig through bit-rocks in a chain of
**data mines** for **bytes** and **chips**. Each level has buried, era-appropriate hardware: a
4004 CPU, 8 kB of DRAM, an 8″ floppy. Feed it chips to level it up, collect the bytes it produces,
and upgrade the Comm port to send dwarves deeper. The full design is in
[docs/DESIGN.md](docs/DESIGN.md).

The game uses in-game currency only. There are no real-money purchases, so nobody can pay for
better performance.

## Layout

```
apps/client      React 19 + Vite 8 PWA. Most of the gameplay runs here.
apps/server      Hono API: levels, level art, leaderboards, store.
packages/shared  Types and game rules (chips, merging, Bugs, RNG) used by both apps.
```

## Getting started

```sh
npm install
npm run dev        # API on :8787, client on :5173 (the client proxies /api to the API)
npm test           # vitest across all workspaces
npm run typecheck
npm run build      # typecheck everything, then build the client PWA into apps/client/dist
npm run fonts:unifont  # regenerate the Unifont chunks (needs Python: fonttools + brotli)
npm run campaign -- <command>  # author and validate Campaign files in config/campaigns/
```

For the full reference of all npm scripts and utilities in `scripts/`, see [docs/SCRIPTS.md](docs/SCRIPTS.md).
When editing files in `config/`, see [docs/CONFIG.md](docs/CONFIG.md) for the follow-up steps needed to pass the pre-commit checks.

## Authoring Campaigns

Campaign YAML files live in `config/campaigns/<id>.yaml`. The `campaign` CLI uses the shared
generator and the same validation checks the server runs at startup (see [docs/CAMPAIGNS.md](docs/CAMPAIGNS.md) for full CLI flags, YAML schema, and validation rules):

```sh
npm run campaign -- new config/campaigns/my-run.yaml --theme VT-100 --mines 4 [--tunable LAYOUT.holesLow=0.4] [--tunables config/dev.local.env]
npm run campaign -- add-mine config/campaigns/my-run.yaml [--tunable ...] [--tunables ...]
npm run campaign -- render config/campaigns/my-run.yaml [mine]
npm run campaign -- validate config/campaigns/my-run.yaml
```

## Running in production

The canonical way to host it is the Docker image (`npm run docker:build`, `npm run docker:start`, `npm run docker:stop`): build, run, settings and HTTPS are in
[docker/README.md](docker/README.md). Without Docker:

```sh
npm run build && npm start
```

`npm start` runs one Hono process, with `NODE_ENV=production`, that serves the built game from
`apps/client/dist` and the API under `/api` on the same port (`PORT`, default 8787; an `API_PORT`
left set takes precedence). The server settings `config/.env` documents (`PORT`, `LOG_LEVEL`,
`TLS_CERT_FILE`, `TLS_KEY_FILE`) go there or in any env file you pass. Setting both TLS files
serves HTTPS on that same port instead of HTTP; the files are read at startup, so a renewed
certificate needs a restart. It does not build: with no `index.html` in the dist directory it stops and says to run `npm run build`. Set
`CLIENT_DIST` to serve a build from somewhere else. Every response carries a strict
same-origin Content Security Policy
([ADR 0004](docs/adr/0004-strict-same-origin-csp.md)).

- **The launch is a dotenvx file list.** `npm start` is
  `dotenvx run -f config/.env -- node apps/server/src/index.ts`: dotenvx loads the files into the
  environment (for each name the first file that sets it wins), and Node (22.18 or later) runs the
  TypeScript directly, with no build step for the server. To launch with your own files, run that
  yourself with more `-f` files in front, e.g. `npx dotenvx run -f my.env -f config/.env --env
  NODE_ENV=production -- node apps/server/src/index.ts`.
- **HTTPS is optional; compression is not its job.** The service worker needs HTTPS anywhere but
  `localhost`: set `TLS_CERT_FILE` and `TLS_KEY_FILE` for the server to serve it itself, or run it
  behind a proxy or platform that terminates HTTPS. That proxy must send
  `X-Forwarded-Proto: https`, overwriting any value the client sent, or HTTPS visitors lose
  `upgrade-insecure-requests` and HSTS; responses vary on it
  ([ADR 0004](docs/adr/0004-strict-same-origin-csp.md)). Either way, leave compressing responses
  to a proxy or CDN.
- **Tunables need a restart, not a rebuild.** A build holds no `DMD_*` overrides: the server reads
  them at startup and hands them to the game as `/dmd-env.js`, and patches the built service
  worker so that players already running the game get the new values as an Update
  ([ADR 0006](docs/adr/0006-tunables-served-at-runtime.md)).
- **`npm run preview` is not production.** It is Vite's preview server for the built client:
  it proxies `/api` to a separately running API, as `npm run dev` does, and sends none of the
  production security or cache headers. Use `npm start` to check what
  will be deployed.

In dev, add `?speed=20` to the URL to fast-forward the game clock for playtesting. Add `?reset`
to wipe this browser's save, sessionStorage, IndexedDB, caches and service worker and start over
as a first-time visitor (the page reloads without the flag; other flags like `?speed` are kept).
On `localhost` or https it also has the browser clear its HTTP cache for the page; over LAN http
the browser does not allow that, but Mine URLs carry the generator version and overrides hash, so
a Mine left in that cache is never used again.

Both flags work in `npm run dev`, and in a built game whose server runs with
`NODE_ENV=development` (Dev mode), e.g. to test a Docker image: the server then serves the game
as in production, tells it through `/dmd-env.js` that the flags are on, and answers `?reset`'s
cache-clearing request. Switching a server into or out of Dev mode reaches installed games as an
Update. Under `NODE_ENV=production`, as `npm start` and the Docker image set by default, the flags
do nothing, so never run a server that real players use in Dev mode
([ADR 0009](docs/adr/0009-dev-mode-is-a-server-setting.md)). `npm run dev` expects `NODE_ENV`
unset: with `NODE_ENV=development` in your shell, its API server would serve the built client
too, and stop if there is none.

To try other tunable numbers without editing code, add `DMD_<OBJECT>__<KEY>` overrides (e.g.
`DMD_DIG_CURVE__ROCK_GROWTH=2.4`) to `config/dev.local.env` (git-ignored, yours alone) and
restart `npm run dev`. See "Overriding a tunable" in [`docs/FORMULAS.md`](docs/FORMULAS.md).

For a private copy on free ports (API, client and headless Chrome, as agents use for browser
checks), run `npm run serve:private`; stop it with `npm run serve:private -- stop <id>` (or every copy
with a bare `stop`). To move your
own `npm run dev` instead, set `CLIENT_PORT`, `API_PORT` and `VITE_CACHE_DIR`.

The API server logs to stdout only: readable colored text in dev, JSON lines when
`NODE_ENV=production`. Set `LOG_LEVEL` to one of `error`, `warn`, `info` (the default), `http`,
`verbose`, `debug` or `silly`; any other value stops startup.

To playtest on a phone or tablet, connect it to the same network and open the `Network:` URL that
`npm run dev` prints (e.g. `http://192.168.1.20:5173/`). Only the client is exposed; it proxies
`/api` to the API server, which stays on localhost. If the page doesn't load, allow port 5173
through the computer's firewall. The service worker (install as an app, offline play) needs HTTPS,
so it won't run this way.

## State management: signals, not useState/useEffect

All game state lives in `@preact/signals-react` signals in `apps/client/src/state/`. The
`@preact/signals-react-transform` Babel plugin (in `vite.config.ts`) makes any component that reads
`signal.value` re-render when that signal changes.

- State is a `signal()`. Derived values are `computed()`. Never copy one signal into another.
- State lives in `state/world.ts`. Change it only through the functions in `state/actions.ts`
  (the game clock, Catch-up for time away and everything that happens without a command live in `state/simulation.ts`; it reads no build globals, but runs on the speed, dev-mode and Mine-fetch adapters passed to `initSimulation` at startup; only its live loop driver `startLoop` uses the DOM). Use `batch()` when several signals change together.
- Each level in the chain owns its own signals (`LevelState`), so a change on one level only
  re-renders that level.
- Components read `.value` and call actions. Don't use `useState` for game state, and don't use
  `useEffect` for game logic.
- Timers, persistence and other side effects are module-level `effect()`s or start once in
  `main.tsx`, not inside components.
- Replace arrays and objects in signals instead of mutating them (`lvl.blocks.value = next`).
