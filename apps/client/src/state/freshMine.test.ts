import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeStorage } from './fakeStorage.ts';
import { fixture } from './testMine.ts';

const OVERRIDE = 'DMD_ROCK_CURVE__PER_MINE';

/** Load the client afresh, as a page load does, with `env` as the build's overrides. */
async function pageLoad(env: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const shared = await import('@dmd/shared');
  const actions = await import('./actions.ts');
  const reset = await import('./reset.ts');
  return { shared, actions, reset };
}

/**
 * A browser with an HTTP cache: a URL it has fetched before is answered from the cache, and only
 * the rest reach the server. `network` lists the requests that reached the server.
 */
function browserWithHttpCache() {
  const httpCache = new Map<string, string>();
  const network: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    let body = httpCache.get(url);
    if (body === undefined) {
      network.push(url);
      body = JSON.stringify(fixture(Number(/levels\/(\d+)/.exec(url)?.[1] ?? 1)));
      httpCache.set(url, body);
    }
    return new Response(body);
  });
  return { network, clearHttpCache: async () => httpCache.clear() };
}

/** `?reset` on the page loaded by `page`, in a browser whose HTTP cache it can clear. */
async function reset(page: Awaited<ReturnType<typeof pageLoad>>, clearHttpCache: () => Promise<void>) {
  const done = await page.reset.resetIfAsked('https://host:5173/?reset', true, {
    storage: fakeStorage(new Map()),
    clearHttpCache,
    reload: () => {},
  });
  expect(done).toBe(true);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('a Mine after a reset', () => {
  it('comes from the server, not the HTTP cache, when nothing else changed', async () => {
    const browser = browserWithHttpCache();
    const before = await pageLoad({});
    expect(await before.actions.loadLevel(1)).toBe(true);
    await reset(before, browser.clearHttpCache);

    const after = await pageLoad({});
    expect(await after.actions.loadLevel(1)).toBe(true);

    // Without the reset, the second load would be a cache hit and reach the server only once.
    const url = `/api${before.shared.minePath(1)}`;
    expect(browser.network).toEqual([url, url]);
  });

  it('is fetched from the server under the new identity when the overrides changed', async () => {
    const browser = browserWithHttpCache();
    const before = await pageLoad({});
    expect(await before.actions.loadLevel(1)).toBe(true);
    await reset(before, browser.clearHttpCache);

    const after = await pageLoad({ [OVERRIDE]: '0.7' });
    expect(await after.actions.loadLevel(1)).toBe(true);

    const fresh = `/api${after.shared.minePath(1, after.shared.mineId(after.shared.identityHash({ [OVERRIDE]: '0.7' })))}`;
    expect(browser.network).toEqual([`/api${before.shared.minePath(1)}`, fresh]);
    expect(after.shared.mineIdentity()).not.toBe(before.shared.mineIdentity());
  });
});
