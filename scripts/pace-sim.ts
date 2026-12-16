/**
 * Pace simulator: how long Mines take for an active player, without hours of real play.
 *
 *   npm run pace-sim                                        Mine 1, all three strategies (10 seeds)
 *   npm run pace-sim -- 1 4                                 Mines 1–4 as a continuous chain
 *   npm run pace-sim -- 1 1 --strategy port-rush --seeds 1 --log  one strategy, 1 seed, with timeline
 *
 * Each strategy plays Mines `from..to` as a continuous chain in Node using the real client game
 * loop (`tick()`) and actions, in fixed CLOCK.tickMs steps, with fight dice seeded as
 * `mulberry32(def.seed + k)` for `k = 0 .. seeds - 1`. It carries dwarves, bytes, chips, `fork()`
 * Level, and `dwarvesBought` forward, rewires/upgrades Comm ports and walks fitting dwarves into
 * `depth + 1` (and calls `sneakernet` across USB ports). A Mine ends when its port is dug out (and
 * crossed if before `to`), after PACE_SIM.capSeconds ("did not finish"), or if permanently stuck
 * behind a Comm port.
 *
 * The simulated player does one thing at a time while the game keeps ticking, and each thing costs
 * time (PACE_SIM). It always takes the first thing it can do, in this order:
 *   1. send idle dwarves in the deepest Mine to work (by the strategy below)
 *   2. merge two idle dwarves of the same Level: one walks onto the other
 *   3. fork() a dwarf, whenever it can afford one
 *   4. collect a Buffer that is full, or that pays for the next fork() (across this LAN's Mines)
 *   5. tap Items to pick them up
 *   6. upgrade a Device with chips: fork() first, then the highest-output Device
 *   7. once a Comm port is uncovered, rewire (preferred) or upgrade it when affordable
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
  chipName,
  chipsToUpgrade,
  CLOCK,
  commPortBandwidthFor,
  commPortBandwidthOf,
  commPortCapacityFor,
  commPortCapacityOf,
  commPortTech,
  CRON_CHIP,
  deviceRate,
  dwarfPrice,
  ECONOMY,
  FORGE_ID,
  installConfig,
  generateMine,
  getDeviceModel,
  mulberry32,
  neighbor,
  nextCommPortTech,
  PACE_SIM,
  type CommPortTechId,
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

export interface PortReport {
  kind: 'port' | 'usb';
  tech: CommPortTechId;
  level: number;
  upgraded: boolean;
  rewired: boolean;
}

export interface PaceResult {
  depth: number;
  seed: number;
  strategy: Strategy;
  /** Was the port dug out (and crossed if before the end of the chain) before the cap / stuck? */
  finished: boolean;
  /** Was the Mine permanently stuck behind a Comm port (no fitting dwarves, forkLevel > bandwidth, no rocks/Bugs)? */
  stuck: boolean;
  /** Game seconds until the port was dug out (or the cap / stuck). */
  seconds: number;
  /** Levels of the dwarves on hand at the end of this Mine, highest first. */
  dwarves: number[];
  /** Levels of the dwarves on hand when the port was uncovered, highest first. */
  uncoverDwarves: number[];
  /** Levels of the dwarves sent through the Comm port into depth + 1, highest first. */
  sentThrough: number[];
  /** Port state after any affordable rewires/upgrades at uncover (or at end if DNF). */
  port: PortReport;
  /** Chip upgrades per Device in this Mine, keyed by Device display name. */
  deviceUpgrades: Record<string, number>;
  /** Chips gained in this Mine (Items + Bug defeats), keyed by chip display name. */
  chipsGained: Record<string, number>;
  /** Chips spent on Device upgrades in this Mine, keyed by chip display name. */
  chipsUsed: Record<string, number>;
  /** Dwarves bought from fork() in this Mine. */
  bought: number;
  /** Every byte earned in this Mine, spent or not. */
  bytesEarned: number;
  /** Share of the time the player spent doing things, 0–1. */
  busy: number;
  /** Total resolved fights in this Mine. */
  fights: number;
  /** Total dwarf crashes in this Mine (including last-dwarf reboots). */
  crashes: number;
  /** Total dwarf Levels lost in this Mine (including crashes). */
  levelsLost: number;
  /** Total last-dwarf L1 reboots at the Entry in this Mine. */
  reboots: number;
  /** Forks, merges, crashes, Devices uncovered, etc., in order. */
  events: PaceEvent[];
}

