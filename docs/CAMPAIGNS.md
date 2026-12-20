# Authoring Campaigns (`npm run campaign`)

A **Campaign** is an ordered list of LANs stored as a YAML file in `config/campaigns/<id>.yaml`. Each LAN pairs a **Theme** with either a count of **Generated Mines** (`mines: N`) or an explicit list of **Authored Mines** (`mines: [...]`).

The `npm run campaign` CLI (`scripts/campaign.ts`) uses the shared Mine generator (`packages/shared/src/campaigns.ts`) and runs the exact same structural and style validation checks that the server runs at startup.

> **Current status:** The game still plays procedurally from `config/procedural.yaml`. A Campaign picker, leaderboards, and seasonal Campaigns come later (`docs/DESIGN.md`). You can still author, render, and validate Campaign files now; `config/campaigns/sample.yaml` is a full working reference.

---

## CLI Reference

Always pass `--` after `npm run campaign` so npm forwards flags to the script:

```sh
npm run campaign -- <command> [options]
```

Running `npm run campaign -- --help`, `npm run campaign -- -h`, or `npm run campaign` with no command prints usage and exits `0`.

### `new` — Create a Campaign

```sh
npm run campaign -- new <file> --theme <theme> --mines <N> [--procedural] [--fork-level <N>] [--next <id>] [--tunable K=V ...] [--tunables <file> ...] [--id <id>] [--title <title>] [--description <desc>]
```

- **Required:**
  - `<file>`: output path (e.g. `config/campaigns/my-run.yaml`). Parent directories are created if needed.
  - `--theme <theme>`: Theme id for the first LAN. Stock Themes are `VT-100`, `CGA`, `EGA`, `VGA`, and `classic`.
  - `--mines <N>`: whole number `>= 1` of Mines in the first LAN.
