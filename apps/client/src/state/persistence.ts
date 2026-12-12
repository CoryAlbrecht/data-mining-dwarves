import { batch, effect } from '@preact/signals-react';
import { ensureStartingDwarf, loadLevel, say } from './actions.ts';
import { isValidSave } from './saveValidation.ts';
import { advanceTo } from './simulation.ts';
import {
  bytes,
  dwarves,
  dwarvesBought,
  forkDepth,
  forkLevel,
  inventory,
  lastSimulatedAt,
  levels,
  lifetimeBytes,
  type Dwarf,
  type SavedLevel,
} from './world.ts';

const KEY = 'dmd-save-v5'; // v5: walls, multi-cell Devices, holes

/**
 * The save format this game writes and reads. Bump it when a change leaves older saves unreadable
 * (renamed fields, removed ids): a save in any other format starts a fresh game, with a notice.
 * Saves are not converted between formats. A save with no format comes from before formats existed,
 * and counts as another format.
 */
export const SAVE_FORMAT = 3; // 3: Theme config shape (id, font, inks, Glyph) (#208, #228)

/** The line a player sees when their save was in another format and the game started afresh. */
export const FRESH_START_NOTICE = 'Your save was from an older version of the game, so this is a fresh start.';

export interface SaveFile {
  format: typeof SAVE_FORMAT;
  bytes: number;
  lifetimeBytes: number;
  dwarves: Dwarf[];
  dwarvesBought: number;
  inventory: Record<string, number>;
  forkLevel: number;
  /** Depth of the Mine fork() is in. */
  forkDepth: number;
  levels: SavedLevel[];
  /** Wall-clock time (ms) the saved game was simulated up to. */
  lastSimulatedAt: number;
}

/** The save is loaded and this tab may write it. */
let loaded = false;
/** This tab handed the game to another tab: it never writes the save again. */
let halted = false;

function write() {
  if (!loaded || halted) return;
  const save: SaveFile = {
    format: SAVE_FORMAT,
    bytes: bytes.peek(),
    lifetimeBytes: lifetimeBytes.peek(),
    dwarves: dwarves.peek(),
    dwarvesBought: dwarvesBought.peek(),
    inventory: inventory.peek(),
    forkLevel: forkLevel.peek(),
    forkDepth: forkDepth.peek(),
    levels: levels.peek().map((l) => ({
      depth: l.def.depth,
      def: l.def,
      blocks: l.blocks.peek(),
      devices: l.devices.peek(),
      exit: l.exit.peek(),
      buffers: l.buffers.peek(),
      automated: l.automated.peek(),
      deviceLevels: l.deviceLevels.peek(),
      port: l.port.peek(),
    })),
    lastSimulatedAt: lastSimulatedAt.peek(),
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(save));
  } catch {
    /* storage full or blocked: the game still runs, it just won't persist */
  }
}

/**
 * Restore the save (rebuilding the level chain and catching up the time away), then keep it saved.
 * A save in another format (SAVE_FORMAT) is dropped: the game starts fresh and says so.
 */
export async function initPersistence(): Promise<void> {
  let save: SaveFile | null = null;
  let incompatible = false;
  try {
    const raw = localStorage.getItem(KEY);
    const stored: unknown = raw ? JSON.parse(raw) : null;
    if (isValidSave(stored, SAVE_FORMAT)) save = stored;
    else incompatible = stored !== null;
  } catch {
    // Corrupt or unavailable storage: start fresh.
  }

  if (save) {
    batch(() => {
      bytes.value = save.bytes;
      lifetimeBytes.value = save.lifetimeBytes;
      // Each dwarf keeps mining its target (if it still can), but a half-walked path is dropped.
      dwarves.value = save.dwarves.map((d) => ({ ...d, path: [], goal: null }));
      dwarvesBought.value = save.dwarvesBought;
      inventory.value = save.inventory;
      forkLevel.value = save.forkLevel;
      forkDepth.value = save.forkDepth;
    });
    // A played Mine is rebuilt from its saved MineDef; only one saved without it is refetched.
    for (const saved of [...save.levels].sort((a, b) => a.depth - b.depth)) {
      if (!(await loadLevel(saved.depth, saved))) break;
    }
    lastSimulatedAt.value = save.lastSimulatedAt;
    advanceTo(Date.now());
  }
  if (levels.value.length === 0) await loadLevel(1);
  ensureStartingDwarf();
  if (incompatible) say(FRESH_START_NOTICE);
  loaded = true;

  // Throttle: something changes every tick, so save at most once a second (a debounce would never fire).
  let pending: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    void [bytes.value, dwarves.value, inventory.value, forkLevel.value, forkDepth.value, dwarvesBought.value];
    for (const l of levels.value) {
      void [l.blocks.value, l.devices.value, l.exit.value, l.buffers.value, l.automated.value, l.deviceLevels.value, l.port.value];
    }
    pending ??= setTimeout(() => {
      pending = undefined;
      write();
    }, 1000);
  });
  addEventListener('pagehide', write);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') write();
  });
}

/**
 * Stop saving for good: the game moved to another tab. `finalWrite` writes the save once first, so
 * the tab taking over loads the latest; a tab that is still loading has nothing newer to write.
 */
export function stopSaving(finalWrite: boolean) {
  if (finalWrite) write();
  halted = true;
}
