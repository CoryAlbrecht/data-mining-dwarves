import { batch } from '@preact/signals-react';
import {
  bugChipCount,
  bugTurn,
  combat,
  chipName,
  chipsToUpgrade,
  CRON_CHIP,
  DUPLEX_CHIP,
  dwarfPrice,
  ECONOMY,
  FLOATER,
  FORGE_ID,
  getBug,
  getDeviceModel,
  isRevealedBug,
  mineChipPool,
  neighbor,
  neighbors,
  nextCommPortTech,
  commPortBandwidthOf,
  commPortCapacityOf,
  commPortTech,
  type Block,
  type BugAttack,
  type BugBlock,
  type Direction,
  type MineDef,
  type Loot,
} from '@dmd/shared';
import { MineIdMismatchError, mineIdMismatchLine } from '../api/errors.ts';
import { updateAfterMismatch } from './update.ts';
import { bugsTookTurn, reachGoal, simulationAdapters, startDrain } from './simulation.ts';
import { formatBytes } from '../game/format.ts';
import {
  arrivalCell,
  bytes,
  deviceDef,
  deviceLevel,
  dwarfAt,
  dwarves,
  dwarvesBought,
  EXIT,
  footprint,
  forkDepth,
  forkId,
  forkLevel,
  inventory,
  isMinable,
  isWalkable,
  levelAt,
  levels,
  lifetimeBytes,
  loading,
  makeLevelState,
  message,
  selectedDwarf,
  setDeviceLevel,
  dialogSubject,
  fillFraction,
  floaters,
  underExit,
  type Dwarf,
  type FloaterCell,
  type LevelState,
  type SavedLevel,
  welcomeBack,
} from './world.ts';

const DIRS: Direction[] = ['up', 'left', 'down', 'right'];

/** Make a dwarf the Selected dwarf (keyboard commands go to it), or clear the selection with null. */
export function selectDwarf(id: number | null) {
  selectedDwarf.value = id;
}

export function say(text: string) {
  message.value = text;
}

export function earn(amount: number) {
  batch(() => {
    bytes.value += amount;
    lifetimeBytes.value += amount;
  });
}

let chipObserver: ((chip: string, count: number) => void) | null = null;

/** Observe each chip gain (for telemetry / pace-sim); pass null to clear. */
export function setChipObserver(observer: ((chip: string, count: number) => void) | null) {
  chipObserver = observer;
}

function addChips(chip: string, count: number) {
  inventory.value = { ...inventory.value, [chip]: (inventory.value[chip] ?? 0) + count };
  chipObserver?.(chip, count);
}

function spendChips(chip: string, count: number): boolean {
  const have = inventory.value[chip] ?? 0;
  if (have < count) {
    say(`Need ${count} × ${chipName(chip)} (you have ${have}).`);
    return false;
  }
  inventory.value = { ...inventory.value, [chip]: have - count };
  return true;
}

export function setBlock(lvl: LevelState, i: number, b: Block) {
  const next = lvl.blocks.value.slice();
  next[i] = b;
  lvl.blocks.value = next;
}

export function updateDwarf(id: number, patch: Partial<Dwarf>) {
  dwarves.value = dwarves.value.map((d) => (d.id === id ? { ...d, ...patch } : d));
}

function getDwarf(id: number): Dwarf | undefined {
  return dwarves.value.find((d) => d.id === id);
}

/** Collect the Item lying in cell `i`, if there is one: credit its loot and clear the cell. */
function pickUpItem(lvl: LevelState, i: number) {
  const b = lvl.blocks.value[i];
  if (b?.kind !== 'item') return;
  batch(() => {
    grantLoot(b.loot);
    setBlock(lvl, i, { kind: 'empty' });
  });
}

/** Add loot to the inventory and bytes, and say what it was, after `lead`. */
function grantLoot(loot: Loot, lead = 'Picked up') {
  if (loot.kind === 'bytes') {
    earn(loot.amount);
    say(`${lead} ${formatBytes(loot.amount)}.`);
  } else {
    addChips(loot.chip, loot.count);
    if (loot.bytes) earn(loot.bytes);
    const chips = `${loot.count > 1 ? `${loot.count} × ` : ''}${chipName(loot.chip)}`;
    say(`${lead} ${chips}${loot.bytes ? ` and ${formatBytes(loot.bytes)}` : ''}!`);
  }
}

/**
 * Free walkable cell nearest `from` (by walking distance; ties go to the lowest cell index),
 * or null. `from` itself counts when it is free.
 */
