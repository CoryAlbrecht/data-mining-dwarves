import { afterEach, describe, expect, it } from 'vitest';
import { startKeyboard } from './keyboard.ts';
import { selectedDwarf } from './world.ts';

/** A keydown as the page dispatches it, carrying the fields handleKey reads. */
function press(page: EventTarget, key: string) {
  const e = Object.assign(new Event('keydown', { cancelable: true }), {
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
  });
  page.dispatchEvent(e);
}

afterEach(() => {
  selectedDwarf.value = null;
});

describe('startKeyboard', () => {
  it('Escape deselects the dwarf while listening, and nothing reaches the game once stopped', () => {
    const page = new EventTarget();
    const stop = startKeyboard(page);
    selectedDwarf.value = 1;
    press(page, 'Escape');
    expect(selectedDwarf.value).toBe(null);

    // The game moved to another tab: this tab's keys no longer play it.
    stop();
    selectedDwarf.value = 1;
    press(page, 'Escape');
    expect(selectedDwarf.value).toBe(1);
  });
});
