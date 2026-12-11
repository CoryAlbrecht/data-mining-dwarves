/**
 * Pace simulator: how long a Mine takes for an active player, without an hour of real play.
 *
 *   npm run pace-sim                                   Mine 1, all four strategies
 *   npm run pace-sim -- 1 4                            Mines 1–4
 *   npm run pace-sim -- 1 1 --strategy port-rush --log one strategy, with a timeline
 *
 * It drives the real client game loop (`tick()`) and actions in Node, on Mines from the server's
 * generator, in fixed CLOCK.tickMs steps, with fight dice seeded from the Mine's seed, so a run is
 * deterministic for a depth and a config. Each Mine starts fresh: one L1 dwarf, no bytes or chips, fork() and every Device at Level 1. A run ends when the
 * port is dug out, or after PACE_SIM.capSeconds of game time ("did not finish").
 *
 * The simulated player does one thing at a time while the game keeps ticking, and each thing costs
 * time (PACE_SIM). It always takes the first thing it can do, in this order:
 *   1. send idle dwarves to work (by the strategy below)
 *   2. merge two idle dwarves of the same Level: one walks onto the other
 *   3. fork() a dwarf, whenever it can afford one
 *   4. collect a Buffer that is full, or that pays for the next fork()
 *   5. tap Items to pick them up
 *   6. upgrade a Device with chips: fork() first, then the highest-output Device
 * A dwarf is idle when it is not walking and not mining what the player last sent it to. A dwarf
 * that has gone on to mine whatever is next to it, as the game does, still counts as idle.
 *
 * Strategies pick a target for an idle dwarf. Ties go to the lowest cell index.
 *   nearest         the closest minable cell by walking distance
 *   port-rush       the next cell on the cheapest dig path to the port (a cell costs its remaining
 *                   bytes); extra dwarves take cells next to that path
 *   hardware-first  the same toward the nearest buried Device, then port-rush
 * ("Nearest" for a buried goal counts the cells to walk or dig through to reach it.)
 *
 * Two idle dwarves of the same Level are kept for a merge rather than sent to work, so a merge
 * happens as soon as both are idle. An action takes effect when the player starts it; its cost is
 * the time before the player can start the next one.
 *
 * It reports numbers only, and doesn't judge them against a pacing target.
 */
import { pathToFileURL } from 'node:url';
import { loadConfig } from '@dmd/shared/node';
import {
  assertKnownOverrides,
  bufferCap,
  chipsToUpgrade,
  CLOCK,
  deviceRate,
  dwarfPrice,
  ECONOMY,
  FORGE_ID,
  installConfig,
  generateMine,
  getDeviceModel,
  mulberry32,
  neighbor,
  PACE_SIM,
  type MineDef,
} from '@dmd/shared';
import { formatBytes } from '../apps/client/src/game/format.ts';
import * as A from '../apps/client/src/state/actions.ts';
import { initSimulation, resetTimers, tick } from '../apps/client/src/state/simulation.ts';
import * as W from '../apps/client/src/state/world.ts';

export const STRATEGIES = ['nearest', 'port-rush', 'hardware-first'] as const;
export type Strategy = (typeof STRATEGIES)[number];

export interface PaceEvent {
  /** Game seconds since the Mine started. */
  t: number;
  text: string;
}

export interface PaceResult {
  depth: number;
  strategy: Strategy;
  /** Was the port dug out before the cap? */
  finished: boolean;
  /** Game seconds until the port was dug out (or the cap). */
  seconds: number;
  /** Levels of the dwarves on hand at the end, highest first. */
  dwarves: number[];
  /** Dwarves bought from fork(). */
  bought: number;
  /** Every byte earned in the Mine, spent or not. */
  bytesEarned: number;
  /** Share of the time the player spent doing things, 0–1. */
  busy: number;
  /** Forks, merges and Devices uncovered, in order. */
  events: PaceEvent[];
}

const DIRS = ['up', 'left', 'down', 'right'] as const;
const { EXIT } = W;

