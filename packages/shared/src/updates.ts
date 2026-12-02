import { tunable } from './tunables.ts';

/**
 * How the client looks for an Update (a newer deploy) and how long it waits for one. Operational,
 * not game rules: no number here changes how the game plays.
 */
export const UPDATES = tunable('UPDATES', {
  /** Time between checks for a new deploy while the page is visible (it also checks on every resume). */
  checkMinutes: 60,
  /**
   * After the server refused a Mine because the Mines were remodelled, how long to wait for the
   * new deploy's service worker before saying it didn't arrive.
   */
  mismatchWaitSeconds: 10,
} as const);
