import { describe, expect, it } from 'vitest';
import { fakeStorage } from './fakeStorage.ts';
import { resetAsked, resetIfAsked, takeFreshStartNotice, type BrowserData } from './reset.ts';

/**
 * A browser with an old game in it: a save, an older save, a non-game key, session keys, IndexedDB
 * databases, caches, a worker and an HTTP cache.
 */
function oldBrowser() {
  const store = new Map<string, string>([
    ['dmd-save-v5', '{"bytes":99}'],
    ['dmd-save-v4', '{}'],
    ['someone-else', 'keep me'],
  ]);
  const session = new Map<string, string>([
    ['dmd-tab', '1'],
    ['someone-else', 'keep me'],
  ]);
  const databases = new Set(['dmd-mines', 'workbox-expiration']);
  const cacheNames = new Set(['dmd-levels-v4', 'dmd-fonts', 'workbox-precache-v2']);
  const unregistered: string[] = [];
  const reloads: string[] = [];
  const httpCache = { cleared: false };
  const browser: BrowserData = {
    storage: fakeStorage(store),
    session: fakeStorage(session),
    indexedDB: {
      databases: async () => [...databases].map((name) => ({ name })),
      deleteDatabase: async (name) => void databases.delete(name),
    },
    clearHttpCache: async () => void (httpCache.cleared = true),
    caches: {
      keys: async () => [...cacheNames],
      delete: async (n) => cacheNames.delete(n),
    },
    serviceWorker: {
      getRegistrations: async () => [{ unregister: async () => (unregistered.push('sw'), true) }],
    },
    reload: (url) => void reloads.push(url),
  };
  return { browser, store, session, databases, cacheNames, unregistered, httpCache, reloads };
}

describe('dev ?reset', () => {
  it('wipes the save, caches and service worker, then reloads without the flag', async () => {
    const b = oldBrowser();
    const reset = await resetIfAsked('http://host:5173/?reset', true, b.browser);
    expect(reset).toBe(true);
    expect(b.store.has('dmd-save-v5')).toBe(false);
    expect(b.store.has('dmd-save-v4')).toBe(false);
    expect(b.store.get('someone-else')).toBe('keep me');
    expect(b.cacheNames.size).toBe(0);
    expect(b.unregistered).toEqual(['sw']);
    expect(b.reloads).toEqual(['http://host:5173/']);
  });

  it('also deletes IndexedDB, the game\'s sessionStorage keys and the HTTP cache', async () => {
    const b = oldBrowser();
    await resetIfAsked('http://host:5173/?reset', true, b.browser);
    expect(b.databases.size).toBe(0);
    expect(b.session.has('dmd-tab')).toBe(false);
    expect(b.session.get('someone-else')).toBe('keep me');
    expect(b.httpCache.cleared).toBe(true);
  });

  it('clears what it can where the browser offers less, as over LAN http', async () => {
    const b = oldBrowser();
    const { session: _s, indexedDB: _i, caches: _c, serviceWorker: _w, clearHttpCache: _h, ...bare } = b.browser;
    await resetIfAsked('http://10.0.0.2:5173/?reset', true, bare);
    expect(b.store.has('dmd-save-v5')).toBe(false);
    expect(b.reloads).toEqual(['http://10.0.0.2:5173/']);
  });

  it('keeps other URL flags, like ?speed, when it reloads', async () => {
    const b = oldBrowser();
    await resetIfAsked('http://host:5173/?speed=10&reset', true, b.browser);
    expect(b.reloads).toEqual(['http://host:5173/?speed=10']);
  });

  it('leaves the fresh-start line for the next page load, once', async () => {
    const b = oldBrowser();
    await resetIfAsked('http://host:5173/?reset', true, b.browser);
    expect(takeFreshStartNotice(b.browser.storage)).toBe(true);
    expect(takeFreshStartNotice(b.browser.storage)).toBe(false);
  });

  it('does nothing without the flag, so the game starts as usual', async () => {
    const b = oldBrowser();
    expect(await resetIfAsked('http://host:5173/?speed=10', true, b.browser)).toBe(false);
    expect(b.store.get('dmd-save-v5')).toBe('{"bytes":99}');
    expect(b.reloads).toEqual([]);
  });

  it('is asked for only by a dev build with the flag, which boot checks before claiming the game', () => {
    expect(resetAsked('http://host:5173/?speed=10&reset', true)).toBe(true);
    expect(resetAsked('http://host:5173/?speed=10', true)).toBe(false);
    expect(resetAsked('https://game.example/?reset', false)).toBe(false);
  });

  it('is ignored in a production build', async () => {
    const b = oldBrowser();
    expect(await resetIfAsked('https://game.example/?reset', false, b.browser)).toBe(false);
    expect(b.store.get('dmd-save-v5')).toBe('{"bytes":99}');
    expect(b.cacheNames.size).toBe(3);
  });

  it('still reloads without the flag if part of the wipe fails', async () => {
    const b = oldBrowser();
    b.browser.caches = { keys: async () => ['dmd-fonts'], delete: async () => Promise.reject(new Error('blocked')) };
    await resetIfAsked('http://host:5173/?reset', true, b.browser).catch(() => {});
    expect(b.store.has('dmd-save-v5')).toBe(false);
    // The stores after the failing one are still cleared.
    expect(b.unregistered).toEqual(['sw']);
    expect(b.httpCache.cleared).toBe(true);
    expect(b.reloads).toEqual(['http://host:5173/']);
  });
});
