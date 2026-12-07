import { batch } from '@preact/signals-react';
import {
  bufferCap,
  bugChipCount,
  BUG_TURN,
  bugTurn,
  idleBugTurn,
  combat,
  chipName,
  chipsToUpgrade,
  CLOCK,
  CRON_CHIP,
  deviceRate,
  DUPLEX_CHIP,
  dwarfPrice,
  ECONOMY,
  FLOATER,
  FORGE_ID,
  getBug,
  getDeviceModel,
  isRevealedBug,
  mineChipPool,
  multiRockReward,
  neighbor,
  neighbors,
  nextPortTech,
  portCapacity,
  portLevelColumn,
  portTech,
  type Block,
  type BugAttack,
  type BugBlock,
  type HiddenBug,
  type Direction,
  type LevelDef,
  type Loot,
} from '@dmd/shared';
import { MineIdMismatchError, mineIdMismatchLine } from '../api/errors.ts';
import { updateAfterMismatch } from './update.ts';
import { simulationAdapters } from './simulationAdapters.ts';
import { formatBytes } from '../game/format.ts';
import {
  arrivalCell,
  bytes,
  deviceDef,
  deviceLevels,
  dwarfAt,
  dwarves,
  dwarvesBought,
  EXIT,
  inventory,
  isMinable,
  isWalkable,
  levelAt,
  levelOf,
  levels,
  lifetimeBytes,
  loading,
  makeLevelState,
  message,
  selectedDwarf,
  dialogSubject,
  drainKey,
  drains,
  fillFraction,
  floaters,
  underExit,
  type Dwarf,
  type FloaterCell,
  type LevelState,
  welcomeBack,
} from './world.ts';
import type { RestoredMine } from './saveMigrations.ts';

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