const DIRS = ['up', 'left', 'down', 'right'] as const;
const { EXIT } = W;

/**
 * Put the game in the state of a fresh start on `defs[0]`, with `fetchMine` serving any Mine in
 * `defs` (refusing depths outside the chain).
 *
 * The sim runs the client's own code under tsx, where Vite's `import.meta.env` is undefined, so it
 * starts the simulation the way main.tsx does, with explicit adapters: real-time speed, a
 * production build, and a Mine fetch that serves only `defs`. The "runs under tsx" test in
 * pace-sim.test.ts fails if client code on this path reads `import.meta.env` again.
 */
async function serveAndStart(defs: MineDef[]) {
  const byDepth = new Map(defs.map((d) => [d.depth, d]));
  const first = defs[0]!;
  initSimulation({
    speed: 1,
    dev: false,
    fetchMine: async (depth) => {
      const def = byDepth.get(depth);
      if (!def) throw new Error(`The pace simulator has no Mine ${depth}.`);
      return def;
    },
  });
  resetTimers();
  A.startFresh(first);
  if (!(await A.loadLevel(first.depth))) throw new Error(`Could not load Mine ${first.depth}.`);
}

/** Play Mine `def` as an active player with `strategy`, and report how long the port took. */
export async function simulate(def: MineDef, strategy: Strategy, seedOffset = 0): Promise<PaceResult> {
  const results = await simulateChain([def], strategy, seedOffset);
  return results[0]!;
}

/**
 * Play a continuous chain of Mines `defs` (`from..to`) as an active player with `strategy` and
 * combat dice offset `seedOffset`. Stops the chain if a Mine hits `PACE_SIM.capSeconds` or gets
 * permanently stuck behind a Comm port.
 */
export async function simulateChain(defs: MineDef[], strategy: Strategy, seedOffset = 0): Promise<PaceResult[]> {
  await serveAndStart(defs);
  const results: PaceResult[] = [];
  try {
    for (let idx = 0; idx < defs.length; idx++) {
      const r = await playMineInChain(defs[idx]!, strategy, seedOffset, idx === defs.length - 1);
      results.push(r);
      if (!r.finished) break;
    }
  } finally {
    A.setCombatObserver(null);
    A.setChipObserver(null);
  }
  return results;
}

