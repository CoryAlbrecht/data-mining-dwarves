import { useState, type MouseEventHandler } from 'react';

/**
 * A title with its live numbers masked: each run of numbers and their units ("1.2 kB",
 * "1m 35s", "Level 3"'s 3) becomes '#'. Two titles with the same shape say the same thing about
 * the same kind of cell, differing only in numbers that tick while dwarves dig or Devices produce.
 */
export function titleShape(title: string): string {
  return title.replace(/\d[\d.]*\s*[A-Za-z]*(?:\s+\d[\d.]*\s*[A-Za-z]*)*/g, '#');
}

interface Snapshot {
  title: string;
  shape: string;
}

/**
 * The `title` attribute for a cell whose live title may tick several times a second. While the
 * mouse is over the cell, the title keeps the text it had when the mouse entered: each change to
 * a native tooltip's text hides it and restarts its hover delay, so a ticking title flickers.
 * When the title changes shape (the rock is dug out, a buried Device is uncovered) the new text
 * shows at once and is held from then on. An empty title gives no tooltip.
 */
export function useFrozenTitle(title: string): {
  title: string | undefined;
  onMouseEnter: MouseEventHandler;
  onMouseLeave: MouseEventHandler;
} {
  const [held, setHeld] = useState<Snapshot | null>(null);
  const shape = titleShape(title);
  let shown = title;
  if (held && held.shape === shape) shown = held.title;
  // A different thing now: hold its text instead. Setting state during render is React's
  // "adjust state when a prop changes" pattern; the next render's shape matches, so it settles.
  else if (held) setHeld({ title, shape });
  return {
    title: shown || undefined,
    onMouseEnter: () => setHeld({ title, shape }),
    onMouseLeave: () => setHeld(null),
  };
}
