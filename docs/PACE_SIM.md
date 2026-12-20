# Pace Simulator (`npm run pace-sim`)

The pace simulator (`scripts/pace-sim.ts`) measures how long Mines take for an active player without hours of real play. It plays a continuous chain of Mines `from..to` in Node using the real client game loop (`tick()` in fixed `CLOCK.tickMs` steps) and actions (`apps/client/src/state/actions.ts`), with combat dice seeded as `mulberry32(def.seed + k)` for `k = 0 .. seeds - 1`.

It reports numbers only and does not judge them against a Pacing target.

---

## CLI Reference

Always pass `--` after `npm run pace-sim` so npm forwards flags to the script:

```sh
npm run pace-sim -- [from] [to] [--strategy <name>] [--seeds <N>] [--log]
```

| Argument / Flag | Default | Description |
| --- | --- | --- |
| `[from]` | `1` | First Mine Depth (positive integer) |
| `[to]` | `from` | Last Mine Depth (positive integer) |
| `--strategy <name>` | all three | Run a single strategy: `nearest`, `port-rush`, or `hardware-first` |
| `--seeds <N>` | `10` | Positive integer number of combat-dice seeds per strategy |
| `--log` | off | Print the timestamped event timeline for seed `0` of each strategy before the summary |

Invalid `--strategy` values, non-positive or non-integer `--seeds` values, or unknown arguments throw an error and exit non-zero.

### Examples

```sh
npm run pace-sim                                            # Mine 1, all three strategies, 10 seeds
npm run pace-sim -- 1 4                                     # Mines 1–4 as a continuous chain
npm run pace-sim -- 1 1 --strategy port-rush --seeds 1 --log # one strategy, 1 seed, with timeline
```

---

## Player Action Priority

The simulated player performs one action at a time while the game keeps ticking. An action takes effect when started, and its duration (`PACE_SIM.*Ms`) is the cooldown before the player can start the next action.

A dwarf in the deepest Mine counts as **idle** when it is not walking, not waiting as a Merge partner, and not mining the target the player last sent it to (a dwarf that automatically started mining an adjacent cell still counts as idle). Two idle dwarves of the same Level that can walk beside each other are reserved for a Merge rather than sent to work.

On each decision, the simulated player takes the first action it can do in this order:

1. **Send idle dwarves to work** (strongest unpaired idle dwarf first, ties by lowest dwarf id) using the active strategy. Revealed Bugs are always prioritized ahead of strategy targets. Bit-rocks are claimed by one working dwarf at a time, whereas Devices and the Comm port / USB port allow multiple dwarves. If an unpaired idle dwarf has nothing reachable and is not auto-mining, `makeRoom` moves a weaker working dwarf off its target to a nearby cell and benches it from that target for `PACE_SIM.benchMs` (default `30000` ms) so the stronger dwarf can take over.
2. **Merge** two paired idle dwarves of the same Level by walking one onto the other.
3. **`fork()` a dwarf** whenever `fork()` is uncovered and bytes >= `dwarfPrice(dwarvesBought)`.
4. **Collect a Buffer** across the current LAN's Mines (skipping automated Devices) when the Buffer is full or when collecting it pays for the next `fork()` (and Buffer >= `ECONOMY.minCollect`).
5. **Tap Items** in the current Mine to pick them up.
6. **Upgrade Devices / install Cron jobs**:
   - Upgrade an uncovered Device in the current Mine with chips: `fork()` first, then the highest-output producing Device (ties: lowest Device id).
   - If a Cron job chip (`cron`) is available, install it on the highest-output uncovered, non-automated producing Device across the current LAN's Mines (ties: lowest Depth, then lowest Device id).
7. **Upgrade or rewire the Comm port**: once the Comm port is uncovered, rewire it to the next Comm Port Technology (preferred, cost `chipsToUpgrade(1)`) or upgrade its Level (cost `chipsToUpgrade(port.level)`) when affordable.

---

## Strategies

Strategies pick a target for an idle dwarf. Revealed Bugs always come first, and ties go to the lowest cell index.

| Strategy | Target selection |
| --- | --- |
| `nearest` | Closest minable cell (or buried Comm port / USB port) by walking distance. |
| `port-rush` | Next minable cell on the cheapest dig path to the Comm port / USB port (a bit-rock costs its remaining bytes; Holes and Items cost `0`; Devices and Bugs cannot be dug through). Extra dwarves take minable cells adjacent to that path, then `nearest`. |
| `hardware-first` | Cheapest dig path toward the nearest buried Device (distance measured by cells to walk or dig through, without digging through other Devices). Falls back to `port-rush` once all Devices are uncovered. |

---

## Chain Carry-Over & Stopping Conditions

