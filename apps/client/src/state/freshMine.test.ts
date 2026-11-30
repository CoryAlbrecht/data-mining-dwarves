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

/** Every URL the page fetches; each answers with a Mine. */
function recordFetches() {
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify(fixture(Number(/levels\/(\d+)/.exec(url)?.[1] ?? 1))));
  });
  return urls;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('a Mine after a reset', () => {
  it('is fetched under the new identity when the overrides changed', async () => {
    const urls = recordFetches();
    const before = await pageLoad({});
    expect(await before.actions.loadLevel(1)).toBe(true);
    await before.reset.resetIfAsked('http://host:5173/?reset', true, {
      storage: fakeStorage(new Map()),
      reload: () => {},
    });

    const after = await pageLoad({ [OVERRIDE]: '0.7' });
    expect(await after.actions.loadLevel(1)).toBe(true);

    const fresh = `/api${after.shared.minePath(1, after.shared.mineId(after.shared.overridesHash({ [OVERRIDE]: '0.7' })))}`;
    expect(urls).toEqual([`/api${before.shared.minePath(1)}`, fresh]);
    expect(after.shared.MINE_ID).not.toBe(before.shared.MINE_ID);
  });
});
