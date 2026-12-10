/**
 * The Mine simulation: the game clock and everything that happens on it without a player's command.
 * Live play ticks (`tick`, driven by `startLoop` through `advanceTo`); time away is credited in one
 * go by the same rules (`catchUp`). Inside: idle dwarves choosing targets, Strikes digging rocks,
 * Devices and the port, Devices filling their Buffers and cron jobs emptying them, dragged dwarves
 * walking their paths, idle Bug turns, Floaters fading and Device drains ending, with the per-dwarf
 * and per-Mine clocks those need.
 *
 * It reads no build globals: speed, Dev mode and Mine fetches come as adapters that whoever runs it
 * passes to `initSimulation` at startup (main.tsx for the live client, scripts/pace-sim.ts for the
 * pace simulator); left out, they default to the live client's (`api` for Mine fetches). The live
 * loop driver `startLoop` uses the DOM (page visibility, `pageshow`) and an interval timer, so
 * callers without a page drive the clock through `tick`, `advanceTo` or `catchUp` instead.
 *
 * Player commands live in actions.ts and call back in only where they touch a clock here:
 * `startDrain` when a Buffer is collected, `bugsTookTurn` after a dwarf's step, `reachGoal` when a
 * drop needs no walking, and `simulationAdapters` for Mine fetches. A dragged dwarf's path steps
 * go through actions.ts's `stepInto`, the same step a key press takes. The page ends a drawn drain
 * with `endDrain`.
 */
import { batch } from '@preact/signals-react';
import {
  bufferCap,
  BUG_TURN,
  CLOCK,
  deviceRate,
  DIG_CURVE,
  getBug,
  getDeviceModel,
  idleBugTurn,
  mineOrder,
  multiRockReward,
  neighbor,
  portLevelColumn,
  strikeDamage,
  strikesToDig,
  type Block,
  type HiddenBug,
  type MineDef,
  type Loot,
} from '@dmd/shared';
import { api } from '../api/client.ts';
import { formatBytes } from '../game/format.ts';
import { earn, fightBugAttacks, float, loadLevel, say, setBlock, stepInto, stepIntoExit, updateDwarf } from './actions.ts';
import { walkHeldKey } from './keyboard.ts';
import {
  bytes,
  deviceDef,
  deviceLevels,
  drainKey,
  drains,
  dwarves,
  EXIT,
  floaters,
  isMinable,
  lastSimulatedAt,
  levelAt,
  levelOf,
  levels,
  underExit,
  welcomeBack,
  type AwaySummary,
  type Dwarf,
  type FloaterCell,
  type LevelState,
} from './world.ts';

// ── Adapters ──────────────────────────────────────────────────────────────────
/**
 * What the simulation takes from whoever runs it, instead of reading build globals:
 * the live client (main.tsx) and the pace simulator (scripts/pace-sim.ts) each pass their own at
 * startup through `initSimulation`.
 */
export interface SimulationAdapters {
  /** Game seconds per real second for ordinary ticks. 1 except under the dev fast-forward `?speed=N`. */
  speed: number;
  /** Fetch Mine `depth`'s MineDef. */
  fetchMine: (depth: number) => Promise<MineDef>;
  /**
   * Dev mode (`npm run dev`, or a server run with `NODE_ENV=development`): a failed Mine fetch is
   * logged and a Mine identity mismatch is explained, rather than fetching the new build and
   * reloading onto it.
   */
  dev: boolean;
}

/** The live game's production adapters: what runs until `initSimulation` says otherwise. */
const defaults: SimulationAdapters = {
  speed: 1,
  fetchMine: (depth) => api.level(depth),
  dev: false,
};

let adapters: SimulationAdapters = { ...defaults };

/** Start the simulation with `given`; any left out take their production default. */
export function initSimulation(given: Partial<SimulationAdapters>) {
  adapters = { ...defaults, ...given };
}

/** The adapters the simulation runs with now. */
export function simulationAdapters(): SimulationAdapters {
  return adapters;
}

/**
 * The dev fast-forward for playtesting and balancing, from a page's query string
 * (http://localhost:5173/?speed=20). Outside Dev mode it is always 1.
 */
