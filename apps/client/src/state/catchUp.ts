import { batch } from '@preact/signals-react';
import { CLOCK, DIG_CURVE, strikeDamage, strikesToDig } from '@dmd/shared';
import { dig, produceFor } from './actions.ts';
import { chooseTargets, digKey, remainingOf } from './targets.ts';
import { bytes, dwarves, EXIT, floaters, levelAt, levels, welcomeBack, type AwaySummary, type LevelState } from './world.ts';

/** One thing being dug, and everyone striking it. */
interface DigJob {
  lvl: LevelState;
  target: number;
  /** Bytes removed per strike by all its diggers together. */
  damage: number;
  /** Strikes until it breaks. */
  strikes: number;
}

/** What every digging dwarf is working on, grouped as the live loop groups them. */
function digJobs(): DigJob[] {
  const jobs = new Map<string, DigJob>();
  for (const d of dwarves.value) {
    const lvl = levelAt(d.depth);
    if (!lvl || d.target === null || d.path.length > 0) continue;
    const key = `${d.depth}:${digKey(lvl, d.target)}`;
    const job = jobs.get(key) ?? { lvl, target: d.target, damage: 0, strikes: 0 };
    job.damage += strikeDamage(d.level);
    jobs.set(key, job);
  }
  for (const job of jobs.values()) {
    job.strikes = strikesToDig(remainingOf(job.lvl, job.target), job.damage);
  }
  return [...jobs.values()];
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
 * this is part of the game clock (state/loop.ts calls it), so it writes game state directly.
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
      const jobs = digJobs();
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
