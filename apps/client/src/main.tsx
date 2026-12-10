import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { startClock } from './state/clock.ts';
import { initSimulation, speedFromQuery, startLoop } from './state/simulation.ts';
import { api } from './api/client.ts';
import { startFollowing } from './state/follow.ts';
import { startKeyboard } from './state/keyboard.ts';
import { initPersistence, stopSaving } from './state/persistence.ts';
import { dropStaleLevelCaches } from './state/levelCache.ts';
import { CLEAR_SITE_DATA_PATH, servedInDevMode } from '@dmd/shared';
import { indexedDBData, resetAsked, resetIfAsked, takeFreshStartNotice } from './state/reset.ts';
import { say } from './state/actions.ts';
import { claimGame, GAME_TAB, reloadedToTakeOver, reloadToTakeOver, tabPhase } from './state/tabLock.ts';
import { startUpdates } from './state/update.ts';
import './fonts/index.ts';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

/**
 * Register the service worker and apply Updates (src/state/update.ts). Production only: dev has no
 * service worker.
 */
function registerServiceWorker(stopGame: () => void) {
  if (!import.meta.env.PROD) return;
  const serviceWorker = 'serviceWorker' in navigator;
  let registration: ServiceWorkerRegistration | undefined;
  let updateSW: (() => Promise<void>) | undefined;
  const updater = startUpdates({
    serviceWorker,
    check: () => registration?.update().catch(() => {}), // offline: the next check tries again
    activate: () => void updateSW?.(),
    reload: () => location.reload(),
    stopGame,
    playing: () => tabPhase.peek() === 'running',
    visible: () => document.visibilityState === 'visible',
    onResume: (listener) => {
      const onVisible = () => {
        if (document.visibilityState === 'visible') listener();
      };
      const onPageShow = (e: PageTransitionEvent) => {
        if (e.persisted) listener(); // restored from the back/forward cache
      };
      document.addEventListener('visibilitychange', onVisible);
      addEventListener('pageshow', onPageShow);
      return () => {
        document.removeEventListener('visibilitychange', onVisible);
        removeEventListener('pageshow', onPageShow);
      };
    },
  });
  if (!serviceWorker) return;
  void import('virtual:pwa-register').then(({ registerSW }) => {
    updateSW = registerSW({
      immediate: true,
      onRegisteredSW: (_url, r) => (registration = r),
      onNeedRefresh: () => updater.needRefresh(),
      // The new worker took over: reload (or not) as the updater decides, never by default.
      onNeedReload: () => updater.takenOver(),
    });
  });
}

/**
 * Dev mode: `npm run dev`, or a built client whose server runs in Dev mode (`NODE_ENV=development`,
 * told by `/dmd-env.js`). It turns on the dev URL flags `?reset` and `?speed=N`.
 */
const dev = import.meta.env.DEV || servedInDevMode();

// Game bootstrap happens once, outside React — no useEffect double-fire games.
async function boot() {
  // The simulation reads no build globals itself: it runs on the speed, Dev mode and Mine fetch given here.
  initSimulation({
    speed: speedFromQuery(location.search, dev),
    fetchMine: api.level,
    dev,
  });
  // Only one tab runs the game and writes the save; wait here until it is this one. Dev `?reset`
  // takes the game over first, so the tab running it saves and stops before the wipe and can't
  // write the old save back afterwards.
  const resetting = resetAsked(location.href, dev);
  const reloadedForTakeOver = reloadedToTakeOver(sessionStorage);
  const stops: (() => void)[] = [];
  const stopAll = () => stops.splice(0).forEach((stop) => stop()); // each runs once
  let stopped = false;
  const stopGame = (save: boolean) => {
    stopped = true;
    stopAll();
    stopSaving(save);
  };
  // Before the game loop starts, so an Update applied at a resume stops the loop before it
  // catches up the time away: the new build catches it up instead.
  registerServiceWorker(() => stopGame(true));
  const claim = claimGame({
    locks: navigator.locks, // missing outside a secure context (e.g. LAN http): no guard there
    channel: typeof BroadcastChannel === 'function' ? new BroadcastChannel(GAME_TAB) : undefined,
    stop: stopGame,
    reloadToTakeOver: () => reloadToTakeOver(sessionStorage, () => location.reload()),
    takeOverOnStart: resetting || reloadedForTakeOver,
  });
  await claim.granted;

  // Dev `?reset` wipes this browser's game data and reloads; the game must not start (or save).
  const reset = await resetIfAsked(location.href, dev, {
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

  // Everything that plays the game in this tab stops when the game moves to another tab.
  stops.push(startClock(), startKeyboard(), startFollowing());
  await dropStaleLevelCaches().catch(() => {}); // a cache we can't clear only means older Mines
  await initPersistence();
  try {
    if (takeFreshStartNotice(localStorage)) say('Fresh start: memory wiped.');
  } catch {
    /* storage blocked: nothing to announce */
  }
  if (stopped) stopAll(); // handed over while still loading
  else stops.push(startLoop());
}
void boot();
