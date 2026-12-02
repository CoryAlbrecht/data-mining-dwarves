import { batch } from '@preact/signals-react';
import { CLOCK, DIG_CURVE, strikeDamage } from '@dmd/shared';
import { ageFloaters, dig, idleBugs, produceFor, reachGoal, resetBugIdle, walkStep } from './actions.ts';
import { catchUp } from './catchUp.ts';
import { walkHeldKey } from './keyboard.ts';
import { chooseTargets, digKey } from './targets.ts';
import { dwarves, lastSimulatedAt, levels } from './world.ts';

/** Dev-only fast-forward for playtesting and balancing: http://localhost:5173/?speed=20 */
const SPEED =
  // `import.meta.env` is Vite's. The pace simulator (scripts/pace-sim.ts) runs this under tsx
  // without it, so keep the `?.`. Whoever moves, renames or rewrites this must update the pace sim
  // to match and run `npm run pace-sim` to see it still finish.
  import.meta.env?.DEV && typeof location !== 'undefined'
    ? Number(new URLSearchParams(location.search).get('speed')) || 1
    : 1;

// Per-dwarf timers are transient (not game state), so they live outside signals.
const walkClock = new Map<number, number>();
const strikeClock = new Map<number, { target: number; t: number }>();

/**
 * Forget every dwarf's walk and strike timers and every Mine's idle Bug clock, as a fresh page
 * load does. For headless runs, and after a catch-up.
 */
export function resetTimers() {
  walkClock.clear();
  strikeClock.clear();
  resetBugIdle();
}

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
    for (const lvl of levels.value) {
      const here = dwarves.value.filter((d) => d.depth === lvl.def.depth && d.target !== null);
      if (here.length === 0) continue;
      const damage = new Map<string, { target: number; amount: number }>();
      for (const d of here) {
        const clock = strikeClock.get(d.id);
        const t = (clock && clock.target === d.target ? clock.t : 0) + dt;
        const strikes = Math.floor(t / DIG_CURVE.strikeSeconds);
        strikeClock.set(d.id, { target: d.target!, t: t - strikes * DIG_CURVE.strikeSeconds });
        if (strikes === 0) continue;
        const key = digKey(lvl, d.target!);
        const prev = damage.get(key);
        damage.set(key, { target: d.target!, amount: (prev?.amount ?? 0) + strikes * strikeDamage(d.level) });
      }
      for (const { target, amount } of damage.values()) dig(lvl, target, amount);
    }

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
    tick(gap * SPEED, gap);
  }
}

/** Start the game clock. Returns a stop function. */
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