- **Optional:**
  - `--id <id>`: Campaign id (defaults to `<file>`'s filename without extension). Must match `^[A-Za-z0-9][A-Za-z0-9_-]*$` and, for `.yaml` files, must match the filename stem.
  - `--title <title>`: display title (defaults to `id`).
  - `--description <desc>`: short description (defaults to `Campaign <id> (<theme>, <N> Mines)`).
  - `--procedural`: writes `mines: <N>` instead of generating explicit Authored Mines.
  - `--fork-level <N>`: whole number `>= 1`; sets `forkLevel` on the created LAN.
  - `--next <id>`: non-empty Campaign id; sets `next` on the created LAN. If `<id>` does not match an installed Campaign or sibling `.yaml` file in `<file>`'s directory, prints a warning to `stderr` and still writes `<file>` (`campaign validate` still reports `ERROR [unknown-id]` until the target exists).
  - `--tunable K=V` (repeatable): overrides a tunable while generating the initial Mines.
  - `--tunables <file>` (repeatable): loads `DMD_*` tunable overrides from a `.env` file (such as `config/dev.local.env` or `config/presets/*.env`).

`new` sets `version: 1`, validates the Campaign before writing, and formats the YAML with literal `|` blocks for `grid` and compact flow objects for `cells`, `devices`, and `port`.

### `add-lan` — Append a LAN to a Campaign

```sh
npm run campaign -- add-lan <file> --theme <theme> --mines <N> [--procedural] [--fork-level <N>] [--next <id>] [--tunable K=V ...] [--tunables <file> ...]
```

Loads and validates `<file>` first (exits `1` if `<file>` is missing, malformed, or already has structural errors), then appends one new LAN to the end of `lans`:

- **Required:**
  - `<file>`: existing Campaign YAML path.
  - `--theme <theme>`: Theme id for the new LAN (may reuse a Theme already present in an earlier LAN).
  - `--mines <N>`: whole number `>= 1` of Mines in the new LAN.
- **Optional:**
  - `--procedural`: appends `{ theme, mines: <N>, ... }` instead of generating Authored Mines.
  - `--fork-level <N>`: whole number `>= 1`; sets `forkLevel` on the appended LAN.
  - `--next <id>`: non-empty Campaign id; sets `next` on the appended LAN. Prints a warning to `stderr` if `<id>` is not yet in installed Campaigns or sibling `.yaml` files, while still writing `<file>`.
  - `--tunable K=V` / `--tunables <file>`: overrides tunables while generating the new LAN's Mines.

Campaign-header flags (`--id`, `--title`, `--description`) are rejected. When generating Authored Mines, `add-lan` generates `N` Mines at continuing Depths (`prevTotal + 1 .. prevTotal + N`) using the full updated LAN plan so Rock curves, Comm Port Technology, and the trailing USB port match the new LAN's position.

### `add-mine` — Append a Mine to the last LAN

```sh
npm run campaign -- add-mine <file> [--tunable K=V ...] [--tunables <file> ...]
```

Loads and validates `<file>` first (exits `1` if it already has structural errors), then appends one Mine to the Campaign's **last** LAN:

- If the last LAN is procedural (`mines: N`), increments `mines` by `1`.
- If the last LAN is authored (`mines: [...]`), converts the previous last Mine's `usb` port back to a regular `port` (using `startTech(prevTotal)`, preserving `x`, `width`, and `buriedLevel`), and appends a newly generated Authored Mine at `nextDepth` ending with a `usb` port.

Re-validates before overwriting `<file>`.

### `render` — Preview Mines as ASCII

```sh
npm run campaign -- render <file> [mine]
```

Loads and validates `<file>` (exits `1` on structural errors), then prints an ASCII preview of every Mine in the Campaign (both authored and procedural LANs), or a single 1-based Mine index (`1..totalMines`) if `[mine]` is given.

Each preview shows:

- Header: `Mine <depth> — <name> — [<theme>]` (omitting `name` if unset)
- Box-framed grid (`P` Comm port, `U` USB port, `E` Entry) with row (`y`) and column (`x`) indices
- Legend of grid characters
- Comm port or USB port summary (`tech`, `x` range, and `level` if `> 1`)
- `Devices:` list (`id(x,y w×h)` and `L<level>` if `> 1`)
- `Bit-rocks:` count and Level span, plus `Bugs:` (`type@x,y(L<level>)`) if any

### `validate` — Check structure and style

```sh
npm run campaign -- validate <file>
```

Parses and validates `<file>` against all installed Themes, Device ladders, and Campaign ids (including sibling `.yaml` files in the same directory). For `.yaml` files, verifies that `id` matches the filename stem.

- Prints `WARN [<code>] <where>: <message>` to stderr for style warnings.
- Prints `ERROR [<code>] <where>: <message>` to stderr for structural errors.
- Exits `0` with `OK: <id> (<N> Mines, 0 errors, <W> warnings)` when there are 0 errors (warnings do not fail validation).
- Exits `1` with `FAILED: <E> error(s), <W> warning(s)` on structural errors, or prints the parse error message and exits `1` on malformed YAML/schema.

---

## Using `--tunable`, `--tunables`, and `CONFIG_DIR`

- **`--tunable KEY=VALUE`** (or `--tunable=KEY=VALUE`) can be repeated and placed anywhere in the arguments; it is extracted before `@dmd/shared` loads.
- Accepts either dotted tunable paths (e.g. `LAYOUT.holesLow=0.4`, `BUG_SPAWN.perMine=2`) or `DMD_` environment variable names (e.g. `DMD_LAYOUT__HOLES_LOW=0.4`). Unknown keys fail immediately. See `config/.env` (or run `npm run tunables:env`) and `docs/FORMULAS.md` for all tunable names.
- **`--tunables <file>`** (or `--tunables=<file>`) can be repeated and placed anywhere in the arguments; it loads a `.env` file (parsed with `@dotenvx/dotenvx`, supporting `#` full-line and inline comments, blank lines, and quoted values). Non-`DMD_*` settings that can appear in `config/.env` (such as `PORT`, `LOG_LEVEL`, `TLS_CERT_FILE`, `TLS_KEY_FILE`) are ignored, while unknown `DMD_*` keys or invalid values fail validation.
- `--tunable` and `--tunables` are applied in strict left-to-right CLI order, so later flags/files override earlier ones, and all CLI-supplied values override inherited `process.env`.
- **`CONFIG_DIR`**: if set in the environment, `npm run campaign` loads custom Themes, Device ladders, and Campaign ids from `CONFIG_DIR` on top of stock `config/`.

---

## Campaign YAML Format

### Top-level fields

| Field | Required | Type / Rule |
| --- | --- | --- |
| `id` | Yes | String matching `^[A-Za-z0-9][A-Za-z0-9_-]*$`; must match `<id>.yaml` |
| `title` | Yes | Non-empty string |
| `description` | Yes | Non-empty string |
| `version` | Yes | Integer `>= 1` |
| `availableFrom` | No | String (e.g. `2026-12-01`) |
| `availableUntil` | No | String (e.g. `2027-01-01`) |
| `end` | No | Boolean |
| `lans` | Yes | Non-empty list of LAN entries |

### LAN fields (`lans[]`)

| Field | Required | Type / Rule |
| --- | --- | --- |
| `theme` | Yes | Theme id (must exist in loaded Themes) |
| `mines` | Yes | Integer `>= 1` (Generated Mines) or non-empty list of Authored Mines |
| `forkLevel` | No | Integer `>= 1` |
| `next` | No | Campaign id to continue into after this LAN |

### Authored Mine fields (`lans[].mines[]`)

| Field | Required | Type / Rule |
| --- | --- | --- |
| `name` | No | Display name for the Mine |
| `palette` | No | 0-based integer index into the Theme's `palettes` |
| `seed` | No | Non-negative integer |
| `grid` | Yes | 14 lines × 8 characters (top Wall, 12 interior rows, bottom Wall) |
| `cells` | Yes | Map of `"x,y"` → `{ level, loot, bug? }` |
| `devices` | Yes | List of producing Devices (may be `[]`) |
| `port` | Yes | Comm port or USB port object |

#### `grid` characters

A Mine is `8` columns wide (`x = 0..7`) by `12` interior rows tall (`y = 0..11`), framed by a top Wall and a bottom Wall (`14` lines total):

- **Top Wall (line 0):** `#` wall, `P` port (contiguous stretch matching `port.x` and `port.width`)
- **Interior rows (lines 1–12, `y = 0..11`):**
  - `.` Hole (empty cell)
  - `r` Bit-rock
  - `e` Encrypted bit-rock
  - `B` hidden Bug in a Bit-rock
  - `D` producing Device Footprint
  - `F` `fork()` Footprint (optional; contiguous rectangle at least `2×2`)
- **Bottom Wall (line 13):** `#` wall, `E` Entry (exactly one)

#### `cells` map

Keyed by `"x,y"` (`0..7`, `0..11`). Must contain an entry for every `r`, `e`, and `B` cell in `grid`, and no entries for any other cells:

- `level`: integer `>= 1`
- `loot`:
  - `{ kind: bytes, amount }` (`amount >= 0`)
  - `{ kind: chip, chip, count, bytes? }` (`count >= 1`, optional `bytes >= 0` used by Encrypted bit-rocks)
- `bug` (required if and only if the grid cell is `B`; forbidden on `r` and `e`):
  - `{ type, level, chip }` (`level` integer `1..9`)

Valid `chip` ids are any Device model or Comm Port Technology id from loaded ladders, plus `fork`, `duplex`, and `cron`.

#### `devices` list

Each entry is `{ id, x, y, w, h, level?, buriedLevel? }`:

- `level` defaults to `1`.
- `buriedLevel` defaults to the Mine's second-hardest ordinary rock Level.
- `fork()` goes in `grid` as `F`, never in `devices`.

#### `port`

- **Non-last Mine in a LAN:** `{ kind: port, tech, x, width, level?, buriedLevel? }` (`buriedLevel` defaults to the Mine's hardest ordinary rock Level).
- **Last Mine in a LAN:** `{ kind: usb, x, width, buriedLevel? }`.

---

## Validation Reference

### Structural errors (exit `1`, block server startup)

| Code | Meaning |
| --- | --- |
| `bad-grid-size` | `grid` is not 14 lines × 8 characters, or contains an invalid character for its row |
| `unknown-id` | Unknown Theme, Device model, Comm Port Technology, Bug species, chip id, palette index, or `next` Campaign |
| `no-entry` | Bottom Wall does not have exactly one `E` |
| `unreachable-port` | Top Wall `P` cells do not match `port.x`/`port.width`, or no walkable path (`.`, `r`, `e`, `B`) connects `E` to `P` |
| `device-overlap` | `F` is not a contiguous `>= 2×2` rectangle, a Device extends outside the grid, overlaps another Device or `F`, or `D` cells disagree with `devices` |
| `missing-usb-port` | A LAN's last Mine does not have `port.kind: usb` |
| `unexpected-usb-port` | A non-last Mine in a LAN has `port.kind: usb` |
| `cell-mismatch` | `cells` disagrees with `r`, `e`, or `B` in `grid` (missing entry, extra entry, out-of-bounds key, or `bug` presence mismatch) |

### Style warnings (printed as `WARN`, exit `0`)

| Code | Meaning |
| --- | --- |
| `device-outside-tier-range` | A producing Device or Comm Port Technology is outside the Theme's configured ladder/tier range |
| `device-not-flush` | A producing Device is not flush against the left (`x = 0`) or right (`x + w = 8`) Wall |
| `rock-level-off-curve` | An ordinary Bit-rock's Level is outside the Mine's Rock curve range |

---

## Common Authoring Workflows

### 1. Scaffold and tweak a single-LAN authored Campaign

```sh
npm run campaign -- new config/campaigns/my-run.yaml --theme VT-100 --mines 4
# Edit config/campaigns/my-run.yaml (grid, cells, devices, port)
npm run campaign -- render config/campaigns/my-run.yaml 1
npm run campaign -- validate config/campaigns/my-run.yaml
```

### 2. Build a multi-LAN or mixed Campaign

Use `add-lan` to append additional authored or procedural LANs:

```sh
npm run campaign -- new config/campaigns/my-run.yaml --theme VT-100 --mines 4 --fork-level 2
npm run campaign -- add-lan config/campaigns/my-run.yaml --theme CGA --mines 8 --procedural
```

### 3. Extend the last LAN with `add-mine`

```sh
npm run campaign -- add-mine config/campaigns/my-run.yaml
```

If the last LAN is authored, `add-mine` automatically converts the previous last Mine's `usb` port back to a `port` and appends a new Mine ending in `usb`.