export function speedFromQuery(search: string, dev: boolean): number {
  if (!dev) return 1;
  const speed = Number(new URLSearchParams(search).get('speed'));
  return speed > 0 ? speed : 1;
}

// ── Clocks ────────────────────────────────────────────────────────────────────
// Transient, not game state, so they live outside signals: a page load or a catch-up starts them
// all again from 0.
/** Game seconds since each dragged dwarf's last path step, by dwarf id. */
const walkClock = new Map<number, number>();
/** Game seconds into each digging dwarf's current Strike, and what it was striking, by dwarf id. */
const strikeClock = new Map<number, { target: number; t: number }>();
/** Seconds since each Mine's last dwarf step, by depth, for its idle Bug turns. */
const bugIdleClock = new Map<number, number>();

/**
 * Forget every dwarf's walk and strike timers and every Mine's idle Bug clock, as a fresh page
 * load does. For headless runs, and after a catch-up.
 */
export function resetTimers() {
  walkClock.clear();
  strikeClock.clear();
  bugIdleClock.clear();
}

/** The Bugs in the Mine at `depth` just took a turn after a dwarf's step: its idle count starts again. */
export function bugsTookTurn(depth: number) {
  bugIdleClock.set(depth, 0);
}

// ── Walking a path ────────────────────────────────────────────────────────────
/** One step along dwarf `id`'s dragged path. Returns true if the dwarf moved or merged. */
function walkStep(id: number): boolean {
  const d = dwarves.value.find((x) => x.id === id);
  if (!d || d.path.length === 0) return false;
  const outcome = stepInto(id, d.path[0]!, true);
  return outcome === 'moved' || outcome === 'merged';
}

/**
 * After a walked path ends (or a drop needs no walking): start on the goal, a cell next to the
 * dwarf or the port above.
 */
export function reachGoal(id: number) {
  const d = dwarves.value.find((x) => x.id === id);
  const lvl = d && levelAt(d.depth);
  if (!d || !lvl || d.goal === null) return;
  if (d.goal === EXIT) {
    updateDwarf(id, { goal: null });
    if (underExit(lvl.def, d.pos)) stepIntoExit(id);
    return;
  }
  const adjacent = isNextTo(lvl.def, d.pos, d.goal);
  updateDwarf(id, adjacent && isMinable(lvl, d.goal) ? { target: d.goal, goal: null } : { goal: null });
  if (adjacent && lvl.blocks.value[d.goal]?.kind === 'bug') stepInto(id, d.goal, false); // dropped on a Bug: bump it
}

// ── The game clock ────────────────────────────────────────────────────────────
/**
 * Advance the game by `dt` game seconds. `realDt` is the wall-clock time behind them, which differs
 * only under the dev fast-forward (?speed=N): held-key walking follows how long a human holds a
 * key, so it runs on real time.
 */
export function tick(dt: number, realDt = dt) {
  batch(() => {
    produceFor(dt);
    ageFloaters(realDt);

    // 1. Walk: a held direction key (real time), then dragged paths, one cell per DIG_CURVE.walkSeconds.
    walkHeldKey(realDt);
    for (const d of dwarves.value.filter((x) => x.path.length > 0)) {
      let t = (walkClock.get(d.id) ?? 0) + dt;
      while (t >= DIG_CURVE.walkSeconds) {
        t -= DIG_CURVE.walkSeconds;
        if (!walkStep(d.id)) break;
        const after = dwarves.value.find((x) => x.id === d.id);
        if (!after) break; // merged away
        if (after.path.length === 0) {
          reachGoal(d.id);
          break;
        }
      }
      walkClock.set(d.id, t);
    }

    // 2. Idle dwarves start on the next thing next to them.
    chooseTargets();

    // 3. Strike. Each dwarf removes strikeDamage(Level) bytes per strike. Everyone touching the
    //    same rock, Device or port adds up.
    const jobs = digJobs((d) => {
      const clock = strikeClock.get(d.id);
      const t = (clock && clock.target === d.target ? clock.t : 0) + dt;
      const strikes = Math.floor(t / DIG_CURVE.strikeSeconds);
      strikeClock.set(d.id, { target: d.target!, t: t - strikes * DIG_CURVE.strikeSeconds });
      return strikes * strikeDamage(d.level);
    });
    for (const job of jobs) dig(job.lvl, job.target, job.damage);

    // 4. Bugs in a Mine with no dwarf step for BUG_TURN.idleSeconds take an idle turn.
    idleBugs(dt);
  });
}