function nearestFree(lvl: LevelState, from: number): number | null {
  const { width, height, depth } = lvl.def;
  const blocks = lvl.blocks.value;
  const isFree = (c: number) => isWalkable(blocks[c]) && !dwarfAt(depth, c);
  let layer = [from];
  const seen = new Set(layer);
  while (layer.length) {
    const free = layer.filter(isFree).sort((a, b) => a - b);
    if (free.length) return free[0]!;
    const next: number[] = [];
    for (const c of layer) {
      for (const dir of DIRS) {
        const n = neighbor(c, dir, width, height);
        if (n === null || seen.has(n) || !isWalkable(blocks[n])) continue;
        seen.add(n);
        next.push(n);
      }
    }
    layer = next;
  }
  return null;
}

/**
 * Lay fork()'s Footprint in Mine `lvl` as its MineDef has it (`present`), or turn those cells into
 * open floor that dwarves and Bugs can walk on. fork() is only in the deepest Mine a dwarf has
 * reached (ADR 0008); every Mine reserves its spot.
 */
function setForkPresent(lvl: LevelState, present: boolean) {
  const id = forkId(lvl.def);
  if (id === undefined) return;
  const next = lvl.blocks.value.slice();
  for (const c of footprint(lvl.def, id)) next[c] = present ? lvl.def.blocks[c]! : { kind: 'empty' };
  lvl.blocks.value = next;
}

/**
 * fork() follows the dwarves into Mine `to`, the deepest any has reached: its cells in the Mine it
 * left become open floor, and it appears in `to`'s reserved spot. A dialog open on the old fork()
 * closes. Laying fork() over its spot is safe because the arriving dwarf is the first in `to`: it
 * stands on the Entry cell, no rock has broken there yet, so no Item or revealed Bug can be on the
 * spot (the generator keeps it and the cells around it as holes).
 */
function moveFork(to: LevelState) {
  const from = levelAt(forkDepth.value);
  batch(() => {
    if (from) {
      setForkPresent(from, false);
      const open = dialogSubject.value;
      if (open?.kind === 'device' && open.depth === from.def.depth && open.device === forkId(from.def)) dialogSubject.value = null;
    }
    setForkPresent(to, true);
    forkDepth.value = to.def.depth;
  });
}

// ── Mines ─────────────────────────────────────────────────────────────────────
/** Tell the player a Mine fetch failed: why, if it was a Mine identity mismatch, else `fallback`. */
function sayMineFetchFailed(err: unknown, fallback: string) {
  const { dev } = simulationAdapters();
  if (dev && err instanceof Error) console.error(err.message);
  // In production the Mines were remodelled by a new deploy: fetch it and reload onto it.
  if (!dev && err instanceof MineIdMismatchError && updateAfterMismatch()) return;
  say(mineIdMismatchLine(err, dev) ?? fallback);
}

/**
 * Fetch and append a Mine to the Chain, or restore one from a save: a saved Mine is built from its
 * saved MineDef with no request.
 */
export async function loadLevel(depth: number, saved?: SavedLevel): Promise<boolean> {
  if (levelAt(depth)) return true;
  loading.value = true;
  try {
    const def = saved?.def ?? (await simulationAdapters().fetchMine(depth));
    const last = levels.value.at(-1)?.def.depth;
    if (!levelAt(depth) && (last === undefined || last === depth - 1)) {
      const lvl = makeLevelState(def, saved);
      // A new Mine's fork() spot stays open floor until fork() follows the first dwarf in.
      if (!saved && depth !== forkDepth.value) setForkPresent(lvl, false);
      levels.value = [...levels.value, lvl];
    }
    return true;
  } catch (err) {
    sayMineFetchFailed(err, 'Connection lost. The mine shaft is buffering…');
    return false;
  } finally {
    loading.value = false;
  }
}

// ── Moving dwarves ────────────────────────────────────────────────────────────
const STOP = { path: [], goal: null };

/**
 * One Bug turn in this Mine, after a dwarf's completed step there (DESIGN.md "Moving dwarves").
 * Bugs on the `skip` cells fought during the step and sit this turn out. Returns the attacks Bugs
 * made instead of stepping into a dwarf.
 */
function takeBugTurn(lvl: LevelState, skip: ReadonlySet<number>): BugAttack[] {
  const { depth, width, height } = lvl.def;
  bugsTookTurn(depth);
  const here = dwarves.value.filter((d) => d.depth === depth).map((d) => d.pos);
  const { blocks, attacks } = bugTurn({ blocks: lvl.blocks.value, width, height }, here, skip);
  lvl.blocks.value = blocks;
  return attacks;
}

/** Fight each attack a Bug made instead of stepping into a dwarf's cell, in order. */
export function fightBugAttacks(lvl: LevelState, attacks: readonly BugAttack[]) {
  for (const attack of attacks) {
    const target = dwarfAt(lvl.def.depth, attack.dwarf);
    if (target) fight(lvl, target.id, attack.bug, 'bug');
  }
}

