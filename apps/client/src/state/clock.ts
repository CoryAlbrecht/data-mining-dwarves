import { signal } from '@preact/signals-react';

/**
 * Animation frame counter for the dancing dwarves (full Devices and the blinking selected dwarf
 * are CSS animations). Purely cosmetic: game rules never read it.
 */
export const frame = signal(0);

/** A dwarf's dance frame length. The cross-fade between frames (.dwarf-frame in styles.css) is half of it. */
export const FRAME_MS = 400;

export function startClock(): () => void {
  const id = setInterval(() => (frame.value += 1), FRAME_MS);
  return () => clearInterval(id);
}