async function playMineInChain(def: MineDef, strategy: Strategy, seedOffset: number, isLast: boolean): Promise<PaceResult> {
  A.setCombatRandom(mulberry32(def.seed + seedOffset));
  const lvl = W.levelAt(def.depth)!;
  const { width, height, depth } = def;
  const cells = width * height;
  const events: PaceEvent[] = [];
  let tMs = 0;
  const log = (text: string) => events.push({ t: tMs / 1000, text });

  const startBytes = W.lifetimeBytes.value;
  const startBought = W.dwarvesBought.value;
  let fights = 0;
  let crashes = 0;
  let levelsLost = 0;
  let reboots = 0;
  let tickCrashes = 0;
  let tickReboots = 0;
  let tickLevelsLost = 0;
  A.setCombatObserver((e) => {
    fights++;
    if (e.dwarfLostLevel) {
      levelsLost++;
      tickLevelsLost++;
    }
    if (e.crashed) {
      crashes++;
      tickCrashes++;
    }
    if (e.rebooted) {
      reboots++;
      tickReboots++;
    }
  });

  const deviceUpgrades: Record<string, number> = {};
  const chipsGained: Record<string, number> = {};
  const chipsUsed: Record<string, number> = {};
  A.setChipObserver((chip, count) => {
    const name = chipName(chip);
    chipsGained[name] = (chipsGained[name] ?? 0) + count;
  });
  let portUpgraded = false;
  let portRewired = false;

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
  const isRevealedBug = (c: number) => {
    const b = lvl.blocks.value[c];
    return b?.kind === 'bug' && b.revealed;
  };
  const stillMinable = (target: number) =>
    target === EXIT ? lvl.exit.value.buried : W.isMinable(lvl, target) || isRevealedBug(target);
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

  /**
   * When `fitterId` cannot reach `EXIT` because other dwarves block the walkable corridor, move a
   * blocking idle dwarf to an unoccupied cell outside the corridor (or step `fitterId` aside so
   * the blocker can back out).
   */
  function clearExitCorridor(fitterId: number, fitterPos: number): boolean {
    const prev = new Map<number, number>([[fitterPos, -1]]);
    const queue = [fitterPos];
    let exitCell: number | null = null;
    while (queue.length) {
      const c = queue.shift()!;
      if (W.underExit(def, c)) {
        exitCell = c;
        break;
      }
      for (const n of neighbors(c)) {
        if (prev.has(n) || !W.isWalkable(lvl.blocks.value[n])) continue;
        prev.set(n, c);
        queue.push(n);
      }
    }
    if (exitCell === null) return false;

    const corridor = new Set<number>();
    for (let c = exitCell; c !== -1; c = prev.get(c)!) corridor.add(c);

    for (const o of here()) {
      if (o.id === fitterId || o.path.length > 0 || !corridor.has(o.pos)) continue;
      const dist = reach(o.pos);
      let best: number | null = null;
      let bestDist = Infinity;
      for (const [c, d] of dist) {
        if (c !== o.pos && !corridor.has(c) && d < bestDist) {
          best = c;
          bestDist = d;
        }
      }
      if (best !== null) {
        A.walkTo(o.id, depth, best);
        if (dwarfById(o.id)?.path.length) return true;
      }
    }

    const fitterDist = reach(fitterPos);
    let away: number | null = null;
    let awayDist = -1;
    for (const [c, d] of fitterDist) {
      if (c !== fitterPos && !corridor.has(c) && d > awayDist) {
        away = c;
        awayDist = d;
      }
    }
    if (away !== null) {
      A.walkTo(fitterId, depth, away);
      if (dwarfById(fitterId)?.path.length) return true;
    }
    return false;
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
    const bugs: { target: number; d: number }[] = [];
    for (let c = 0; c < cells; c++) {
      if (!isRevealedBug(c) || claimed.has(c)) continue;
      const ds = neighbors(c).flatMap((n) => (dist.has(n) ? [dist.get(n)!] : []));
      if (ds.length) bugs.push({ target: c, d: Math.min(...ds) });
    }
    const bugTargets = bugs.sort((a, b) => a.d - b.d || a.target - b.target).map((b) => b.target);
    const portRush = () => towardTargets(dist, claimed, new Set([EXIT])) ?? nearestTargets(dist, claimed);
    let rest: number[];
    if (strategy === 'nearest') {
      rest = nearestTargets(dist, claimed);
    } else if (strategy === 'port-rush') {
      rest = portRush();
    } else {
      const buried = new Set(Array.from({ length: cells }, (_, c) => c).filter((c) => deviceAt(c) !== null && W.isMinable(lvl, c)));
      rest = (buried.size && towardTargets(dist, claimed, buried)) || portRush();
    }
    return [...bugTargets, ...rest];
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
      const fightsBefore = fights;
      A.walkTo(d.id, depth, target);
      const after = dwarfById(d.id);
      if ((after && (after.path.length > 0 || sameTarget(after.target, target))) || fights > fightsBefore) {
        if (after && (after.path.length > 0 || sameTarget(after.target, target))) assignment.set(d.id, target);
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
    // 4. Collect a full Buffer, or one that pays for the next fork(), across this LAN's Mines.
    for (const l of W.levels.value) {
      for (const [id, dd] of l.def.devices.entries()) {
        const model = getDeviceModel(dd.model);
        if (model.fillRate === 0 || l.devices.value[id]?.buried || l.automated.value.includes(id)) continue;
        const buf = l.buffers.value[id] ?? 0;
        const full = buf >= bufferCap(model, W.deviceLevel(l, id)) - 1e-9;
        const paysFork = forkReady() && W.bytes.value < price && W.bytes.value + buf >= price;
        if ((full || paysFork) && buf >= ECONOMY.minCollect) {
          A.collect(l.def.depth, id);
          return PACE_SIM.collectMs;
        }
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
      const cost = chipsToUpgrade(level);
      if ((W.inventory.value[m] ?? 0) < cost) continue;
      A.upgradeDevice(depth, id);
      const name = getDeviceModel(m).name;
      deviceUpgrades[name] = (deviceUpgrades[name] ?? 0) + 1;
      const cName = chipName(m);
      chipsUsed[cName] = (chipsUsed[cName] ?? 0) + cost;
      log(`upgraded ${name} to Level ${level + 1}`);
      return PACE_SIM.upgradeMs;
    }
    // 6b. Install cron job chips on the highest-output uncovered, non-automated Device across this LAN's Mines.
    if ((W.inventory.value[CRON_CHIP] ?? 0) >= 1) {
      let best: { depth: number; id: number; name: string; rate: number } | null = null;
      for (const l of W.levels.value) {
        for (const [id, dd] of l.def.devices.entries()) {
          const model = getDeviceModel(dd.model);
          if (model.fillRate === 0 || l.devices.value[id]?.buried || l.automated.value.includes(id)) continue;
          const rate = deviceRate(model, W.deviceLevel(l, id));
          if (!best || rate > best.rate || (rate === best.rate && (l.def.depth < best.depth || (l.def.depth === best.depth && id < best.id)))) {
            best = { depth: l.def.depth, id, name: model.name, rate };
          }
        }
      }
      if (best) {
        A.automate(best.depth, best.id);
        const cName = chipName(CRON_CHIP);
        chipsUsed[cName] = (chipsUsed[cName] ?? 0) + 1;
        log(`automated ${best.name} (Mine ${best.depth})`);
        return PACE_SIM.upgradeMs;
      }
    }
    // 7. Once the Comm port is uncovered, apply affordable rewire (preferred) or upgrade.
    if (!lvl.exit.value.buried && def.exit.kind === 'port') {
      const took = applyOnePortUpgrade();
      if (took) return took;
    }
    return 0;
  }

  /** Apply one affordable Comm port rewire (preferred) or upgrade, returning its action cost or 0. */
  function applyOnePortUpgrade(): number {
    const port = lvl.port.value;
    const next = nextCommPortTech(port.tech);
    const rewireCost = chipsToUpgrade(1);
    if (next && (W.inventory.value[next.id] ?? 0) >= rewireCost) {
      A.rewireCommPort(depth);
      portRewired = true;
      const cName = chipName(next.id);
      chipsUsed[cName] = (chipsUsed[cName] ?? 0) + rewireCost;
      log(`rewired Comm port to ${next.name} (Level 1)`);
      return PACE_SIM.upgradeMs;
    }
    const upgradeCost = chipsToUpgrade(port.level);
    if ((W.inventory.value[port.tech] ?? 0) >= upgradeCost) {
      A.upgradeCommPort(depth);
      portUpgraded = true;
      const cName = chipName(port.tech);
      chipsUsed[cName] = (chipsUsed[cName] ?? 0) + upgradeCost;
      log(`upgraded ${commPortTech(port.tech).name} to Level ${port.level + 1}`);
      return PACE_SIM.upgradeMs;
    }
    return 0;
  }

  const canAffordPortUpgrade = () => {
    const port = lvl.port.value;
    const next = nextCommPortTech(port.tech);
    if (next && (W.inventory.value[next.id] ?? 0) >= chipsToUpgrade(1)) return true;
    return (W.inventory.value[port.tech] ?? 0) >= chipsToUpgrade(port.level);
  };

  /** Can `walker` get next to cell `c` (around other dwarves, and around `blocked`)? */
  function canWalkBeside(walker: W.Dwarf, c: number, blocked?: number): boolean {
    const dist = reach(walker.pos, blocked);
    return neighbors(c).some((n) => dist.has(n));
  }

  const tickMs = CLOCK.tickMs;
  const capMs = PACE_SIM.capSeconds * 1000;
  let busyUntil = 0;
  let busyMs = 0;

  function stepTick(runActions: boolean) {
    if (runActions) {
      while (busyUntil <= tMs) {
        const took = act();
        if (!took) break;
        // Freed up during the last tick: the next thing started then, not at this tick.
        const start = busyUntil > tMs - tickMs ? busyUntil : tMs;
        busyUntil = start + took;
        busyMs += took;
      }
    }
    const before = here().map((d) => d.level);
    const buried = lvl.devices.value.map((s) => s.buried);
    tickCrashes = 0;
    tickReboots = 0;
    tickLevelsLost = 0;
    tick(tickMs / 1000);
    tMs += tickMs;
    const after = here().map((d) => d.level);
    if (tickCrashes > 0) {
      const rebootNote = tickReboots > 0 ? ` — rebooted L1 at Entry` : '';
      log(`crashed (${tickCrashes})${rebootNote} → ${after.length} dwarves: ${levelsText(after)}`);
    } else if (tickLevelsLost > 0) {
      log(`lost ${tickLevelsLost} Level(s) → ${levelsText(after)}`);
    }
    const nonCrashDrops = before.length - after.length - tickCrashes;
    if (nonCrashDrops > 0) log(`merged → ${after.length} dwarves: ${levelsText(after)}`);
    lvl.devices.value.forEach((s, id) => {
      if (buried[id] && !s.buried) log(`uncovered ${getDeviceModel(def.devices[id]!.model).name}`);
    });
  }

  // If the previous Mine ended with a last-dwarf reboot in an earlier Mine, walk that dwarf down if needed.
  while (lvl.exit.value.buried && tMs < capMs) stepTick(true);

  const portUncovered = !lvl.exit.value.buried;
  const uncoverSeconds = tMs / 1000;
  const uncoverDwarves = here().map((d) => d.level).sort((a, b) => b - a);
  if (portUncovered) log('dug out the port');

  // Let any async loadLevel(depth + 1) triggered by uncovering the Comm port settle.
  await new Promise((resolve) => setTimeout(resolve, 0));

  let stuck = false;
  let finished = portUncovered;

  if (portUncovered && def.exit.kind === 'port') {
    while (canAffordPortUpgrade()) {
      const took = applyOnePortUpgrade();
      if (!took) break;
      busyMs += took;
    }
    if (!isLast) {
      const isStuckNow = () => {
        const bw = commPortBandwidthOf(lvl.port.value);
        return (
          lvl.port.value.passed === 0 &&
          here().every((d) => d.level > bw) &&
          !canAffordPortUpgrade() &&
          W.forkLevel.value > bw &&
          lvl.blocks.value.every((b) => b.kind !== 'rock' && b.kind !== 'bug' && b.kind !== 'item')
        );
      };

      // If zero dwarves fit, keep playing until at least one fits, cap is hit, or permanently stuck.
      while (tMs < capMs && here().every((d) => d.level > commPortBandwidthOf(lvl.port.value))) {
        if (isStuckNow()) {
          stuck = true;
          finished = false;
          log('stuck behind Comm port: no fitting dwarves, fork() > Bandwidth, no rocks/Bugs left');
          break;
        }
        stepTick(true);
      }

      if (!stuck && tMs < capMs) {
        if (!W.levelAt(depth + 1)) await A.loadLevel(depth + 1);
        const nextLvl = W.levelAt(depth + 1);
        const bw = commPortBandwidthOf(lvl.port.value);
        const cap = commPortCapacityOf(lvl.port.value);
        let idleCrossTicks = 0;
        while (nextLvl && lvl.port.value.passed < cap && tMs < capMs) {
          const fitting = here().filter((d) => d.level <= bw).sort((a, b) => b.level - a.level || a.id - b.id);
          if (!fitting.length) break;

          // Clear the arrival cell in depth + 1 if a previously crossed dwarf is standing on it.
          const arrive = W.arrivalCell(nextLvl.def);
          const blocker = W.dwarfAt(depth + 1, arrive);
          if (blocker && blocker.path.length === 0) {
            const freeNeighbor = DIRS.map((dir) => neighbor(arrive, dir, nextLvl.def.width, nextLvl.def.height)).find(
              (n): n is number => n !== null && W.isWalkable(nextLvl.blocks.value[n]) && !W.dwarfAt(depth + 1, n),
            );
            if (freeNeighbor !== undefined) A.walkTo(blocker.id, depth + 1, freeNeighbor);
          }

          const d = fitting[0]!;
          if (W.underExit(def, d.pos)) {
            const out = A.stepIntoExit(d.id);
            if (out === 'moved') {
              busyMs += PACE_SIM.sendMs;
              idleCrossTicks = 0;
              continue;
            }
          } else if (d.path.length === 0) {
            A.walkTo(d.id, depth, EXIT);
            if (dwarfById(d.id)?.path.length) {
              busyMs += PACE_SIM.sendMs;
              idleCrossTicks = 0;
            } else if (here().some((o) => o.path.length > 0)) {
              idleCrossTicks = 0;
            } else if (clearExitCorridor(d.id, d.pos)) {
              busyMs += PACE_SIM.sendMs;
              idleCrossTicks = 0;
            } else {
              idleCrossTicks++;
              if (idleCrossTicks > 10) break;
            }
          } else {
            idleCrossTicks = 0;
          }
          stepTick(false);
        }
        if (lvl.port.value.passed === 0) {
          finished = false;
          if (isStuckNow()) stuck = true;
        }
      } else if (!stuck) {
        finished = false;
      }
    }
  } else if (portUncovered && def.exit.kind === 'usb' && !isLast) {
    // Walk a dwarf under the USB port if none is already there, then sneakernet to depth + 1.
    while (tMs < capMs && !here().some((d) => W.underExit(def, d.pos))) {
      const d = [...here()].sort((a, b) => b.level - a.level || a.id - b.id)[0];
      if (!d) break;
      if (d.path.length === 0) {
        A.walkTo(d.id, depth, EXIT);
        if (!dwarfById(d.id)?.path.length) break;
        busyMs += PACE_SIM.sendMs;
      }
      stepTick(false);
    }
    if (here().some((d) => W.underExit(def, d.pos))) {
      await A.sneakernet(depth);
      log(`sneakernet to Mine ${depth + 1}`);
    } else {
      finished = false;
    }
  }

  // Busy time up to the end of the run: an action still under way at the end counts only so far.
  const busyInRun = busyMs - Math.max(0, busyUntil - tMs);
  const port = lvl.port.value;
  const sentThrough = W.dwarves.value
    .filter((d) => d.depth === depth + 1)
    .map((d) => d.level)
    .sort((a, b) => b - a);
  return {
    depth,
    seed: def.seed,
    strategy,
    finished,
    stuck,
    seconds: finished ? uncoverSeconds : tMs / 1000,
    dwarves: here().map((d) => d.level).sort((a, b) => b - a),
    uncoverDwarves,
    sentThrough,
    port: {
      kind: def.exit.kind,
      tech: port.tech,
      level: port.level,
      upgraded: portUpgraded,
      rewired: portRewired,
    },
    deviceUpgrades,
    chipsGained,
    chipsUsed,
    bought: W.dwarvesBought.value - startBought,
    bytesEarned: W.lifetimeBytes.value - startBytes,
    busy: tMs ? Math.min(1, busyInRun / tMs) : 0,
    fights,
    crashes,
    levelsLost,
    reboots,
    events,
  };
}

function levelsText(levels: number[]): string {
  return levels.length ? [...levels].sort((a, b) => b - a).map((l) => `L${l}`).join(' ') : 'none';
}

/** 3725 → "62:05". */
export function clockText(seconds: number): string {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function meanOf(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function countText(xs: number[]): string {
  const m = meanOf(xs);
  return Number.isInteger(m) ? String(m) : m.toFixed(1);
}

function portSummaryText(runs: PaceResult[]): string {
  if (runs.length === 1) {
    const r = runs[0]!;
    if (r.finished) return clockText(r.seconds);
    return r.stuck ? `stuck (${clockText(r.seconds)})` : `did not finish (${clockText(r.seconds)})`;
  }
  const finished = runs.filter((r) => r.finished);
  const dnf = runs.length - finished.length;
  if (!finished.length) {
    const stuckCount = runs.filter((r) => r.stuck).length;
    const label = stuckCount === runs.length ? 'stuck' : 'did not finish';
    return `${label} (${dnf}/${runs.length} DNF)`;
  }
  const times = finished.map((r) => r.seconds);
  const range = `${clockText(Math.min(...times))}–${clockText(Math.max(...times))}`;
  const dnfPart = dnf > 0 ? `, ${dnf}/${runs.length} DNF` : '';
  return `${clockText(meanOf(times))} (${range}${dnfPart})`;
}

function portDetailText(p: PortReport): string {
  if (p.kind === 'usb') return 'USB port';
  const tech = commPortTech(p.tech);
  const cap = commPortCapacityFor(tech, p.level);
  const bw = commPortBandwidthFor(tech, p.level);
  const details: string[] = [];
  if (p.rewired) details.push('rewired');
  if (p.upgraded) details.push('upgraded');
  details.push(`max ${cap} ${cap === 1 ? 'dwarf' : 'dwarves'}`, `max L${bw}`);
  return `${tech.name} L${p.level} (${details.join(', ')})`;
}

const TABLE_HEADER = ['Depth', 'Strategy', 'Port', 'Fights', 'Crashes', 'Levels lost', 'Bought', 'Bytes earned', 'Busy'];
const TABLE_ALIGN = ['---:', '---', '---:', '---:', '---:', '---:', '---:', '---:', '---:'];
const mdLine = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`;

/** One Markdown table row per single-run result. */
export function resultRows(results: PaceResult[]): string[] {
  return [
    mdLine(TABLE_HEADER),
    mdLine(TABLE_ALIGN),
    ...results.map((r) =>
      mdLine([
        r.depth,
        r.strategy,
        portSummaryText([r]),
        r.fights,
        r.crashes,
        r.levelsLost,
        r.bought,
        formatBytes(r.bytesEarned),
        `${Math.round(r.busy * 100)}%`,
      ]),
    ),
  ];
}

function sumCountMaps(records: Record<string, number>[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const rec of records) {
    for (const [name, count] of Object.entries(rec)) {
      totals.set(name, (totals.get(name) ?? 0) + count);
    }
  }
  return totals;
}

function avgCountText(total: number, count: number): string {
  const avg = total / count;
  return Number.isInteger(avg) ? String(avg) : avg.toFixed(1);
}

function formatCountMap(records: Record<string, number>[]): string {
  const totals = sumCountMaps(records);
  if (!totals.size) return 'none';
  return [...totals.entries()].map(([name, total]) => `${name} ×${avgCountText(total, records.length)}`).join(', ');
}

function formatChipLines(runs: PaceResult[]): string[] {
  const gained = sumCountMaps(runs.map((r) => r.chipsGained));
  const used = sumCountMaps(runs.map((r) => r.chipsUsed));
  const names = [...new Set([...gained.keys(), ...used.keys()])];
  if (!names.length) return ['  Chips gained: none'];
  return [
    '  Chips gained:',
    ...names.map((name) => {
      const g = avgCountText(gained.get(name) ?? 0, runs.length);
      const u = avgCountText(used.get(name) ?? 0, runs.length);
      return `    ${name} ×${g} (${u} used)`;
    }),
  ];
}

/**
 * Aggregate multi-seed chains (each `PaceResult[]` is one seed's chain for one strategy) into the
 * compact main Markdown table, total chain time summary per strategy, and per-strategy/depth
 * breakdown block.
 */
export function formatSummary(chains: PaceResult[][]): string[] {
  if (!chains.length) return [];
  const byStrategy = new Map<Strategy, PaceResult[][]>();
  for (const chain of chains) {
    const s = chain[0]?.strategy;
    if (!s) continue;
    const list = byStrategy.get(s) ?? [];
    list.push(chain);
    byStrategy.set(s, list);
  }

  const depths = [...new Set(chains.flat().map((r) => r.depth))].sort((a, b) => a - b);
  const strategies = STRATEGIES.filter((s) => byStrategy.has(s));
  const lines: string[] = [mdLine(TABLE_HEADER), mdLine(TABLE_ALIGN)];
  const breakdowns: string[] = [];

  for (const strategy of strategies) {
    for (const depth of depths) {
      const runs = (byStrategy.get(strategy) ?? []).flatMap((c) => c.filter((r) => r.depth === depth));
      if (!runs.length) continue;
      lines.push(
        mdLine([
          depth,
          strategy,
          portSummaryText(runs),
          countText(runs.map((r) => r.fights)),
          countText(runs.map((r) => r.crashes)),
          countText(runs.map((r) => r.levelsLost)),
          countText(runs.map((r) => r.bought)),
          formatBytes(meanOf(runs.map((r) => r.bytesEarned))),
          `${Math.round(meanOf(runs.map((r) => r.busy)) * 100)}%`,
        ]),
      );

      const sample = runs[0]!;
      const seedNote = runs.length > 1 ? ` (seed 0 of ${runs.length})` : '';
      if (breakdowns.length) breakdowns.push('');
      breakdowns.push(
        `Mine ${depth} (${strategy}, seed ${sample.seed}):`,
        `  Uncover dwarves${seedNote}: ${levelsText(sample.uncoverDwarves)}`,
        `  Port${seedNote}: ${portDetailText(sample.port)}`,
        `  Sent through${seedNote}: ${levelsText(sample.sentThrough)}`,
        `  Combat losses: ${countText(runs.map((r) => r.levelsLost))} levels lost, ${countText(runs.map((r) => r.reboots))} reboots`,
        `  Device upgrades: ${formatCountMap(runs.map((r) => r.deviceUpgrades))}`,
        ...formatChipLines(runs),
      );
    }
  }

  lines.push('');
  for (const strategy of strategies) {
    const sChains = byStrategy.get(strategy) ?? [];
    const expectedDepths = depths.length;
    const completed = sChains.filter((c) => c.length === expectedDepths && c.every((r) => r.finished));
    const totals = completed.map((c) => c.reduce((sum, r) => sum + r.seconds, 0));
    if (!totals.length) {
      lines.push(`Total chain time (${strategy}): did not finish (${sChains.length}/${sChains.length} DNF)`);
    } else if (sChains.length === 1) {
      lines.push(`Total chain time (${strategy}): ${clockText(totals[0]!)}`);
    } else {
      const dnf = sChains.length - completed.length;
      const dnfPart = dnf > 0 ? `, ${dnf}/${sChains.length} DNF` : '';
      lines.push(
        `Total chain time (${strategy}): ${clockText(meanOf(totals))} (${clockText(Math.min(...totals))}–${clockText(Math.max(...totals))}${dnfPart})`,
      );
    }
  }

  if (breakdowns.length) lines.push('', ...breakdowns);
  return lines;
}

/** `[from] [to] [--strategy name] [--seeds N] [--log]`. */
export function parseArgs(args: string[]): { from: number; to: number; strategies: Strategy[]; seeds: number; log: boolean } {
  const nums: number[] = [];
  let strategies: Strategy[] = [...STRATEGIES];
  let seeds = 10;
  let log = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--log') log = true;
    else if (a === '--strategy') {
      const s = args[++i];
      if (!STRATEGIES.includes(s as Strategy)) throw new Error(`--strategy must be one of ${STRATEGIES.join(', ')}`);
      strategies = [s as Strategy];
    } else if (a === '--seeds') {
      const raw = args[++i];
      if (!raw || !/^[1-9]\d*$/.test(raw)) throw new Error('--seeds must be a positive integer');
      seeds = Number(raw);
    } else if (/^\d+$/.test(a)) nums.push(Number(a));
    else throw new Error(`Unknown argument ${a}. Usage: npm run pace-sim -- [from] [to] [--strategy name] [--seeds N] [--log]`);
  }
  const from = nums[0] ?? 1;
  return { from, to: nums[1] ?? from, strategies, seeds, log };
}

async function main() {
  assertKnownOverrides();
  installConfig(loadConfig(process.env));
  const { from, to, strategies, seeds, log } = parseArgs(process.argv.slice(2));
  const defs = Array.from({ length: to - from + 1 }, (_, i) => generateMine(from + i));
  const allChains: PaceResult[][] = [];
  for (const strategy of strategies) {
    for (let k = 0; k < seeds; k++) {
      const chain = await simulateChain(defs, strategy, k);
      allChains.push(chain);
      if (log && k === 0) {
        for (const r of chain) {
          console.log(`Mine ${r.depth}, ${strategy} (seed 0):`);
          for (const e of r.events) console.log(`  ${clockText(e.t).padStart(6)}  ${e.text}`);
          console.log('');
        }
      }
    }
  }
  for (const line of formatSummary(allChains)) console.log(line);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