/**
 * After dwarf `id` completes a step onto its cell in `lvl` (merges too): it attacks every Bug next
 * to it in cell-index order, then the Bugs that did not fight take their turn, and each Bug attack
 * from that turn is fought (DESIGN.md "Bugs and combat").
 */
function afterStep(lvl: LevelState, id: number) {
  const { width, height, depth } = lvl.def;
  const pos = getDwarf(id)!.pos;
  const foughtBugs = new Set<number>();
  for (const n of neighbors(pos, width, height).sort((a, b) => a - b)) {
    if (!getDwarf(id)) break; // crashed
    const b = lvl.blocks.value[n];
    if (!isRevealedBug(b)) continue;
    foughtBugs.add(n);
    fight(lvl, id, n, 'dwarf');
  }
  fightBugAttacks(lvl, takeBugTurn(lvl, foughtBugs));
}

/**
 * What one dwarf step did (DESIGN.md "Moving dwarves"): walked to another cell (`moved`, through a
 * port too), started mining what it bumped into (`mined`), was in an Attack (`fought`), merged into
 * a dwarf of the same Level (`merged`), or went nowhere (`blocked`).
 */
export type StepOutcome = 'moved' | 'mined' | 'fought' | 'merged' | 'blocked';

/**
 * Try to step dwarf `id` into adjacent cell `n`. A rock or buried Device in the way gets mined
 * instead; a revealed Bug gets attacked; a same-level dwarf merges; an item is picked up. A step
 * onto the cell is `moved` even if Attacks follow it; moveDwarf tells those apart. The
 * simulation's path walking steps through here too.
 */
export function stepInto(id: number, n: number, fromPath: boolean): StepOutcome {
  const d = getDwarf(id);
  const lvl = d && levelAt(d.depth);
  if (!d || !lvl) return 'blocked';
  const b = lvl.blocks.value[n];

  if (isMinable(lvl, n)) {
    updateDwarf(id, { ...STOP, target: n });
    return 'mined';
  }
  if (b?.kind === 'bug') {
    updateDwarf(id, STOP);
    if (!b.revealed) return 'blocked';
    fight(lvl, id, n, 'dwarf'); // a bump: no Bug turn
    return 'fought';
  }
  if (b?.kind === 'device') {
    updateDwarf(id, STOP);
    return 'blocked'; // uncovered Devices are solid
  }

  const other = dwarfAt(d.depth, n);
  if (other) {
    if (other.level !== d.level) {
      updateDwarf(id, STOP);
      say(`An L${other.level} dwarf is in the way. Only same-level dwarves merge.`);
      return 'blocked';
    }
    batch(() => {
      dwarves.value = dwarves.value
        .filter((x) => x.id !== id)
        .map((x) => (x.id === other.id ? { ...x, level: x.level + 1, target: null, ...STOP } : x));
      if (selectedDwarf.value === id) selectedDwarf.value = other.id;
      say(`Merged into an L${d.level + 1} dwarf!`);
      afterStep(lvl, other.id);
    });
    return 'merged';
  }
  if (!isWalkable(b)) return 'blocked';

  batch(() => {
    updateDwarf(id, { pos: n, target: null, ...(fromPath ? { path: d.path.slice(1) } : STOP) });
    pickUpItem(lvl, n);
    afterStep(lvl, id);
  });
  return 'moved';
}

/** Up into the top Wall: mine the buried port, go through an open one, or stand by the USB port. */
export function stepIntoExit(id: number): StepOutcome {
  const d = getDwarf(id)!;
  const lvl = levelAt(d.depth)!;
  if (lvl.exit.value.buried) {
    updateDwarf(id, { ...STOP, target: EXIT });
    return 'mined';
  }
  if (lvl.def.exit.kind === 'port') return travelDown(id) ? 'moved' : 'blocked';
  updateDwarf(id, STOP);
  dialogSubject.value = { kind: 'port', depth: d.depth };
  say('This dwarf is at the USB port. Ready to sneakernet to the next LAN?');
  return 'blocked';
}

/**
 * One keyboard step (WASD / arrows), including into the Walls. Says what the step did: `fought`
 * whenever the dwarf was in an Attack during it, even one that followed a step onto a new cell or
 * crashed the dwarf.
 */
export function moveDwarf(id: number, dir: Direction): StepOutcome {
  const d = getDwarf(id);
  const lvl = d && levelAt(d.depth);
  if (!d || !lvl) return 'blocked';
  const { def } = lvl;
  const n = neighbor(d.pos, dir, def.width, def.height);
  let outcome: StepOutcome = 'blocked';
  if (n !== null) outcome = stepInto(id, n, false);
  else if (dir === 'up' && underExit(def, d.pos)) outcome = stepIntoExit(id);
  else if (dir === 'down' && d.pos === arrivalCell(def)) outcome = travelUp(id) ? 'moved' : 'blocked';
  if (outcome !== 'moved') return outcome;
  const after = getDwarf(id);
  return !after || attacksOf(after) !== attacksOf(d) ? 'fought' : 'moved';
}

