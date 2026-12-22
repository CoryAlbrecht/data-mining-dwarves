# Scripts & Utilities Reference

Master reference for every root `package.json` script and every non-test utility or support module in `scripts/`. Pass CLI flags to any npm script after `--`, e.g. `npm run <script> -- <args>`.

`scripts/scripts-docs.test.ts` (run under `npm test` and `.githooks/pre-commit`) enforces 1:1 coverage between this document, root `package.json` scripts, non-test files in `scripts/`, and linked dedicated docs.

---

## Root npm scripts

Workspace scripts are delegated inline to `@dmd/client`, `@dmd/server`, and `@dmd/shared` rather than documented separately.

### `dev`

Runs `dotenvx` (`config/dev.local.env`, `config/.env.development`, `config/.env`, ignoring missing files) and `concurrently` to start `@dmd/server` (`tsx watch src/index.ts`, API on `:8787`) and `@dmd/client` (`vite --host`, client on `:5173`, proxying `/api`).

- **Env vars:** `CLIENT_PORT`, `API_PORT`, `VITE_CACHE_DIR`, `LOG_LEVEL`, `CONFIG_DIR`, `DMD_*`; expects `NODE_ENV` unset.
- **Side effects:** Starts watch servers and exposes the client on the LAN.

### `start`

Delegates to `@dmd/server` (`dotenvx run -f ../../config/.env --env NODE_ENV=production -- node src/index.ts`), serving the built client from `apps/client/dist` and `/api` on one port.

- **Env vars:** `PORT` (default `8787`), `API_PORT` (takes precedence if set), `LOG_LEVEL`, `CLIENT_DIST`, `CONFIG_DIR`, `TLS_CERT_FILE`, `TLS_KEY_FILE`, `DMD_*`.
- **Side effects:** Starts the production server; fails fast if `apps/client/dist/index.html` is missing.

### `preview`

Delegates to `@dmd/client` (`vite preview`, default port `4173`). Proxies `/api` to a separately running API and omits production security and cache headers (not for production use).

### `serve:private`

Runs `tsx scripts/serve-private.ts` to manage an isolated private copy of the API (`8800–8899`), client (`5200–5299`), and headless Chrome (`9300–9399`).

- **CLI:**
  - `npm run serve:private` — start a private copy; prints its URLs, ports, and copy id.
  - `npm run serve:private -- stop <id>` — stop one copy.
  - `npm run serve:private -- stop --session <id>` — stop copies started by an agent session.
  - `npm run serve:private -- stop` — stop every copy and sweep orphan logs.
  - `npm run serve:private -- stop --from-hook` — `SessionEnd` hook mode; reads JSON `{ session_id }` from stdin.
- **Env vars:** `AGENT_SESSION_ID`, `CLAUDE_CODE_SESSION_ID`.
- **Side effects:** Writes lock, run files, logs, Chrome profiles, and Vite caches under git-ignored `.serve-private/`.

### `build`

Runs `npm run typecheck` and then delegates to `@dmd/client` (`tsc -p tsconfig.json && vite build`).

- **Side effects:** Writes the production PWA bundle to `apps/client/dist/`.

### `typecheck`

Runs `npm run typecheck --workspaces --if-present` (`@dmd/client`: `tsc -p tsconfig.json`; `@dmd/server`: `tsc -p tsconfig.json`; `@dmd/shared`: `tsc -p tsconfig.json && tsc -p tsconfig.test.json`) plus `tsc -p scripts`. Read-only (`noEmit`).

### `test`

Runs `vitest run` using `vitest.config.ts` (includes `packages/*/src/**/*.test.ts`, `apps/*/src/**/*.test.{ts,tsx}`, and `scripts/**/*.test.ts`, excluding `**/*.feel.test.ts`; setup file `scripts/vitest-setup.ts`). Accepts standard Vitest CLI flags after `--` (e.g. file paths or `-t <pattern>`).

### `test:feel`

Runs `vitest run --config vitest.feel.config.ts` to check DESIGN.md feel-target bands (`packages/*/src/**/*.feel.test.ts`) on demand without blocking `npm test` or `.githooks/pre-commit`.

### `prepare`

Runs `git config core.hooksPath .githooks || true` automatically on `npm install`.

- **Side effects:** Configures git hooks so `.githooks/pre-commit` (typecheck, test, client build) and `.githooks/post-merge` run.

### `formulas`

Runs `tsx` on `scripts/formulas.ts` to rewrite marked computed tables, inline values, and the Table of Contents in `docs/FORMULAS.md` in place using stock defaults (intentionally ignores `DMD_*` and `CONFIG_DIR`). Verified by `scripts/formulas.test.ts`.

- **CLI flags:** `--stdout` (print Markdown to stdout without modifying `docs/FORMULAS.md`), `--doc <path>` (alternate target file).
- **Side effects:** Updates `docs/FORMULAS.md` in place unless `--stdout` is passed.

### `tunables:env`

Runs `tsx` on `scripts/tunables-env.ts` to rewrite the generated commented-out `DMD_*` block between `BEGIN`/`END` markers in `config/.env` with code defaults, preserving server settings above it. Verified by `scripts/env-files.test.ts`.

