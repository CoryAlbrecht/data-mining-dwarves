import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { startClock } from './state/clock.ts';
import { startLoop } from './state/loop.ts';
import { startFollowing } from './state/follow.ts';
import { startKeyboard } from './state/keyboard.ts';
import { initPersistence, stopSaving } from './state/persistence.ts';
import { dropStaleLevelCaches } from './state/levelCache.ts';
import { CLEAR_SITE_DATA_PATH } from './state/clearSiteData.ts';
import { indexedDBData, resetIfAsked, takeFreshStartNotice } from './state/reset.ts';
import { say } from './state/actions.ts';
import { claimGame, GAME_TAB, reloadedToTakeOver, reloadToTakeOver } from './state/tabLock.ts';
import './fonts/index.ts';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Game bootstrap happens once, outside React — no useEffect double-fire games.
async function boot() {
  // Dev `?reset` wipes this browser's game data and reloads; the game must not start (or save).
  const reset = await resetIfAsked(location.href, import.meta.env.DEV, {
    storage: localStorage,
    session: sessionStorage,
    indexedDB: 'databases' in (globalThis.indexedDB ?? {}) ? indexedDBData(indexedDB) : undefined,
    caches: globalThis.caches,
    serviceWorker: navigator.serviceWorker,
    // Browsers act on Clear-Site-Data only in a secure context (https or localhost). Elsewhere,
    // e.g. over LAN http, the HTTP cache stays, but Mine URLs carry their identity, so no stale
    // Mine left in it is ever asked for again.
    clearHttpCache: isSecureContext
      ? async () => void (await fetch(CLEAR_SITE_DATA_PATH, { cache: 'no-store' }))
      : undefined,
    reload: (url) => location.replace(url),
  }).catch(() => false);
  if (reset) return;

  // Only one tab runs the game and writes the save; wait here until it is this one.
  let stopLoop: (() => void) | undefined;
  let stopped = false;
  const claim = claimGame({
    locks: navigator.locks, // missing outside a secure context (e.g. LAN http): no guard there
    channel: typeof BroadcastChannel === 'function' ? new BroadcastChannel(GAME_TAB) : undefined,
    stop: (save) => {
      stopped = true;
      stopLoop?.();
      stopSaving(save);
    },
    reloadToTakeOver: () => reloadToTakeOver(sessionStorage, () => location.reload()),
    takeOverOnStart: reloadedToTakeOver(sessionStorage),
  });
  await claim.granted;

  startClock();
  startKeyboard();
  startFollowing();
  await dropStaleLevelCaches().catch(() => {}); // a cache we can't clear only means older Mines
  await initPersistence();
  try {
    if (takeFreshStartNotice(localStorage)) say('Fresh start: memory wiped.');
  } catch {
    /* storage blocked: nothing to announce */
  }
  if (!stopped) stopLoop = startLoop(); // handed over while still loading
}
void boot();
