# Data Mining Dwarves: Formulas

Every formula and tunable number in the game, as the code has it today. Terms are defined in
[`GLOSSARY.md`](../GLOSSARY.md), and the rules they serve are in [`DESIGN.md`](DESIGN.md).

- **The code wins.** If this page and the code disagree, the code is right and this page is
  stale. Fix it in the same change.
- **One home for numbers.** `DESIGN.md` describes the rules in words. The equations and constants
  live here.
- **Every table is generated.** Each table under a `<!-- id -->` marker comes from
  [`scripts/formulas.ts`](../scripts/formulas.ts), which runs the real game code, and `npm test`
  fails if any of them drifts. After retuning, run `npm run formulas` and paste the changed tables
  over the old ones. Every table on this page must be generated: to add one, add it to the script.
  Anything hand-written goes in prose or a code block.

- **Measure generated Mines** with `npm run mine-stats -- [from] [to]` (default depths 1–12): per
  depth and on average, the Rock curve median, rocks, holes, Bugs, encrypted bit-rocks,
  producing Devices, chips per producing Device, byte-loot share, byte loot per bytes rock and
  fork() chips (from every source). Use it before and after any generation change, and for every
  number a ticket promises.
- **Time a Mine** with `npm run pace-sim -- [from] [to] [--strategy name] [--seeds N] [--log]`
  (default depth 1, all three strategies, 10 combat seeds): how long an active player takes to play
  each Mine in a continuous chain from `from` to `to`. See [Pace simulator](#pace-simulator).

Notation: `^` is a power, `·` is multiplication, `U(a–b)` is a uniform random draw between a and b,
and `ceil`, `floor`, `round` round as usual. "Depth" is a Mine's global number, counted from 1. "LAN 1"
is the first LAN. `c` in a formula is a 0-based LAN number, so LAN 1 is `c = 0`.

---

## Contents

<!-- toc -->
- [Overriding a tunable](#overriding-a-tunable)
- [1. Digging](#1-digging)
  - [Bit-rock size](#bit-rock-size)
  - [Strike damage](#strike-damage)
  - [Time to dig](#time-to-dig)
  - [Dig time grid (one dwarf, seconds)](#dig-time-grid-one-dwarf-seconds)
  - [Pacing targets](#pacing-targets)
- [2. Dwarves](#2-dwarves)
  - [Walking](#walking)
  - [Auto-mining order](#auto-mining-order)
  - [Merge](#merge)
  - [fork() price](#fork-price)
- [3. LANs and Depth](#3-lans-and-depth)
  - [LAN length](#lan-length)
  - [Per-LAN layout values](#per-lan-layout-values)
- [4. The Rock curve](#4-the-rock-curve)
  - [Median Level per Mine](#median-level-per-mine)
  - [Encrypted curve median](#encrypted-curve-median)
  - [Level spread](#level-spread)
  - [Placement](#placement)
  - [Hardness of Devices and ports](#hardness-of-devices-and-ports)
- [5. Mine generation](#5-mine-generation)
  - [Seeds and random streams](#seeds-and-random-streams)
  - [fork(), Entry and Devices](#fork-entry-and-devices)
  - [Holes](#holes)
  - [Bugs](#bugs)
  - [Authored LANs and Tunables](#authored-lans-and-tunables)
- [6. Loot](#6-loot)
  - [What an ordinary bit-rock holds](#what-an-ordinary-bit-rock-holds)
  - [Byte loot](#byte-loot)
  - [Chip stacks](#chip-stacks)
  - [Encrypted bit-rocks](#encrypted-bit-rocks)
- [7. Devices](#7-devices)
  - [Device ladder files](#device-ladder-files)
  - [Output](#output)
  - [Upgrade cost](#upgrade-cost)
  - [Which models a Mine has](#which-models-a-mine-has)
- [8. Comm ports](#8-comm-ports)
  - [Comm port capacity](#comm-port-capacity)
  - [Bandwidth](#bandwidth)
  - [Comm Port Technologies](#comm-port-technologies)
- [9. Sneakernet](#9-sneakernet)
- [10. Time](#10-time)
  - [Pace simulator](#pace-simulator)
- [11. Balance notes](#11-balance-notes)
- [12. Combat](#12-combat)
<!-- /toc -->

---

## Overriding a tunable

Every table below shows the code's defaults, which tests, `npm run formulas` and production play.
To try other numbers without editing code, set an env override and restart `npm run dev`, or
the server in production; nothing needs rebuilding (decisions:
[ADR 0002](adr/0002-tunables-from-env-overrides.md),
[ADR 0006](adr/0006-tunables-served-at-runtime.md)). The client gets the values from the server
it loads from, as `/dmd-env.js`.

- **Name**: `DMD_<OBJECT>__<KEY>`, the exported constant's name and then its key in
  SCREAMING_SNAKE_CASE, with `__` before each nested key: `DMD_DIG_CURVE__ROCK_GROWTH=2.4`,
  `DMD_LOOT__BYTES__BASE=10`, `DMD_ROCK_CURVE__PER_MINE=0.5`, `DMD_BUG_SPAWN__PER_MINE=8`.
  Only numbers can be overridden, and arrays of numbers as JSON (`[3,4]`).
  The tunable objects are `BUG_SPAWN`, `BUG_TURN`, `CLOCK`, `COMBAT`, `COMM_PORT`, `DIG_CURVE`, `ECONOMY`,
  `FLOATER`, `LAYOUT`, `LOOT`, `PACE_SIM`, `ROCK_CURVE` and
  `UPDATES`. A new one is declared with `tunable()` from [`tunables.ts`](../packages/shared/src/tunables.ts), and then answers to the
  same rule. The name passed to `tunable()` must be the constant's export name; a test in
  `tunables.test.ts` fails when they differ.
- **List**: `config/.env` lists every name above with its code default, all commented out. The
  list is generated: after adding, renaming or retuning a tunable, run `npm run tunables:env`,
  which rewrites the whole block between its markers (`env-files.test.ts` fails while it is
  stale). Never uncomment a line there to playtest: use `config/dev.local.env`.
- **Not here**: the Device ladders, Comm Port Technologies included, are config files, not
  tunables: see [Device ladder files](#device-ladder-files) (§7). `FORK_FOOTPRINT` (in
  [`layout.ts`](../packages/shared/src/layout.ts)) cannot be overridden: it is Mine geometry, not
  balance, and matches `DEVICE_FOOTPRINT`, which is not tunable either.
- **Where**: `npm run dev`, `npm run mine-stats` and `npm run pace-sim` load these files; for each
  name the first source that sets it wins, in the order shell > `config/dev.local.env` >
  `config/.env.development` > `config/.env`.
  - `config/dev.local.env` is your personal playtest file: git-ignored, optional (a missing file
    is skipped), never committed. Put your own tweaks here.
  - `config/.env.development` holds shared dev overrides every developer should play; it is
    usually empty.
  - The production server (`npm start`) loads only `config/.env`; `npm run build` loads no env
    file, and a build holds no overrides. The committed copy sets nothing (a test checks), so the
    defaults ship. An Install tunes its own production by uncommenting lines there and restarting
    the server: the server reads them at startup and hands them to the client as `/dmd-env.js`.
    Its service worker changes with them, so players already running the game get the new values
    as an Update, installed and offline ones included (**Saves** below).

  Presets go in `config/presets/`, and other personal files in `config/<name>.local.env` (also
  git-ignored); put one in front with
  `npx dotenvx run -f config/presets/quick-dig.env -- npm run dev`.
- **Arrays**: an array override must hold exactly as many numbers as its default. No tunable is
  an array today.
- **Checks**: a value that is not a number, an array of the wrong length, or a `DMD_*` name that
  names no tunable, stops startup with an error naming it. `npm test` plays the defaults,
  ignoring every override, but checks each committed env file (`config/.env`,
  `config/.env.development`, `config/presets/*.env`) the same way, so renaming or removing a
  tunable fails the tests until those files follow.
- **Saves**: an override reaches the server, the client and Mine generation alike. Every Mine
  request URL carries the Mine identity, the generator version and a hash of the overrides and
  the config files in use (`/api/levels/<depth>?g=<version>-<hash>`, `minePath` and
  `identityHash` in `layout.ts`), and so does the service worker's Mine cache name. New values therefore get freshly generated Mines: no browser HTTP cache
  or service worker can answer with one made under other values. The server refuses (409, naming
  both identities) a request whose identity is missing or differs from its own, e.g. from a page
  still open from before the server restarted with new values; in production that page then
  takes the Update at once. Saves are not converted, so use `?reset` after switching presets.

---

## 1. Digging

Source: `DIG_CURVE` in [`digging.ts`](../packages/shared/src/digging.ts).

<!-- dig-curve -->
| Constant | Value | Meaning |
| --- | --- | --- |
| `baseRockSize` | 120 B | Size of a Level 1 bit-rock |
| `baseSeconds` | 20 s | Time for an L1 dwarf to dig a Level 1 rock alone |
| `rockGrowth` | 2.4 | Size multiplier per rock Level |
| `rockBend` | 1.045 | Extra size multiplier per rock Level, compounding (1 = plain exponential) |
| `dwarfGrowth` | 2.1 | Strike multiplier per dwarf Level |
| `strikeSeconds` | 1 s | Time between Strikes |
| `walkSeconds` | 0.333 s | Time for a dwarf to walk one cell |

### Bit-rock size

```
rockSize(r) = round(120 · 2.4^(r−1) · 1.045^((r−1)²))        r = the bit-rock's Level
```

The `rockBend` term makes each Level a little steeper than the one before: from Level r to r+1 a
rock grows by 2.4 · 1.045^(2r−1), so ×2.5 from L1 to L2 and ×4.2 from L7 to L8. With
`rockBend = 1` the size is the plain exponential `round(120 · rockGrowth^(r−1))`.

<!-- rock-size -->
| r | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 12 | 15 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| bytes | 120 | 301 | 824 | 2,465 | 8,052 | 28,717 | 111,850 | 475,727 | 2,209,601 | 11,207,325 | 375,470,697 | 140,906,671,995 |

### Strike damage

```
strikeDamage(d) = (120 / 20) · 2.1^(d−1) = 6 · 2.1^(d−1) bytes per Strike     d = dwarf Level
```

<!-- strike -->
| d | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| B/Strike | 6 | 12.6 | 26.46 | 55.57 | 116.69 | 245.05 | 514.6 | 1,080.65 | 2,269.37 |

Damage can be fractional. The rock's remaining size is tracked exactly.

### Time to dig

```
secondsToDig(d, bytes) = max(1, ceil(bytes / strikeDamage(d))) · 1 s
digSeconds(d, r)       = secondsToDig(d, rockSize(r))
```

The first Strike lands after one full second on the target. Switching to a different target
resets that second.

**Several dwarves on one target:** everyone digging the same rock, Device or port adds their
Strikes together each tick. A bit-rock has 4 orthogonal sides, so at most 4 dwarves can dig it.
A Device or port can take as many dwarves as there are cells next to it. Nothing digs
diagonally. A rock keeps its remaining bytes if the dwarves leave.

```
time ≈ remaining bytes / Σ strikeDamage(dᵢ)       (in whole Strikes)
```

### Dig time grid (one dwarf, seconds)

<!-- dig-grid -->
| Dwarf \ Rock | L1 | L2 | L3 | L4 | L5 | L6 | L7 | L8 | L9 | L10 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **L1** | 20 | 51 | 138 | 411 | 1,342 | 4,787 | 18,642 | 79,288 | 368,267 | 1,867,888 |
| **L2** | 10 | 24 | 66 | 196 | 640 | 2,280 | 8,877 | 37,757 | 175,366 | 889,471 |
| **L3** | 5 | 12 | 32 | 94 | 305 | 1,086 | 4,228 | 17,980 | 83,508 | 423,558 |
| **L4** | 3 | 6 | 15 | 45 | 145 | 517 | 2,013 | 8,562 | 39,766 | 201,694 |
| **L5** | 2 | 3 | 8 | 22 | 70 | 247 | 959 | 4,077 | 18,936 | 96,045 |
| **L6** | 1 | 2 | 4 | 11 | 33 | 118 | 457 | 1,942 | 9,018 | 45,736 |
| **L7** | 1 | 1 | 2 | 5 | 16 | 56 | 218 | 925 | 4,294 | 21,779 |
| **L8** | 1 | 1 | 1 | 3 | 8 | 27 | 104 | 441 | 2,045 | 10,371 |

Down the diagonal (an equal matchup) the time grows by (2.4 / 2.1) · 1.045^(2d−1) from Level d to
d+1, so ×1.19 at first and faster after: 20, 24, 32, 45, 70, 118, 218, 441 s.

### Pacing targets

The dig curve was fitted to these target times for one dwarf (`PACING_TARGETS` in
[`digging.ts`](../packages/shared/src/digging.ts)), our own guess at how long an idle game should
make a rock feel. `digging.test.ts` holds `digSeconds` within −25%/+30% of every row.

<!-- pacing -->
| Dwarf | Rock | Target | digSeconds | Off by |
| --- | --- | --- | --- | --- |
| L1 | L1 | 20 s | 20 s | 0% |
| L1 | L2 | 40 s | 51 s | +27% |
| L1 | L3 | 3 m | 2 m 18 s | −23% |
| L1 | L4 | 7 m | 6 m 51 s | −2% |
| L1 | L5 | 21 m | 22 m 22 s | +7% |
| L1 | L6 | 1 h 5 m | 1 h 19 m | +23% |
| L1 | L7 | 4 h 38 m | 5 h 10 m | +12% |
| L2 | L3 | 1 m | 1 m 6 s | +10% |
| L2 | L4 | 4 m | 3 m 16 s | −18% |
| L2 | L5 | 10 m | 10 m 40 s | +7% |
| L2 | L6 | 31 m | 38 m | +23% |
| L2 | L7 | 2 h 13 m | 2 h 27 m | +11% |
| L3 | L4 | 2 m | 1 m 34 s | −22% |
| L3 | L5 | 5 m | 5 m 5 s | +2% |
| L3 | L6 | 15 m | 18 m 6 s | +21% |
| L3 | L7 | 1 h 3 m | 1 h 10 m | +12% |
| L4 | L7 | 30 m | 33 m 33 s | +12% |
| L6 | L8 | 32 m | 32 m 22 s | +1% |

To compare the bent curve with a plain exponential one (`rockGrowth` 3, `rockBend` 1), put a
preset in front: `config/presets/dig-bent.env` (the defaults, spelled out) or
`config/presets/dig-plain.env`. The plain curve is slower up to rock Level 6 and quicker after.

---

## 2. Dwarves

### Walking

```
one cell every walkSeconds = 0.333 s        (drags and held keys alike)
```

Source: `DIG_CURVE.walkSeconds` in [`digging.ts`](../packages/shared/src/digging.ts). Orthogonal steps
only.

### Auto-mining order

When a rock breaks, an idle dwarf starts on the first rock next to it, checking directions in
this order (`mineOrder`):

```
d odd  → up, left, down, right     (W, A, S, D)
d even → right, down, left, up     (D, S, A, W)
```

### Merge

```
L + L → L+1          (two dwarves of the same Level become one)
```

Dwarves of different Levels block each other.

### fork() price

Source: `ECONOMY.dwarfBase`, `ECONOMY.dwarfGrowth`, `dwarfPrice` in
[`devices.ts`](../packages/shared/src/devices.ts).

```
dwarfPrice(n) = round(50 · 1.25^n) bytes       n = dwarves already bought, the whole game
```

- `n` **never resets**, Sneakernet included (ADR 0008): the player keeps their bytes, so they can
  afford it. The starting dwarf and dwarves made by merging don't count.
- There is no limit per Mine. The rising price is the only brake.
- **A new dwarf's Level = fork()'s Level**: there is one fork(), with a game-wide Level from
  fork() chips that starts at 1 and drops back to 1 at Sneakernet (§9). The price doesn't depend
  on that Level.
- fork() is only in the deepest Mine a dwarf has reached. A new dwarf appears on the free cell
  nearest its Entry by walking distance (ties: lowest cell index); the purchase is refused, before you
  pay, if there is none.

<!-- fork-price -->
| Dwarf # | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Price | 50 | 63 | 78 | 98 | 122 | 153 | 191 | 238 | 298 | 373 | 466 | 582 | 728 | 909 | 1,137 |
| Running total | 50 | 113 | 191 | 289 | 411 | 564 | 755 | 993 | 1,291 | 1,664 | 2,130 | 2,712 | 3,440 | 4,349 | 5,486 |

---

## 3. LANs and Depth

Source: [`lans.ts`](../packages/shared/src/lans.ts).

### LAN length

```
lanLength(c) = mines of LAN c in config/procedural.yaml      c = 0-based LAN number
               (its last LAN repeats for every LAN after it)
```

`config/procedural.yaml` lists the LANs in order, each a Theme and a number of Mines: <!-- val:procedural-lans -->VT-100 (4), CGA (8), EGA (16), VGA (32), classic (64), classic (128)<!-- /val -->. It is interim: the real rule is still to be decided,
apart from always being a power of two, and Campaigns replace the file (#210).

<!-- lan-length -->
| LAN | LAN 1 | LAN 2 | LAN 3 | LAN 4 | LAN 5 |
| --- | --- | --- | --- | --- | --- |
| Mines | 4 | 8 | 16 | 32 | 64 |
| Depths | 1–4 | 5–12 | 13–28 | 29–60 | 61–124 |

```
firstDepth(c) = 1 + Σ_{k<c} lanLength(k)
index         = depth − firstDepth(c)         (0-based place in the LAN)
last          = index = lanLength(c) − 1      (the Mine with the USB port)
```

### Per-LAN layout values

Source: [`layout.ts`](../packages/shared/src/layout.ts).

```
portWidth(c)       = min(4, 2 + c) cells
startTech(c)       = the Comm Port Technology on tier c, clamped to the Comm ladder (§8)
```

<!-- mine-dimensions -->
| Constant | Value | Meaning |
| --- | --- | --- |
| `MINE_WIDTH` | 8 | Mine grid width in cells |
| `MINE_HEIGHT` | 12 | Mine grid height in cells |
| `DEVICE_FOOTPRINT` | 2×2 | Producing Device footprint (`w × h`) |
| `FORK_FOOTPRINT` | 2×2 | `fork()` footprint (`w × h`) |

---

## 4. The Rock curve

Source: `ROCK_CURVE`, `rockMedian` and `encryptedMedian` in [`lans.ts`](../packages/shared/src/lans.ts),
and `rockLevelCounts` in [`layout.ts`](../packages/shared/src/layout.ts).

### Median Level per Mine

<!-- rock-curve -->
| Constant | Value | Meaning |
| --- | --- | --- |
| `firstMedian` | 3 | Median of the very first Mine |
| `perMine` | 1 | Rise per Mine within a LAN |
| `handover` | 0.25 | A new LAN starts this far up the last one's first-to-last rise |
| `encryptedMedianAbove` | 2.5 | Encrypted curve's first median sits this far above `firstMedian` |
| `encryptedPerMineAbove` | 0.1 | Encrypted curve's rise per Mine is this much more than `perMine` |

```
start(0)    = 3
start(c+1)  = start(c) + (lanLength(c) − 1) · 1 · 0.25
rockMedian  = start(c) + index · 1
```

The handover adds up: each LAN's start = the previous start + a quarter of the previous
LAN's rise.

<!-- medians -->
| LAN | First Mine median | Last Mine median |
| --- | --- | --- |
| LAN 1 (depths 1–4) | 3 | 6 |
| LAN 2 (depths 5–12) | 3.75 | 10.75 |
| LAN 3 (depths 13–28) | 5.5 | 20.5 |
| LAN 4 (depths 29–60) | 9.25 | 40.25 |

### Encrypted curve median

The Encrypted curve (encrypted bit-rock Levels) climbs the same way, from its own first median
and per-Mine rise. Both are offsets above the Rock curve's, so they follow any override of it;
the handover is shared.

```
eFirst          = firstMedian + encryptedMedianAbove  = 3 + 2.5    = 5.5
ePer            = perMine + encryptedPerMineAbove     = 1 + 0.1    = 1.1
start(0)        = eFirst
start(c+1)      = start(c) + (lanLength(c) − 1) · ePer · 0.25
encryptedMedian = start(c) + index · ePer
```

<!-- encrypted-medians -->
| LAN | First Mine encrypted median | Last Mine encrypted median |
| --- | --- | --- |
| LAN 1 (depths 1–4) | 5.5 | 8.8 |
| LAN 2 (depths 5–12) | 6.325 | 14.025 |
| LAN 3 (depths 13–28) | 8.25 | 24.75 |
| LAN 4 (depths 29–60) | 12.375 | 46.475 |

### Level spread

Rock Levels follow a binomial bell curve (σ ≈ 1.22) over median−3 … median+3:

```
BELL = [1, 6, 15, 20, 15, 6, 1] / 64        for Levels m−3 … m+3
```

A fractional median blends two bells:

```
low   = floor(median),  share = median − low
w(L)  = (1 − share) · BELL centred on low  +  share · BELL centred on low+1
```

- Levels below 1 fold into Level 1. At the first median (3) the bell reaches down to Level 0,
  so Level 1 gets 7 of every 64 rocks.
- For `n` rocks, each Level gets `floor(w(L) · n)` rocks, and the leftover rocks go to the
  Levels with the largest remainders, so the counts add up to exactly `n`.
- The encrypted bit-rocks take their own Levels first, from the Encrypted curve: the same
  `rockLevelCounts` over `LOOT.encrypted.perMine = <!-- val:encrypted-per-mine -->16<!-- /val -->` rocks at `encryptedMedian(depth)`
  ([§6](#encrypted-bit-rocks)). The Rock curve then shares Levels among whatever cells are left
  after holes, Devices and the encrypted bit-rocks (Bugs hide in rocks, so they take none), so
  its counts hold exactly for the ordinary rocks.

Example spreads for a Mine of 60 rocks (Level: count):

<!-- spreads -->
| Median | Spread |
| --- | --- |
| 3 (LAN 1 first) | 1: 6, 2: 14, 3: 19, 4: 14, 5: 6, 6: 1 |
| 4 (LAN 1 second) | 1: 1, 2: 6, 3: 14, 4: 19, 5: 14, 6: 5, 7: 1 |
| 6 (LAN 1 last) | 3: 1, 4: 6, 5: 14, 6: 19, 7: 14, 8: 5, 9: 1 |
| 10.75 (LAN 2 last) | 8: 2, 9: 8, 10: 15, 11: 18, 12: 12, 13: 4, 14: 1 |
| 20.5 (LAN 3 last) | 17: 1, 18: 3, 19: 10, 20: 16, 21: 16, 22: 10, 23: 3, 24: 1 |

### Placement

Encrypted bit-rocks go first, from their own random stream (§5), across the eligible rows `0 .. MINE_HEIGHT − LOOT.encrypted.clearBottom − 1` (rows `0..<!-- val:encrypted-eligible-max-row -->9<!-- /val -->` by default, keeping the bottom <!-- val:encrypted-clear-bottom -->2<!-- /val --> rows clear), with at most `LOOT.encrypted.maxPerRow = <!-- val:encrypted-max-per-row -->4<!-- /val -->` per row:

1. Rocks are distributed evenly top-down across eligible rows: rock *k* aims at row `k mod eligibleRows` (one per row from row 0 down on the first pass, then subsequent passes from row 0 down), and takes a random **free** cell in it: not a hole, not part of a Device and not already an encrypted rock.
2. If its row has reached `maxPerRow` or has no free cell, it spills down to the next eligible row (within `0 .. eligibleRows − 1`) that has room and a free cell, wrapping within eligible rows before falling back to holes.
3. Last resort: if no eligible row has both room under `maxPerRow` and a free cell, it takes a random hole in an eligible row with room (spilling down from its target row first). If `perMine > eligibleRows · maxPerRow` or no eligible cell remains in the allowed rows, generation fails with an error.
4. Picked cells are sorted topmost-row first and assigned the sorted Levels (hardest first), so the hardest Levels sit in the topmost rows. Encrypted rocks are not jittered.

Then the ordinary rocks, in the cells left:

1. Rock cells are listed bottom row first, and each row is shuffled.
2. The sorted Levels are handed out easiest first, so easy rocks end up low and hard rocks high.
3. **Jitter:** each ordinary rock has a `jitterChance = <!-- val:layout-jitter-chance -->0.5<!-- /val -->` chance to swap Levels with a random
   ordinary rock up to `jitterRows = <!-- val:layout-jitter-rows -->1<!-- /val -->` row away, in any column.

`hardest` and `second` below come from the ordinary rocks' Rock curve only.

### Hardness of Devices and ports

A buried Device and the Comm/USB port are each a multi-rock: a mass of bit-rock as big as its
Footprint, holding `multiRock` of the bytes its cells would hold as separate bit-rocks of its Level.

```
hardest = the highest Level on the curve,  second = the next one down (or hardest if only one)

buried Device:  Level = second,   Size = buriedDeviceSize = round(rockSize(second) · w·h · multiRock)
port / USB:     Level = hardest,  Size = portSize        = round(rockSize(hardest) · portWidth(c) · multiRock)
```

Source: `buriedDeviceSize`, `portSize` and `LAYOUT.multiRock` in
[`layout.ts`](../packages/shared/src/layout.ts). Dig time follows from Size through
`secondsToDig`, as for a bit-rock.

<!-- multi-rock -->
| Constant | Value | Meaning |
| --- | --- | --- |
| `multiRock` | 0.75 | Share of its cells' rock Sizes a buried Device or port holds |

Bigger masses hold more bytes because more dwarves can dig them at once. For example, a 2×2 Device is 3 rocks' worth on every LAN, and a LAN 3 port (4 cells) is 3:

<!-- multi-rock-sizes -->
| LAN | Device Footprint | Device rocks' worth | Port width | Port rocks' worth |
| --- | --- | --- | --- | --- |
| LAN 1 | 2×2 | 3 | 2 | 1.5 |
| LAN 2 | 2×2 | 3 | 3 | 2.25 |
| LAN 3 on | 2×2 | 3 | 4 | 3 |

---

## 5. Mine generation

Source: `LAYOUT` and `holeChance` in [`layout.ts`](../packages/shared/src/layout.ts), and
`generateMine` with its seeds in [`mineGenerator.ts`](../packages/shared/src/mineGenerator.ts).

### Seeds and random streams

```
seed           = mineSeed(depth)  = (depth · 2654435761) mod 2^32
rand           = mulberry32(seed)                 (everything without a stream of its own)
portX          = 1 + floor(mulberry32(portSeed(seed))() · (8 − portWidth − 1))
portSeed       = seed XOR 0x9E3779B9
encryptedSeed  = seed XOR 0xC2B2AE35              (encrypted bit-rocks' cells and chips)
bugSeed        = seed XOR 0x85EBCA6B              (Bugs, below)
```

The port has its own stream, so retuning the generator never moves it. The encrypted bit-rocks
have their own too, so retuning them never reshuffles holes, ordinary rocks or their loot. Any
change to what a depth generates must bump `GENERATOR_VERSION` (now <!-- val:generator-version -->29<!-- /val -->), because browsers and the service worker cache
Mines forever, under a URL that carries the version (see "Overriding a tunable").
A fingerprint test (`packages/shared/src/mineGenerator.test.ts`) over depths 1–200 fails until it does.

### fork(), Entry and Devices

- **fork()** goes in the bottom-left corner with `LAYOUT.forkLeftChance = 0.5`, otherwise the
  bottom-right.
- **Entry column** is the one beside fork(), so every Mine's reserved fork() spot is next to
  where dwarves arrive (ADR 0008):

  ```
  if fork() is bottom-left: E = 2
  otherwise                 E = 8 − 2 − 1 = 5
  ```

  The draw that once picked the Entry's column is still taken and thrown away, so the rest of the
  Mine's random stream is unchanged.

- **Producing Devices** alternate left and right walls (the first goes on the left with
  `LAYOUT.firstSideLeftChance = 0.5`). They are spread evenly through the rows between
  `LAYOUT.clearTop = <!-- val:layout-clear-top -->1<!-- /val -->` and `LAYOUT.clearBottom = <!-- val:layout-clear-bottom -->2<!-- /val -->`:

  ```
  span = 12 − 1 − 2 = 9 rows
  gap  = (span − k · h) / (k + 1)           k = Devices on that side, h = footprint height
  y_j  = 1 + round(gap · (j+1) + j · h)     j = 0, 1, …
  ```

### Holes

```
bottom row, and every cell touching fork() (diagonals too): always a hole

holeChance(r) = 0.60 + (0.12 − 0.60) · (r − 1) / 10      r = row from the bottom, 1…11
```

<!-- holes -->
| Row from bottom | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 (top) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Hole chance | 100% | 60% | 55.2% | 50.4% | 45.6% | 40.8% | 36% | 31.2% | 26.4% | 21.6% | 16.8% | 12% |

### Bugs

Every Mine has `BUG_SPAWN.perMine = 6` Bugs, each hidden in an ordinary bit-rock: never an
encrypted bit-rock, a Device or the port, and never in the bottom `BUG_SPAWN.clearBottom = <!-- val:bug-spawn-clear-bottom -->3<!-- /val -->`
rows. The generator lays every rock first, then shuffles the eligible rocks (in cell-index order)
and hides a Bug in the first 6. Each Bug's Level comes from its rock's Level, and its species is a
50/50 pick between the two at that Level. Placement, species and chip all come from the Bugs' own
seeded stream, `mulberry32(bugSeed(mineSeed(depth)))` with `bugSeed(seed) = seed ^ 0x85ebca6b`
([`mineGenerator.ts`](../packages/shared/src/mineGenerator.ts)), so retuning Bugs never reshuffles rocks or loot.

```
bugLevelFor(L)   = min(9, max(1, round(L)))     (L = the rock's Level)
bugChipCount(B)  = ceil(B · chipsPerLevel + chipsBase) = ceil(B/2 + 1)
```

A Bug appears, stunned, when its rock breaks, standing on the rock's loot Item.

**Bug turns.** Every completed one-cell dwarf step (merges included) runs `bugTurn` once for that
dwarf's Mine ([`bugTurn.ts`](../packages/shared/src/bugTurn.ts)). It has no randomness and no
tunables. The revealed Bugs act in cell-index order, each seeing the moves of the Bugs before it:

```
stunned           → stunned = false, no move
otherwise         d(c) = breadth-first path length from the Bug over holes and Items
                  target = the dwarf with the least d, then the lowest cell index
                  step   = the lowest-index neighbour one cell closer to target along a shortest path
                  step is target's cell → attack { bug, dwarf }, no move
                  no target reachable   → no move
```

A path never passes through rocks, Devices, other Bugs or dwarves, and the Walls and port are not
cells. A Bug carries the Item it steps onto as its own `item` and leaves it on the cell it steps
off.

**Idle Bug turns.** While the game runs in the foreground (each live tick, never in a catch-up),
each Mine counts the game seconds since its last dwarf step. Every `BUG_TURN.idleSeconds = 5` of
them runs `idleBugTurn` once: `bugTurn` with every stunned Bug in `skip`, so stunned Bugs keep
their stun and only the others move and attack. The count is not saved: a page load or a
catch-up starts it again from 0. Source: `BUG_TURN` in [`bugTurn.ts`](../packages/shared/src/bugTurn.ts).

A Bug holds one chip id, picked from the same pool as an encrypted bit-rock's
([§6](#encrypted-bit-rocks), `mineChipPool(depth)` in [`loot.ts`](../packages/shared/src/loot.ts));
defeating it pays `bugChipCount` of that chip ([§12](#12-combat)). A Bug from a save made before
Bugs held chips has none, and pays a chip drawn from `mineChipPool` of its Mine's depth instead,
with the fight's random source. A tap never
harms a Bug: it only shows the Bug's info card. A Mine saved before Bugs has its old foes turned
into revealed, stunned Bugs at `bugLevelFor` of its rock median, each of a random species.
Source: `BUG_SPAWN` and `BUGS` (the roster, fixed, not tunable) in
[`bugs.ts`](../packages/shared/src/bugs.ts).

<!-- bugs -->
| Level | Bugs | Chips when defeated |
| --- | --- | --- |
| 1 | ¿ Typo Locust, ♪ Rubber Duck Herald | 2 |
| 2 | ± Off-by-One Gremlin, ⊖ Buffer Underrun Slug | 2 |
| 3 | ⇄ Endianness Crab, ⍼ Bit-Rot Weevil | 3 |
| 4 | ⍰ Cache Miss Mole, ⧖ Timezone Gremlin | 3 |
| 5 | ⦸ 404 Mantis, ⤼ Dangling Pointer Wasp | 4 |
| 6 | ≋ Memory Leak Leach, ♲ Zombie Process Larva | 4 |
| 7 | ⇶ Race Condition Tick, ⋕ Merge Conflict Crab | 5 |
| 8 | ∿ Heisenbug Moth, ⩶ Dependency Hell Centipede | 5 |
| 9 | ∅ Null Pointer Phantom, ∞ Infinite Loop Beetle | 6 |

### Authored LANs and Tunables

An authored LAN in a Campaign (`mines: [...]`, [`campaigns.ts`](../packages/shared/src/campaigns.ts))
switches off only the **generation Tunables**:

- Hole ratio, jitter, and side/fork placement (`LAYOUT.holesLow`, `LAYOUT.holesTop`,
  `LAYOUT.jitterChance`, `LAYOUT.jitterRows`, `LAYOUT.forkLeftChance`, `LAYOUT.firstSideLeftChance`)
- Rock and Encrypted curves (`ROCK_CURVE`)
- Loot odds, chip stacks, and encrypted counts (`LOOT`)
- Bug spawn counts and exclusion rows (`BUG_SPAWN.perMine`, `BUG_SPAWN.clearBottom`)
- Hardware tier progression (`hardwareFor` / `startTech` from a Theme's ladder ranges)

All live-play Tunables still apply when an authored Mine is compiled and played: **digging**
(`DIG_CURVE`, `LAYOUT.multiRock`), **economy** (`ECONOMY`), **combat** (`COMBAT`, `BUG_SPAWN.chipsPerLevel`,
`BUG_SPAWN.chipsBase`, `BUG_TURN`), **Comm ports** (`COMM_PORT`), and **time away** (`CLOCK`).

---

## 6. Loot

Source: `LOOT` in [`loot.ts`](../packages/shared/src/loot.ts), and the loot picker in
[`mineGenerator.ts`](../packages/shared/src/mineGenerator.ts).

### What an ordinary bit-rock holds

One uniform roll picks the kind:

<!-- loot-share -->
| Kind | Share | Then picks |
| --- | --- | --- |
| bytes | 55% | `byteLoot` below |
| device | 15% | One of this Mine's producing Devices, evenly |
| commPortTech | 5% | This Mine's start technology or the next one (the next only from depth 2), evenly |
| other | 3.5% | A producing model not in this Mine, at most 4 tiers above this Mine's model of that kind (any tier if the Mine has none of that kind). Falls back to bytes if there are none. |
| duplex | 1.5% | 1 Duplex chip |
| cron | 20% | 1 cron job |

fork() chips have no share. Each Mine hides `LOOT.forkChips` = 2–4 of them (evenly), one each
in ordinary bit-rocks picked at random, in place of what those rocks would have held. Encrypted
bit-rocks and Bugs add more, since they draw from `localChipPool` (below), which holds
fork(): over depths 1–200 a Mine holds 8.7 fork() chips in all on average (`npm run mine-stats`
reports it per Mine).

### Byte loot

```
byteLoot(r, depth) = round(120 · 1.5^(r−1) · 1.1^(depth−1))      r = the bit-rock's Level
```

`LOOT.bytes` = `{ base: 120, levelGrowth: 1.5, depthGrowth: 1.1 }`. There is no random spread:
every bytes rock of one Level in one Mine holds the same bytes.

<!-- byte-loot -->
| Rock Level ╲ Depth | 1 | 4 | 5 | 12 | 13 | 28 | 60 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| L1 | 120 | 160 | 176 | 342 | 377 | 1,573 | 33,216 |
| L3 | 270 | 359 | 395 | 770 | 847 | 3,540 | 74,736 |
| L5 | 608 | 809 | 889 | 1,733 | 1,907 | 7,964 | 168,157 |
| L7 | 1,367 | 1,819 | 2,001 | 3,900 | 4,290 | 17,920 | 378,353 |
| L9 | 3,075 | 4,093 | 4,503 | 8,775 | 9,652 | 40,319 | 851,294 |
| L12 | 10,380 | 13,815 | 15,197 | 29,615 | 32,576 | 136,078 | 2,873,118 |

Byte loot depends mainly on the **rock's Level**, with a gentle rise with **depth**.

**Uncovering a multi-rock** pays bytes, no chips, straight into the player's bytes: `multiRock`
of what its cells would pay as separate bytes bit-rocks of its Level (§4 "Hardness of Devices and
ports").

```
multiRockReward(L, cells, depth) = round(byteLoot(L, depth) · cells · multiRock)

buried Device:  L = its Level,  cells = w·h
port / USB:     L = its Level,  cells = portWidth(c)
```

Source: `multiRockReward` in [`loot.ts`](../packages/shared/src/loot.ts). The client works it
out from the Mine definition when the Device is uncovered or the port opened, so it pays in Mines
cached under an older generator too. fork() is never buried, so it never pays. A port pays as a
row of `portWidth(c)` cells (§4). By Footprint, at the default
`multiRock` (<!-- val:layout-multi-rock -->0.75<!-- /val -->):

<!-- uncover-reward -->
| Footprint | LAN | Bytes rocks' worth | L5, depth 5 | L9, depth 13 | L12, depth 28 |
| --- | --- | --- | --- | --- | --- |
| 2×2 | All LANs | 3 | 2,667 | 28,956 | 408,234 |

### Chip stacks

```
chipCount(r)          = ceil(r / 4) + (1 with 20% chance)      model chips: Device, Comm Port Technology
fork(), duplex, cron  = always 1 in an ordinary bit-rock
```

<!-- chip-stacks -->
| Rock Level | 1–4 | 5–8 | 9–12 | 13–16 | 17–20 |
| --- | --- | --- | --- | --- | --- |
| Ordinary stack | 1 (20%: 2) | 2 (20%: 3) | 3 (20%: 4) | 4 (20%: 5) | 5 (20%: 6) |

### Encrypted bit-rocks

```
LOOT.encrypted.perMine         = <!-- val:encrypted-per-mine -->16<!-- /val --> in every Mine (max (MINE_HEIGHT − clearBottom) · maxPerRow = <!-- val:encrypted-max-total -->40<!-- /val -->)
LOOT.encrypted.maxPerRow       = <!-- val:encrypted-max-per-row -->4<!-- /val --> max encrypted bit-rocks per row
LOOT.encrypted.clearBottom     = <!-- val:encrypted-clear-bottom -->2<!-- /val --> bottom rows kept clear of encrypted bit-rocks
LOOT.encrypted.chipsAboveLevel = 3 chips added to the rock's Level
Levels                         = rockLevelCounts(perMine, m), hardest first  m = encryptedMedian(depth), §4
Size                           = rockSize(Level), as for any bit-rock
placement                      = top-down across rows 0..9, hardest in topmost rows (§4 "Placement")
encryptedChipCount(r)          = r + LOOT.encrypted.chipsAboveLevel = r + 3   (table below)
encryptedBytes(r, depth)       = round(1.5 · 120 · 1.5^(r−1) · 1.1^(depth−1))   1.5 × byteLoot at
                                 the encrypted rock's own Level r, rounded once
```

Levels, cells and chip picks all come from the encrypted stream, `mulberry32(encryptedSeed(seed))`
(§5).

<!-- encrypted-chips -->
| Rock Level | 1 | 3 | 5 | 7 | 10 | 15 | 20 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Chips | 4 | 6 | 8 | 10 | 13 | 18 | 23 |

The Encrypted curve starts 2.5 Levels above the Rock curve and climbs faster, so the top encrypted
bit-rocks can be harder than the port. An encrypted bit-rock holds its chips and its bytes
together: breaking it leaves one item, and stepping onto it picks up both.

The chip is picked from `localChipPool`: each producing Device's chip twice, fork() once,
and each Comm Port Technology chip once (`LOOT.localChipWeights`). That makes a Device chip twice as
likely as any one other chip. Bugs draw their chips from the same pool.

---

## 7. Devices

Source: the Device ladder files in [`config/devices/`](../config/devices) (below), and `ECONOMY`,
`deviceRate`, `bufferCap`, `chipsToUpgrade` in [`devices.ts`](../packages/shared/src/devices.ts).

### Device ladder files

Each Device ladder is one YAML file in `config/devices/`, read by
[`loadConfig`](../packages/shared/src/node/loadConfig.ts) and checked by
[`deviceLadders.ts`](../packages/shared/src/deviceLadders.ts) (decision:
[ADR 0007](adr/0007-themes-ladders-and-campaigns-are-install-config.md)). One file holds one Device type:
`cpu`, `dram`, `storage`, `vram`, `coprocessor` or `comm`. A type may have many ladder files, but
the game uses one per type, named in `LADDER_FILE_IN_USE`
([`gameConfig.ts`](../packages/shared/src/gameConfig.ts)) until Themes pick their own: `CPUs`,
`DRAM`, `Storage`, `VRAM`, `Coprocessors` and `CommPorts`. fork() is not in a
file: it stays in code.

```yaml
type: cpu              # the Device type
baseFillRate: 1        # B/s at tier 0, Level 1 (producing types only)
baseBuffer: 300        # Buffer cap in B at tier 0, Level 1 (producing types only)
devices:
  - id: cpu:4004-cpu   # also the chip id; the same device in every file that lists it
    name: "4004 CPU"
    pun: "4 bits of pure ambition."
    tier: 0            # its rung; several devices may share one
    weight: 1          # optional, default 1: its odds among the devices on its tier
    fillRate: 1        # optional: its own B/s at Level 1, in place of the tier's
    buffer: 300        # optional: its own Buffer cap at Level 1, in place of the tier's
```

A Comm ladder (`type: comm`) has no `baseFillRate`, `baseBuffer`, `fillRate` or `buffer`. Each of
its devices, a Comm Port Technology, adds a required `speed` (e.g. `1200 bps`, cosmetic) and may
set `capacity` and `bandwidth` (its own Level 1 values, §8) and `label` (the short name on the
port's label cell; without one the cell shows `RS-232` over the speed). Values are plain numbers in
B and B/s: the game picks display units.

- **Tiers** run from a file's lowest tier up with no gap. A tier asked for outside the ladder is
  clamped to its lowest or highest. Where several devices share a tier, a roll picks one in
  proportion to their weights.
- **Ids are global.** An id is the same device in every file that lists it, and its chips are one
  pool, so its `name`, `pun` and type must match everywhere. Its tier and overrides may differ per
  file.
- **Checks.** The server checks every file at startup, used or not, and refuses to start on a bad
  one, naming the file and the device: a type it does not know, a missing required field, a field
  it does not know or of the wrong kind, a duplicate id within a file, a tier gap, or an id whose
  name, pun or type disagrees with another file.
- **Overrides.** An Install sets `CONFIG_DIR` (the Docker image sets `/config`); a file in its
  `devices/` folder replaces the stock file of the same name, or adds a new one. The files in use
  are hashed into the Mine identity, so changing one is an Update and every Mine is generated
  afresh. The client gets them from the server in `/dmd-env.js`.

### Output

```
fillRate(model)       = the device's fillRate ?? baseFillRate · 2^tier       B/s at Level 1
buffer(model)         = the device's buffer ?? baseBuffer · 2^tier           B at Level 1
deviceRate(model, L)  = fillRate · 1.5^(L−1) bytes per second                L = the Device's Level
bufferCap(model, L)   = buffer · 1.5^(L−1)
```

Every stock file sets `baseBuffer = 300 · baseFillRate` and no device overrides, so a stock
Buffer holds 300 s of its Device's output at every tier and Level.

<!-- kind-rates -->
| Kind | `baseFillRate` (B/s at tier 0, L1) | Ladder length |
| --- | --- | --- |
| CPU | 1 | 13 |
| DRAM | 0.6 | 12 |
| Storage | 0.4 | 13 |
| VRAM | 0.8 | 10 |
| Coprocessor | 1 | 6 |
| fork() | 0 (doesn't produce) | n/a |

- A Device's Level belongs to **that Device in its Mine**, not to its model (ADR 0008): two
  Devices of one model, in one Mine or in two, each have their own. It starts at the Mine's
  starting Level for it (`DeviceDef.startLevel`; every generated Mine leaves it out, so Level 1)
  and goes up only when chips are spent on that Device. fork() is the exception: one Level, game-wide.
- Output fills the Buffer up to its cap, then stops.
- A cron job (1 chip, per Device) empties the Buffer into your bytes each time it reaches its cap.
  Output past the cap carries over into the emptied Buffer, so nothing is lost. Scheduling the
  cron job also collects whatever the Buffer holds at that moment.
- Devices on every Mine in the Chain keep producing, buried ones excepted.
- Collecting needs at least `ECONOMY.minCollect = <!-- val:economy-min-collect -->0.5<!-- /val -->` B in the Buffer.

<!-- device-output -->
| Model | Tier | L1 B/s | L5 B/s | L10 B/s | Buffer at L1 |
| --- | --- | --- | --- | --- | --- |
| 4004 CPU | 0 | 1 | 5.06 | 38.44 | 300 B |
| Z80 CPU | 3 | 8 | 40.5 | 307.55 | 2,400 B |
| 80386 CPU | 6 | 64 | 324 | 2,460.38 | 19,200 B |
| 1 kB DRAM | 0 | 0.6 | 3.04 | 23.07 | 180 B |
| 16 kB DRAM | 3 | 4.8 | 24.3 | 184.53 | 1,440 B |
| 640 kB DRAM | 6 | 38.4 | 194.4 | 1,476.23 | 11,520 B |
| 8″ 80 kB Floppy | 0 | 0.4 | 2.03 | 15.38 | 120 B |
| 5¼″ 360 kB Floppy | 3 | 3.2 | 16.2 | 123.02 | 960 B |
| 3½″ 1.44 MB Floppy | 6 | 25.6 | 129.6 | 984.15 | 7,680 B |
| 2 kB VRAM | 0 | 0.8 | 4.05 | 30.75 | 240 B |
| 64 kB VRAM | 3 | 6.4 | 32.4 | 246.04 | 1,920 B |
| 1 MB SVGA VRAM | 6 | 51.2 | 259.2 | 1,968.3 | 15,360 B |
| 8231 FPU | 0 | 4 | 20.25 | 153.77 | 1,200 B |
| 8231A FPU | 3 | 8 | 40.5 | 307.55 | 2,400 B |
| 80387 FPU | 6 | 64 | 324 | 2,460.38 | 19,200 B |

### Upgrade cost

The same curve serves Devices, fork() and Comm ports:

```
chipsToUpgrade(L) = ceil(2 · 1.5^(L−1))       chips to go from Level L to L+1
```

`L` is the Level of the one Device being upgraded. Chips stay pooled by model (`7 × 4004 CPU
chips`), and the player spends them from one Device's dialog or ⇧ cell.

<!-- upgrade-cost -->
| To Level | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Chips | 2 | 3 | 5 | 7 | 11 | 16 | 23 | 35 | 52 | 77 | 116 | 173 |
| Running total from L1 | 2 | 5 | 10 | 17 | 28 | 44 | 67 | 102 | 154 | 231 | 347 | 520 |

### Which models a Mine has

Each LAN's Theme (`config/themes/<id>.yaml`, `devices:`) names, for each Device type it uses, Comm
included, one ladder file, a tier range `tiers: [from, to]` and optionally `firstMine`, the 0-based
Mine of the LAN from which the type appears. Source: `tierFor` in
[`lans.ts`](../packages/shared/src/lans.ts).

```
n        = lanLength(c) − 1 − firstMine                  (firstMine = 0 when unset)
line     = from + (to − from) · (index − firstMine) / n  (from, when n = 0)
jitter   = floor(rollFor("jitter:<depth>:<type>") · 3) − 1        (−1, 0 or +1)
tier     = clamp(round(line) + jitter, from, to)
absent   when index < firstMine, or the Theme names no ladder for the type
model    = the ladder's model on that tier; where several share it,
           rollFor("tier:<depth>:<type>") picks one by weight
Comm     = the port's starting Comm Port Technology, the same way
```

The tier rises from `from` toward `to` over the LAN, so two Mines in a row may share one, and it
never leaves the range. A Mine holds at most `MAX_PRODUCING_DEVICES` = <!-- val:max-producing-devices -->4<!-- /val --> producing Devices; when
more types are active for a depth, CPU is kept and the remaining slots are picked deterministically
from the rest by `rollFor("slot:<depth>:<type>")`. The loader refuses a Theme whose ladder file is
missing or of another type, or whose range is outside the ladder's tiers. For now every Theme in use
names the same ladder for a type.

<!-- theme-tiers -->
| Theme | Type | Ladder | Tiers | `firstMine` |
| --- | --- | --- | --- | --- |
| `VT-100` | CPU | `CPUs` | 0–4 | 0 |
| `VT-100` | DRAM | `DRAM` | 0–5 | 0 |
| `VT-100` | Storage | `Storage` | 0–4 | 0 |
| `VT-100` | VRAM | `VRAM` | 0–0 | 2 |
| `VT-100` | Coprocessor | `Coprocessors` | 2–4 | 2 |
| `VT-100` | Comm | `CommPorts` | 0–5 | 0 |
| `CGA` | CPU | `CPUs` | 3–6 | 0 |
| `CGA` | DRAM | `DRAM` | 2–7 | 0 |
| `CGA` | Storage | `Storage` | 2–6 | 0 |
| `CGA` | VRAM | `VRAM` | 1–3 | 0 |
| `CGA` | Coprocessor | `Coprocessors` | 2–5 | 0 |
| `CGA` | Comm | `CommPorts` | 2–7 | 0 |
| `EGA` | CPU | `CPUs` | 3–7 | 0 |
| `EGA` | DRAM | `DRAM` | 3–9 | 0 |
| `EGA` | Storage | `Storage` | 2–8 | 0 |
| `EGA` | VRAM | `VRAM` | 2–6 | 0 |
| `EGA` | Coprocessor | `Coprocessors` | 2–5 | 2 |
| `EGA` | Comm | `CommPorts` | 2–5 | 0 |
| `VGA` | CPU | `CPUs` | 4–7 | 0 |
| `VGA` | DRAM | `DRAM` | 4–10 | 0 |
| `VGA` | Storage | `Storage` | 4–10 | 0 |
| `VGA` | VRAM | `VRAM` | 4–8 | 0 |
| `VGA` | Coprocessor | `Coprocessors` | 3–5 | 2 |
| `VGA` | Comm | `CommPorts` | 3–7 | 0 |
| `classic` | CPU | `CPUs` | 2–7 | 0 |
| `classic` | DRAM | `DRAM` | 2–9 | 0 |
| `classic` | Storage | `Storage` | 1–7 | 0 |
| `classic` | VRAM | `VRAM` | 0–4 | 0 |
| `classic` | Coprocessor | `Coprocessors` | 2–6 | 2 |
| `classic` | Comm | `CommPorts` | 1–3 | 0 |

<!-- hardware -->
| Depth | Place | CPU | DRAM | Storage | VRAM | Coprocessor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | LAN 1 #1 | 8008 CPU | 1 kB DRAM | 8″ 80 kB Floppy | n/a | n/a |
| 3 | LAN 1 #3 | 8086 CPU | n/a | 5¼″ 360 kB Floppy | 2 kB VRAM | 8231 FPU |
| 4 | LAN 1 #4 | 8086 CPU | 64 kB DRAM | 5¼″ 360 kB Floppy | n/a | 8231A FPU |
| 5 | LAN 2 #1 | 8088 CPU | 16 kB DRAM | n/a | 4 kB MDA VRAM | 8231 FPU |
| 12 | LAN 2 #8 | 80386 CPU | n/a | 3½″ 1.44 MB Floppy | 64 kB VRAM | 80287 FPU |
| 13 | LAN 3 #1 | 8088 CPU | 16 kB DRAM | 5¼″ 360 kB Floppy | 16 kB CGA VRAM | n/a |
| 17 | LAN 3 #5 | 8088 CPU | 64 kB DRAM | n/a | 16 kB CGA VRAM | 8231 FPU |
| 24 | LAN 3 #12 | 80286 CPU | n/a | 3½″ 1.44 MB Floppy | 256 kB EGA VRAM | 80287 FPU |
| 28 | LAN 3 #16 | 80486 CPU | n/a | 10 MB Hard Drive | 1 MB SVGA VRAM | 8087 FPU |

---

## 8. Comm ports

Source: [`commPort.ts`](../packages/shared/src/commPort.ts), and the Comm ladder in use,
[`config/devices/CommPorts.yaml`](../config/devices/CommPorts.yaml) (its fields: [Device ladder
files](#device-ladder-files), §7).

A Comm port has a Level and a Comm Port Technology, whose tier `T` is its tier on the Comm ladder
(the technology table below). The two set its Comm port capacity and its Bandwidth:

```
commPortCapacity(L, T)  = floor((L + T + 2) / COMM_PORT.capacityDivisor)      dwarves through at once
commPortBandwidth(L, T) = floor((T + 1) · COMM_PORT.bandwidthGrowth^(L − 1))   highest dwarf Level it passes
```

A technology whose ladder entry sets its own Level 1 `capacity` (c) or `bandwidth` (b) uses it
in place of its tier's; no stock technology does:

```
capacity  = c + commPortCapacity(L, T) − commPortCapacity(1, T)  its tier's growth from Level 1
Bandwidth = floor(b · COMM_PORT.bandwidthGrowth^(L − 1))
```

A dwarf passes only if its Level ≤ the Bandwidth and fewer than the capacity are through. A dwarf
that comes back up through the Entry (with duplex) frees its place.

<!-- comm-port -->
| Constant (`COMM_PORT`) | Value | Meaning |
| --- | --- | --- |
| `capacityDivisor` | 2 | Comm port capacity is (Level + tier + 2) over this, rounded down |
| `bandwidthGrowth` | 1.25 | Bandwidth multiplier per port Level |

### Comm port capacity

<!-- comm-port-capacity -->
| Tier | Technology | L1 | L2 | L3 | L4 | L5 | L6 | L8 | L10 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 300 bps Serial Port | 1 | 2 | 2 | 3 | 3 | 4 | 5 | 6 |
| 1 | 1200 bps Serial Port | 2 | 2 | 3 | 3 | 4 | 4 | 5 | 6 |
| 2 | 2400 bps Serial Port | 2 | 3 | 3 | 4 | 4 | 5 | 6 | 7 |
| 2 | 1 Mb Ethernet | 2 | 3 | 3 | 4 | 4 | 5 | 6 | 7 |
| 3 | 9600 bps Serial Port | 3 | 3 | 4 | 4 | 5 | 5 | 6 | 7 |
| 3 | 2 Mb Token Ring | 3 | 3 | 4 | 4 | 5 | 5 | 6 | 7 |
| 4 | 19.2 kbps Serial Port | 3 | 4 | 4 | 5 | 5 | 6 | 7 | 8 |
| 4 | 10BASE-T Ethernet | 3 | 4 | 4 | 5 | 5 | 6 | 7 | 8 |
| 5 | 38.4 kbps Serial Port | 4 | 4 | 5 | 5 | 6 | 6 | 7 | 8 |
| 5 | Fast Ethernet | 4 | 4 | 5 | 5 | 6 | 6 | 7 | 8 |
| 6 | 57.6 kbps Serial Port | 4 | 5 | 5 | 6 | 6 | 7 | 8 | 9 |
| 6 | Gigabit Ethernet | 4 | 5 | 5 | 6 | 6 | 7 | 8 | 9 |
| 7 | 115.2 kbps Serial Port | 5 | 5 | 6 | 6 | 7 | 7 | 8 | 9 |

### Bandwidth

<!-- comm-port-bandwidth -->
| Tier | Technology | L1 | L2 | L3 | L4 | L5 | L6 | L8 | L10 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 300 bps Serial Port | 1 | 1 | 1 | 1 | 2 | 3 | 4 | 7 |
| 1 | 1200 bps Serial Port | 2 | 2 | 3 | 3 | 4 | 6 | 9 | 14 |
| 2 | 2400 bps Serial Port | 3 | 3 | 4 | 5 | 7 | 9 | 14 | 22 |
| 2 | 1 Mb Ethernet | 3 | 3 | 4 | 5 | 7 | 9 | 14 | 22 |
| 3 | 9600 bps Serial Port | 4 | 5 | 6 | 7 | 9 | 12 | 19 | 29 |
| 3 | 2 Mb Token Ring | 4 | 5 | 6 | 7 | 9 | 12 | 19 | 29 |
| 4 | 19.2 kbps Serial Port | 5 | 6 | 7 | 9 | 12 | 15 | 23 | 37 |
| 4 | 10BASE-T Ethernet | 5 | 6 | 7 | 9 | 12 | 15 | 23 | 37 |
| 5 | 38.4 kbps Serial Port | 6 | 7 | 9 | 11 | 14 | 18 | 28 | 44 |
| 5 | Fast Ethernet | 6 | 7 | 9 | 11 | 14 | 18 | 28 | 44 |
| 6 | 57.6 kbps Serial Port | 7 | 8 | 10 | 13 | 17 | 21 | 33 | 52 |
| 6 | Gigabit Ethernet | 7 | 8 | 10 | 13 | 17 | 21 | 33 | 52 |
| 7 | 115.2 kbps Serial Port | 8 | 10 | 12 | 15 | 19 | 24 | 38 | 59 |

### Comm Port Technologies

<!-- comm-port-techs -->
| Tier | Technology | Speed | Chip id |
| --- | --- | --- | --- |
| 0 | 300 bps Serial Port | 300 bps | `comm:serial-300` |
| 1 | 1200 bps Serial Port | 1200 bps | `comm:serial-1200` |
| 2 | 2400 bps Serial Port | 2400 bps | `comm:serial-2400` |
| 2 | 1 Mb Ethernet | 1 Mbps | `comm:ethernet-1m` |
| 3 | 9600 bps Serial Port | 9600 bps | `comm:serial-9600` |
| 3 | 2 Mb Token Ring | 2 Mbps | `comm:token-ring-2m` |
| 4 | 19.2 kbps Serial Port | 19.2 kbps | `comm:serial-19200` |
| 4 | 10BASE-T Ethernet | 10 Mbps | `comm:ethernet-10m` |
| 5 | 38.4 kbps Serial Port | 38.4 kbps | `comm:serial-38400` |
| 5 | Fast Ethernet | 100 Mbps | `comm:fast-ethernet` |
| 6 | 57.6 kbps Serial Port | 57.6 kbps | `comm:serial-57600` |
| 6 | Gigabit Ethernet | 1 Gbps | `comm:gigabit` |
| 7 | 115.2 kbps Serial Port | 115.2 kbps | `comm:serial-115200` |

```
new port         = technology startTech(c), Level 1, no duplex
upgrade          = chipsToUpgrade(L) chips of the current technology
rewire           = chipsToUpgrade(1) = 2 chips of the next technology; the port drops to Level 1
duplex           = 1 Duplex chip, once per port
```

The next technology is one on the next tier; where several share it, the same one every time for a
given technology (a roll hashed from its id, by weight). After the top tier there is none.
The speed is cosmetic. "Tier" is for formulas and code only: the game never shows it.

---

## 9. Sneakernet

```
kept:  bytes, unspent chips, fork() purchase count n (§2)
reset: dwarves → one L1 dwarf;  fork() Level → 1;  the old LAN's Mines are gone, and with them
       every Device Level (and the chips spent on it) and every Comm port Level
```

fork() comes along into the new LAN's first Mine. It drops to Level 1 so it makes dwarves that
merge with the lone L1 dwarf.

The next LAN's Rock curve starts at the handover median (§4), and its hardware follows §7.

---

## 10. Time

<!-- time -->
| What | Value | Source |
| --- | --- | --- |
| Game tick | 100 ms | `CLOCK.tickMs` in `packages/shared/src/clock.ts` |
| Gap between ticks that counts as time away | over 5 s | `CLOCK.maxCatchUpSeconds` in `packages/shared/src/clock.ts` |
| Time away credited at once | at most 12 h | `CLOCK.maxOfflineSeconds` in `packages/shared/src/clock.ts` |
| Welcome-back summary | after more than 10 min away | `CLOCK.welcomeBackSeconds` in `packages/shared/src/clock.ts` |
| Device fill drain after a collect | 500 ms (at once under reduced motion) | `CLOCK.drainMs` in `packages/shared/src/clock.ts` |
| Floater on screen | 1.5 s | `FLOATER.seconds` in `packages/shared/src/floater.ts` |
| Floater rise while on screen | 0.3 of a cell's height | `FLOATER.riseCells` in `packages/shared/src/floater.ts` |
| Collect minimum | 0.5 B | `ECONOMY.minCollect` in `packages/shared/src/devices.ts` |
| Dev fast-forward | `?speed=N` multiplies every tick, except held-key walking (real time); Dev mode only (`npm run dev`, or a server with `NODE_ENV=development`) | `speedFromQuery` in `apps/client/src/state/simulation.ts`, passed to `initSimulation` at startup |

Time away (a reload, a hidden tab, a resumed page) is credited in one catch-up, from the saved
`lastSimulatedAt`, using the live rules event by event (see DESIGN.md, Time away). Time below 0
counts as 0. Strikes come every `DIG_CURVE.strikeSeconds` for everyone at once, so a target struck
by dwarves doing `D` bytes a Strike together breaks after `ceil(remaining / D)` Strikes. Device
output is the same as live: a Buffer fills to its cap; a cron job earns every full Buffer and
leaves the remainder. A Device uncovered during the catch-up produces from that moment on.

Updates (see DESIGN.md, Updates) are operational, not game rules: `UPDATES` in
[`updates.ts`](../packages/shared/src/updates.ts) sets how often a visible page checks for a new
deploy (`checkMinutes`, <!-- val:updates-check-minutes -->60<!-- /val -->) and how long a remodelled Mine waits for the new build before the
pop-up offers Reload (`mismatchWaitSeconds`, <!-- val:updates-mismatch-wait-seconds -->10<!-- /val -->).

Bytes are displayed with 1024-based units (`1536 → "1.5 kB"`), in
`apps/client/src/game/format.ts`.

### Pace simulator

`npm run pace-sim` ([`scripts/pace-sim.ts`](../scripts/pace-sim.ts)) plays Mines `from..to` as a
continuous chain per strategy, using the real client game loop and actions in Node, on Mines from
the server's generator, in fixed `CLOCK.tickMs` steps. Each strategy starts fresh on `from` (one
L1 dwarf, no bytes or chips, `fork()` and every Device at Level 1) and carries dwarves, bytes,
chips, `fork()` Level, and `dwarvesBought` across Mines. `--seeds N` (default `10`) runs each
chain over deterministic combat seeds `mulberry32(def.seed + k)` (`k = 0 .. N - 1`). Each Mine
stops at `PACE_SIM.capSeconds` ("did not finish") or if permanently stuck behind a Comm port, which
stops that seed's chain. The target for Mine 1 is about 60 minutes, ending with two L3 dwarves or
one L4; the simulator reports numbers and doesn't check them against it. Its summary table and
per-Mine breakdown are sorted by strategy first and depth ascending, and each per-Mine breakdown
entry reports the Mine's `def.seed`, the Comm port's max capacity and Bandwidth, combat losses
(levels lost and last-dwarf reboots), and indented per-chip-type counts gained from both Item
pickups and Bug defeats alongside chips used for Device upgrades.

The player does one thing at a time while the game keeps ticking, each taking the time below, and
always does the first thing it can, in this order:

1. send idle dwarves in the deepest Mine to work, strongest first, by the strategy;
2. merge two idle dwarves of the same Level (one walks onto the other);
3. fork() a dwarf whenever it can afford one;
4. collect a Buffer that is full, or that pays for the next fork(), across any Mine in the current LAN;
5. tap an Item to pick it up;
6. upgrade a Device with chips: fork() first, then the highest-output Device;
7. once a Comm port is uncovered, apply affordable Comm port rewires (preferred) or upgrades.
   Duplex and cron jobs are skipped.

When a Comm port (`exit.kind === 'port'`) is uncovered and `depth < to`, the simulator snapshots
the dwarves on hand, applies affordable rewires/upgrades, and walks the strongest fitting dwarves
(within Bandwidth and Capacity) through `stepIntoExit()` into `depth + 1`. If zero dwarves fit, it
keeps playing until one crosses, `PACE_SIM.capSeconds` is hit, or the Mine is permanently stuck (no
rocks, Bugs, or Items remain and `fork()` Level exceeds Bandwidth). When a USB port
(`exit.kind === 'usb'`) is uncovered, it calls `sneakernet(depth)` if `depth < to`, or stops if
`depth === to`.

An action takes effect when the player starts it; its time is how long before the player can start
the next one. A dwarf is idle when it is neither walking nor mining what the player last sent it
to (a dwarf that has moved on to whatever is next to it, as the game does, counts as idle). Two
idle dwarves of the same Level are kept for step 2 rather than sent to work, so they merge as soon
as both are idle. An idle dwarf with nothing it can reach takes over from a weaker dwarf: the
weaker one is moved to the nearest free cell out of the way and kept off its target for
`benchMs`. Without that, a weak dwarf mining the port from the only cell under it can hold up the
whole Mine.

The strategies (ties go to the lowest cell index; Bugs block every path, and no strategy seeks a
fight, but a dwarf walking past a Bug fights it as in the game, and Bugs take idle Bug turns as in
the foreground game, with dice seeded from the Mine's seed, `mulberry32(def.seed)`, so runs stay
deterministic):

- `nearest`: the closest minable cell by walking distance.
- `port-rush`: the next cell on the cheapest dig path to the port, where a bit-rock costs its
  remaining bytes and holes and Items cost nothing. Extra dwarves take cells next to that path.
- `hardware-first`: the same toward the nearest buried Device, until none are left, then
  `port-rush`. A buried goal's distance counts the cells to walk or dig through to reach it.

<!-- pace-sim -->
| Simulated player | Time | Source |
| --- | --- | --- |
| Tap an Item | 500 ms | `PACE_SIM.itemTapMs` in `packages/shared/src/pace.ts` |
| Collect a Buffer | 500 ms | `PACE_SIM.collectMs` in `packages/shared/src/pace.ts` |
| fork() a dwarf | 500 ms | `PACE_SIM.forkMs` in `packages/shared/src/pace.ts` |
| Upgrade a Device | 500 ms | `PACE_SIM.upgradeMs` in `packages/shared/src/pace.ts` |
| Send a dwarf to a target, or to merge | 1000 ms | `PACE_SIM.sendMs` in `packages/shared/src/pace.ts` |
| Keep a moved-aside dwarf off its target | 30 s | `PACE_SIM.benchMs` in `packages/shared/src/pace.ts` |
| Stop a run ("did not finish") after | 24 h of game time | `PACE_SIM.capSeconds` in `packages/shared/src/pace.ts` |

Output is a compact Markdown table (one row per depth and strategy: Port time with mean and min–max
range plus DNF count when `seeds > 1`, Fights, Crashes, Levels lost, Bought, Bytes earned, and
Busy %), followed by total chain time per strategy and a per-depth/strategy breakdown of dwarf Levels
at port uncover, Comm port tech/Level and upgrade/rewire status, dwarves sent through, and chip
upgrades per Device. `--log` prints seed 0's timeline of forks, merges, crashes, upgrades, and
Devices uncovered.

---

## 11. Balance notes

These are things the formulas show when you lay them side by side. They're observations, not
decisions. Change the tuning in `packages/shared`, then update this page.

1. **Hard rocks pay less per byte dug.** Byte loot grows ×1.5 per rock Level, while rock size
   grows ×2.4 and bends steeper. On depth 1 an L1 rock pays back its whole 120 B size, an L3 rock
   270 B of its 824 B, and an L7 rock 1,367 B of its 111,850 B. Depth adds only ×1.1 per Mine, and
   it keeps going across a Sneakernet while the Rock curve drops back, so LAN 2's first Mine (depth 5,
   median 3.75) pays 395 B for an L3 rock, against 270 B on depth 1.
2. **Early byte loot helps buy the first dwarves.** On depth 1 a bytes rock pays 180 B to 405 B
   for under a minute to 7 minutes of digging (an L2 to L4 rock for one L1 dwarf), so one rock
   pays for the first extra dwarf (50 B) and the next few. Each encrypted bit-rock adds 1.5 times
   a bytes rock of its own Level to its chips. The 4004 makes 1 B/s on its own, so a rock is worth
   minutes of a Device's output early on.
3. **Merging gains a little digging power.** Two L1 dwarves strike 12 B/s together, while the L2
   they merge into strikes 12.6 B/s (×1.05 per merge). Merging is never a loss, and it also pays
   through per-rock speed, fewer bodies to pass through low-capacity Comm ports, and getting under a
   Comm port's Bandwidth. Raising fork()'s Level adds to that, because a fork() dwarf costs the same at
   any Level.
4. **Upgrades return the same on every Level.** Each Device Level costs ×1.5 more chips and gives
   ×1.5 more output. A newer model doubles base output for every tier it climbs. DRAM climbs a
   tier every Mine, so new models soon matter more than Levels.
5. **DRAM and storage reach the end of their ladders on long LANs.** At depth 17 (LAN 3 #5) DRAM is
   64 kB DRAM, and at depth 24 (LAN 3 #12) storage is 3½″ 1.44 MB Floppy. The ladders need more models,
   or the pace needs to slow down.
6. **Bug chips scale with Level, up to Level 9.** A Bug pays `ceil(B/2 + 1)` chips, from 2 at
   Level 1 to 6 at Level 9, for that Mine's own Devices, fork() or Comm Port Technologies. Bugs stop at
   Level 9 while the Rock curve keeps climbing, so deep Mines' Bugs pay the same 6 chips.
7. **The first Comm port is tight.** LAN 1 starts on 300 bps Serial, whose Bandwidth at Level 1 is
   L1, with room for 1 dwarf: it passes an L2 dwarf only from Level 5 (17 chips of upgrades), or
   after a rewire to 1200 bps (2 chips), which passes L2 at Level 1. Each tier adds 1 to the
   Bandwidth at Level 1 and half a dwarf of capacity, so rewiring soon beats upgrading early on,
   while Levels compound ×1.25 and win deeper in.
8. **Chips spread thin across Devices, and Sneakernet takes the Levels back.** Since a Level
   belongs to one Device (ADR 0008), chips found for a model raise one Device, not every copy of it,
   and a newer Mine's Device of the same model starts again at Level 1. At Sneakernet every Device
   Level goes with the old LAN, and only unspent chips carry over, so spending early buys output for
   this LAN only. The pace simulator plays one fresh Mine at a time, so it doesn't see either effect.

---

## 12. Combat

Source: `COMBAT`, `combat` and `combatOdds` in [`combat.ts`](../packages/shared/src/combat.ts); the
client resolves attacks in [`actions.ts`](../apps/client/src/state/actions.ts) (`fight`).

<!-- combat-params -->
| Constant | Value | Meaning |
| --- | --- | --- |
| `dieSides` | 20 | Die sides (`dN`) |
| `levelWeight` | 2 | Attacker bonus per Level over defender |
| `fumbleMargin` | 10 | Fumble if total ≤ defender roll − `fumbleMargin` |
| `advantage` | 1 (on) | Roll twice and keep higher when `1` |

```
attacker total = max(dN, dN) + levelWeight · (attacker Level − defender Level)
                 (one dN when advantage = 0)
defender roll  = dN

Win     if total > defender roll
Fumble  if total ≤ defender roll − fumbleMargin
Hold    otherwise
```

The attacker is whoever started the attack: the dwarf that stepped next to a Bug or bumped into
it, or the Bug whose move would have entered the dwarf's cell. Dice come from an injected random
source: `Math.random` in the game, scripted or seeded in tests and the pace simulator. They are
drawn in order: the attacker's die (or two), then the defender's.

```
Win     → the defender loses: a Bug is defeated and pays bugChipCount(B) = ceil(B/2 + 1) chips;
          a dwarf loses 1 Level
Fumble  → the attacker loses 1 Level; a Bug at Level 0 is defeated and pays bugChipCount of its
          Level before the fumble
Hold    → nothing
a dwarf below Level 1 crashes (removed; if none are left, a free L1 dwarf at the first Mine's Entry)
```

Odds of each result by the attacker's Level lead, from every roll (`combatOdds`):

<!-- combat-odds -->
| Attacker − defender Levels | Win | Hold | Fumble |
| --- | --- | --- | --- |
| −4 | 26.7% | 47% | 26.4% |
| −3 | 35.3% | 46% | 18.7% |
| −2 | 44.5% | 42.8% | 12.7% |
| −1 | 54.2% | 37.7% | 8.1% |
| 0 | 64.1% | 31.1% | 4.8% |
| +1 | 73.6% | 23.8% | 2.6% |
| +2 | 81.3% | 17.6% | 1.1% |
| +3 | 87.3% | 12.3% | 0.4% |
| +4 | 91.9% | 8.1% | 0.1% |

A Floater shows each result for `FLOATER.seconds` real seconds (a display tunable, not a rule;
see §10).
