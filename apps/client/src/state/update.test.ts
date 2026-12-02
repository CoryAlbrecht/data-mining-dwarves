import { signal } from '@preact/signals-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startUpdates, type UpdateBrowser, type Updater, type UpdateNotice } from './update.ts';

const CHECK_MS = 60 * 60 * 1000;
const WAIT_MS = 10_000;

/** One page with the game in it: what the updater did to it, in order. */
function openPage(options: { playing?: boolean; serviceWorker?: boolean } = {}) {
  const log: string[] = [];
  let visible = true;
  let resume: (() => void) | undefined;
  const browser: UpdateBrowser = {
    serviceWorker: options.serviceWorker ?? true,
    check: () => void log.push('check'),
    activate: () => void log.push('take-over'),
    reload: () => void log.push('reload'),
    stopGame: () => void log.push('save'),
    playing: () => options.playing ?? true,
    visible: () => visible,
    onResume: (listener) => {
      resume = listener;
      return () => (resume = undefined);
    },
  };
  const ready = signal(false);
  const notice = signal<UpdateNotice | null>(null);
  const updater = startUpdates(browser, { ready, notice, checkMs: CHECK_MS, waitMs: WAIT_MS });
  opened.push(updater);
  return {
    updater,
    log,
    ready,
    notice,
    hide: () => (visible = false),
    /** The page comes back into view (or back from the back/forward cache). */
    show: () => {
      visible = true;
      resume?.();
    },
  };
}

const opened: Updater[] = [];

afterEach(() => {
  opened.splice(0).forEach((updater) => updater.stop());
  vi.useRealTimers();
});

describe('Updates', () => {
  it('At a resume with an Update waiting, the game saves, the new build takes over, and the page reloads', () => {
    const page = openPage();
    page.updater.needRefresh();
    page.hide();
    page.show();
    expect(page.log).toEqual(['save', 'take-over']);
    page.updater.takenOver();
    expect(page.log).toEqual(['save', 'take-over', 'reload']);
    expect(page.notice.value).toBeNull(); // no pop-up for an ordinary Update
  });

  it('While the page stays visible an Update only shows its notice: nothing reloads', () => {
    vi.useFakeTimers();
    const page = openPage();
    page.updater.needRefresh();
    expect(page.ready.value).toBe(true);
    vi.advanceTimersByTime(3 * CHECK_MS);
    expect(page.log).not.toContain('save');
    expect(page.log).not.toContain('take-over');
    expect(page.log).not.toContain('reload');
  });

  it('Tapping the notice opens the pop-up, saves, lets the new build take over and reloads', () => {
    const page = openPage();
    page.updater.needRefresh();
    page.updater.applyNow();
    expect(page.notice.value).toBe('fetching');
    expect(page.log).toEqual(['save', 'take-over']);
    page.updater.takenOver();
    expect(page.log.at(-1)).toBe('reload');
  });

  it('A remodelled Mine fetches the new build with no tap: pop-up, check, save, take-over, reload', () => {
    vi.useFakeTimers();
    const page = openPage();
    page.updater.afterMismatch();
    expect(page.notice.value).toBe('fetching');
    expect(page.log).toEqual(['check']);
    vi.advanceTimersByTime(WAIT_MS / 2);
    page.updater.needRefresh(); // the new deploy's worker is installed
    expect(page.log).toEqual(['check', 'save', 'take-over']);
    page.updater.takenOver();
    expect(page.log.at(-1)).toBe('reload');
    vi.advanceTimersByTime(WAIT_MS);
    expect(page.notice.value).toBe('fetching'); // no failure line once it arrived
  });

  it('A remodelled Mine with the new build already waiting applies it at once', () => {
    const page = openPage();
    page.updater.needRefresh();
    page.updater.afterMismatch();
    expect(page.notice.value).toBe('fetching');
    expect(page.log).toEqual(['save', 'take-over']);
  });

  it('When no new build arrives in time the pop-up says so, and Reload tries again, then reloads anyway', () => {
    vi.useFakeTimers();
    const page = openPage();
    page.updater.afterMismatch();
    vi.advanceTimersByTime(WAIT_MS);
    expect(page.notice.value).toBe('failed');
    expect(page.log).toEqual(['check']);

    page.updater.retry();
    expect(page.notice.value).toBe('fetching');
    expect(page.log).toEqual(['check', 'check']);
    vi.advanceTimersByTime(WAIT_MS);
    expect(page.log).toEqual(['check', 'check', 'save', 'reload']);
  });

  it('Reload applies the new build when it arrives during the retry', () => {
    vi.useFakeTimers();
    const page = openPage();
    page.updater.afterMismatch();
    vi.advanceTimersByTime(WAIT_MS);
    page.updater.retry();
    page.updater.needRefresh();
    expect(page.log).toEqual(['check', 'check', 'save', 'take-over']);
  });

  it('Checks for a new build when the page comes back into view, and on the interval while visible', () => {
    vi.useFakeTimers();
    const page = openPage();
    page.hide();
    page.show();
    expect(page.log).toEqual(['check']);
    vi.advanceTimersByTime(CHECK_MS);
    expect(page.log).toEqual(['check', 'check']);
    page.hide();
    vi.advanceTimersByTime(CHECK_MS);
    expect(page.log).toEqual(['check', 'check']); // a hidden page doesn't check
  });

  it('A tab that does not run the game neither applies an Update nor reloads when another tab did', () => {
    const page = openPage({ playing: false });
    page.updater.needRefresh();
    page.hide();
    page.show();
    page.updater.takenOver();
    expect(page.log).not.toContain('save');
    expect(page.log).not.toContain('take-over');
    expect(page.log).not.toContain('reload');
  });

  it('If the new build never takes over, the page reloads anyway', () => {
    vi.useFakeTimers();
    const page = openPage();
    page.updater.needRefresh();
    page.updater.applyNow();
    vi.advanceTimersByTime(WAIT_MS);
    expect(page.log).toEqual(['save', 'take-over', 'reload']);
  });

  it('Without service workers a remodelled Mine saves and reloads at once', () => {
    const page = openPage({ serviceWorker: false });
    page.updater.afterMismatch();
    expect(page.notice.value).toBe('fetching');
    expect(page.log).toEqual(['save', 'reload']);
  });
});
