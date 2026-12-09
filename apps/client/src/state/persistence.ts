import { batch, effect } from '@preact/signals-react';
import { ensureStartingDwarf, loadLevel } from './actions.ts';
import { advanceTo } from './simulation.ts';
import {
  bytes,
  deviceLevels,
  dwarves,
  dwarvesBought,
  inventory,
  lastSimulatedAt,
  levels,
  lifetimeBytes,
  type Dwarf,
} from './world.ts';
import { migrateInventory, migrateLastSimulatedAt, migrateSavedLevel, type StoredLevel } from './saveMigrations.ts';

const KEY = 'dmd-save-v5'; // v5: walls, multi-cell Devices, holes

interface SaveFile {
  bytes: number;
  lifetimeBytes: number;
  dwarves: Dwarf[];
  dwarvesBought: number;
  inventory: Record<string, number>;
  deviceLevels: Record<string, number>;
  levels: StoredLevel[];
  /** Wall-clock time (ms) the saved game was simulated up to. */
  lastSimulatedAt: number;
}

/** A save as it may be stored: saves from before lastSimulatedAt have only the time of saving. */
type StoredSave = Omit<SaveFile, 'lastSimulatedAt'> & { lastSimulatedAt?: number; savedAt?: number };

/** The save is loaded and this tab may write it. */
let loaded = false;
/** This tab handed the game to another tab: it never writes the save again. */
let halted = false;

function write() {
  if (!loaded || halted) return;
  const save: SaveFile = {
    bytes: bytes.peek(),
    lifetimeBytes: lifetimeBytes.peek(),
    dwarves: dwarves.peek(),
    dwarvesBought: dwarvesBought.peek(),
    inventory: inventory.peek(),
    deviceLevels: deviceLevels.peek(),
    levels: levels.peek().map((l) => ({
      depth: l.def.depth,
      def: l.def,
      blocks: l.blocks.peek(),
      devices: l.devices.peek(),
      exit: l.exit.peek(),
      buffers: l.buffers.peek(),
      automated: l.automated.peek(),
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

/** Restore the save (rebuilding the level chain and catching up the time away), then keep it saved. */
export async function initPersistence(): Promise<void> {
  let save: StoredSave | null = null;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) save = JSON.parse(raw) as StoredSave;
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
      inventory.value = migrateInventory(save.inventory);
      deviceLevels.value = save.deviceLevels;
    });
    // A played Mine is rebuilt from its saved LevelDef; only one saved without it is refetched.
    for (const saved of [...save.levels].sort((a, b) => a.depth - b.depth)) {
      if (!(await loadLevel(saved.depth, migrateSavedLevel(saved)))) break;
    }
    lastSimulatedAt.value = migrateLastSimulatedAt(save, Date.now());
    advanceTo(Date.now());
  }
  if (levels.value.length === 0) await loadLevel(1);
  ensureStartingDwarf();
  loaded = true;

  // Throttle: something changes every tick, so save at most once a second (a debounce would never fire).
  let pending: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    void [bytes.value, dwarves.value, inventory.value, deviceLevels.value, dwarvesBought.value];
    for (const l of levels.value) void [l.blocks.value, l.devices.value, l.exit.value, l.buffers.value, l.automated.value, l.port.value];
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
