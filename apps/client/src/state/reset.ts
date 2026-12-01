/**
 * Dev-only `?reset`: wipe everything the game keeps in this browser, so the next load is exactly
 * a first-time visit. Runs at boot, before the game (and its autosave) starts, then reloads.
 */

/** A Storage (localStorage) the game reads and writes. */
export type GameStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;
/** A Storage whose game keys a reset can list and remove. */
type KeyedStorage = Pick<Storage, 'length' | 'key' | 'removeItem'>;

/**
 * The browser storage a reset clears: this origin's localStorage and sessionStorage, IndexedDB,
 * Cache Storage, service worker and HTTP cache. Each optional part is missing where the browser
 * has none to offer (Cache Storage, workers and Clear-Site-Data need a secure context).
 */
export interface BrowserData {
  storage: GameStorage;
  session?: KeyedStorage;
  indexedDB?: { databases(): Promise<readonly { name?: string }[]>; deleteDatabase(name: string): Promise<void> };
  caches?: Pick<CacheStorage, 'keys' | 'delete'>;
  serviceWorker?: { getRegistrations(): Promise<readonly { unregister(): Promise<boolean> }[]> };
  /** Have the browser drop this origin's HTTP cache, which page script cannot reach itself. */
  clearHttpCache?(): Promise<void>;
  reload(url: string): void;
}

/** `BrowserData.indexedDB` over the browser's own: deleting resolves once the database is gone. */
export function indexedDBData(idb: IDBFactory): NonNullable<BrowserData['indexedDB']> {
  return {
    databases: () => idb.databases(),
    deleteDatabase: (name) =>
      new Promise((resolve, reject) => {
        const req = idb.deleteDatabase(name);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error ?? new Error(`could not delete IndexedDB ${name}`));
        // Another tab holds it open: the delete finishes when that tab lets go. Don't wait.
        req.onblocked = () => resolve();
      }),
  };
}

/** Every key the game writes starts with this (saves of every version included). */
const GAME_KEY_PREFIX = 'dmd-';
/** Set by a reset so the fresh game can say so. */
const FRESH_START_KEY = 'dmd-fresh-start';

/** Remove every key in `storage` that the game owns. */
function removeGameKeys(storage: KeyedStorage) {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(
    (k): k is string => !!k?.startsWith(GAME_KEY_PREFIX),
  );
  for (const k of keys) storage.removeItem(k);
}

/**
 * Clear every store, each on its own: one that fails (or is blocked) must not keep the others
 * from being cleared. Throws the first failure once all have run.
 */
async function wipeGameData(b: BrowserData) {
  const idb = b.indexedDB;
  const caches = b.caches;
  const sw = b.serviceWorker;
  const steps: (() => unknown)[] = [
    () => removeGameKeys(b.storage),
    () => b.session && removeGameKeys(b.session),
    async () => idb && (await Promise.all((await idb.databases()).flatMap((d) => (d.name ? [idb.deleteDatabase(d.name)] : [])))),
    async () => caches && (await Promise.all((await caches.keys()).map((n) => caches.delete(n)))),
    async () => sw && (await Promise.all((await sw.getRegistrations()).map((r) => r.unregister()))),
    () => b.clearHttpCache?.(),
  ];
  const failed = (await Promise.allSettled(steps.map(async (step) => step()))).find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
}

/** Whether this is a dev build whose URL asks for a `?reset`. */
export function resetAsked(href: string, dev: boolean): boolean {
  return dev && new URL(href).searchParams.has('reset');
}

/**
 * If this is a dev build and the URL has `?reset`, wipe the game's data and reload at the same
 * URL without the flag. Returns true when it did, and the caller must not start the game.
 */
export async function resetIfAsked(href: string, dev: boolean, b: BrowserData): Promise<boolean> {
  if (!resetAsked(href, dev)) return false;
  const url = new URL(href);
  try {
    await wipeGameData(b);
  } finally {
    // Even after a partial wipe, reload without the flag: never boot the old game half-wiped.
    b.storage.setItem(FRESH_START_KEY, '1');
    url.searchParams.delete('reset');
    b.reload(url.href);
  }
  return true;
}

/** True once after a reset, so the fresh game can tell the player. */
export function takeFreshStartNotice(storage: BrowserData['storage']): boolean {
  const fresh = storage.getItem(FRESH_START_KEY) !== null;
  storage.removeItem(FRESH_START_KEY);
  return fresh;
}