- **Side effects:** Modifies `config/.env` in place.

### `fonts:unifont`

Runs `python3 -I` on `scripts/build-unifont.py` (requires Python `fonttools` and `brotli`) to split `@fontsource/unifont` WOFF2 and GNU Unifont Upper (`unifont_upper-18.0.02.otf`, SHA-256 verified and cached under `node_modules/.cache/unifont/`) into unicode-range WOFF2 chunks.

- **CLI flags / env vars:** `--upper <path>` or `UNIFONT_UPPER` to supply a local Unifont Upper `.otf`.
- **Side effects:** Writes `apps/client/public/fonts/unifont/*.woff2`, `apps/client/src/fonts/unifont.css`, and `apps/client/src/fonts/unifontWide.ts`.

### `mine-stats`

Runs via `dotenvx` (`config/dev.local.env`, `config/.env.development`, `config/.env`) and `tsx` on `scripts/mine-stats.ts`.

- **CLI:** `npm run mine-stats -- [from] [to]` (defaults to `1` and `12`).
- **Env vars:** Respects `DMD_*` and `CONFIG_DIR`.
- **Output:** Prints a Markdown table of per-Depth generated Mine metrics (`Median`, `Rocks`, `Holes`, `Bugs`, `Encrypted`, `Devices`, `Chips/Device`, `Byte share`, `Byte loot`, `fork() chips`) plus an average row.

### Dedicated documentation

| Script | Backing file / command | Summary | Documentation |
| --- | --- | --- | --- |
| `campaign` | `scripts/campaign.ts` | Create, extend (`add-lan`, `add-mine`), render, and validate Campaign YAML files | [docs/CAMPAIGNS.md](CAMPAIGNS.md) |
| `pace-sim` | `scripts/pace-sim.ts` | Simulate active-player Mine/chain pacing across strategies and seeds | [docs/PACE_SIM.md](PACE_SIM.md) |
| `docker:build` | `docker compose -f docker/compose.yaml build` | Build the production Docker image | [docker/README.md](../docker/README.md) |
| `docker:start` | `docker compose -f docker/compose.yaml up -d` | Start the Docker container in detached mode | [docker/README.md](../docker/README.md) |
| `docker:stop` | `docker compose -f docker/compose.yaml down` | Stop and remove the Docker container (keeps `/config`) | [docker/README.md](../docker/README.md) |

---

## Standalone scripts & hooks

### `scripts/cdp.mjs`

Chrome DevTools Protocol runner for headless browser checks:

```sh
node scripts/cdp.mjs <check.mjs> --chrome <port>
```

`--chrome` takes the Chrome debugging port printed by `npm run serve:private`. The check script default-exports `async (t) => { ... }`, where `t` provides `nav(url, ms?)`, `ev(js)`, `shot(path)`, `mod(name)`, `send(method, params)`, and `sleep(ms)`.

### `scripts/check-standards.ts`

Mechanical coding-standards scanner (`npx tsx scripts/check-standards.ts`, also run under `npm test` via `scripts/check-standards.test.ts`). Scans tracked `.ts`, `.tsx`, and `.html` files via `git ls-files` for:

1. Explicit `.ts`/`.tsx`/asset extensions on relative imports.
2. No `useState` or `useEffect` in `apps/client/src/{state,game,api}/`.
3. No inline `<script>`, `<style>`, `eval(...)`, or HTML `style="..."` attributes (ADR 0004).

Exits `1` when findings are present.

### `scripts/block-default-ports.ts`

Claude Code `PreToolUse` Bash hook (`.claude/settings.json`). Reads hook JSON on stdin (`cwd`, `tool_input.command`), uses `CLAUDE_PROJECT_DIR` (fallback `process.cwd()`), and exits `2` if a command would start the client, API, or preview on default ports (`5173`, `8787`, `4173`) instead of `npm run serve:private` or explicit port overrides.

### `scripts/block-in-place-edit.ts`

Claude Code `PreToolUse` Bash hook (`.claude/settings.json`). Reads hook JSON on stdin and exits `2` if `sed -i` or `perl -i` targets files under `apps/` or `packages/`, which replaces inodes and leaves the Vite dev server serving stale code.

### `scripts/block-main-checkout.ts`

Claude Code `PreToolUse` hook for `Bash`, `Edit`, `Write`, and `NotebookEdit` (`.claude/settings.json`). Reads hook JSON on stdin and exits `2` if an edit targets tracked files or `.git/` in the main checkout, or if a git command would write to `main` from any worktree (allowing `git pull --ff-only origin main`).

---

## Internal support modules

| File | Purpose |
| --- | --- |
| `scripts/shell.ts` | Bash command parser (`parseShell`, `simpleCommands`) and hook stdin reader (`readHookInput`) shared by the Claude Code hook scripts and `scripts/serve-private.ts`. |
| `scripts/vitest-setup.ts` | Vitest global setup file (`vitest.config.ts`) that strips `DMD_*` and `CONFIG_DIR` from `process.env` and installs stock config before each test file imports `@dmd/shared`. |

`scripts/*.test.ts` are Vitest test suites executed by `npm test`, and `scripts/tsconfig.json` configures `tsc -p scripts`.
