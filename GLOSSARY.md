# Data Mining Dwarves

An idle mining game where dwarves dig through data for bytes and chips, upgrading old computer
hardware as they work their way down through LANs of ever newer computers.

## World

**LAN**:
A run of Mines joined by Comm ports, between one Sneakernet and the next, all with one Theme. The game is a series of LANs.
_Avoid_: Computer (each Mine is one computer), World, stage

**Mine**:
The inside of one computer: a grid of cells that dwarves dig through. A LAN's Mines link up into the Chain.
_Avoid_: Level (that word means a rank), screen, floor

**Chain**:
The current LAN's Mines, linked by their Comm ports. The player can scroll back through them.

**Depth**:
A Mine's position in the game, counted from 1 and continuing across LANs.

**Mine identity**:
The generator version plus a hash of any tunable overrides and of the config files in use (the Device ladders and Themes; later Campaigns): what a Mine at a given Depth was generated under. Every Mine request carries it, and a server refuses a request whose identity is not its own.
_Avoid_: Mine version (the version is only half of it)

**Theme**:
A skin for a LAN's Mines, named for a display of its era (VT-100, CGA, …): its font, Inks and glyphs, and which Device ladders and tiers its Mines draw from. Its look never changes the rules; its choice of ladders and tiers does.
_Avoid_: Style, level type

**Ink**:
A named colour or intensity a Theme draws a glyph in, such as VT-100's normal and bold or one of CGA's 16 colours.
_Avoid_: Colour (on its own), palette entry

**Campaign**:
An ordered list of LANs, each with its Theme and either a number of Generated Mines or a list of Authored Mines.
_Avoid_: Layout, map pack

**Generated Mine** / **Authored Mine**:
A Mine the generator built from a seed and the Tunables, or one written out cell by cell in a Campaign. Played the same way; a Generated Mine can be saved as an Authored one.
_Avoid_: Procedural level, custom level

## Things in a Mine

**Bit-rock**:
A cell of solid data that dwarves dig away. It has a Level and a Size, and holds loot.
_Avoid_: Rock (fine in conversation), block, tile

**Rock curve**:
The spread of bit-rock Levels in a Mine: a bell curve around the Mine's median Level. The median climbs from one Mine to the next.
_Avoid_: Base Level (a Mine has no Level)

**Encrypted curve**:
The spread of encrypted bit-rock Levels in a Mine: a bell curve like the Rock curve, around its own median, a step above the Rock curve's and climbing a little faster from Mine to Mine.
_Avoid_: Chest curve

**Encrypted bit-rock**:
A bit-rock whose Level comes from the Encrypted curve. They are placed top-down across the top rows of a Mine (keeping the bottom two rows clear), with the hardest highest, and each always holds a stack of chips and some bytes. It's this game's treasure chest.
_Avoid_: Chest

**Wall**:
The frame around a Mine. Stretches of it are the Entry and the Comm port or USB port.
_Avoid_: Border

**Hole**:
An empty cell. Some Mines start with holes, and digging out a bit-rock leaves one. Dwarves walk through holes.
_Avoid_: Gap, cave

**Strike**:
One blow of a dwarf's pick, once a second. Each strike knocks some bytes off the Size of the bit-rock, Device, Comm port or USB port it's digging; higher-Level dwarves knock off more.
_Avoid_: Hit, tick

**Size**:
How many bytes a bit-rock, buried Device, Comm port or USB port holds before it's dug out. Strikes knock it down; a harder Level or a bigger Footprint means a bigger Size.
_Avoid_: HP, hardness

