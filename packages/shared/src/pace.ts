import { tunable } from './tunables.ts';

/**
 * The pace simulator (`npm run pace-sim`, scripts/pace-sim.ts): how long each thing the simulated
 * player does takes, and how long a run may go before it counts as "did not finish". Nothing in
 * the game reads these.
 */
export const PACE_SIM = tunable('PACE_SIM', {
  /** Tapping an Item to pick it up. */
  itemTapMs: 500,
  /** One tap on a Monster. */
  monsterTapMs: 250,
  /** Collecting a Device's Buffer. */
  collectMs: 500,
  /** Buying a dwarf from fork(). */
  forkMs: 500,
  /** Upgrading a Device model with chips. */
  upgradeMs: 500,
  /** Sending a dwarf to a target, or onto another dwarf to merge. */
  sendMs: 1000,
  /**
   * How long a dwarf moved aside for a stronger one keeps off what it was mining, so the stronger
   * one can walk in and take over.
   */
  benchMs: 30_000,
  /** Game time after which a run stops and reports "did not finish" (4 h). */
  capSeconds: 4 * 60 * 60,
} as const);
