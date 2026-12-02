import { tunable } from './tunables.ts';

/** The game clock: how often it ticks, and how much game time the client credits at once. */
export const CLOCK = tunable('CLOCK', {
  /** Real time between game ticks. */
  tickMs: 100,
  /**
   * Most time away credited at once, to digging and Devices alike (12 h): enough that nobody has
   * to grab the phone the moment they wake up to keep their Mine going.
   */
  maxOfflineSeconds: 12 * 60 * 60,
  /** A gap between ticks longer than this (a reload, a hidden tab, a resumed page) is time away. */
  maxCatchUpSeconds: 5,
  /** Time away longer than this opens the welcome-back summary (10 min), so a quick errand doesn't. */
  welcomeBackSeconds: 10 * 60,
  /**
   * How long a Device's fill takes to drain to empty after its Buffer is collected. The refill
   * waits for it, so the Device visibly empties before it starts filling again.
   */
  drainMs: 500,
} as const);
