/**
 * Keyboard play: WASD / arrow keys / E always drive the Selected dwarf (GLOSSARY.md), wherever
 * keyboard focus happens to be. One listener on the page, so moving a dwarf (which remounts its
 * button in another cell) or clicking a dialog button can't break the next keystroke.
 */
import { DIG_CURVE, type Direction } from '@dmd/shared';
import { attacksOf, closeDialog, moveDwarf, selectDwarf, useAdjacentDevice } from './actions.ts';
import { dwarves, dialogSubject, selectedDwarf } from './world.ts';

const MOVES: Record<string, Direction> = {
  w: 'up', a: 'left', s: 'down', d: 'right',
  arrowup: 'up', arrowleft: 'left', arrowdown: 'down', arrowright: 'right',
};

/** The parts of a KeyboardEvent the game looks at. */
export interface KeyPress {
  key: string;
  target: unknown;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  /** True for the keyboard's own auto-repeat while a key is held down. */
  repeat?: boolean;
}

/** A direction key being held down: which key, which way, for which dwarf. Input state, not game state. */
interface HeldKey {
  key: string;
  dir: Direction;
  id: number;
  /** Real seconds since the dwarf's last step (not sped up by ?speed=N). */
  sinceStep: number;
  /** The dwarf's Attack count after its last step: a change means a Bug attacked it since. */
  attacks: number;
}
let held: HeldKey | null = null;

/** The dwarf's Attack count, or null once it is gone (merged away or crashed). */
function attacksNow(id: number): number | null {
  const d = dwarves.value.find((x) => x.id === id);
  return d ? attacksOf(d) : null;
}

/**
 * Move the dwarf one cell. Only a plain step (`moved`) keeps a held key walking: mining, merging,
 * an Attack or a blocked step ends the walk. Returns the held key's next state.
 */
function walkOneCell(key: string, id: number, dir: Direction): HeldKey | null {
  if (moveDwarf(id, dir) !== 'moved') return null;
  return { key, dir, id, sinceStep: 0, attacks: attacksNow(id)! };
}

/** Is the key going into something the player types in? Those keep their keys. */
function isTextField(target: unknown): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || !!el.isContentEditable);
}

/**
 * Apply a key press to the game. Returns true if the key should do nothing else (the caller then
 * prevents the browser default, e.g. arrows scrolling the page).
 */
export function handleKey(e: KeyPress): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || isTextField(e.target)) return false;
  const key = e.key.toLowerCase();
  if (dialogSubject.value) {
    // A dialog is up: game keys rest, and Escape closes only the dialog (the dwarf stays selected).
    held = null;
    if (key === 'escape') closeDialog();
    return false;
  }
  if (key === 'escape') {
    held = null;
    selectDwarf(null);
    return false; // leave the browser's own Escape alone (popups, fullscreen)
  }
  const id = selectedDwarf.value;
  if (id === null) return false;
  const dir = MOVES[key];
  if (dir) {
    if (e.repeat) return true; // held keys walk at the walking pace (walkHeldKey), not the OS repeat rate
    held = walkOneCell(key, id, dir);
    return true;
  }
  if (key === 'e') {
    useAdjacentDevice(id);
    return true;
  }
  return false;
}

/** A key was released: stop walking if it was the held direction key. */
export function handleKeyUp(e: { key: string }) {
  if (held?.key === e.key.toLowerCase()) held = null;
}

/** Called by the game loop with real seconds: while a direction key is held, step once per DIG_CURVE.walkSeconds. */
export function walkHeldKey(realDt: number) {
  if (!held) return;
  if (selectedDwarf.value !== held.id || dialogSubject.value || attacksNow(held.id) !== held.attacks) {
    held = null; // deselected (Escape), another dwarf picked, a dialog opened, or a Bug attacked: stop
    return;
  }
  held.sinceStep += realDt;
  while (held && held.sinceStep >= DIG_CURVE.walkSeconds) {
    const sinceStep = held.sinceStep - DIG_CURVE.walkSeconds;
    held = walkOneCell(held.key, held.id, held.dir);
    if (held) held.sinceStep = sinceStep;
  }
}

/** Listen for game keys on the whole page. Call once at startup. Returns a stop function. */
export function startKeyboard(page: EventTarget = document): () => void {
  const onKeyDown = (e: Event) => {
    if (handleKey(e as KeyboardEvent)) e.preventDefault();
  };
  const onKeyUp = (e: Event) => handleKeyUp(e as KeyboardEvent);
  // Switching windows mid-hold means the key-up never arrives here: stop walking.
  const onBlur = () => (held = null);
  page.addEventListener('keydown', onKeyDown);
  page.addEventListener('keyup', onKeyUp);
  globalThis.addEventListener?.('blur', onBlur);
  return () => {
    held = null;
    page.removeEventListener('keydown', onKeyDown);
    page.removeEventListener('keyup', onKeyUp);
    globalThis.removeEventListener?.('blur', onBlur);
  };
}
