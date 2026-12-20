# Data Mining Dwarves: Game Design

This is the working design. Anything marked **(assumption)** fills a gap in the spec and should be
confirmed or corrected. Every tunable number lives in `packages/shared`, so balancing changes data,
not code. **The formulas and numbers are in [`FORMULAS.md`](FORMULAS.md)**; this page describes the
rules in words.

**Limits and feel targets.** Numbers about what a generated Mine holds come in two kinds. A plain
number or range ("6 Bugs", "2 to 6 chips") is a **limit**: every Mine keeps to it. A number
marked "about", "on average" or "in N% of Mines", or given as odds (a chance per rock), is a
**feel target**: it is tuned by playtesting so the game feels right over many Mines, and single
Mines land either side of it. Curve shapes (the Rock curve), the placement swap and hole
percentages are neither. Keep that wording exact: the tests depend on it (`CODING_STANDARDS.md`).

## Core loop

1. **Dwarves dig bit-rocks.** Dig time is an equation of dwarf Level vs. rock Level (below).
2. **Bit-rocks drop loot:** usually **bytes** (the currency), sometimes **chips**. A chip belongs to
   a specific device model, such as a "4004 CPU chip" or an "8 kB DRAM chip". Chips can be for
   devices that aren't in the current Mine, like an 80286 chip in an early Mine.