function addChips(chip: string, count: number) {
  inventory.value = { ...inventory.value, [chip]: (inventory.value[chip] ?? 0) + count };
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

/** Free walkable cell nearest `from` (by walking distance), or null. */
function nearestFree(lvl: LevelState, from: number): number | null {
  const { width, height, depth } = lvl.def;
  const seen = new Set([from]);
  const queue = [from];
  while (queue.length) {
    const c = queue.shift()!;
    if (isWalkable(lvl.blocks.value[c]) && !dwarfAt(depth, c)) return c;
    for (const dir of DIRS) {
      const n = neighbor(c, dir, width, height);
      if (n === null || seen.has(n) || !isWalkable(lvl.blocks.value[n])) continue;
      seen.add(n);
      queue.push(n);
    }
  }
  return null;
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
 * Fetch and append a Mine to the Chain, or restore one from a save. A saved Mine that carries its
 * LevelDef is built from it with no request; one saved without it is fetched, with the save laid on top.
 */
export async function loadLevel(depth: number, saved?: RestoredMine): Promise<boolean> {
  if (levelAt(depth)) return true;
  loading.value = true;
  try {
    const def = saved?.def ?? (await simulationAdapters().fetchLevel(depth));
    const last = levels.value.at(-1)?.def.depth;
    if (!levelAt(depth) && (last === undefined || last === depth - 1)) {
      levels.value = [...levels.value, makeLevelState(def, saved)];
    }
    return true;
  } catch (err) {
    sayMineFetchFailed(err, 'Connection lost. The mine shaft is buffering…');
    return false;
  } finally {
    loading.value = false;
  }
}

// ── Digging ───────────────────────────────────────────────────────────────────
/** Stop every dwarf in this Mine whose target matches. */
function freeDiggers(lvl: LevelState, matches: (target: number) => boolean) {
  const depth = lvl.def.depth;
  if (dwarves.value.some((d) => d.depth === depth && d.target !== null && matches(d.target))) {
    dwarves.value = dwarves.value.map((d) =>
      d.depth === depth && d.target !== null && matches(d.target) ? { ...d, target: null } : d,
    );
  }
}

/** A Bug that hid in a rock, now in the open: stunned, standing on the rock's loot. */
function revealBug(bug: HiddenBug, loot: Loot): Block {
  return { kind: 'bug', ...bug, revealed: true, stunned: true, item: loot };
}

/**
 * Remove `amount` bytes from what's being mined: a rock cell, a buried Device (via any of its
 * cells), or EXIT (the port). Breaking a rock leaves its loot as an item, under the Bug if one hid
 * in it; a Device or port is uncovered all at once. Returns the bytes an uncovering paid (0 if
 * nothing was uncovered).
 */
export function dig(lvl: LevelState, target: number, amount: number): number {
  return batch(() => {
    if (target === EXIT) {
      const exit = lvl.exit.value;
      if (!exit.buried) return 0;
      const remaining = exit.remaining - amount;
      if (remaining > 1e-9) {
        lvl.exit.value = { ...exit, remaining };
        return 0;
      }
      lvl.exit.value = { buried: false, remaining: 0 };
      freeDiggers(lvl, (t) => t === EXIT);
      const { exit: port, width } = lvl.def;
      // Paid here, as the port opens: a USB port's bytes are in hand before any Sneakernet.
      const reward = payMultiRock(lvl, port.level, port.width, { wall: 'top', x: portLevelColumn(port, width) });
      const paid = `+${formatBytes(reward)}`;
      if (port.kind === 'port') {
        say(`Broke through to the network port! ${paid} Walk a dwarf up into it to reach the next Mine.`);
        void loadLevel(lvl.def.depth + 1);
      } else {
        say(`Broke through to a USB port! ${paid} A dwarf standing under it can take the sneakernet to a new computer.`);
      }
      return reward;
    }
    const b = lvl.blocks.value[target];
    if (b?.kind === 'rock') {
      const remaining = b.remaining - amount;
      if (remaining > 1e-9) {
        setBlock(lvl, target, { ...b, remaining });
      } else {
        setBlock(lvl, target, b.bug ? revealBug(b.bug, b.loot) : { kind: 'item', loot: b.loot });
        freeDiggers(lvl, (t) => t === target);
        if (b.bug) say(`A ${getBug(b.bug.species).name} crawls out of the rubble, stunned!`);
      }
      return 0;
    }
    if (b?.kind !== 'device') return 0;
    const id = b.device;
    const state = lvl.devices.value[id];
    if (!state?.buried) return 0;
    const next = lvl.devices.value.slice();
    const remaining = state.remaining - amount;
    next[id] = remaining > 1e-9 ? { buried: true, remaining } : { buried: false, remaining: 0 };
    lvl.devices.value = next;
    if (remaining > 1e-9) return 0;
    const blocks = lvl.blocks.value;
    freeDiggers(lvl, (t) => t !== EXIT && blocks[t]?.kind === 'device' && (blocks[t] as { device: number }).device === id);
    const { model, level, w, h } = deviceDef(lvl, id);
    if (!deviceLevels.value[model]) deviceLevels.value = { ...deviceLevels.value, [model]: 1 };
    const m = getDeviceModel(model);
    const reward = payMultiRock(lvl, level, w * h, upgradeCell(lvl, id));
    say(`Uncovered: ${m.name}! +${formatBytes(reward)} ${m.pun}`);
    return reward;
  });
}

/**
 * Pay for uncovering a multi-rock (DESIGN.md "Devices in the Mine", "Network port and the Chain") of Level `level` and `cells`
 * cells in `lvl`: its multiRockReward goes straight into the bytes, with no chips, and a Floater
 * shows it on `cell`, the multi-rock's Level cell. Returns the bytes paid.
 */
function payMultiRock(lvl: LevelState, level: number, cells: number, cell: FloaterCell): number {
  const reward = multiRockReward(level, cells, lvl.def.depth);
  earn(reward);
  float(lvl.def.depth, cell, `+${formatBytes(reward)}`);
  return reward;
}

/** Device `id`'s upgrade (⇧) cell, where its tiny Level shows while buried; its first cell if it has none. */
function upgradeCell(lvl: LevelState, id: number): number {
  const i = lvl.blocks.value.findIndex((b) => b.kind === 'device' && b.device === id && b.role === 'upgrade');
  if (i >= 0) return i;
  const { x, y } = lvl.def.devices[id]!;
  return y * lvl.def.width + x;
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
  bugIdleClock.set(depth, 0);
  const here = dwarves.value.filter((d) => d.depth === depth).map((d) => d.pos);
  const { blocks, attacks } = bugTurn({ blocks: lvl.blocks.value, width, height }, here, skip);
  lvl.blocks.value = blocks;
  return attacks;
}

/** Fight each attack a Bug made instead of stepping into a dwarf's cell, in order. */
function fightBugAttacks(lvl: LevelState, attacks: readonly BugAttack[]) {
  for (const attack of attacks) {
    const target = dwarfAt(lvl.def.depth, attack.dwarf);
    if (target) fight(lvl, target.id, attack.bug, 'bug');
  }
}

/**
 * Seconds since each Mine's last dwarf step, by depth, for its idle Bug turns. Transient, like the
 * walk and strike timers: a page load or a catch-up starts every count again from 0.
 */
const bugIdleClock = new Map<number, number>();

/** Forget every Mine's idle Bug clock. */
export function resetBugIdle() {
  bugIdleClock.clear();
}

/**
 * Let `dt` foreground game seconds pass for the Bugs. A Mine with no dwarf step for
 * BUG_TURN.idleSeconds takes an idle Bug turn, and another every BUG_TURN.idleSeconds after:
 * Bugs that are not stunned step toward the nearest dwarf, and their attacks are fought
 * (DESIGN.md "Moving dwarves"). Never called during a catch-up.
 */
export function idleBugs(dt: number) {
  for (const lvl of levels.value) {
    const { depth, width, height } = lvl.def;
    let t = (bugIdleClock.get(depth) ?? 0) + dt;
    while (t >= BUG_TURN.idleSeconds) {
      t -= BUG_TURN.idleSeconds;
      const here = dwarves.value.filter((d) => d.depth === depth).map((d) => d.pos);
      const { blocks, attacks } = idleBugTurn({ blocks: lvl.blocks.value, width, height }, here);
      lvl.blocks.value = blocks;
      fightBugAttacks(lvl, attacks);
    }
    bugIdleClock.set(depth, t);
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
 * a same-level dwarf (`merged`), or went nowhere (`blocked`).
 */
export type StepOutcome = 'moved' | 'mined' | 'fought' | 'merged' | 'blocked';

/**
 * Try to step dwarf `id` into adjacent cell `n`. A rock or buried Device in the way gets mined
 * instead; a revealed Bug gets attacked; a same-level dwarf merges; an item is picked up. A step
 * onto the cell is `moved` even if Attacks follow it; moveDwarf tells those apart.
 */
function stepInto(id: number, n: number, fromPath: boolean): StepOutcome {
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
function stepIntoExit(id: number): StepOutcome {
  const d = getDwarf(id)!;
  const lvl = levelAt(d.depth)!;
  if (lvl.exit.value.buried) {
    updateDwarf(id, { ...STOP, target: EXIT });
    return 'mined';
  }
  if (lvl.def.exit.kind === 'port') return travelDown(id) ? 'moved' : 'blocked';
  updateDwarf(id, STOP);
  dialogSubject.value = { kind: 'port', depth: d.depth };
  say('This dwarf is at the USB port. Ready to sneakernet to the next computer?');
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

/** Path step used by the game loop. Returns true if the dwarf moved or merged. */
export function walkStep(id: number): boolean {
  const d = getDwarf(id);
  if (!d || d.path.length === 0) return false;
  const outcome = stepInto(id, d.path[0]!, true);
  return outcome === 'moved' || outcome === 'merged';
}

/** After a walked path ends: start on the goal (a cell next to the dwarf, or the port above). */
export function reachGoal(id: number) {
  const d = getDwarf(id);
  const lvl = d && levelAt(d.depth);
  if (!d || !lvl || d.goal === null) return;
  if (d.goal === EXIT) {
    updateDwarf(id, { goal: null });
    if (underExit(lvl.def, d.pos)) stepIntoExit(id);
    return;
  }
  const adjacent = DIRS.some((dir) => neighbor(d.pos, dir, lvl.def.width, lvl.def.height) === d.goal);
  updateDwarf(id, adjacent && isMinable(lvl, d.goal) ? { target: d.goal, goal: null } : { goal: null });
  if (adjacent && lvl.blocks.value[d.goal]?.kind === 'bug') stepInto(id, d.goal, false); // dropped on a Bug: bump it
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
    say('Dwarves can only walk around their own Mine. Use the network port to change Mines.');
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

/** Through this Mine's open network port to just inside the next Mine's Entry. */
function travelDown(id: number): boolean {
  const d = getDwarf(id)!;
  const lvl = levelAt(d.depth)!;
  const port = lvl.port.value;
  const tech = portTech(port.tech);
  if (d.level > tech.maxDwarfLevel) {
    updateDwarf(id, STOP);
    say(`${tech.name} can't carry an L${d.level} dwarf (max L${tech.maxDwarfLevel}).`);
    return false;
  }
  if (port.passed >= portCapacity(port.level)) {
    updateDwarf(id, STOP);
    say(`The port is full (${port.passed}/${portCapacity(port.level)} dwarves through). Upgrade it for more.`);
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
  });
  say(`Connected to Mine ${next.def.depth}! (${port.passed + 1}/${portCapacity(port.level)} through)`);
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

let nextFloater = 1;

/** Float `text` over a cell of the Mine at `depth`: a Floater, for FLOATER.seconds. */
function float(depth: number, cell: FloaterCell, text: string) {
  floaters.value = [...floaters.value, { id: nextFloater++, depth, cell, text, ttl: FLOATER.seconds }];
}

/** Let `realDt` real seconds pass for the Floaters; the expired ones go. */
export function ageFloaters(realDt: number) {
  if (floaters.value.length === 0) return;
  floaters.value = floaters.value.map((f) => ({ ...f, ttl: f.ttl - realDt })).filter((f) => f.ttl > 1e-9);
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
 * Dwarf `id` loses a Level. At Level 1 it crashes instead: it is removed, its Network-port place
 * is freed and it is no longer selected. If it was the last dwarf anywhere, a free L1 dwarf boots
 * up at the Entry of the Computer's first Mine. Returns what to add to the status message.
 */
function loseLevel(id: number): string {
  const d = getDwarf(id)!;
  if (d.level > 1) {
    updateDwarf(id, { level: d.level - 1 });
    return '';
  }
  dwarves.value = dwarves.value.filter((x) => x.id !== id);
  if (selectedDwarf.value === id) selectedDwarf.value = null;
  const above = levelAt(d.depth - 1);
  if (above) above.port.value = { ...above.port.value, passed: Math.max(0, above.port.value.passed - 1) };
  const first = levels.value[0];
  if (dwarves.value.length > 0 || !first) return ' It crashed! (Core dumped.)';
  const pos = nearestFree(first, arrivalCell(first.def)) ?? arrivalCell(first.def);
  dwarves.value = [{ id: d.id + 1, level: 1, depth: first.def.depth, pos, target: null, ...STOP }];
  selectedDwarf.value = d.id + 1;
  return ` It crashed! A fresh L1 dwarf reboots at Mine ${first.def.depth}'s Entry.`;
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
    return;
  }
  if (result === 'fumble') float(depth, byDwarf ? d.pos : cell, 'Fumble! −1 Lv');
  if ((result === 'win') === byDwarf) {
    // The Bug loses: beaten by the dwarf, or fumbling its own attack.
    if (result === 'fumble' && bug.level > 1) {
      setBlock(lvl, cell, { ...bug, level: bug.level - 1 });
      say(`The ${name} trips over its own stack trace: down to L${bug.level - 1}.`);
      return;
    }
    const { chips, chip } = defeatBug(lvl, cell, bug.level);
    float(depth, cell, `+${chips} chips`);
    const paid = `+${chips} × ${chipName(chip)}`;
    say(result === 'win' ? `${capital(yours)} squashed the ${name}! ${paid}.` : `The ${name} segfaults on its own attack! ${paid}.`);
    return;
  }
  // The dwarf loses: beaten by the Bug, or fumbling its own attack.
  if (result === 'win') float(depth, d.pos, '−1 Lv');
  const lead = result === 'win' ? `The ${name} bites ${yours}: −1 Lv.` : `${capital(yours)} fumbles against the ${name}: −1 Lv.`;
  say(lead + loseLevel(id));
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
    else if (b.role === 'upgrade') upgradeDevice(deviceDef(lvl, b.device).model);
    else dialogSubject.value = { kind: 'device', depth, device: b.device };
    return;
  }
  if (b.kind === 'item') pickUpItem(lvl, i);
  if (b.kind === 'rock') say('Move a dwarf next to it (or drag one onto it) to mine it.');
}

/** Tap the Network or USB port's stretch of Wall: open its dialog. */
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
    startDrain(depth, id, fillFraction(lvl, id, deviceLevels.value));
    const next = lvl.buffers.value.slice();
    next[id] = 0;
    lvl.buffers.value = next;
  });
  say(`Collected ${formatBytes(amount)}.`);
}

/**
 * The drawn drain ends the drain (endDrain, on its animationend), so the refill starts only once
 * the fill is really empty, however late the page drew it. This timer is the backstop for a drain
 * that's never drawn: twice the drain, so it never cuts a drawn one short.
 */
const BACKSTOP_DRAINS = 2;
const drainTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Start Device `id`'s drain in the Mine at `depth`, from fill level `from` (0..1): called whenever
 * its Buffer is collected, by the player or a cron job, however little was in it.
 */
function startDrain(depth: number, id: number, from: number) {
  const key = drainKey(depth, id);
  clearTimeout(drainTimers.get(key));
  drains.value = new Map(drains.peek()).set(key, from);
  drainTimers.set(key, setTimeout(() => endDrain(depth, id), CLOCK.drainMs * BACKSTOP_DRAINS));
}

/** End Device `id`'s drain: its fill follows the Buffer again, rising from empty. */
export function endDrain(depth: number, id: number) {
  const key = drainKey(depth, id);
  clearTimeout(drainTimers.get(key));
  drainTimers.delete(key);
  if (!drains.peek().has(key)) return;
  const next = new Map(drains.peek());
  next.delete(key);
  drains.value = next;
}

/** Spend chips to raise a Device model's Level (affects every Device of that model). */
export function upgradeDevice(model: string) {
  const level = levelOf(model);
  if (!spendChips(model, chipsToUpgrade(level))) return;
  deviceLevels.value = { ...deviceLevels.value, [model]: level + 1 };
  say(`${getDeviceModel(model).name} is now Level ${level + 1}.`);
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

/** fork(): buy a dwarf at fork()'s Level. It appears on the free cell nearest the Entry. */
export function buyDwarf(depth: number) {
  const lvl = levelAt(depth);
  if (!lvl) return;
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
  const level = levelOf(FORGE_ID);
  const id = Math.max(0, ...dwarves.value.map((d) => d.id)) + 1;
  batch(() => {
    bytes.value -= price;
    dwarvesBought.value += 1;
    dwarves.value = [...dwarves.value, { id, level, depth, pos: spot, target: null, ...STOP }];
    selectedDwarf.value = id;
  });
  say(`fork() spawned an L${level} dwarf.`);
}

// ── Network port upgrades ─────────────────────────────────────────────────────
export function upgradePort(depth: number) {
  const lvl = levelAt(depth);
  if (!lvl) return;
  const port = lvl.port.value;
  const tech = portTech(port.tech);
  if (!spendChips(tech.id, chipsToUpgrade(port.level))) return;
  lvl.port.value = { ...port, level: port.level + 1 };
  say(`${tech.name} upgraded to Level ${port.level + 1}.`);
}

/** Switch to the next Port technology. Carries bigger dwarves, but drops back to Level 1. */
export function upgradePortTech(depth: number) {
  const lvl = levelAt(depth);
  if (!lvl) return;
  const port = lvl.port.value;
  const next = nextPortTech(port.tech);
  if (!next) return;
  if (!spendChips(next.id, chipsToUpgrade(1))) return;
  lvl.port.value = { ...port, tech: next.id, level: 1 };
  say(`Rewired for ${next.name}! It carries up to L${next.maxDwarfLevel} dwarves, but it's back to Level 1.`);
}

export function installDuplex(depth: number) {
  const lvl = levelAt(depth);
  if (!lvl || lvl.port.value.duplex) return;
  if (!spendChips(DUPLEX_CHIP, 1)) return;
  lvl.port.value = { ...lvl.port.value, duplex: true };
  say(`Full duplex! Dwarves in Mine ${depth + 1} can walk down through its Entry to come back up.`);
}

/**
 * Fill Device buffers as if `seconds` passed (also used by catch-up for time away).
 * A cron job empties an automated Device's Buffer into your bytes each time it fills.
 */
export function produceFor(seconds: number) {
  batch(() => {
    for (const lvl of levels.value) {
      const buf = lvl.buffers.value.slice();
      let changed = false;
      lvl.def.devices.forEach((d, id) => {
        if (lvl.devices.value[id]?.buried) return;
        const model = getDeviceModel(d.model);
        if (model.baseRate === 0) return;
        const level = levelOf(d.model);
        const cap = bufferCap(model, level);
        let v = (buf[id] ?? 0) + deviceRate(model, level) * seconds;
        if (lvl.automated.value.includes(id)) {
          // A cron job empties every full Buffer; output past the cap carries over.
          const full = Math.floor(v / cap);
          if (full > 0) {
            earn(full * cap);
            v -= full * cap;
            startDrain(lvl.def.depth, id, 1);
          }
        } else {
          v = Math.min(cap, v);
        }
        if (v !== buf[id]) {
          buf[id] = v;
          changed = true;
        }
      });
      if (changed) lvl.buffers.value = buf;
    }
  });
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
 * A brand-new game on Mine `def` alone: one L1 dwarf at its Entry, no bytes, chips or Device
 * Levels. For headless runs (scripts/pace-sim.ts); the game itself starts from a save or loadLevel.
 */
export function startFresh(def: LevelDef) {
  batch(() => {
    levels.value = [makeLevelState(def)];
    dwarves.value = [{ id: 1, level: 1, depth: def.depth, pos: arrivalCell(def), target: null, ...STOP }];
    dwarvesBought.value = 0;
    inventory.value = {};
    deviceLevels.value = {};
    bytes.value = 0;
    lifetimeBytes.value = 0;
    selectedDwarf.value = 1;
    dialogSubject.value = null;
    message.value = null;
    loading.value = false;
  });
}

/**
 * Sneakernet: a dwarf standing under the open USB port carries the data to the next Computer.
 * The old Computer is gone for good. You keep bytes, chips and Device Levels, and start over with
 * a single L1 dwarf.
 */
/** Is a dwarf standing under the Exit of the Mine at `depth`, to carry the stick? */
function hasExitCarrier(lvl: LevelState): boolean {
  return dwarves.value.some((d) => d.depth === lvl.def.depth && underExit(lvl.def, d.pos));
}

/**
 * Would sneakernet() go now: the Mine at `depth` has an open USB port with a dwarf under it?
 * Its Sneakernet button asks this too.
 */
export function canSneakernet(depth: number): boolean {
  const lvl = levelAt(depth);
  return !!lvl && lvl.def.exit.kind === 'usb' && !lvl.exit.value.buried && hasExitCarrier(lvl);
}

export async function sneakernet(depth: number) {
  const lvl = levelAt(depth);
  if (!lvl || lvl.def.exit.kind !== 'usb' || lvl.exit.value.buried) return;
  if (!canSneakernet(depth)) {
    say('Walk a dwarf under the USB port first. Someone has to carry the stick.');
    return;
  }
  loading.value = true;
  try {
    const def = await simulationAdapters().fetchLevel(depth + 1);
    batch(() => {
      levels.value = [makeLevelState(def)];
      dwarves.value = [{ id: 1, level: 1, depth: def.depth, pos: arrivalCell(def), target: null, ...STOP }];
      dwarvesBought.value = 0;
      selectedDwarf.value = 1;
      dialogSubject.value = null;
    });
    say(`Sneakernet complete! Welcome to computer ${def.computer + 1}: ${def.theme.name}.`);
  } catch (err) {
    sayMineFetchFailed(err, 'The USB stick is corrupted. (Network error. Try again.)');
  } finally {
    loading.value = false;
  }
}
