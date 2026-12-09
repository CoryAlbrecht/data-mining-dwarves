# A Level belongs to a Device in its Mine; fork() travels with the dwarves

Each Mine is the inside of a different computer, so the 4004 in one Mine is not the 4004 in the
next. A Device's Level belongs to that Device, not to its Device model: chips stay pooled per
model, but spending them raises only the Device they are spent on, and a Mine can start a Device
above Level 1. This replaces the card-like rule where upgrading a model upgraded it everywhere for
the rest of the game. At Sneakernet the player keeps bytes and unspent chips and loses every
Device Level with the old LAN.

fork() is the exception, because the dwarves carry it: there is one, in the deepest Mine a dwarf
has reached, and it moves there when the first dwarf arrives. Its Level is game-wide but drops to
1 at Sneakernet, so it makes dwarves that merge with the player's lone Level 1 dwarf. Its price
never resets: the player keeps their bytes and can afford it.

## Considered Options

- **Levels per model** (the old rule, with a per-Mine starting floor): rejected. It makes every
  Mine's hardware the same machine and leaves nothing to rebuild after Sneakernet.
- **Both** (a game-wide model bonus on top of per-Device Levels): rejected as two numbers for one
  idea.