/** How many Attacks dwarf `d` has been in (Dwarf.attacks; none counted yet is 0). */
export function attacksOf(d: Dwarf): number {
  return d.attacks ?? 0;
}

/**
 * Drag-and-drop. Dropped on a hole: walk there. On a same-level dwarf: merge. On a rock or
 * buried Device: walk next to it and mine. On a Bug: walk next to it and attack it. On the port's
 * stretch of Wall: walk under it and dig (or go through).
 */
export function walkTo(id: number, depth: number, dest: number) {
  const d = getDwarf(id);
  const lvl = levelAt(depth);
  if (!d || !lvl) return;
  if (d.depth !== depth) {
    say('Dwarves can only walk around their own Mine. Use the Comm port to change Mines.');
    return;
  }
  const { width, height } = lvl.def;
  const bs = lvl.blocks.value;
  const destBlock = dest === EXIT ? undefined : bs[dest];

  // Which cells count as "arrived", and what to do there.
  let goal: number | null = null;
  let isDest: (c: number) => boolean;
  if (dest === EXIT) {
    goal = EXIT;
    isDest = (c) => underExit(lvl.def, c);
  } else if (isMinable(lvl, dest) || destBlock?.kind === 'bug') {
    goal = dest;
    // For a buried Device, standing next to any of its cells will do.
    const targets =
      destBlock?.kind === 'device'
        ? bs.flatMap((b, i) => (b.kind === 'device' && b.device === destBlock.device ? [i] : []))
        : [dest];
    const near = new Set(targets.flatMap((t) => DIRS.map((dir) => neighbor(t, dir, width, height))));
    isDest = (c) => near.has(c);
    // Aim the goal at the footprint cell actually next to where we end up (set below).
  } else if (destBlock?.kind === 'device') {
    say("Devices are solid. Dwarves can't stand on them.");
    return;
  } else {
    isDest = (c) => c === dest;
  }

  const finish = (at: number, path: number[]) => {
    let g = goal;
    if (g !== null && g !== EXIT && destBlock?.kind === 'device') {
      const adj = DIRS.map((dir) => neighbor(at, dir, width, height)).find(
        (n) => n !== null && bs[n]?.kind === 'device' && (bs[n] as { device: number }).device === destBlock.device,
      );
      g = adj ?? g;
    }
    updateDwarf(id, { path, goal: g, target: null });
    if (path.length === 0) reachGoal(id);
  };

  if (isDest(d.pos)) {
    finish(d.pos, []);
    return;
  }

  // BFS over walkable, unoccupied cells (a same-level dwarf is allowed as the final cell).
  const prev = new Map<number, number>([[d.pos, -1]]);
  const queue = [d.pos];
  let found: number | null = null;
  while (queue.length && found === null) {
    const c = queue.shift()!;
    for (const dir of DIRS) {
      const n = neighbor(c, dir, width, height);
      if (n === null || prev.has(n)) continue;
      const occupant = dwarfAt(depth, n);
      const mergeable = occupant?.level === d.level && goal === null && n === dest;
      if (!isWalkable(bs[n]) || (occupant && !mergeable)) continue;
      prev.set(n, c);
      if (isDest(n)) {
        found = n;
        break;
      }
      if (!occupant) queue.push(n);
    }
  }
  if (found === null) {
    say("Can't get there from here. Dig a way through first.");
    return;
  }
  const path: number[] = [];
  for (let c = found; c !== d.pos; c = prev.get(c)!) path.unshift(c);
  finish(found, path);
}

/** E key: collect from (or use) a Device next to the dwarf. */
export function useAdjacentDevice(id: number) {
  const d = getDwarf(id);
  const lvl = d && levelAt(d.depth);
  if (!d || !lvl) return;
  for (const dir of DIRS) {
    const n = neighbor(d.pos, dir, lvl.def.width, lvl.def.height);
    const b = n === null ? undefined : lvl.blocks.value[n];
    if (b?.kind === 'device' && !lvl.devices.value[b.device]?.buried) {
      useDevice(d.depth, b.device);
      return;
    }
  }
  say('Move next to a Device first.');
}