/**
 * Put the game in the state of a fresh start on Mine `def`. The Mine is served in place of the
 * server's (the game asks for the next Mine once the port is dug out): only `def` itself loads.
 *
 * The sim runs the client's own code under tsx, where Vite's `import.meta.env` is undefined, so it
 * starts the simulation the way main.tsx does, with explicit adapters: real-time speed, a
 * production build, and a Mine fetch that serves only `def`. Once the port is dug out, `dig`
 * asks for the next Mine, this adapter refuses it, and `loadLevel` reports the failure. The
 * "runs under tsx" test in pace-sim.test.ts fails if client code on this path reads
 * `import.meta.env` again.
 */
async function serveAndStart(def: MineDef) {
  initSimulation({
    speed: 1,
    dev: false,
    fetchMine: async (depth) => {
      if (depth !== def.depth) throw new Error(`The pace simulator plays only Mine ${def.depth}.`);
      return def;
    },
  });
  resetTimers();
  A.startFresh(def);
  if (!(await A.loadLevel(def.depth))) throw new Error(`Could not load Mine ${def.depth}.`);
}

/** Play Mine `def` as an active player with `strategy`, and report how long the port took. */
export async function simulate(def: MineDef, strategy: Strategy): Promise<PaceResult> {
  await serveAndStart(def);
  A.setCombatRandom(mulberry32(def.seed));
  const lvl = W.levelAt(def.depth)!;
  const { width, height, depth } = def;
  const cells = width * height;
  const events: PaceEvent[] = [];
  let tMs = 0;
  const log = (text: string) => events.push({ t: tMs / 1000, text });

  /** What the player last sent each dwarf to mine: a cell or EXIT. */
  const assignment = new Map<number, number>();
  /** Dwarves walking onto another to merge: walker id → the dwarf it walks onto. */
  const merging = new Map<number, number>();
  /** Dwarves moved aside for a stronger one: what they must leave alone, and until when (ms). */
  const bench = new Map<number, { target: number; until: number }>();

  const here = () => W.dwarves.value.filter((d) => d.depth === depth);
  const neighbors = (c: number) =>
    DIRS.map((dir) => neighbor(c, dir, width, height)).filter((n): n is number => n !== null);
  const deviceAt = (c: number): number | null => {
    const b = lvl.blocks.value[c];
    return b?.kind === 'device' ? b.device : null;
  };
  const stillMinable = (target: number) => (target === EXIT ? lvl.exit.value.buried : W.isMinable(lvl, target));
  /** Are `a` and `b` the same thing to mine (any two cells of one Device count)? */
  const sameTarget = (a: number | null, b: number) =>
    a === b || (a !== null && a !== EXIT && b !== EXIT && deviceAt(b) !== null && deviceAt(a) === deviceAt(b));
  const dwarfById = (id: number) => W.dwarves.value.find((x) => x.id === id);
  const working = (d: W.Dwarf) => {
    if (d.path.length > 0) return true;
    const a = assignment.get(d.id);
    return a !== undefined && stillMinable(a) && sameTarget(d.target, a);
  };
  const forkReady = () => def.devices.some((dd, id) => dd.model === FORGE_ID && !lvl.devices.value[id]?.buried);

  /**
   * Walking distance from `from` to every cell it can reach, around other dwarves (as walkTo does)
   * and around `blocked` cells.
   */
  function reach(from: number, blocked?: number): Map<number, number> {
    const dist = new Map([[from, 0]]);
    const queue = [from];
    while (queue.length) {
      const c = queue.shift()!;
      for (const n of neighbors(c)) {
        if (dist.has(n) || n === blocked || !W.isWalkable(lvl.blocks.value[n]) || W.dwarfAt(depth, n)) continue;
        dist.set(n, dist.get(c)! + 1);
        queue.push(n);
      }
    }
    return dist;
  }

  /** Targets a dwarf could be sent to from `dist`, nearest first: minable cells beside it, and the port. */
  function nearestTargets(dist: Map<number, number>, claimed: Set<number>): number[] {
    const found: { target: number; d: number; order: number }[] = [];
    for (let c = 0; c < cells; c++) {
      if (!W.isMinable(lvl, c) || claimed.has(c)) continue;
      const ds = neighbors(c).flatMap((n) => (dist.has(n) ? [dist.get(n)!] : []));
      if (ds.length) found.push({ target: c, d: Math.min(...ds), order: c });
    }
    if (lvl.exit.value.buried) {
      const ds = [...dist].flatMap(([c, d]) => (W.underExit(def, c) ? [d] : []));
      if (ds.length) found.push({ target: EXIT, d: Math.min(...ds), order: cells });
    }
    return found.sort((a, b) => a.d - b.d || a.order - b.order).map((f) => f.target);
  }

  /**
   * Cells on the cheapest dig path from the dwarf's reach to the nearest of `goals` (cells, or
   * EXIT), nearest the dwarf first, or null with no way there. A bit-rock costs its remaining bytes;
   * holes and Items cost nothing. Devices and Bugs can't be gone through.
   */
  function digPath(dist: Map<number, number>, goals: Set<number>): number[] | null {
    const cost = new Map<number, number>();
    const prev = new Map<number, number>();
    for (const c of dist.keys()) cost.set(c, 0);
    const done = new Set<number>();
    const enter = (n: number): number => {
      if (n === EXIT) return goals.has(EXIT) ? lvl.exit.value.remaining : Infinity;
      const b = lvl.blocks.value[n];
      if (b?.kind === 'rock') return b.remaining;
      if (b?.kind === 'device') return goals.has(n) && W.isMinable(lvl, n) ? lvl.devices.value[b.device]!.remaining : Infinity;
      if (b?.kind === 'bug') return Infinity;
      return 0; // a hole or an Item
    };
    for (;;) {
      let best: number | null = null;
      for (const [c, v] of cost) {
        if (done.has(c)) continue;
        if (best === null || v < cost.get(best)! || (v === cost.get(best)! && (c === EXIT ? cells : c) < (best === EXIT ? cells : best))) best = c;
      }
      if (best === null || cost.get(best) === Infinity) return null;
      if (goals.has(best)) {
        const path: number[] = [];
        for (let c: number | undefined = best; c !== undefined && !dist.has(c); c = prev.get(c)) path.unshift(c);
        return path;
      }
      done.add(best);
      if (best === EXIT) continue;
      const next = [...neighbors(best), ...(W.underExit(def, best) ? [EXIT] : [])];
      // A goal Device is somewhere to stop, not a way through.
      if (lvl.blocks.value[best]?.kind === 'device') continue;
      for (const n of next) {
        if (done.has(n)) continue;
        const v = cost.get(best)! + enter(n);
        if (v < (cost.get(n) ?? Infinity)) {
          cost.set(n, v);
          prev.set(n, best);
        }
      }
    }
  }

  /**
   * The nearest of `goals` (cells) to the dwarf's reach, counting cells to walk or dig through
   * (Devices can't be dug through), ties to the lowest cell index. A Device comes back with all
   * its cells. Null when none can be got to.
   */
  function nearestGoal(dist: Map<number, number>, goals: Set<number>): Set<number> | null {
    const seen = new Set(dist.keys());
    let ring = [...seen].sort((a, b) => a - b);
    while (ring.length) {
      const hit = ring.find((c) => goals.has(c));
      if (hit !== undefined) {
        const dev = deviceAt(hit);
        return dev === null ? new Set([hit]) : new Set([...goals].filter((c) => deviceAt(c) === dev));
      }
      const next = new Set<number>();
      for (const c of ring) {
        for (const n of neighbors(c)) {
          if (seen.has(n) || (deviceAt(n) !== null && !goals.has(n))) continue;
          seen.add(n);
          next.add(n);
        }
      }
      ring = [...next].sort((a, b) => a - b);
    }
    return null;
  }

  /**
   * Targets toward the nearest of `goals` (cells): the next cell on the cheapest dig path there,
   * then cells next to that path, then the rest, nearest first.
   */
  function towardTargets(dist: Map<number, number>, claimed: Set<number>, goals: Set<number>): number[] | null {
    const goal = goals.has(EXIT) ? goals : nearestGoal(dist, goals);
    const path = goal && digPath(dist, goal);
    if (!path) return null;
    const near = nearestTargets(dist, claimed);
    const onPath = new Set(path);
    const next = path.find((c) => c === EXIT || W.isMinable(lvl, c));
    const beside = near.filter((t) => t !== EXIT && neighbors(t).some((n) => onPath.has(n)));
    const first = next !== undefined && near.includes(next) ? [next] : [];
    return [...new Set([...first, ...beside, ...near])];
  }

  function targetsFor(d: W.Dwarf): number[] {
    const dist = reach(d.pos);
    // A bit-rock someone else was sent to is theirs. A Device or the port has room for more.
    const claimed = new Set(
      here().flatMap((o) => {
        const a = assignment.get(o.id);
        return o.id !== d.id && a !== undefined && a !== EXIT && deviceAt(a) === null && working(o) ? [a] : [];
      }),
    );
    const portRush = () => towardTargets(dist, claimed, new Set([EXIT])) ?? nearestTargets(dist, claimed);
    if (strategy === 'nearest') return nearestTargets(dist, claimed);
    if (strategy === 'port-rush') return portRush();
    const buried = new Set(Array.from({ length: cells }, (_, c) => c).filter((c) => deviceAt(c) !== null && W.isMinable(lvl, c)));
    return (buried.size && towardTargets(dist, claimed, buried)) || portRush();
  }

  /** Is `target` one that dwarf `id` was moved off to make room, and must leave alone for now? */
  const benchedFrom = (id: number, target: number) => {
    const b = bench.get(id);
    return !!b && tMs < b.until && sameTarget(b.target, target);
  };

  /** Send dwarf `d` to its best target it can get to. Returns the time it took, 0 if nothing was sent. */
  function sendToWork(d: W.Dwarf): number {
    for (const target of targetsFor(d)) {
      if (benchedFrom(d.id, target)) continue;
      if (sameTarget(d.target, target)) {
        assignment.set(d.id, target); // already on it: nothing to do
        return 0;
      }
      A.walkTo(d.id, depth, target);
      const after = dwarfById(d.id)!;
      if (after.path.length > 0 || sameTarget(after.target, target)) {
        assignment.set(d.id, target);
        return PACE_SIM.sendMs;
      }
    }
    return 0;
  }

  /**
   * `d` has nothing it can get to. If a weaker dwarf stands mining something `d` could reach once
   * that dwarf steps aside, move the weaker one to the nearest free cell that isn't beside its
   * target or in `d`'s way, and keep it off that target for a while, so `d` takes over. A dwarf
   * already moved aside isn't moved again until that wears off. Returns the time it took.
   */
  function makeRoom(d: W.Dwarf): number {
    const weaker = here()
      .filter((w) => w.level < d.level && w.path.length === 0 && w.target !== null)
      .filter((w) => !(tMs < (bench.get(w.id)?.until ?? 0)) && canWalkBeside(d, w.pos))
      .sort((a, b) => a.level - b.level || a.id - b.id);
    for (const w of weaker) {
      const t = w.target!;
      const beside = (c: number) => (t === EXIT ? W.underExit(def, c) : neighbors(c).some((n) => sameTarget(n, t)));
      const spot = [...reach(w.pos)]
        .filter(([c]) => c !== w.pos && !beside(c))
        .sort((a, b) => a[1] - b[1] || a[0] - b[0])
        .find(([c]) => canWalkBeside(d, w.pos, c));
      if (!spot) continue;
      A.walkTo(w.id, depth, spot[0]);
      if (!dwarfById(w.id)?.path.length) continue;
      assignment.delete(w.id);
      bench.set(w.id, { target: t, until: tMs + PACE_SIM.benchMs });
      return PACE_SIM.sendMs;
    }
    return 0;
  }

  /** Do the first thing the player can do. Returns how long it took, or 0 when there was nothing. */
  function act(): number {
    // Forget merges that happened or broke off.
    for (const [walker, partner] of merging) {
      const w = dwarfById(walker);
      if (!w || w.path.length === 0 || !dwarfById(partner)) merging.delete(walker);
    }
    for (const id of assignment.keys()) if (!dwarfById(id)) assignment.delete(id);
    const waiting = new Set(merging.values());
    const idle = here().filter((d) => !working(d) && !waiting.has(d.id)).sort((a, b) => a.id - b.id);

    // Pair idle dwarves of the same Level that can walk to each other.
    const pairs: [W.Dwarf, W.Dwarf][] = [];
    const paired = new Set<number>();
    for (const a of idle) {
      if (paired.has(a.id)) continue;
      const b = idle.find((o) => o.id !== a.id && !paired.has(o.id) && o.level === a.level && canWalkBeside(o, a.pos));
      if (!b) continue;
      pairs.push([a, b]);
      paired.add(a.id).add(b.id);
    }

    // 1. Send idle dwarves to work, strongest first. One with nothing to reach takes over from a weaker one.
    const unpaired = idle.filter((d) => !paired.has(d.id)).sort((a, b) => b.level - a.level || a.id - b.id);
    for (const d of unpaired) {
      const took = sendToWork(d);
      if (took) return took;
    }
    for (const d of unpaired) {
      if (d.target !== null) continue; // still mining whatever is next to it
      const took = makeRoom(d);
      if (took) return took;
    }
    // 2. Merge.
    for (const [a, b] of pairs) {
      A.walkTo(b.id, depth, a.pos);
      if (dwarfById(b.id)?.path.length) {
        assignment.delete(a.id);
        assignment.delete(b.id);
        merging.set(b.id, a.id);
        return PACE_SIM.sendMs;
      }
    }
    // 3. fork().
    const price = dwarfPrice(W.dwarvesBought.value);
    if (forkReady() && W.bytes.value >= price) {
      const before = W.dwarvesBought.value;
      A.buyDwarf(depth);
      if (W.dwarvesBought.value > before) {
        log(`fork() an L${W.forkLevel.value} dwarf for ${formatBytes(price)}`);
        return PACE_SIM.forkMs;
      }
    }
    // 4. Collect a full Buffer, or one that pays for the next fork().
    for (const [id, dd] of def.devices.entries()) {
      const model = getDeviceModel(dd.model);
      if (model.fillRate === 0 || lvl.devices.value[id]?.buried || lvl.automated.value.includes(id)) continue;
      const buf = lvl.buffers.value[id] ?? 0;
      const full = buf >= bufferCap(model, W.deviceLevel(lvl, id)) - 1e-9;
      const paysFork = forkReady() && W.bytes.value < price && W.bytes.value + buf >= price;
      if ((full || paysFork) && buf >= ECONOMY.minCollect) {
        A.collect(depth, id);
        return PACE_SIM.collectMs;
      }
    }
    // 5. Pick up Items.
    const item = lvl.blocks.value.findIndex((b) => b.kind === 'item');
    if (item >= 0) {
      A.tapCell(depth, item);
      return PACE_SIM.itemTapMs;
    }
    // 6. Upgrade: fork() first, then the highest-output Device uncovered here (ties: lowest id).
    const uncovered = def.devices.flatMap((dd, id) => (lvl.devices.value[id]?.buried ? [] : [id]));
    const output = (id: number) => {
      const m = def.devices[id]!.model;
      return m === FORGE_ID ? Infinity : deviceRate(getDeviceModel(m), W.deviceLevel(lvl, id));
    };
    for (const id of uncovered.sort((a, b) => output(b) - output(a) || a - b)) {
      const m = def.devices[id]!.model;
      const level = W.deviceLevel(lvl, id);
      if ((W.inventory.value[m] ?? 0) < chipsToUpgrade(level)) continue;
      A.upgradeDevice(depth, id);
      log(`upgraded ${getDeviceModel(m).name} to Level ${level + 1}`);
      return PACE_SIM.upgradeMs;
    }
    return 0;
  }

  /** Can `walker` get next to cell `c` (around other dwarves, and around `blocked`)? */
  function canWalkBeside(walker: W.Dwarf, c: number, blocked?: number): boolean {
    const dist = reach(walker.pos, blocked);
    return neighbors(c).some((n) => dist.has(n));
  }

  const tickMs = CLOCK.tickMs;
  let busyUntil = 0;
  let busyMs = 0;
  while (lvl.exit.value.buried && tMs < PACE_SIM.capSeconds * 1000) {
    while (busyUntil <= tMs) {
      const took = act();
      if (!took) break;
      // Freed up during the last tick: the next thing started then, not at this tick.
      const start = busyUntil > tMs - tickMs ? busyUntil : tMs;
      busyUntil = start + took;
      busyMs += took;
    }
    const before = here().map((d) => d.level);
    const buried = lvl.devices.value.map((s) => s.buried);
    tick(tickMs / 1000);
    tMs += tickMs;
    const after = here().map((d) => d.level);
    if (after.length < before.length) log(`merged → ${after.length} dwarves: ${levelsText(after)}`);
    lvl.devices.value.forEach((s, id) => {
      if (buried[id] && !s.buried) log(`uncovered ${getDeviceModel(def.devices[id]!.model).name}`);
    });
  }
  const finished = !lvl.exit.value.buried;
  if (finished) log('dug out the port');
  // Let the next Mine's load (refused above) settle before anything else runs.
  await new Promise((resolve) => setTimeout(resolve, 0));
  // Busy time up to the end of the run: an action still under way at the end counts only so far.
  const busyInRun = busyMs - Math.max(0, busyUntil - tMs);
  return {
    depth,
    strategy,
    finished,
    seconds: tMs / 1000,
    dwarves: here().map((d) => d.level).sort((a, b) => b - a),
    bought: W.dwarvesBought.value,
    bytesEarned: W.lifetimeBytes.value,
    busy: tMs ? busyInRun / tMs : 0,
    events,
  };
}

