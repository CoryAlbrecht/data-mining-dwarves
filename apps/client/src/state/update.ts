import { signal, type Signal } from '@preact/signals-react';
import { UPDATES } from '@dmd/shared';

/**
 * Updates: a newer build of the game taking the place of the one open in this tab. The service
 * worker (vite-plugin-pwa in `prompt` mode) installs a new deploy and leaves it waiting; this
 * module picks the moment it takes over, and reloads the page in the same step, so the old page
 * never runs under the new worker (docs/adr/0005-the-game-picks-when-an-update-takes-over.md).
 *
 * - At a resume (the page comes back into view, or back from the back/forward cache), a waiting
 *   Update is applied with no pop-up: the time away is then caught up on the new build.
 * - While the page stays visible, the HUD shows ♽ and nothing reloads until it is tapped.
 * - A Mine refused because the Mines were remodelled (a 409) fetches and applies the new build at
 *   once, behind a pop-up.
 */

/** A new build waits to take over: the HUD shows ♽. */
export const updateReady = signal(false);

/**
 * The update pop-up: `fetching` while the new build is fetched and applied, `failed` when it did
 * not arrive in time (the pop-up then offers Reload).
 */
export type UpdateNotice = 'fetching' | 'failed';
export const updateNotice = signal<UpdateNotice | null>(null);

/** The parts of the browser this module uses. */
export interface UpdateBrowser {
  /** False when the browser has no service worker: a plain reload fetches the new build. */
  serviceWorker: boolean;
  /** Ask the server whether a new deploy is out (`registration.update()`). */
  check(): unknown;
  /**
   * Tell the waiting worker to take over (vite-plugin-pwa's `updateSW`). The page hears of it
   * through `Updater.takenOver`.
   */
  activate(): void;
  reload(): void;
  /** Write the save, then stop the game and saving in this tab, so nothing runs before the reload. */
  stopGame(): void;
  /** Whether this tab runs the game: only that tab applies an Update. */
  playing(): boolean;
  visible(): boolean;
  /**
   * Call `listener` when the page resumes: it comes back into view, or back from the back/forward
   * cache. Listeners must hear it before the game loop does (catch-up then runs on the new build).
   * Returns a function that stops listening.
   */
  onResume(listener: () => void): () => void;
}

export interface UpdateOptions {
  /** For tests: the signals to drive (default `updateReady`, `updateNotice`) and the timings. */
  ready?: Signal<boolean>;
  notice?: Signal<UpdateNotice | null>;
  checkMs?: number;
  waitMs?: number;
}

export interface Updater {
  /** The service worker says a new build is installed and waiting. */
  needRefresh(): void;
  /** The waiting worker now controls this page. */
  takenOver(): void;
  /** ♽ tapped: apply the waiting Update now. */
  applyNow(): void;
  /** The server refused a Mine because the Mines were remodelled: fetch and apply the new build. */
  afterMismatch(): void;
  /** The pop-up's Reload, after the new build didn't arrive: try again, then reload anyway. */
  retry(): void;
  stop(): void;
}

let active: Updater | undefined;

/** ♽: apply the waiting Update now. */
export function applyUpdate() {
  active?.applyNow();
}

/** The update pop-up's Reload. */
export function retryUpdate() {
  active?.retry();
}

/**
 * Fetch and apply the new build after the server refused a Mine because the Mines were
 * remodelled. False when nothing handles Updates here (dev, or tools running the game in Node).
 */
export function updateAfterMismatch(): boolean {
  if (!active) return false;
  active.afterMismatch();
  return true;
}

/** Look for Updates in this page and apply them as the module comment says. Call once per page. */
export function startUpdates(browser: UpdateBrowser, options: UpdateOptions = {}): Updater {
  const ready = options.ready ?? updateReady;
  const notice = options.notice ?? updateNotice;
  const checkMs = options.checkMs ?? UPDATES.checkMinutes * 60_000;
  const waitMs = options.waitMs ?? UPDATES.mismatchWaitSeconds * 1000;
  /** Set once this page has started to apply an Update: from then on it only waits to reload. */
  let applying = false;
  /** A new build is wanted now (a remodelled Mine): apply it the moment it is ready. */
  let wanted = false;
  let waitTimer: ReturnType<typeof setTimeout> | undefined;

  const reloadNow = () => {
    clearTimeout(waitTimer);
    browser.reload();
  };
  const apply = () => {
    if (applying) return;
    applying = true;
    clearTimeout(waitTimer);
    browser.stopGame();
    if (!browser.serviceWorker) return reloadNow();
    browser.activate();
    // A worker that never takes over (it failed, or another page holds it back) must not leave
    // the game stopped: reload anyway, and the next start finds it waiting or active.
    waitTimer = setTimeout(reloadNow, waitMs);
  };
  /** Ask for the new build and give it `waitMs` to arrive; then `timedOut`. */
  const fetchNewBuild = (timedOut: () => void) => {
    notice.value = 'fetching';
    wanted = true;
    if (!browser.serviceWorker || ready.peek()) return apply();
    void browser.check();
    clearTimeout(waitTimer);
    waitTimer = setTimeout(() => {
      if (!applying) timedOut();
    }, waitMs);
  };

  const unlistenResume = browser.onResume(() => {
    if (ready.peek() && browser.playing() && !applying) apply();
    else void browser.check();
  });
  const interval = setInterval(() => {
    if (browser.visible()) void browser.check();
  }, checkMs);

  const updater: Updater = {
    needRefresh() {
      ready.value = true;
      if (wanted && browser.playing()) apply();
    },
    takenOver() {
      if (applying) reloadNow();
    },
    applyNow() {
      if (!ready.peek() || applying) return;
      notice.value = 'fetching';
      apply();
    },
    afterMismatch() {
      if (notice.peek() !== null || applying) return;
      fetchNewBuild(() => (notice.value = 'failed'));
    },
    retry() {
      if (notice.peek() !== 'failed') return;
      fetchNewBuild(() => {
        browser.stopGame();
        reloadNow();
      });
    },
    stop() {
      unlistenResume();
      clearInterval(interval);
      clearTimeout(waitTimer);
      if (active === updater) active = undefined;
    },
  };
  active = updater;
  return updater;
}