/**
 * Simulate the game up to wall-clock time `now` (ms) from lastSimulatedAt. A short gap is an
 * ordinary tick; one longer than CLOCK.maxCatchUpSeconds (a reload, a hidden tab, a resumed page)
 * is time away and goes through catchUp. A clock that went backwards credits nothing.
 */
export function advanceTo(now: number) {
  const gap = (now - lastSimulatedAt.peek()) / 1000;
  lastSimulatedAt.value = now;
  if (gap > CLOCK.maxCatchUpSeconds) {
    catchUp(gap);
    resetTimers(); // strike and walk timers belonged to before the gap
  } else if (gap > 0) {
    tick(gap * adapters.speed, gap);
  }
}

/**
 * Start the game clock. Returns a stop function. main.tsx starts it after the Update handler
 * (state/update.ts) has registered its resume listener, so at a resume an Update takes over before
 * this catches up the time away (ADR-0005): the new build catches it up instead.
 */
export function startLoop(): () => void {
  const sync = () => advanceTo(Date.now());
  // A hidden tab stands still (browsers throttle its timers anyway); coming back credits the whole
  // time it was hidden in one catch-up, so the welcome-back summary sees it as one absence.
  const id = setInterval(() => {
    if (document.visibilityState !== 'hidden') sync();
  }, CLOCK.tickMs);
  // A tab coming back, or a page restored from the back/forward cache, catches up at once.
  const onVisible = () => {
    if (document.visibilityState === 'visible') sync();
  };
  document.addEventListener('visibilitychange', onVisible);
  addEventListener('pageshow', sync);
  return () => {
    clearInterval(id);
    document.removeEventListener('visibilitychange', onVisible);
    removeEventListener('pageshow', sync);
  };
}

// ── Catch-up ──────────────────────────────────────────────────────────────────
/**
 * Credit `seconds` of time away (a reload, a hidden tab, a resumed page) in one go, using the live
 * rules event by event rather than tick by tick. Time below 0 counts as 0, and at most
 * CLOCK.maxOfflineSeconds is credited.
 *
 * Dwarves keep striking their targets; dwarves on the same rock add up. When something breaks,
 * each freed dwarf starts on the next adjacent thing in its Level's order, or stands idle. Nobody
 * walks, nothing is picked up, and Bugs don't change. Devices produce throughout, a Device
 * uncovered on the way from the moment it was uncovered. A Device uncovered or a port opened pays
 * its reward as live, but without a Floater: the summary reports the bytes.
 *
 * Returns what happened. A long enough absence also opens the welcome-back summary. Like tick(),
 * this is part of the game clock (advanceTo calls it), so it writes game state directly.
 */
export function catchUp(seconds: number): AwaySummary {
  const away = Math.max(0, seconds);
  const credited = Math.min(CLOCK.maxOfflineSeconds, away);
  const before = bytes.peek();
  let rocksBroken = 0;
  let devicesUncovered = 0;
  let portsOpened = 0;
  /** Bytes paid for uncovering Devices and opening ports: not from cron jobs. */
  let uncoverBytes = 0;
  // The summary reports the uncover rewards, so the Floaters they spawn go; earlier ones stay.
  const floatersBefore = floaters.peek();

  batch(() => {
    let strikesLeft = Math.floor(credited / DIG_CURVE.strikeSeconds);
    let produced = 0;
    while (strikesLeft > 0) {
      chooseTargets();
      // Per job: the bytes one Strike of all its diggers removes, and the Strikes until it breaks.
      const jobs = digJobs((d) => strikeDamage(d.level)).map((job) => ({
        ...job,
        strikes: strikesToDig(remainingOf(job.lvl, job.target), job.damage),
      }));
      if (jobs.length === 0) break;
      const step = Math.min(strikesLeft, ...jobs.map((j) => j.strikes));
      // Devices produce up to the moment of the break, before any Device it uncovers starts.
      produceFor(step * DIG_CURVE.strikeSeconds);
      produced += step * DIG_CURVE.strikeSeconds;
      for (const job of jobs) {
        const breaks = job.strikes <= step;
        if (breaks && job.target === EXIT) portsOpened++;
        else if (breaks && job.lvl.blocks.value[job.target]?.kind === 'rock') rocksBroken++;
        else if (breaks) devicesUncovered++;
        uncoverBytes += dig(job.lvl, job.target, step * job.damage);
      }
      strikesLeft -= step;
    }
    produceFor(credited - produced);
    if (floaters.peek() !== floatersBefore) floaters.value = floatersBefore;
  });

  const { items, buffered } = waiting();
  const summary: AwaySummary = {
    seconds: credited,
    capped: away > CLOCK.maxOfflineSeconds,
    cronBytes: bytes.peek() - before - uncoverBytes,
    uncoverBytes,
    bufferedBytes: buffered,
    rocksBroken,
    itemsOnFloor: items,
    devicesUncovered,
    portsOpened,
  };
  if (away > CLOCK.welcomeBackSeconds) welcomeBack.value = mergeAwaySummaries(welcomeBack.peek(), summary);
  return summary;
}