**Footprint**:
The cells a Device, Comm port or USB port covers, such as a Device's 2×2 or a Comm port's 3 cells of Wall.
_Avoid_: Size (that's bytes)

**Multi-rock**:
A buried Device, Comm port or USB port, treated as one mass of bit-rock as big as its Footprint. Its Size, and the bytes paid for uncovering it, are `multiRock` of what its cells would be as separate bit-rocks of its Level.
_Avoid_: Big rock, boulder

**Item**:
Loot (bytes, or one or more of a chip) left lying in a cell after its bit-rock breaks, until the player taps it or walks a dwarf onto it.
_Avoid_: Drop, pickup

**Entry**:
A stretch of a Mine's bottom Wall. Dwarves arrive on the cell just inside it from the previous Mine, and with duplex they can leave back through it.

**Device**:
A fixed piece of hardware mounted against a Mine's side, 2×2 cells or larger: CPU, DRAM, storage, VRAM, coprocessor, or fork(). Most start buried and producing Devices make bytes; fork() starts uncovered.
_Avoid_: Peripheral, socket, slot

**Device model**:
One kind of Device, such as the 4004 CPU or the 3½″ 1.44 MB Floppy. Its id is the same in every Device ladder that lists it, and its chips are one pool.
_Avoid_: Part, SKU

**Device ladder**:
An ordered set of Device models of one type (CPU, DRAM, storage, VRAM or coprocessor), or of Comm Port Technologies, by tier. Several models can share a tier, and many ladders can list the same model.
_Avoid_: Tech tree, catalog

**Buffer**:
The bytes a producing Device has made but nobody has collected yet. It fills up to a cap and then stops filling until the player collects. An automated Device's Buffer fills the same way, but its cron job empties it each time it is full.
_Avoid_: Storage (that's a kind of Device), bank

**Collect button**:
The cell on a producing Device that the player taps to empty its Buffer into their bytes. It pulses slowly while the Buffer is full, unless a cron job collects for it.
_Avoid_: collect spot

**fork()**:
The Device that spawns new dwarves for bytes. There is only one, with a game-wide Level, and it travels with the dwarves to the deepest Mine they have reached (from #207).
_Avoid_: Forge

**Comm port**:
A 2–4 cell stretch of a Mine's top Wall that dwarves dig through to reach the next Mine in the Chain, by serial line or network. Its Level and its Comm Port Technology set its Comm port capacity and its Bandwidth.
_Avoid_: Network port, Data port, Port (on its own); "Communications port" only as the long form in prose

**Comm Port Technology**:
A Comm port's generation: one rung of a ladder from 300 bps Serial up to Gigabit Ethernet, each with its own chip.
_Avoid_: Port technology, Network technology

**Comm port capacity**:
How many dwarves can be through a Comm port at the same time. Bringing a dwarf back up frees its place.
_Avoid_: Port capacity

**Bandwidth**:
The highest dwarf Level that can pass through a Comm port.
_Avoid_: Width (a Comm port's cells of Wall are its Footprint), max Level, cap

**USB port**:
Takes the place of the Comm port in the top Wall of a LAN's last Mine, with no Comm port capacity or Bandwidth. It leads by Sneakernet to the next LAN.

**Bug**:
A hostile creature in a Mine, one of the 18 species on the roster, with its own Level. It hides in a bit-rock and appears when the rock breaks. Tapping it shows its info card; it never harms it.
_Avoid_: Monster

**Stunned**:
A Bug that has just appeared and skips its next move.

**Attack**:
One fight between a dwarf and a Bug, rolled once. A dwarf attacks by stepping next to a Bug or bumping into it; a Bug attacks when its move would enter a dwarf's cell. A tap never attacks. The attacker always has **advantage**: it rolls two dice and keeps the higher.
_Avoid_: Hit, combat round

**Win / Hold / Fumble**:
How an attack ends. On a Win the defender loses (a Bug is defeated, a dwarf loses a Level); on a Hold nothing changes; on a Fumble the attacker loses a Level.
_Avoid_: Miss, crit

**Crash**:
A Level 1 dwarf losing a Level: it is removed from the game. If it was the last dwarf, a free Level 1 dwarf appears at the first Mine's Entry.
_Avoid_: Death, dying

## Progress

**Level**:
The rank of a dwarf, bit-rock, Device, Comm port or Bug, never of a Mine. A Device's Level belongs to that one Device in its Mine, not to its Device model (from #207).
_Avoid_: Tier (formulas and config files only, for a Device model's or Comm Port Technology's place in its Device ladder; never shown to the player)

**Dwarf**:
A digger that stands on one cell, mines the cells next to it, and moves only when the player moves it.

**Selected dwarf**:
The one dwarf that keyboard commands apply to. It blinks. The player chooses it by tapping, clicking or Tabbing to it, and it stays selected until another dwarf is chosen or the player presses Escape.
_Avoid_: Focused dwarf, active dwarf

**Merge**:
Moving a dwarf onto another dwarf of the same Level, which makes one dwarf a Level higher.

**Bytes**:
The in-game currency. There is never a real-money path.
_Avoid_: Bits, coins, gold

**Chip**:
A card-like collectible for one specific Device model, Comm Port Technology, or special use. Chips are held per model; spending them raises one Device's Level (from #207).
_Avoid_: Card

**Cron job**:
A special chip that automates a Device so it collects its own bytes: each time the Device's Buffer is full, the cron job empties it into the player's bytes.

**Duplex chip**:
A special chip that lets dwarves travel back up through a Comm port.

**Sneakernet**:
Carrying the data on a USB stick to the next LAN. The old LAN, its Devices and their Levels are left behind; the player keeps bytes and unspent chips and starts over with one Level 1 dwarf (from #207).

**Time away**:
Time the game wasn't running in front of the player: closed, in a hidden tab, or a page the phone suspended. It is credited all at once by a **catch-up** when the player comes back, up to a cap.
The tunable `CLOCK.maxOfflineSeconds` caps it; its name predates the term.

**Catch-up**:
Crediting Time away in one go, by the live rules one break at a time rather than tick by tick. Long enough Time away ends with the welcome-back summary.

## Running the game

**Update**:
A newer build of the game, or new Tunables or config files on its server, taking the place of the one the player has open. It is applied at a resume, when the player taps its notice, or at once when the Mines were remodelled; it never interrupts play unasked.
_Avoid_: Upgrade (that's for Devices and dwarves), refresh, patch

**Install**:
One hosted copy of the game, server plus the game it serves, with its own Tunables and config files.
_Avoid_: Instance, deployment, server (that's only half of it)

**Dev mode**:
Running the game with its dev URL flags on: `?reset` wipes this browser's game, `?speed=N` fast-forwards the clock. On under `npm run dev`, or for a built game when its server starts with `NODE_ENV=development`; never for an Install that real players use.
_Avoid_: Debug mode, dev build (a built game can be in Dev mode)

**Floater**:
Short text that rises from a cell and fades, showing what just happened there, such as a Bug's `+3 chips`.
_Avoid_: Popup, toast, floating label

## Tuning

**Tunable**:
A number in the game's rules that an Install can change without changing the game's code, with a `DMD_*` override. The code holds its default.
_Avoid_: Setting, config value

**Pacing target**:
A target time for one dwarf of a given Level to dig a bit-rock of a given Level. The constants in `DIG_CURVE` are fitted to a table of them; the targets are our own, not taken from any other game.
_Avoid_: Benchmark
