import { tunable } from './tunables.ts';

/**
 * A Floater: the short text that rises from a cell and fades, such as a Bug's `+3 chips`. A display
 * tunable, not a game rule: the client keeps each one for `seconds`, and styles.css animates it
 * over the same time, rising `riseCells` of a cell's height whatever its font size.
 */
export const FLOATER = tunable('FLOATER', {
  /** Real seconds a Floater stays on screen. */
  seconds: 1.5,
  /** How far it rises over that time, in cell heights. */
  riseCells: 0.3,
} as const);