Across `from..to`, dwarves, bytes, chips, `fork()` Level, and `dwarvesBought` carry forward continuously.

- **Comm port crossing** (when `depth < to`):
  - Applies any remaining affordable Comm port rewires or upgrades immediately after uncovering.
  - If no dwarf fits `Bandwidth`, keeps playing until at least one fits, `PACE_SIM.capSeconds` is hit, or the Mine is **permanently stuck** (`passed === 0`, every dwarf exceeds `Bandwidth`, cannot afford a Comm port upgrade or rewire, `forkLevel > Bandwidth`, and no bit-rocks, Bugs, or Items remain).
  - Sends fitting dwarves (highest Level first) through up to `Comm port capacity`, clearing blocked exit corridors and arrival cells in `depth + 1`.
- **USB port crossing** (when `depth < to`):
  - Walks the highest-Level dwarf under the USB port and triggers `sneakernet` into `depth + 1`.
- **Stopping conditions**:
  - **Finished**: Comm port or USB port dug out (and crossed if `depth < to`).
  - **Did not finish (DNF)**: `PACE_SIM.capSeconds` reached (default `86400` s / 24 h).
  - **Stuck**: permanently stuck behind a Comm port.
  - An unfinished Mine stops the remainder of that seed's chain.

---

## Output Format

### Main Markdown table

| Column | Meaning |
| --- | --- |
| `Depth` | Mine Depth |
| `Strategy` | Strategy name (`nearest`, `port-rush`, `hardware-first`) |
| `Port` | Time (`mm:ss`) to uncover the port; multi-seed runs show `mean (min–max)` with optional `N/M DNF` or `stuck` |
| `Fights` | Total resolved fights (mean across seeds) |
| `Crashes` | Total dwarf Crashes, including last-dwarf reboots (mean across seeds) |
| `Levels lost` | Total dwarf Levels lost, including Crashes (mean across seeds) |
| `Bought` | Dwarves bought from `fork()` (mean across seeds) |
| `Bytes earned` | Total bytes earned in the Mine (mean across seeds) |
| `Busy` | Share of game time the simulated player spent executing actions (`%`) |

### Total chain time

One summary line per strategy (`Total chain time (<strategy>): ...`) reports the total time across completed chains (or `did not finish` / `N/M DNF`).

### Per-Mine breakdown

Below the total chain time, each `(strategy, depth)` pair prints:

- `Uncover dwarves`: dwarf Levels on hand when the port was uncovered (seed `0` when `--seeds > 1`)
- `Port`: Comm port technology, Level, `rewired`/`upgraded` flags, `Comm port capacity`, and `Bandwidth` (or `USB port`) (seed `0` when `--seeds > 1`)
- `Sent through`: dwarf Levels sent into `depth + 1` (seed `0` when `--seeds > 1`)
- `Combat losses`: average Levels lost and last-dwarf reboots
- `Device upgrades`: average upgrades per Device model
- `Chips gained`: average chips gained and `(used)` per chip type

### Timeline (`--log`)

When `--log` is passed, seed `0` of each strategy prints `Mine <depth>, <strategy> (seed 0):` followed by `mm:ss` timestamped events (`fork()`, merges, Crashes/reboots, Level losses, uncovered Devices, Comm port rewires/upgrades, `dug out the port`, `sneakernet`).

---

## Tunables & Environment Overrides

`npm run pace-sim` runs via `dotenvx`, loading `config/dev.local.env`, `config/.env.development`, and `config/.env` in priority order (missing files are ignored), with shell environment variables taking highest precedence. Unknown `DMD_*` variables fail immediately (`assertKnownOverrides()`). `CONFIG_DIR` is supported via `loadConfig(process.env)`.

| Env var (`DMD_PACE_SIM__*`) | Default | Meaning |
| --- | --- | --- |
| `DMD_PACE_SIM__ITEM_TAP_MS` | `500` | Time to tap an Item to pick it up (ms) |
| `DMD_PACE_SIM__COLLECT_MS` | `500` | Time to collect a Device's Buffer (ms) |
| `DMD_PACE_SIM__FORK_MS` | `500` | Time to buy a dwarf from `fork()` (ms) |
| `DMD_PACE_SIM__UPGRADE_MS` | `500` | Time to upgrade a Device, install a Cron job, or rewire/upgrade a Comm port (ms) |
| `DMD_PACE_SIM__SEND_MS` | `1000` | Time to send a dwarf, merge, step aside, or cross a port (ms) |
| `DMD_PACE_SIM__BENCH_MS` | `30000` | Cooldown before a benched dwarf may return to a target it yielded to a stronger dwarf (ms) |
| `DMD_PACE_SIM__CAP_SECONDS` | `86400` | Game-time cap (24 h) after which a Mine stops as DNF (s) |