function levelsText(levels: number[]): string {
  return [...levels].sort((a, b) => b - a).map((l) => `L${l}`).join(' ');
}

/** 3725 → "62:05". */
export function clockText(seconds: number): string {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** One Markdown table row per result. */
export function resultRows(results: PaceResult[]): string[] {
  const line = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`;
  return [
    line(['Depth', 'Strategy', 'Port', 'Dwarves', 'Bought', 'Bytes earned', 'Busy']),
    line(['---:', '---', '---:', '---', '---:', '---:', '---:']),
    ...results.map((r) =>
      line([
        r.depth,
        r.strategy,
        r.finished ? clockText(r.seconds) : `did not finish (${clockText(r.seconds)})`,
        levelsText(r.dwarves),
        r.bought,
        formatBytes(r.bytesEarned),
        `${Math.round(r.busy * 100)}%`,
      ]),
    ),
  ];
}

/** `[from] [to] [--strategy name] [--log]`. */
export function parseArgs(args: string[]): { from: number; to: number; strategies: Strategy[]; log: boolean } {
  const nums: number[] = [];
  let strategies: Strategy[] = [...STRATEGIES];
  let log = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--log') log = true;
    else if (a === '--strategy') {
      const s = args[++i];
      if (!STRATEGIES.includes(s as Strategy)) throw new Error(`--strategy must be one of ${STRATEGIES.join(', ')}`);
      strategies = [s as Strategy];
    } else if (/^\d+$/.test(a)) nums.push(Number(a));
    else throw new Error(`Unknown argument ${a}. Usage: npm run pace-sim -- [from] [to] [--strategy name] [--log]`);
  }
  const from = nums[0] ?? 1;
  return { from, to: nums[1] ?? from, strategies, log };
}

async function main() {
  assertKnownOverrides();
  installConfig(loadConfig(process.env));
  const { from, to, strategies, log } = parseArgs(process.argv.slice(2));
  const results: PaceResult[] = [];
  for (let depth = from; depth <= to; depth++) {
    const def = generateMine(depth);
    for (const strategy of strategies) {
      const r = await simulate(def, strategy);
      results.push(r);
      if (log) {
        console.log(`Mine ${depth}, ${strategy}:`);
        for (const e of r.events) console.log(`  ${clockText(e.t).padStart(6)}  ${e.text}`);
        console.log('');
      }
    }
  }
  for (const row of resultRows(results)) console.log(row);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
