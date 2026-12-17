import { describe, expect, it } from 'vitest';
import {
  currentConfig,
  envScript,
  identityHash,
  levelsCacheName,
  overridesHash,
  serviceWorkerFor,
  SW_BUILD_VALUES,
  SW_NAVIGATE_FALLBACK_DENYLIST,
} from './index.ts';

/** The globals a page that ran `script` would find. */
function pageAfterRunning(script: string): { __DMD_ENV__?: unknown; __DMD_DEV__?: unknown; __DMD_CONFIG__?: unknown } {
  const page = {};
  // The script's own `globalThis` is the page here.
  new Function('globalThis', script)(page);
  return page;
}

/** What a page that ran `script` would find in `globalThis.__DMD_ENV__`. */
const envAfterRunning = (script: string): unknown => pageAfterRunning(script).__DMD_ENV__;

describe('envScript', () => {
  it('hands the page the DMD_* overrides, and nothing else from the env', () => {
    const env = { DMD_LOOT__BYTES__BASE: '10', DMD_DIG_CURVE__ROCK_GROWTH: '2.4', HOME: '/home/dwarf', SECRET: 'x' };
    expect(envAfterRunning(envScript(env))).toEqual({ DMD_DIG_CURVE__ROCK_GROWTH: '2.4', DMD_LOOT__BYTES__BASE: '10' });
  });

  it('hands the page an empty set with no overrides', () => {
    expect(envAfterRunning(envScript({ HOME: '/home/dwarf' }))).toEqual({});
  });

  it('keeps a value that looks like code a plain string', () => {
    const env = { DMD_X: '"};alert(1);//</script>' };
    expect(envAfterRunning(envScript(env))).toEqual(env);
  });

  it('tells the page it is Dev mode under NODE_ENV=development, and leaves NODE_ENV out of the overrides', () => {
    const page = pageAfterRunning(envScript({ NODE_ENV: 'development', DMD_LOOT__BYTES__BASE: '10' }));
    expect(page.__DMD_DEV__).toBe(true);
    expect(page.__DMD_ENV__).toEqual({ DMD_LOOT__BYTES__BASE: '10' });
  });

  it('hands the page the config files in use, for currentConfig()', () => {
    expect(pageAfterRunning(envScript({})).__DMD_CONFIG__).toEqual(currentConfig());
  });

  it.each([{ NODE_ENV: 'production' }, { NODE_ENV: 'test' }, { NODE_ENV: 'Development' }, {}])(
    'tells the page it is not Dev mode under %j',
    (env) => {
      expect(pageAfterRunning(envScript(env)).__DMD_DEV__).toBe(false);
    },
  );
});

describe('serviceWorkerFor and Dev mode', () => {
  const built = `precache([{url:"dmd-env.js",revision:${JSON.stringify(SW_BUILD_VALUES.envScriptRevision)}}]);cacheName:${JSON.stringify(SW_BUILD_VALUES.levelsCache)};`;

  it('re-precaches /dmd-env.js in Dev mode, so switching modes is an Update', () => {
    const prod = serviceWorkerFor(built, { NODE_ENV: 'production' });
    const dev = serviceWorkerFor(built, { NODE_ENV: 'development' });
    expect(dev).not.toBe(prod);
  });

  it('leaves the Mines cache name and the overrides hash alone', () => {
    const env = { DMD_LOOT__BYTES__BASE: '10' };
    const dev = { ...env, NODE_ENV: 'development' };
    expect(overridesHash(dev)).toBe(overridesHash(env));
    expect(serviceWorkerFor(built, dev)).toContain(`cacheName:${JSON.stringify(levelsCacheName(identityHash(env)))}`);
  });
});

describe('serviceWorkerFor and the config files', () => {
  const built = `precache([{url:"dmd-env.js",revision:${JSON.stringify(SW_BUILD_VALUES.envScriptRevision)}}]);cacheName:${JSON.stringify(SW_BUILD_VALUES.levelsCache)};`;

  it('makes a new worker, Mines cache name included, when a config file in use changes', () => {
    const stock = currentConfig();
    const other = { ...stock, hash: `${stock.hash}x` };
    const a = serviceWorkerFor(built, {}, stock);
    const b = serviceWorkerFor(built, {}, other);
    expect(b).not.toBe(a);
    expect(b).toContain(`cacheName:${JSON.stringify(levelsCacheName(identityHash({}, other)))}`);
  });
});

describe('SW_NAVIGATE_FALLBACK_DENYLIST', () => {
  const isDenied = (pathAndQuery: string): boolean => {
    const url = new URL(pathAndQuery, 'https://example.test');
    const pathnameAndSearch = url.pathname + url.search;
    return SW_NAVIGATE_FALLBACK_DENYLIST.some((re) => re.test(pathnameAndSearch));
  };

  it.each([
    '/api/levels/1',
    '/api/health',
    '/preview',
    '/preview/',
    '/preview?theme=CGA',
    '/preview?theme=CGA&palette=0',
    '/preview/?theme=CGA',
    '/preview/vars.css?theme=CGA&palette=0',
    '/preview/preview.css',
    '/preview/sub/path',
  ])('excludes %s from the navigation fallback', (pathAndQuery) => {
    expect(isDenied(pathAndQuery)).toBe(true);
  });

  it.each([
    '/',
    '/?speed=10',
    '/index.html',
    '/previewer',
    '/preview-other',
    '/other/preview',
    '/foo/bar?next=/preview',
  ])('keeps %s eligible for the navigation fallback', (pathAndQuery) => {
    expect(isDenied(pathAndQuery)).toBe(false);
  });
});