/** Items lying on the floor, and bytes waiting in Buffers, across the Chain. */
function waiting(): { items: number; buffered: number } {
  let items = 0;
  let buffered = 0;
  for (const lvl of levels.value) {
    for (const b of lvl.blocks.value) if (b.kind === 'item') items++;
    for (const v of lvl.buffers.value) buffered += v;
  }
  return { items, buffered };
}

/** A summary still on screen absorbs the next one: totals add up, what's waiting is the latest. */
function mergeAwaySummaries(open: AwaySummary | null, next: AwaySummary): AwaySummary {
  if (!open) return next;
  return {
    ...next,
    seconds: open.seconds + next.seconds,
    capped: open.capped || next.capped,
    cronBytes: open.cronBytes + next.cronBytes,
    uncoverBytes: open.uncoverBytes + next.uncoverBytes,
    rocksBroken: open.rocksBroken + next.rocksBroken,
    devicesUncovered: open.devicesUncovered + next.devicesUncovered,
    portsOpened: open.portsOpened + next.portsOpened,
  };
}

// ── Targeting ─────────────────────────────────────────────────────────────────
/** Is `target` something this dwarf can mine from where it stands? */
function validTarget(lvl: LevelState, d: Dwarf, target: number): boolean {
  if (target === EXIT) return underExit(lvl.def, d.pos) && lvl.exit.value.buried;
  return isNextTo(lvl.def, d.pos, target) && isMinable(lvl, target);
}

/** Do cells `a` and `b` of Mine `def` share a side? */
function isNextTo(def: MineDef, a: number, b: number): boolean {
  return (['up', 'left', 'down', 'right'] as const).some((dir) => neighbor(a, dir, def.width, def.height) === b);
}

/**
 * Idle dwarves start on the next thing next to them: odd Levels check W,A,S,D; even D,S,A,W.
 * "Up" from the top row under the port means the port. They never walk or pick things up. A
 * dwarf still walking a path is left alone.
 */
function chooseTargets() {
  for (const d of dwarves.value) {
    const lvl = levelAt(d.depth);
    if (!lvl || d.path.length > 0) continue;
    if (d.target !== null && validTarget(lvl, d, d.target)) continue;
    const { width, height } = lvl.def;
    let next: number | null = null;
    for (const dir of mineOrder(d.level)) {
      const n = neighbor(d.pos, dir, width, height);
      if (n === null && dir === 'up' && validTarget(lvl, d, EXIT)) next = EXIT;
      else if (n !== null && isMinable(lvl, n)) next = n;
      if (next !== null) break;
    }
    if (next !== d.target) updateDwarf(d.id, { target: next });
  }
}

/** One thing being dug, and the bytes everyone striking it removes together. */
interface DigJob {
  lvl: LevelState;
  target: number;
  damage: number;
}

/** Key for "the same thing being dug": a rock cell, a whole Device, or the port. */
function digKey(lvl: LevelState, target: number): string {
  if (target === EXIT) return 'exit';
  const b = lvl.blocks.value[target];
  return b?.kind === 'device' ? `d${b.device}` : `c${target}`;
}