/** Through this Mine's open Comm port to just inside the next Mine's Entry. */
function travelDown(id: number): boolean {
  const d = getDwarf(id)!;
  const lvl = levelAt(d.depth)!;
  const port = lvl.port.value;
  const bandwidth = commPortBandwidthOf(port);
  const capacity = commPortCapacityOf(port);
  if (d.level > bandwidth) {
    updateDwarf(id, STOP);
    say(`Not enough Bandwidth: this ${commPortTech(port.tech).name} passes dwarves up to L${bandwidth}, not L${d.level}. Upgrade it.`);
    return false;
  }
  if (port.passed >= capacity) {
    updateDwarf(id, STOP);
    say(`The port is full (${port.passed}/${capacity} dwarves through). Upgrade it for more.`);
    return false;
  }
  const next = levelAt(d.depth + 1);
  if (!next) {
    updateDwarf(id, STOP);
    say('Still connecting to the next Mine…');
    void loadLevel(d.depth + 1);
    return false;
  }
  const arrive = arrivalCell(next.def);
  if (dwarfAt(next.def.depth, arrive)) {
    updateDwarf(id, STOP);
    say(`The Entry of Mine ${next.def.depth} is blocked. Move that dwarf out of the way first.`);
    return false;
  }
  batch(() => {
    updateDwarf(id, { depth: next.def.depth, pos: arrive, target: null, ...STOP });
    lvl.port.value = { ...port, passed: port.passed + 1 };
    // The first dwarf into a new Mine brings fork() with it.
    if (next.def.depth > forkDepth.value) moveFork(next);
  });
  say(`Connected to Mine ${next.def.depth}! (${port.passed + 1}/${capacity} through)`);
  return true;
}

/** Down through the Entry, back up to the Mine before (needs a duplex chip in that Mine's port). */
function travelUp(id: number): boolean {
  const d = getDwarf(id)!;
  const above = levelAt(d.depth - 1);
  if (!above) return false;
  if (!above.port.value.duplex) {
    say(`The port in Mine ${above.def.depth} is half duplex. Install a Duplex chip to come back up.`);
    return false;
  }
  const { x, width } = above.def.exit;
  const spots = Array.from({ length: width }, (_, k) => x + k).filter(
    (c) => isWalkable(above.blocks.value[c]) && !dwarfAt(above.def.depth, c),
  );
  if (spots.length === 0) {
    say(`No room under the port in Mine ${above.def.depth}.`);
    return false;
  }
  batch(() => {
    updateDwarf(id, { depth: above.def.depth, pos: spots[0]!, target: null, ...STOP });
    above.port.value = { ...above.port.value, passed: Math.max(0, above.port.value.passed - 1) };
  });
  say(`Back up to Mine ${above.def.depth}.`);
  return true;
}

// ── Fighting Bugs ─────────────────────────────────────────────────────────────
/** Where fight dice come from: Math.random live; tests and the pace simulator pass their own. */
let combatRandom: () => number = Math.random;

/** Roll fights with `rng` (uniform 0–1) from now on. */
export function setCombatRandom(rng: () => number) {
  combatRandom = rng;
}

export interface CombatEvent {
  attacker: 'dwarf' | 'bug';
  result: 'win' | 'hold' | 'fumble';
  dwarfLostLevel: boolean;
  crashed: boolean;
  rebooted: boolean;
}

let combatObserver: ((event: CombatEvent) => void) | null = null;

/** Observe each resolved fight (for telemetry / pace-sim); pass null to clear. */
export function setCombatObserver(observer: ((event: CombatEvent) => void) | null) {
  combatObserver = observer;
}

let nextFloater = 1;

/** Float `text` over a cell of the Mine at `depth`: a Floater, for FLOATER.seconds. */
export function float(depth: number, cell: FloaterCell, text: string) {
  floaters.value = [...floaters.value, { id: nextFloater++, depth, cell, text, ttl: FLOATER.seconds }];
}

/**
 * The Bug on `cell` is defeated: it pays bugChipCount(`level`) of its chip into the inventory and
 * leaves the Item it stood on. A Bug migrated from a save made before Bugs carried a chip has none:
 * it pays one drawn from its Mine's local chip pool, the one encrypted bit-rocks use.
 */
function defeatBug(lvl: LevelState, cell: number, level: number): { chips: number; chip: string } {
  const bug = lvl.blocks.value[cell] as BugBlock;
  const pool = mineChipPool(lvl.def.depth);
  const chip = bug.chip ?? pool[Math.min(pool.length - 1, Math.floor(combatRandom() * pool.length))]!;
  const chips = bugChipCount(level);
  addChips(chip, chips);
  setBlock(lvl, cell, bug.item ? { kind: 'item', loot: bug.item } : { kind: 'empty' });
  return { chips, chip };
}

/**
 * Dwarf `id` loses a Level. At Level 1 it crashes instead: it is removed, its Comm-port place
 * is freed and it is no longer selected. If it was the last dwarf anywhere, a free L1 dwarf boots
 * up at the Entry of the LAN's first Mine. Returns what to add to the status message.
 */