3. **Devices are buried in each Mine:** a CPU socket, a DRAM slot, a storage drive, VRAM, a
   coprocessor, the Comm port (or a USB port on a LAN's last Mine), and peripherals. You have to dig
   them out first.
4. **Uncovered devices produce bytes** into a buffer. The player has to **tap to collect** them,
   and the buffer has a cap **(assumption)**, so ignoring a device wastes output.
5. **Chips work like cards.** Chips are held per model; spending N of them on one Device of that
   model raises that Device's **Level**. It's still a 4004, but it produces more bytes.
6. **Automation** comes from a special drop: a **cron job** chip. Applying one to a device makes it
   collect its own output: the Device still fills its **Buffer**, and each time the Buffer is full the
   cron job empties it into your bytes, carrying any overflow into the emptied Buffer.

## Mine layout

Terms are defined in `GLOSSARY.md`. The layout is built for portrait phones and thumbs.

- A **Mine** is a fixed **8 × 12** grid. Cells sit flush against each other, like a text-mode
  screen.
- The frame around the grid is the **Wall**.
  - The **Entry** is a 1-cell stretch of the **bottom Wall**, in the column beside fork()'s
    reserved spot, so fork() never blocks it. Dwarves arrive on the cell just inside it.
  - The **Comm port** (or the **USB port** on a LAN's last Mine) is a stretch of the
    **top Wall**, 2 cells wide on LAN 1, 3 on LAN 2 and 4 after that, inset at least 1 cell
    from each corner in generated Mines. It's visible from the start.
  - Dwarves in the top row dig into the port as one mass. Once it's open, they walk up into it to
    go through. With duplex installed, a dwarf walks down into the Entry to go back up the Chain.
- The **Chain grows upward**: the newest Mine is at the top of the page, and you scroll down to
  older Mines.
- **Generation order:** fork()'s reserved spot, then the Entry beside it, then the producing Devices, then holes, then the
  encrypted bit-rocks, then the ordinary bit-rocks (the Rock curve over the cells left, then the
  placement swap), then fork() chips, then Bugs.
- **Holes:** the bottom row and the cells around fork() start empty. From row 2 up, 60% of cells
  start as holes, falling steadily to 12% in the top row. Holes are just empty cells.
- **Bit-rock Levels** follow the **Rock curve**: a bell curve (binomial, 7 Levels wide, about ±1.2 Levels) around
  the Mine's median Level. Holes, Devices and the encrypted bit-rocks come first, and the curve
  shares Levels out among the ordinary rocks that remain.
- **The median climbs a quarter Level every Mine**, smoothly: a fractional median blends the
  curves either side, so each Mine is a little harder than the last. After Sneakernet the next LAN
  starts **a quarter of the way up** the previous LAN's first-to-last range, since the player
  is rebuilding from one dwarf. With 4, 8, 16… Mines per LAN the medians run 3 → 3.75, then
  3.2 → 4.9, then 3.6 → 7.4. The very first Mine already spreads over rock Levels 1–6, so its
  port and buried Devices take a long while for a lone L1 dwarf.
- **Generator version:** Mines are cached forever on the player's device, under a URL and cache
  name that include the generator's version (`26`) and a hash of any tunable overrides and of the
  config files in use (the Device ladders and Themes). Any change to what a depth generates bumps the version. The port's position has its own random stream, so retuning never
  moves it under a saved Mine.
- **One Mine format and Campaigns:** the generator, player saves and authored Campaigns all share
  one Mine format (`AuthoredMine`): a `grid` block (one line per row: `#` wall, `P` port, `E`
  entry, `.` hole, `r` rock, `e` encrypted rock, `B` hidden Bug, `D` Device footprint, `F` fork()
  spot), `cells` keyed by `x,y` (each rock's Level and loot, and each Bug's type, Level and chip),
  the producing `devices` (each with optional starting `level`, default 1), the `port` (its
  technology id and optional `level`, or `usb` on a LAN's last Mine), and an optional Mine `name`.
  Campaign files live in `config/campaigns/<id>.yaml` with metadata (`id`, `title`, `description`,
  integer `version`, optional `availableFrom`/`availableUntil`, optional `end`) and an ordered list
  of LANs, each with a `theme`, optional `forkLevel` and `next`, and either `mines: N` (generated)
  or `mines: [...]` (authored). For now the game still plays procedurally from
  `config/procedural.yaml`; a Campaign picker, leaderboards and seasonal Campaigns come later.
- **Played Mines keep what they were generated with.** The save holds each played Mine in the
  shared Mine format alongside what has happened in it since, and restoring compiles it back from
  the save with no request to the server (so played Mines restore offline too). A change to the
  generator or a tunable applies only to Mines not yet opened (a Mine opens when the port above the
  one before it is broken through).
- **Save format:** a save records its format (`SAVE_FORMAT = 4`). A save in any other format, older or newer, starts
  a fresh game, with a one-line notice saying so. Saves are never converted between formats: the
  format changes only when a change leaves old saves unreadable, mostly during development.
- **Placement:** ordinary rocks are sorted easiest at the bottom to hardest at the top, then each
  one has a 50% chance to swap with another ordinary rock in the same row or the next one up or
  down, so the layers aren't perfectly stratified. Encrypted bit-rocks never swap.
- **Loot odds** for ordinary bit-rocks: 58% bytes, 24% chips for this Mine's producing Devices,
  6% chips for this Mine's Comm Port Technologies, 9% chips for models elsewhere, 1.5% duplex, 1.5% cron.
- **Byte loot** comes mainly from the rock's Level: 120 B for a Level 1 bytes rock on the first
  Mine, ×1.5 for each Level above that, and ×1.1 for every Mine after the first. There is no
  random spread.
- **fork() chips:** every Mine hides 2 to 4 of them in ordinary bit-rocks, one each in rocks
  picked at random. Encrypted bit-rocks and Bugs can hold fork() chips too, sometimes several
  at once, so a Mine holds about 91 of them on average.
- **Chip stacks:** a model chip comes as a stack that grows with the rock's Level, sometimes with
  one extra. In an ordinary bit-rock, fork(), duplex and cron chips come one at a time. With the
  encrypted bit-rocks and Bugs below, the first two LANs hold about 41 chips per
  producing Device per Mine.
- **Encrypted bit-rocks** (the treasure chests): **16 in every Mine** by default (tunable up to 40),
  with Levels from the **Encrypted curve**: the Rock curve's bell around its own median, which
  starts 2.5 Levels above the Rock curve's and climbs a little faster (1.1 a Mine). They are
  distributed top-down across the top 10 rows (keeping the bottom 2 rows clear), up to 4 per row,
  the hardest in the topmost rows, each in a random column of its row, and never swap. A row with
  no room or at the per-row cap spills down to the next eligible row. Each
  holds chips equal to its Level plus 3 (tunable), usually for
  this Mine's Devices, and 1.5 times the bytes of a bytes rock of its own Level as well.
- **Rocks show only a tiny Level number**, and what's inside is a surprise. The glyph wears down
  (▓ → ▒ → ░) as it's dug.
- **Dig bar:** while at least one dwarf is digging a bit-rock, an encrypted bit-rock, a buried
  Device or the Comm/USB port, a thin bar in the Theme's ink colour runs along the top edge of
  the cell (clear of the tiny Level number). Its width is the bytes left over the initial size, so
  it shrinks toward the left as the combined Strikes of every dwarf on it land. A buried Device
  has one bar, along the top edge of its top row and as wide as the whole Device; the port has
  one bar across all of its Wall cells. The bar goes once no dwarf is digging it, even half-dug;
  the wear glyph still shows the damage.
- **Hardness:** the port has the hardest Level on the curve, and buried Devices have the
  second-hardest.
- **Size:** a buried Device's Size is `multiRock` of its Footprint's rock Sizes at its Level, and
  the port's is `multiRock` of its width's rock Sizes at its Level (FORMULAS.md §4).
- **Bugs:** up to 6 in every Mine, each hiding in an ordinary bit-rock picked at random: never an
  encrypted bit-rock, a Device or the port, and never in the bottom 3 rows. A hidden Bug is
  invisible: its rock looks and digs like any other. When the rock breaks, the Bug appears in
  that cell, **stunned**. Each is one of 18 species on the roster, two at each Level 1 to 9
  (`npm run formulas` lists them in FORMULAS.md). A Bug's Level is its rock's Level, capped at
  9, and its species is a 50/50 pick between the two at that Level. Each holds one chip, picked
  like an encrypted bit-rock's; defeating a Bug of Level B pays `ceil(B/2 + 1)` of it. A
  species' description is flavour only: every Bug follows the same rules.
- **A Bug's rock still drops its loot.** The Item lies under the Bug, out of reach: no tap or
  dwarf can pick it up while the Bug stands on it. It stays on the cell when the Bug moves off
  or is defeated, and is picked up as usual from then on.

## Devices in the Mine

- Devices are mounted **flush against the left and right sides**, alternating, and stay out of the
  top row and the bottom 2 rows.
- **Footprint** is 2×2 on every LAN (Authored Mines may still specify other Footprints).
- **fork()** is a 2×2 in a bottom corner. It's **uncovered and usable from the start**. There is
  only one fork(), and it travels with the dwarves (ADR 0008):
  - Every Mine reserves fork()'s spot beside its Entry: a 2×2 in the bottom corner next to the
    Entry's column, with the cells around it starting as holes.
  - fork() is only in the **deepest Mine a dwarf has reached**. It moves there when the first
    dwarf comes through a Comm port into a new Mine. Its cells in the Mine it left become open
    floor that dwarves and Bugs can walk on; a Mine not yet reached shows its spot as open floor.
  - New dwarves appear on the free cell nearest the Entry in fork()'s Mine (ties go to the lowest cell);
    if there's none, the purchase is refused before you pay.
- A buried Device is one mass. Any dwarf next to any of its cells digs it, and it's uncovered all
  at once. Uncovered Devices are **solid**: dwarves walk around them.
- **Uncovering pays bytes.** The strike that uncovers a buried Device pays bytes straight into
  your bytes, no chips: `multiRock` (0.75) of what its Footprint's cells would pay as bytes
  bit-rocks of its Level at that depth (FORMULAS.md §6). A **Floater** with the amount rises from
  its upgrade (`⇧`) cell, where its tiny Level was, and the ticker reads
  `Uncovered: <name>! +<bytes> <pun>`. It pays in Mines cached before this rule too. fork() is never
  buried, so it never pays.
- **Cells:**
  - The **Collect button** (`⇩`; `⑂` on fork() for "buy a dwarf") and the **upgrade** spot (`⇧`,
    with the Level as a tiny number) are on the side facing the middle of the Mine, collect lowest.
  - Tapping upgrade spends chips right away, or flashes how many are still needed.
  - The **label** cells show the kind and model (CPUs show `⚙`, coprocessors show `⛮`, DRAM shows `▤`,
    and VRAM shows `▦`, filling their cell; storage shows its text kind label `DISK`); fork()'s show `🯅`, filling
    its cell, and the
    next dwarf's price (`50 B`, `63 B`, … `1.11 kB`), dimmed while you can't afford it; a wide
    price wraps in its cell, the number above the unit, and above 200 of a unit it keeps one
    decimal (`896.8 kB`). Tapping one opens the **Device's dialog** (details, collect, upgrade,
    automate). Tapping a buried Device opens nothing, only a ticker hint.
  - Keyboard: **E** collects from a Device next to the selected dwarf.
- **Dialogs:** tapping a Device's label or the Comm/USB port opens its dialog over the page.
  It's modal: the Mine is dimmed and can't be tapped, but the game keeps running. Only one is open
  at a time. It stays open after an action and updates live. Escape, ✕ or tapping the dimmed
  backdrop closes it. While it's open the game keys rest, and Escape closes only the dialog. It
  wears the Theme of the Mine it came from. The Entry has no dialog. Neither the Device nor the
  port is highlighted while its dialog is open: there's nothing more to do with it once tapped.
- Every producing Device **fills like a tank** as its Buffer grows: one level (Buffer over its
  cap) across the whole Device, rising smoothly from the bottom row and dropping from the top, so
  no part of the Device is ever out of step with another. The empty part is the faint Device
  background and the filled part a little stronger. Each time a Device is collected (Collect, its
  dialog, the E key, or a cron job emptying a full Buffer), the fill drains from where it is to
  empty over half a second, and only then follows the Buffer again, rising from empty; what the
  Buffer does meanwhile doesn't show until the drain ends. Reduced motion empties it at once.
  Automated Devices fill and drain too; fork() produces nothing and doesn't fill.
- When a Device with no cron job is **completely full**, its Collect button pulses on a
  1.5-second ease-in-out cycle (375 ms dim, 375 ms pause, 375 ms brighten, 375 ms pause). Reduced
  motion turns the pulse off.

## Look

- Each LAN wears a **Theme**: a display era's look (VT-100, then CGA, EGA, VGA…). A Theme's look
  **never changes a rule**: colour never touches loot or Bugs. A Theme also picks which Device
  ladders and tiers its Mines draw from (Devices and hardware progression).
- Themes are data, not code: `config/themes/<id>.yaml` and `<id>.css`, the file name being the
  Theme's id, with fonts in `config/themes/fonts/`. An Install can override any of them, as it can
  the Device ladders (ADR 0007). The server refuses to start on a bad Theme file, naming it. A
  Theme's YAML holds:
  - `name`, its display name.
  - `font`, a font stack: the retro face first, then `DMD Unifont` and Noto Emoji as fallbacks.
    `fonts` lists the font files it ships, each with the licence that lets it be redistributed.
  - `inks`, named colours: VT-100 has `normal` and `bold`; a 16-colour era names its 16. The page
    sets each as the CSS variable `--ink-<name>`.
  - `glyphs`, every character the Mine is drawn with: the rock and encrypted bit-rock wear lists
    (untouched → nearly dug out), the Item, the dwarf's frames, the Wall pieces, the port's ends
    and fill, and the collect, spawn and upgrade marks, plus an optional glyph per Bug species
    (others keep their own). A glyph is bare text, or `{ ch, ink, bg }` naming the inks it is
    drawn in.
  - Optional `palettes` (ink maps laid over `inks`) and `mineNames`: each generated Mine picks one
    of each at random.
  - `devices`: for each Device type it uses, Comm included, one ladder file and its `tiers`.
  - `strings`, reserved for UI wording; nothing reads it yet.

  The CSS holds the look only (scanlines, glow, bleed, fonts), scoped under `.theme-<id>`.
- **VT-100**, the first LAN's Theme, is a green phosphor terminal: **everything inside the Mine is
  phosphor green**, with only brightness varying. **No emoji**; any other character in the Basic
  Multilingual Plane is fine. LAN 2 wears `CGA`, LAN 3 wears `EGA`, LAN 4 wears `VGA`, and LAN 5+
  wear the `classic` placeholder.
- Dwarves **dance** through the Theme's glyph frames while mining. The **selected dwarf blinks**
  like a cursor; it's the only thing in a Mine shown as selected.

## Rocks and digging

Bit-rocks have a **size in bytes** that grows with their Level. Each Strike of a dwarf's pick (one
per second) removes a fixed amount that grows with the dwarf's Level, more slowly than rocks
grow, and each rock Level is a little steeper than the one before. Digging is idle-game slow:
the curve is fitted to our own pacing targets, from seconds for an L1 rock to hours for an L7.
The curves and targets are in [`FORMULAS.md` §1](FORMULAS.md#1-digging).

| Dwarf vs. rock | Time |
| --- | --- |
| L1 vs. L1 | 20 s |
| L1 vs. L5 | about 20 minutes |
| L1 vs. L7 | about 5 hours |

A merged dwarf digs a little more than twice as fast as either dwarf it was made from. The full
grid and the pacing targets are generated in [`FORMULAS.md` §1](FORMULAS.md#1-digging).

**Up to 4 dwarves can work the same rock at once**, one on each side. Their strikes add up. A
rock keeps its remaining size if the dwarves leave. The constants are in `DIG_CURVE`
(`packages/shared/src/digging.ts`).

## Moving dwarves

- Each dwarf **stands on a cell**, one dwarf per cell, and **only moves when the player moves it**.
- **Desktop:** WASD or the arrow keys move the **selected dwarf** a cell, wherever keyboard focus
  is (except in a text field). E collects from a Device next to it. A mouse drag walks the dwarf to
  where you drop it.
  - Tapping, clicking or Tabbing to a dwarf selects it. Tab keeps normal browser order, so it also
    reaches the page's other buttons.
  - The selection stays through clicks elsewhere. Escape clears it (unless a dialog is open:
    then Escape just closes the dialog).
  - After a merge, the merged dwarf is selected.
  - A selected dwarf that changes Mines stays selected, and the page scrolls to keep it in view.
  - Holding a key walks at the normal pace, then mines the first rock it bumps into.
- **Walking pace:** one cell every **333 ms**, for drags and held keys alike.
- **Tablet and phone:** tap and drag a dwarf to walk it there.
- **Orthogonal only. Nothing moves or mines diagonally.**
- Moving **into a rock** (key or drag) forces the dwarf to mine that rock. Dropping a dragged dwarf
  on a rock walks it next to the rock and starts mining.
- When a rock breaks, the dwarf **starts on the next adjacent rock by itself**. Odd-Level dwarves
  check **W, A, S, D** (up, left, down, right) and even-Level dwarves check **D, S, A, W**.
- A broken rock **leaves its loot (bytes or a stack of chips) on the floor** as an Item. Dwarves
  never pick things up on their own. The player picks an Item up by **tapping or clicking it**
  (or Tabbing to it and pressing Enter or Space), or by moving a dwarf onto it. A tap needs no
  dwarf nearby, and it leaves the selected dwarf where it is.
- Moving a dwarf **onto a same-Level dwarf merges them** into one dwarf of the next Level. A
  different-Level dwarf blocks the way.
- Bugs block cells: a dwarf can't walk into one. Trying to (by key, or a drag dropped on the
  Bug) is an **attack** instead (see Bugs and combat). **Tapping or clicking a Bug** (or Tabbing
  to it and pressing Enter or Space) shows its info card: its name, Level and description. A tap
  never attacks.
- **Bugs move when dwarves do.** Each completed one-cell step by any dwarf, including the step
  that merges, is one **Bug turn** for that dwarf's Mine only. A drag of 5 cells is 5 Bug turns.
  Bumping into something, digging and catch-up are never Bug turns. On a turn, the
  revealed Bugs act one at a time in cell-index order:
  - A **stunned** Bug shakes off its stun instead of moving.
  - Any other Bug takes one orthogonal step along the shortest walkable path to the nearest
    dwarf, by path length. Ties go to the lowest cell index: first between dwarves, then between
    equally short steps.
  - Bugs walk through holes and over Items. They can't enter rocks, Devices, the Walls, the port
    or another Bug's cell, and they can't walk through a dwarf. A Bug with no path stays put.
  - A Bug whose step would enter a dwarf's cell stays put instead: that is a Bug **attack**.
  - A Bug that fought during this step (below) sits the turn out: no move, and a stunned Bug
    stays stunned.
  - A Bug never picks an Item up. Stepping onto one, the Bug stands on it (as on its rock's loot)
    and it is out of reach; when the Bug steps off, the Item stays on the cell it left.
- **Bugs also move when dwarves stand still.** While the game is in the foreground, a Mine
  with no dwarf step for **5 seconds** takes an **idle Bug turn**, and another every 5 seconds
  after, until a dwarf steps there again (which starts the count over). An idle Bug turn is an
  ordinary Bug turn, attacks included, except that stunned Bugs sit it out and stay stunned: only
  a dwarf's step shakes a stun off. So a Bug no longer trails a lone dwarf at a distance: it
  closes in once the dwarf stops, even to dig. A hidden tab, a closed game and catch-up take no
  idle Bug turns. The wait is the `BUG_TURN` tunable.

## Bugs and combat

Dwarves and Bugs fight. An **attack** starts in one of three ways:

- a dwarf completes a step onto a cell next to a Bug (the step that merges counts, for the merged
  dwarf): it attacks each Bug next to it, one at a time in cell-index order;
- a dwarf tries to move into a Bug's cell: a **bump**, by key or by a drag dropped on the Bug (the
  dwarf walks next to it first). A bump is not a Bug turn;
- a Bug's move would take it into a dwarf's cell (see Moving dwarves).

A tap never attacks, and nothing fights during a catch-up. Within one dwarf step the dwarf's
attacks come first, then the Bug turn; a Bug that fought during the step skips its move.
Arriving in a Mine through a port or the Entry is not a step, so it starts no attack.

**The roll.** The attacker always has **advantage**: it rolls two d20 and keeps the higher, then
adds 2 for each Level it has over the defender (or loses 2 for each it has under). The defender
rolls one d20.

- **Win:** the attacker's total is higher than the defender's roll.
- **Fumble:** the attacker's total is at most the defender's roll − 10.
- **Hold:** anything else.

Equal Levels give about 64% Win, 31% Hold and 5% Fumble. The dice, Level weight, fumble margin and
advantage are the `COMBAT` tunables, and the odds for each Level difference are in
[`FORMULAS.md` §12](FORMULAS.md#12-combat).

**Results.**

- **Win against a Bug:** it is defeated and pays `ceil(B/2 + 1)` of its chip (B = its Level)
  straight into the inventory. The Item it stood on stays on the cell.
- **Win against a dwarf:** the dwarf loses 1 Level.
- **Fumble:** the attacker loses 1 Level. A Bug that fumbles to Level 0 is defeated and still pays
  its chips, counted at its Level before the fumble.
- **Hold:** nothing changes.
- A Bug from a save made before Bugs carried a chip has none: when defeated it pays a chip drawn
  from its Mine's local chip pool, the same pool encrypted bit-rocks draw from.

**Crash.** A Level 1 dwarf that loses a Level **crashes** and is removed. Its place through the
Comm port above its Mine is freed, and it is no longer selected. If that was the player's last
dwarf anywhere, a free Level 1 dwarf boots up at the Entry of the current LAN's first Mine
(on the free cell nearest it, if the Entry cell is taken), and is selected.

**On screen.** Every dwarf in an attack stops its drag or held-key walk. A Floater rises over the
defender: `+N chips`, `−1 Lv` or `Hold`. On a Fumble, `Fumble! −1 Lv` rises over the
attacker instead; a Bug that fumbles itself to death also shows the `+N chips` it pays. A one-line
status message tells the story.

## Devices and hardware progression

Each kind of device has a **Device ladder** of models by tier, oldest first: 4004 → 8008 → 8080 →
Z80 → … for CPUs, 8″ 80 kB floppies before hard drives, kilobytes of DRAM before megabytes. The
ladders are data, not code: one YAML file per ladder in `config/devices/`, which an Install can
replace with its own (fields and checks: [`FORMULAS.md` §7](FORMULAS.md#device-ladder-files)).
A file gives each model its name, pun and tier, and its output and Buffer, from the ladder's base
doubling per tier unless the model sets its own. Several models may share a tier; a Mine then
gets one of them, by weight. A model is the same model, with one pool of chips, in every ladder
that lists it. The Comm Port Technologies are a ladder file too.

**A LAN's Theme picks its hardware.** For each Device type it uses, the Theme names one ladder file
and a range of its tiers, `tiers: [from, to]`, and optionally `firstMine`, the Mine of the LAN
from which the type appears (VRAM, in VT-100's third Mine). Each Mine is its own computer, so
every type, CPU and Comm port included, picks its tier Mine by Mine
([`FORMULAS.md` §7](FORMULAS.md#7-devices), `packages/shared/src/lans.ts`):

- The tier **rises from `from` toward `to`** across the LAN's Mines, a straight line, then moves
  a seeded −1, 0 or +1 and is clamped back into the range. So it rises overall, and two Mines in
  a row may share a tier.
- Within the tier, a seeded pick by weight chooses the model.
- A Mine holds at most 4 producing Devices (two per side wall); when more types are active, CPU
  is kept and the remaining slots are picked deterministically from the rest.
- For now every Theme in use names the same ladder file for a type: a model is one model, with
  one output, wherever it appears.

A **Level belongs to a Device in its Mine**, not to its model (ADR 0008). Each Mine is a
different physical computer, so the 4004 in Mine 2 is not the chip in Mine 1, and two Devices of
the same model in one Mine each have their own Level. Chips stay pooled by model ("7 × 4004
chips"): the player spends them in one Device's dialog (or on its ⇧ cell), and only that Device
goes up, at the cost for that Device's Level. A Device can start above Level 1: the Mine says what
it starts at. For now every generated Mine starts its Devices at Level 1; Campaigns (#209) and the
procedural rules to come can set it higher. fork() is the exception: it has one Level, game-wide.

| Kind | Role |
| --- | --- |
| CPU, DRAM, storage, VRAM, coprocessor | Produce bytes. Upgrade with that model's chips. |
| `fork()` (the dwarf forge) | Sells a new dwarf for bytes. Each one costs a bit more than the last, for the whole game. Its game-wide Level (from `fork()` chips) sets the Level of the dwarves it makes. |
| Comm port | Sends dwarves to the next Mine (below). |

Each Level up costs about 1.5× the chips of the one before: 2, 3, 5, 7, 11, … (see
[`FORMULAS.md` §7](FORMULAS.md#7-devices)).

## Dwarves

- You start with **one L1 dwarf** just inside the first Mine's Entry.
- Buy more from `fork()`, as many as you can afford. Each one costs a bit more than the last, and it appears
  on the free cell nearest the Entry, in the deepest Mine a dwarf has reached.
- Merge by moving one dwarf onto another of the same Level (see Moving dwarves).

## Time away

Dwarves keep digging while the game is closed or in the background, so long dig times feel idle.

- **Away is away**, whatever caused it: a reload, a hidden tab, a phone resuming the page. The time
  is credited exactly, with no minimum before it counts. A clock that went backwards credits
  nothing.
- **Cap: 12 hours**, for digging and Devices alike. Players shouldn't have to grab the phone the
  moment they wake up to keep their Mine going. Time past the cap isn't credited (no other limit,
  and no anti-cheat for now).
- **One clock.** The game saves the time it has been simulated up to. Any gap longer than a few
  seconds goes through one catch-up, so no time is credited twice or lost. A hidden tab stands
  still and catches up when it comes back.

**How catch-up works.** It applies the live rules in time order, one break at a time:

- Each dwarf keeps striking its current target. Dwarves sharing a rock add their Strikes, as live.
- When a rock breaks, the dwarf moves on to the next **adjacent** rock (or buried Device, or the
  buried port above it) in its Level's order, W, A, S, D or D, S, A, W, as live. If there is none,
  it stands idle for the rest of the time. Dwarves never walk on their own; a dwarf that was
  walking a path stands where it was.
- A broken rock leaves its loot on the floor as an Item. Items are **not** picked up.
- **Bugs** never move or fight during a catch-up. A rock that breaks during it reveals its hidden
  Bug, stunned, exactly as live, and the Bug stays stunned until it is back live.
- A buried Device uncovered during the catch-up produces from the moment it was uncovered (Buffer
  fill, and cron job if automated). A port opened during it opens as it does live. Each pays its
  uncover reward as live, with no Floater: the summary reports it.
- Devices already uncovered produce as live: a Buffer fills to its cap; a cron job earns every
  full Buffer and leaves the remainder.
- Loot is fixed when the Mine is generated, so breaks during a catch-up need no random rolls.

**Welcome-back summary.** After more than 10 minutes away, a modal, "You data-mined for …", sits
over everything until dismissed (a phone that locks during a quick errand doesn't get one). It
has one line each, leaving out lines that would say zero: bytes collected by cron jobs, bytes
paid for uncovering Devices and opening ports ("Uncovering hardware paid 4.2 kB."), bytes waiting
in Buffers, rocks broken, Items waiting on the floor, Devices uncovered, ports opened. The cron
jobs line counts only cron earnings. A summary still on screen absorbs the next absence: its
totals add up, and what's waiting shows the latest. Away longer than
the cap adds a friendly line: "Your dwarves clocked out after 12h. Even data miners need sleep."
Nothing in it suggests lost progress.

The numbers are in [`FORMULAS.md` §10](FORMULAS.md#10-time).

**One tab at a time.** Only one browser tab runs the game and writes the save, so two tabs never
overwrite each other's progress or credit the same time away twice. Another tab open on the game
shows "Already mining in another tab" in place of the game, and never writes the save:

- **Take over here** moves the game to that tab: it reloads first, so it runs the newest build,
  then the running tab saves, stops and shows the same screen, and the new tab loads the latest
  save. A running tab that doesn't answer within a couple of seconds (a frozen page) loses the
  game without saving.
- **Closing the running tab** starts nothing by itself: the other tabs keep waiting for their own
  Take over. A waiting tab that started on its own could beat a running tab reloading into an
  Update, and run its own older build.
- A dev `?reset` takes the game over before it wipes, so the tab that was running can't write the
  old save back.
- The guard needs the browser's Web Locks, which work only on https or localhost. Elsewhere (a
  dev server over LAN http) every tab runs the game, as before.

**Updates.** A new deploy reaches players by itself, in a browser tab and in the installed app
alike, and never interrupts play unasked. The game looks for one when the page comes back into
view and every hour while it is visible. A new build that has arrived waits for its moment:

- **At the next resume** (the page comes back into view, or a phone resumes it), the game saves
  and reloads onto it, with no pop-up. The time away is then caught up on the new build.
- **While the page stays visible**, a ♽ sits in the HUD ("Update ready: tap to reboot"). It can't
  be dismissed. Tapping it opens a pop-up, "The circuit mines went through an engineering change
  order. Fetching the new lithography mask…", saves and reloads onto the new build.
- **When the Mines were remodelled** (the server refuses the next Mine because the deploy changed
  the Mine identity), the same pop-up opens by itself, fetches the new build and reloads onto it,
  with no tap needed. If it doesn't arrive within 10 seconds (offline, or the deploy is still
  rolling out), the pop-up says "The lithography mask didn't arrive." and offers **Reload**, which
  tries again and reloads anyway if it still doesn't come.

Only the tab running the game applies an Update; a waiting tab picks up the newest build when its
Take over reloads it. Dev has no service worker and no Updates: a remodelled Mine there says to
restart `npm run dev`. The numbers are `UPDATES` in [`FORMULAS.md` §10](FORMULAS.md#10-time).

## Comm port and the Chain

- Each Mine's Comm port connects it to the next Mine, by serial line or network. You dig it out,
  then upgrade it with chips. Mines form the **Chain** you can scroll back through.
- A Comm port has a **Level** and a **Comm Port Technology**. Together they set:
  - its **Comm port capacity**: how many dwarves can be through it at the same time. Bringing a
    dwarf back up frees its place.
  - its **Bandwidth**: the highest dwarf Level that can pass.

  A dwarf goes through only if its Level is within the Bandwidth and the port has room. Both grow
  with the port's Level and with each newer technology (FORMULAS.md §8).
- There are 13 **Comm Port Technologies**, oldest first, each with its own chip: 300 bps, 1200 bps,
  2400 bps, 9600 bps, 19.2 kbps, 38.4 kbps, 57.6 kbps and 115.2 kbps Serial Port, 1 Mb Ethernet,
  2 Mb Token Ring, 10BASE-T Ethernet, Fast Ethernet and Gigabit Ethernet. Each has its own speed,
  written in bps (not baud); a port's Level doesn't change it.
- **Upgrading** raises the port's Level with chips of its technology. **Rewiring** moves it to the
  next technology for 2 of that technology's chips and drops it back to Level 1.
- A Comm port's Level belongs to that port: Levels don't carry over to other Comm ports, and it leaves
  with its LAN at Sneakernet.
- The first Comm port is tight on purpose: a 300 bps port at Level 1 passes only L1 dwarves, one at a
  time, and passes L2 from Level 5.
- The player **walks dwarves through** by moving them up into the open port from the top row.
  They arrive just inside the next Mine's Entry, and that cell has to be free.
- Each Mine's port **starts at a technology from its LAN's Theme's Comm tiers**, rising across
  the LAN like every Device type: VT-100's ports are all 300 bps, `classic`'s run 1200–9600 bps.
- **Duplex chips** let dwarves come back up. With duplex installed, moving a dwarf onto the entry
  cell takes it back up, and it arrives in the top row under the port above. This recovers a low-Level dwarf
  sent by mistake, or brings abandoned dwarves along later.
- Devices in earlier Mines keep producing. You scroll back up to collect from them, or automate
  them.
- **Buried port Level:** a buried Comm or USB port shows its Level as a tiny number, as a
  buried Device does, on one cell: the port cell whose column is nearest the Mine's centre line
  (between columns 3 and 4 of the 8). When two port cells are equally near, the left one gets it.
  Every port cell's tooltip names the Level, e.g. `Comm port, Level 7: 1.2 kB of rock in the
  way`. Once the port is dug out, the tiny Level and the tooltip's Level go.
- **Opening a port pays bytes**, as uncovering a buried Device does: the strike that opens a
  Comm or USB port pays `multiRock` (0.75) of what its width's cells would pay as bytes
  bit-rocks of its Level at that depth (FORMULAS.md §6), straight into your bytes, no chips. A
  **Floater** with the amount rises from the port's Level cell in the top Wall, where its tiny
  Level was, and the break-through ticker line carries it: `Broke through to the Comm port!
  +<bytes> …`. A USB port pays as it opens, before any Sneakernet, so the bytes carry into the next
  LAN. It pays in Mines cached before this rule too.
- **Port labels:** a buried port shows rock with no labels. Once dug out, its cells show small
  label text (like a Device's label cells) instead of the open-port glyph. Tapping it and walking
  dwarves up into it work as before. By the port's width:
  - 2 cells: `[tech] [in use/capacity over ≤L<Bandwidth>]`: Comm port capacity and Bandwidth are
    stacked on two lines in the second cell, capacity on top.
  - 3 cells: `[tech name] [speed] [in use/capacity over ≤L<Bandwidth>]`: Comm port capacity and
    Bandwidth are stacked on two lines in the third cell, capacity on top.
  - 4 cells: `[tech name] [speed] [in use/capacity] [≤L<Bandwidth>]`

  Every dug-out Comm port label cell uses the same base font size, shrinking only when a line is
  too wide to fit in its cell.

  *In use* is the dwarves through the port now, *capacity* its Comm port capacity, *Bandwidth*
  the highest dwarf Level it passes, and *speed* its technology's speed (e.g. `1 Mbps`). The
  technology is shown short. On a 2-cell port, a Serial technology shows `RS-232` over its bit
  rate, two lines in one cell (e.g. `RS-232` over `1200 bps`); on a 3- or 4-cell port, `RS-232`
  sits alone in the first cell and its bit rate takes the second cell. The Ethernet and Token Ring
  technologies show `1Mb ETH`, `TOKEN`, `10BASE-T`, `FAST ETH` and `GbE`. With duplex installed, a
  small `⇅` sits in the top-right corner of the leftmost cell. A dug-out **USB port** just shows
  `USB` in its first cell, with no count, Level or duplex mark. The labels update as soon as
  anything they show changes.

## LANs and sneakernet

- The game is a series of **LANs**, each a run of Mines. Depth numbers keep counting across
  LANs.
- **LAN length is variable but always a power of two. The exact rule is still to be decided.**
  For now `config/procedural.yaml` lists the LANs in order, each with its Theme and its number of
  Mines: VT-100 with 4, then `classic` with 8, 16, 32, 64 and 128. Its last LAN repeats for every
  LAN after it. Campaigns replace it (#210).
- The **last Mine of each LAN has a USB port** instead of a Comm port. Once it's dug out
  and a dwarf is standing on it, the player confirms the **sneakernet**:
  - **The old LAN is gone for good:** its Mines, devices and dwarves.
  - **You start over with a single L1 dwarf.** fork() comes along to the new LAN's first Mine
    and drops to **Level 1**, so it makes dwarves that merge with that lone dwarf. **Its price
    never resets**: you keep your bytes, so you can afford it (ADR 0008).
  - **You keep** bytes and unspent chips. **Every Device Level is lost** with the old LAN, along
    with the chips spent on it.
  - The new LAN's **Rock curve starts a quarter of the way up** the last LAN's
    first-to-last range (see Mine layout), so its rocks start a little harder than the last
    LAN's first Mine. Its hardware follows the progression rules above.
- **Known tuning issue:** every LAN after the first wears `classic`, with the same tier ranges, so
  each one replays the last one's hardware over more Mines. The other Themes (MDA, CGA, EGA, VGA
  and on) each bring their own ranges when they land.

## Currency

**Bytes**, in-game only. They're displayed with B / kB / MB / GB / … units. There are no
real-money purchases.