/**
 * What every digging dwarf is working on, Mine by Mine down the Chain, with the bytes `damageOf`
 * each dwarf removes added up per rock, Device or port. A dwarf that removes none adds no job.
 */
function digJobs(damageOf: (d: Dwarf) => number): DigJob[] {
  const jobs = new Map<string, DigJob>();
  for (const lvl of levels.value) {
    const depth = lvl.def.depth;
    for (const d of dwarves.value) {
      if (d.depth !== depth || d.target === null || d.path.length > 0) continue;
      const damage = damageOf(d);
      if (damage === 0) continue;
      const key = `${depth}:${digKey(lvl, d.target)}`;
      const job = jobs.get(key) ?? { lvl, target: d.target, damage: 0 };
      job.damage += damage;
      jobs.set(key, job);
    }
  }
  return [...jobs.values()];
}

/** Bytes still to dig out of `target`: a rock, a buried Device (via any of its cells), or the port. */
function remainingOf(lvl: LevelState, target: number): number {
  if (target === EXIT) return lvl.exit.value.buried ? lvl.exit.value.remaining : 0;
  const b = lvl.blocks.value[target];
  if (b?.kind === 'rock') return b.remaining;
  if (b?.kind !== 'device') return 0;
  const device = lvl.devices.value[b.device];
  return device?.buried ? device.remaining : 0;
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

/** Bytes left below this count as dug out: floating-point dust from summed strikes, not a real remainder. */
const DUG_OUT_EPSILON = 1e-9;

/**
 * Remove `amount` bytes from what's being mined: a rock cell, a buried Device (via any of its
 * cells), or EXIT (the port). Breaking a rock leaves its loot as an item, under the Bug if one hid
 * in it; a Device or port is uncovered all at once. Returns the bytes an uncovering paid (0 if
 * nothing was uncovered).
 */
function dig(lvl: LevelState, target: number, amount: number): number {
  return batch(() => {
    if (target === EXIT) {
      const exit = lvl.exit.value;
      if (!exit.buried) return 0;
      const remaining = exit.remaining - amount;
      if (remaining > DUG_OUT_EPSILON) {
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
        say(`Broke through to the Comm port! ${paid} Walk a dwarf up into it to reach the next Mine.`);
        void loadLevel(lvl.def.depth + 1);
      } else {
        say(`Broke through to a USB port! ${paid} A dwarf standing under it can take the sneakernet to a new computer.`);
      }
      return reward;
    }
    const b = lvl.blocks.value[target];
    if (b?.kind === 'rock') {
      const remaining = b.remaining - amount;
      if (remaining > DUG_OUT_EPSILON) {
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
    next[id] = remaining > DUG_OUT_EPSILON ? { buried: true, remaining } : { buried: false, remaining: 0 };
    lvl.devices.value = next;
    if (remaining > DUG_OUT_EPSILON) return 0;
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
 * Pay for uncovering a multi-rock (DESIGN.md "Devices in the Mine", "Comm port and the Chain") of Level `level` and `cells`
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

// ── Devices ───────────────────────────────────────────────────────────────────
/**
 * Fill Device buffers as if `seconds` passed (also used by catch-up for time away).
 * A cron job empties an automated Device's Buffer into your bytes each time it fills.
 */
function produceFor(seconds: number) {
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
export function startDrain(depth: number, id: number, from: number) {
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

// ── Bugs and Floaters ─────────────────────────────────────────────────────────
/**
 * Let `dt` foreground game seconds pass for the Bugs. A Mine with no dwarf step for
 * BUG_TURN.idleSeconds takes an idle Bug turn, and another every BUG_TURN.idleSeconds after:
 * Bugs that are not stunned step toward the nearest dwarf, and their attacks are fought
 * (DESIGN.md "Moving dwarves"). Never called during a catch-up.
 */
function idleBugs(dt: number) {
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

/** Let `realDt` real seconds pass for the Floaters; the expired ones go. */
function ageFloaters(realDt: number) {
  if (floaters.value.length === 0) return;
  floaters.value = floaters.value.map((f) => ({ ...f, ttl: f.ttl - realDt })).filter((f) => f.ttl > 1e-9);
}
