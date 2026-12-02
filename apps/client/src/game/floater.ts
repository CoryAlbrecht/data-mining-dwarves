import type { CSSProperties } from 'react';
import { FLOATER } from '@dmd/shared';

/**
 * The style of a Floater `stack` places above the newest one in its cell. It hands styles.css the
 * FLOATER tunables, so the float-up animation runs for as long as the Floater lives and rises the
 * same share of a cell's height whatever the font size.
 */
export function floaterStyle(stack: number): CSSProperties {
  return {
    '--stack': stack,
    '--floater-seconds': `${FLOATER.seconds}s`,
    '--floater-rise': FLOATER.riseCells,
  } as CSSProperties;
}