function loseLevel(id: number): { message: string; crashed: boolean; rebooted: boolean } {
  const d = getDwarf(id)!;
  if (d.level > 1) {
    updateDwarf(id, { level: d.level - 1 });
    return { message: '', crashed: false, rebooted: false };
  }
  dwarves.value = dwarves.value.filter((x) => x.id !== id);
  if (selectedDwarf.value === id) selectedDwarf.value = null;
  const above = levelAt(d.depth - 1);
  if (above) above.port.value = { ...above.port.value, passed: Math.max(0, above.port.value.passed - 1) };
  const first = levels.value[0];
  if (dwarves.value.length > 0 || !first) return { message: ' It crashed! (Core dumped.)', crashed: true, rebooted: false };
  const pos = nearestFree(first, arrivalCell(first.def)) ?? arrivalCell(first.def);
  dwarves.value = [{ id: d.id + 1, level: 1, depth: first.def.depth, pos, target: null, ...STOP }];
  selectedDwarf.value = d.id + 1;
  return { message: ` It crashed! A fresh L1 dwarf reboots at Mine ${first.def.depth}'s Entry.`, crashed: true, rebooted: true };
}

/**
 * One attack between dwarf `id` and the Bug on `cell` (DESIGN.md "Bugs and combat"); `attacker`
 * says which side started it and so rolls with advantage. The dwarf stops any walk.
 */
function fight(lvl: LevelState, id: number, cell: number, attacker: 'dwarf' | 'bug') {
  const d = getDwarf(id);
  const bug = lvl.blocks.value[cell];
  if (!d || bug?.kind !== 'bug') return;
  const depth = lvl.def.depth;
  const name = getBug(bug.species).name;
  const yours = `your L${d.level} dwarf`;
  updateDwarf(id, { ...STOP, attacks: attacksOf(d) + 1 });
  const byDwarf = attacker === 'dwarf';
  const result = byDwarf ? combat(d.level, bug.level, combatRandom) : combat(bug.level, d.level, combatRandom);

  if (result === 'hold') {
    float(depth, byDwarf ? cell : d.pos, 'Hold');
    say(byDwarf ? `The ${name} holds off ${yours}.` : `${capital(yours)} holds off the ${name}.`);
    combatObserver?.({ attacker, result, dwarfLostLevel: false, crashed: false, rebooted: false });
    return;
  }
  if (result === 'fumble') float(depth, byDwarf ? d.pos : cell, 'Fumble! −1 Lv');
  if ((result === 'win') === byDwarf) {
    // The Bug loses: beaten by the dwarf, or fumbling its own attack.
    if (result === 'fumble' && bug.level > 1) {
      setBlock(lvl, cell, { ...bug, level: bug.level - 1 });
      say(`The ${name} trips over its own stack trace: down to L${bug.level - 1}.`);
      combatObserver?.({ attacker, result, dwarfLostLevel: false, crashed: false, rebooted: false });
      return;
    }
    const { chips, chip } = defeatBug(lvl, cell, bug.level);
    float(depth, cell, `+${chips} chips`);
    const paid = `+${chips} × ${chipName(chip)}`;
    say(result === 'win' ? `${capital(yours)} squashed the ${name}! ${paid}.` : `The ${name} segfaults on its own attack! ${paid}.`);
    combatObserver?.({ attacker, result, dwarfLostLevel: false, crashed: false, rebooted: false });
    return;
  }
  // The dwarf loses: beaten by the Bug, or fumbling its own attack.
  if (result === 'win') float(depth, d.pos, '−1 Lv');
  const lead = result === 'win' ? `The ${name} bites ${yours}: −1 Lv.` : `${capital(yours)} fumbles against the ${name}: −1 Lv.`;
  const loss = loseLevel(id);
  say(lead + loss.message);
  combatObserver?.({ attacker, result, dwarfLostLevel: true, crashed: loss.crashed, rebooted: loss.rebooted });
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ── Tapping ───────────────────────────────────────────────────────────────────
/** Tap a cell: pick up an Item, show a Bug's info card, or use a Device spot (collect / upgrade / details). */
export function tapCell(depth: number, i: number) {
  const lvl = levelAt(depth);
  const b = lvl?.blocks.value[i];
  if (!lvl || !b) return;
  if (b.kind === 'bug') {
    // A tap never attacks: it only shows what the Bug is.
    if (b.revealed) dialogSubject.value = { kind: 'bug', depth, cell: i };
    return;
  }
  if (b.kind === 'device') {
    if (lvl.devices.value[b.device]?.buried) {
      say('Buried hardware. Move a dwarf next to it to dig it out.');
      return;
    }
    if (b.role === 'collect') useDevice(depth, b.device);
    else if (b.role === 'upgrade') upgradeDevice(depth, b.device);
    else dialogSubject.value = { kind: 'device', depth, device: b.device };
    return;
  }
  if (b.kind === 'item') pickUpItem(lvl, i);
  if (b.kind === 'rock') say('Move a dwarf next to it (or drag one onto it) to mine it.');
}

/** Tap the Comm or USB port's stretch of Wall: open its dialog. */
export function tapExit(depth: number) {
  dialogSubject.value = { kind: 'port', depth };
}

/** Close the welcome-back summary. */
export function dismissWelcomeBack() {
  welcomeBack.value = null;
}

/** Close the Device or port dialog, if one is open. */
export function closeDialog() {
  dialogSubject.value = null;
}

/** A Device's Collect button: collect its bytes, or for fork(), buy a dwarf. */
export function useDevice(depth: number, id: number) {
  const lvl = levelAt(depth);
  if (!lvl) return;
  if (deviceDef(lvl, id).model === FORGE_ID) buyDwarf(depth);
  else collect(depth, id);
}

// ── Devices ───────────────────────────────────────────────────────────────────
/** Would collect() take Device `id`'s Buffer in the Mine at `depth` now? Its Collect button asks this too. */
export function canCollect(depth: number, id: number): boolean {
  return (levelAt(depth)?.buffers.value[id] ?? 0) >= ECONOMY.minCollect;
}

export function collect(depth: number, id: number) {
  const lvl = levelAt(depth);
  if (!lvl || !canCollect(depth, id)) return;
  const amount = lvl.buffers.value[id]!;
  batch(() => {
    earn(amount);
    startDrain(depth, id, fillFraction(lvl, id));
    const next = lvl.buffers.value.slice();
    next[id] = 0;
    lvl.buffers.value = next;
  });
  say(`Collected ${formatBytes(amount)}.`);
}

/**
 * Spend chips of its model to raise Device `id` in the Mine at `depth` one Level. Only that Device
 * goes up: another Device of the same model keeps its own Level (ADR 0008). fork()'s Level is
 * game-wide.
 */
export function upgradeDevice(depth: number, id: number) {
  const lvl = levelAt(depth);
  const def = lvl?.def.devices[id];
  if (!lvl || !def) return;
  const level = deviceLevel(lvl, id);
  if (!spendChips(def.model, chipsToUpgrade(level))) return;
  setDeviceLevel(lvl, id, level + 1);
  say(`${getDeviceModel(def.model).name} is now Level ${level + 1}.`);
}

/** Use a cron job chip: the Device collects its own bytes from now on. */
export function automate(depth: number, id: number) {
  const lvl = levelAt(depth);
  if (!lvl || lvl.automated.value.includes(id)) return;
  if (!spendChips(CRON_CHIP, 1)) return;
  batch(() => {
    lvl.automated.value = [...lvl.automated.value, id];
    collect(depth, id);
  });
  say('Scheduled a cron job. This Device collects its own bytes now.');
}

/**
 * fork(): buy a dwarf at fork()'s Level. It appears on the free cell nearest the Entry in
 * fork()'s Mine (at forkDepth).
 */
export function buyDwarf(depth: number) {
  const lvl = levelAt(depth);
  if (!lvl || forkId(lvl.def) === undefined) return;
  if (depth !== forkDepth.value) {
    say(`fork() has moved on to Mine ${forkDepth.value}. Buy dwarves there.`);
    return;
  }
  const price = dwarfPrice(dwarvesBought.value);
  if (bytes.value < price) {
    say(`A new dwarf costs ${formatBytes(price)}. Keep digging!`);
    return;
  }
  const spot = nearestFree(lvl, arrivalCell(lvl.def));
  if (spot === null) {
    say('No room near the Entry for a new dwarf. Move someone out of the way.');
    return;
  }
  const level = forkLevel.value;
  const id = Math.max(0, ...dwarves.value.map((d) => d.id)) + 1;
  batch(() => {
    bytes.value -= price;
    dwarvesBought.value += 1;
    dwarves.value = [...dwarves.value, { id, level, depth, pos: spot, target: null, ...STOP }];
    selectedDwarf.value = id;
  });
  say(`fork() spawned an L${level} dwarf.`);
}

// ── Comm port upgrades ─────────────────────────────────────────────────────
export function upgradeCommPort(depth: number) {
  const lvl = levelAt(depth);
  if (!lvl) return;
  const port = lvl.port.value;
  const tech = commPortTech(port.tech);
  if (!spendChips(tech.id, chipsToUpgrade(port.level))) return;
  const upgraded = { ...port, level: port.level + 1 };
  lvl.port.value = upgraded;
  say(`${tech.name} upgraded to Level ${upgraded.level}: Bandwidth L${commPortBandwidthOf(upgraded)}, room for ${commPortCapacityOf(upgraded)}.`);
}

/** Switch to the next Comm Port Technology, which drops the port back to Level 1. */
export function rewireCommPort(depth: number) {
  const lvl = levelAt(depth);
  if (!lvl) return;
  const port = lvl.port.value;
  const next = nextCommPortTech(port.tech);
  if (!next) return;
  if (!spendChips(next.id, chipsToUpgrade(1))) return;
  const rewired = { ...port, tech: next.id, level: 1 };
  lvl.port.value = rewired;
  say(`Rewired for ${next.name}! Back to Level 1: Bandwidth L${commPortBandwidthOf(rewired)}, room for ${commPortCapacityOf(rewired)}.`);
}

export function installDuplex(depth: number) {
  const lvl = levelAt(depth);
  if (!lvl || lvl.port.value.duplex) return;
  if (!spendChips(DUPLEX_CHIP, 1)) return;
  lvl.port.value = { ...lvl.port.value, duplex: true };
  say(`Full duplex! Dwarves in Mine ${depth + 1} can walk down through its Entry to come back up.`);
}

/** A fresh start: one L1 dwarf just inside the first Mine's Entry. */
export function ensureStartingDwarf() {
  const first = levels.value[0];
  if (first && dwarves.value.length === 0) {
    dwarves.value = [{ id: 1, level: 1, depth: first.def.depth, pos: arrivalCell(first.def), target: null, ...STOP }];
    selectedDwarf.value = 1;
  }
}

/**
 * Start a LAN on Mine `def` alone: one L1 dwarf at its Entry, selected, and fork() there at Level 1.
 * Every Device starts at its starting Level. Call inside a batch.
 */
function beginLan(def: MineDef) {
  levels.value = [makeLevelState(def)];
  dwarves.value = [{ id: 1, level: 1, depth: def.depth, pos: arrivalCell(def), target: null, ...STOP }];
  forkLevel.value = 1;
  forkDepth.value = def.depth;
  selectedDwarf.value = 1;
  dialogSubject.value = null;
}

/**
 * A brand-new game on Mine `def` alone: one L1 dwarf at its Entry, fork() there at Level 1, no
 * bytes or chips, every Device at its starting Level. For headless runs (scripts/pace-sim.ts); the
 * game itself starts from a save or loadLevel.
 */
export function startFresh(def: MineDef) {
  batch(() => {
    beginLan(def);
    dwarvesBought.value = 0;
    inventory.value = {};
    bytes.value = 0;
    lifetimeBytes.value = 0;
    message.value = null;
    loading.value = false;
  });
}

/** Is a dwarf standing under the USB port of Mine `lvl`, to carry the stick? */
function hasExitCarrier(lvl: LevelState): boolean {
  return dwarves.value.some((d) => d.depth === lvl.def.depth && underExit(lvl.def, d.pos));
}

/** Does Mine `lvl` have a dug-out USB port? */
function hasOpenUsbPort(lvl: LevelState): boolean {
  return lvl.def.exit.kind === 'usb' && !lvl.exit.value.buried;
}

/**
 * Would sneakernet() go now: the Mine at `depth` has an open USB port with a dwarf under it?
 * Its Sneakernet button asks this too.
 */
export function canSneakernet(depth: number): boolean {
  const lvl = levelAt(depth);
  return !!lvl && hasOpenUsbPort(lvl) && hasExitCarrier(lvl);
}

/**
 * Sneakernet: a dwarf standing under the open USB port carries the data to the next LAN.
 * The old LAN is gone for good, and every Device Level with it (and the chips spent on them). You
 * keep bytes and unspent chips, and start over with a single L1 dwarf. fork() comes along to the
 * new LAN's first Mine and drops to Level 1, so it makes dwarves that merge with that one; its
 * price does not reset (ADR 0008).
 */
export async function sneakernet(depth: number) {
  const lvl = levelAt(depth);
  if (!lvl || !hasOpenUsbPort(lvl)) return;
  if (!hasExitCarrier(lvl)) {
    say('Walk a dwarf under the USB port first. Someone has to carry the stick.');
    return;
  }
  loading.value = true;
  try {
    const def = await simulationAdapters().fetchMine(depth + 1);
    batch(() => {
      beginLan(def);
    });
    say(`Sneakernet complete! Welcome to LAN ${def.lan + 1}: ${def.theme.name}.`);
  } catch (err) {
    sayMineFetchFailed(err, 'The USB stick is corrupted. (Network error. Try again.)');
  } finally {
    loading.value = false;
  }
}
