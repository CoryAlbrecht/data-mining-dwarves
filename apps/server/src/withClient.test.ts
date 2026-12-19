import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { dirname, join, resolve } from 'node:path';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLEAR_SITE_DATA_PATH, currentConfig, GENERATOR_VERSION, identityHash, installConfig, mineIdentity, minePath } from '@dmd/shared';
import { app } from './app.ts';
import { captureLogs } from './captureLogs.ts';
import { clientDistDir, DEFAULT_CLIENT_DIST, servesClient, withClient } from './withClient.ts';

/** A small stand-in for apps/client/dist, one file per cache class. */
const FILES: Record<string, string> = {
  'index.html': '<!doctype html><title>Data Mining Dwarves</title>',
  'game/index.html': '<!doctype html><title>Game — Data Mining Dwarves</title>',
  'instructions.html': '<!doctype html><title>Instructions — Data Mining Dwarves</title>',
  'about.html': '<!doctype html><title>About — Data Mining Dwarves</title>',
  // The two strings the server patches, as the build writes them with no overrides.
  'game/sw.js': `precacheAndRoute([{url:"/dmd-env.js",revision:"dmd-env-default"}]);cacheName:"dmd-levels-v${GENERATOR_VERSION}";`,
  'game/workbox-6829fd8d.js': '/* workbox runtime */',
  'game/manifest.webmanifest': '{"name":"Data Mining Dwarves"}',
  'assets/index-BaQ6xA8W.js': 'console.log("dig");',
  'fonts/unifont/unifont-0000-024f.woff2': 'woff2',
  'icons/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
};

let dist: string;
let server: Hono;
beforeAll(() => {
  dist = mkdtempSync(join(tmpdir(), 'dmd-dist-'));
  for (const [file, body] of Object.entries(FILES)) {
    mkdirSync(dirname(join(dist, file)), { recursive: true });
    writeFileSync(join(dist, file), body);
  }
  server = withClient(app, dist);
});
afterAll(() => {
  rmSync(dist, { recursive: true, force: true });
});

const BASE_CSP =
  "default-src 'self'; script-src 'self'; worker-src 'self'; manifest-src 'self'; img-src 'self' data:; " +
  "object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

const expectHardened = (res: Response, { https = false }: { https?: boolean } = {}) => {
  const expectedCsp = https ? `${BASE_CSP}; upgrade-insecure-requests` : BASE_CSP;
  expect(res.headers.get('content-security-policy')).toBe(expectedCsp);
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  expect(res.headers.get('vary')).toBe('X-Forwarded-Proto');
  if (https) {
    expect(res.headers.get('strict-transport-security')).toContain('max-age=');
  } else {
    expect(res.headers.get('strict-transport-security')).toBeNull();
  }
};

/** The globals a page that ran `script` would find. */
function pageAfterRunning(script: string): { __DMD_ENV__?: unknown; __DMD_DEV__?: unknown } {
  const page = {};
  runInNewContext(script, page);
  return page;
}

/** What a page that ran `script` would find in `globalThis.__DMD_ENV__`. */
const envAfterRunning = (script: string): unknown => pageAfterRunning(script).__DMD_ENV__;

describe('withClient', () => {
  it('serves index.html at / with no-cache', async () => {
    const res = await server.request('/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toBe(FILES['index.html']);
    expect(res.headers.get('cache-control')).toBe('no-cache');
  });

  it('serves game/index.html at /game/ with no-cache', async () => {
    const res = await server.request('/game/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toBe(FILES['game/index.html']);
    expect(res.headers.get('cache-control')).toBe('no-cache');
  });

  it('redirects /game to /game/ preserving query strings', async () => {
    const res = await server.request('/game?speed=10&reset');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/game/?speed=10&reset');
  });

  it.each([
    ['/instructions', 'instructions.html'],
    ['/about', 'about.html'],
  ])('serves %s from %s with no-cache', async (path, file) => {
    const res = await server.request(path);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toBe(FILES[file]);
    expect(res.headers.get('cache-control')).toBe('no-cache');
  });

  it.each(['/instructions/', '/about/'])('redirects %s to slashless path', async (path) => {
    const res = await server.request(path);
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(path.slice(0, -1));
  });

  it.each(['/', '/game/', '/assets/index-BaQ6xA8W.js'])(
    'emits upgrade-insecure-requests, HSTS and Vary on %s when X-Forwarded-Proto is https',
    async (path) => {
      const res = await server.request(path, { headers: { 'x-forwarded-proto': 'https' } });
      expect(res.status).toBe(200);
      expectHardened(res, { https: true });
    },
  );

  it.each([
    ['/assets/index-BaQ6xA8W.js', 'public, max-age=31536000, immutable'],
    ['/index.html', 'no-cache'],
    ['/game/index.html', 'no-cache'],
    ['/game/sw.js', 'no-cache'],
    ['/game/manifest.webmanifest', 'no-cache'],
    ['/game/workbox-6829fd8d.js', 'no-cache'],
    ['/fonts/unifont/unifont-0000-024f.woff2', 'public, max-age=86400'],
    ['/icons/icon.svg', 'public, max-age=86400'],
  ])('serves %s with Cache-Control: %s', async (path, cacheControl) => {
    const res = await server.request(path);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(cacheControl);
    expectHardened(res);
  });

  it('serves /dmd-env.js as a no-cache script holding the env it was started with', async () => {
    const tuned = withClient(app, dist, { DMD_LOOT__BYTES__BASE: '10', HOME: '/home/dwarf' });
    const res = await tuned.request('/dmd-env.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/javascript');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expectHardened(res);
    expect(envAfterRunning(await res.text())).toEqual({ DMD_LOOT__BYTES__BASE: '10' });
  });

  it("serves the Themes' CSS uncached, and their fonts for a day", async () => {
    const css = await server.request('/themes/all.css');
    expect(css.status).toBe(200);
    expect(css.headers.get('content-type')).toContain('text/css');
    expect(css.headers.get('cache-control')).toBe('no-cache');
    expectHardened(css);
    const text = await css.text();
    expect(text).toContain('.theme-VT-100');
    expect(text).toContain('.theme-EGA');
    expect(text).toContain('Web437_IBM_EGA_8x14.woff');
    expect(text).toContain('.theme-VGA');
    expect(text).toContain('Web437_IBM_VGA_9x16.woff');
    expect(text).toContain('url(fonts/vt323-latin-400-normal.woff2)');
    const font = await server.request('/themes/fonts/vt323-latin-400-normal.woff2');
    expect(font.status).toBe(200);
    expect(font.headers.get('content-type')).toBe('font/woff2');
    expect(font.headers.get('cache-control')).toBe('public, max-age=86400');
    expect((await font.arrayBuffer()).byteLength).toBeGreaterThan(1000);
  });

  it.each(['/themes/fonts/VT323-OFL.txt', '/themes/fonts/nope.woff2', '/themes/fonts/../VT-100.yaml', '/themes/VT-100.css'])(
    'answers %s, which no Theme in use ships, with a 404',
    async (path) => {
      expect((await server.request(path)).status).toBe(404);
    },
  );

  describe('Dev mode (NODE_ENV=development)', () => {
    const devServer = () => withClient(app, dist, { NODE_ENV: 'development' });

    it('tells the client through /dmd-env.js, so it offers ?reset and ?speed', async () => {
      const dev = await (await devServer().request('/dmd-env.js')).text();
      expect(pageAfterRunning(dev).__DMD_DEV__).toBe(true);
      const prod = await (await withClient(app, dist, { NODE_ENV: 'production' }).request('/dmd-env.js')).text();
      expect(pageAfterRunning(prod).__DMD_DEV__).toBe(false);
    });

    it(`answers ${CLEAR_SITE_DATA_PATH} with Clear-Site-Data, uncached`, async () => {
      const res = await devServer().request(CLEAR_SITE_DATA_PATH);
      expect(res.status).toBe(204);
      expect(res.headers.get('clear-site-data')).toBe('"cache", "storage"');
      expect(res.headers.get('cache-control')).toBe('no-store');
      expectHardened(res);
    });

    it.each([{ NODE_ENV: 'production' }, {}])(`answers ${CLEAR_SITE_DATA_PATH} with a 404 under %j`, async (env) => {
      const res = await withClient(app, dist, env).request(CLEAR_SITE_DATA_PATH);
      expect(res.status).toBe(404);
      expect(res.headers.get('clear-site-data')).toBeNull();
    });
  });

  describe('sw.js', () => {
    const swFor = async (env: Record<string, string>) => (await withClient(app, dist, env).request('/game/sw.js')).text();

    it('with no overrides, names the Mines cache after the config files alone', async () => {
      const sw = await swFor({ HOME: '/home/dwarf' });
      expect(sw).toContain(`cacheName:"dmd-levels-v${GENERATOR_VERSION}-${identityHash({})}"`);
      expect(sw).toContain(`revision:"dmd-env-${identityHash({})}"`);
    });

    it('changes when a config file in use does, so a restart with new ladders is an Update', async () => {
      const stock = currentConfig();
      try {
        const before = await swFor({});
        installConfig({ ...stock, hash: `${stock.hash}x` });
        const after = await swFor({});
        expect(after).not.toBe(before);
        expect(await (await withClient(app, dist, {}).request('/dmd-env.js')).text()).toContain(`"hash":"${stock.hash}x"`);
      } finally {
        installConfig(stock);
      }
    });

    it('names the Mines cache after the overrides, as the client does, and re-precaches /dmd-env.js', async () => {
      const env = { DMD_LOOT__BYTES__BASE: '10' };
      const sw = await swFor(env);
      expect(sw).toContain(`cacheName:"dmd-levels-v${GENERATOR_VERSION}-${identityHash(env)}"`);
      expect(sw).not.toContain(`cacheName:"dmd-levels-v${GENERATOR_VERSION}"`);
      expect(sw).toContain('url:"/dmd-env.js"');
      expect(sw).not.toContain('revision:"dmd-env-default"');
    });

    it('changes whenever the overrides do, so a restart with new ones is an Update', async () => {
      const a = await swFor({ DMD_LOOT__BYTES__BASE: '10' });
      const b = await swFor({ DMD_LOOT__BYTES__BASE: '11' });
      expect(a).not.toBe(b);
      expect(a).not.toBe(FILES['game/sw.js']);
    });

    it('is served as a no-cache script', async () => {
      const res = await withClient(app, dist, { DMD_LOOT__BYTES__BASE: '10' }).request('/game/sw.js');
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/javascript');
      expect(res.headers.get('cache-control')).toBe('no-cache');
      expectHardened(res);
    });

    it('stops startup when the built worker lacks what the server patches, naming the file', () => {
      const old = mkdtempSync(join(tmpdir(), 'dmd-old-dist-'));
      try {
        mkdirSync(join(old, 'game'), { recursive: true });
        writeFileSync(join(old, 'index.html'), FILES['index.html']!);
        writeFileSync(join(old, 'game', 'sw.js'), 'self.addEventListener("install", () => {});');
        expect(() => withClient(app, old, {})).toThrow(join(old, 'game', 'sw.js'));
      } finally {
        rmSync(old, { recursive: true, force: true });
      }
    });
  });

  it('still serves the API, its own cache headers intact', async () => {
    const health = await server.request('/api/health');
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true, mineId: mineIdentity() });
    expectHardened(health);
    expect(health.headers.get('cache-control')).toBeNull();
    const mine = await server.request(`/api${minePath(1)}`);
    expect(mine.status).toBe(200);
    expect(mine.headers.get('cache-control')).toContain('immutable');
  });

  it('answers a missing non-API path with a plain-text 404, not the page', async () => {
    const res = await server.request('/no/such/shaft');
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('text/plain');
    expect(res.headers.get('cache-control')).toBeNull();
    expectHardened(res);
  });

  it('answers a missing /api path with a JSON 404, even where a client file of that name exists', async () => {
    mkdirSync(join(dist, 'api'), { recursive: true });
    writeFileSync(join(dist, 'api', 'secret.txt'), 'not for the API to serve');
    for (const path of ['/api/no-such-tunnel', '/api/secret.txt', '/api']) {
      const res = await server.request(path);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'not found' });
      expectHardened(res);
    }
  });

  it('logs client requests like API ones', async () => {
    const logs = captureLogs();
    try {
      await server.request('/game/sw.js');
      await logs.settled();
      expect(logs.entries.find((e) => e.message === 'request')).toMatchObject({ path: '/game/sw.js', status: 200 });
    } finally {
      logs.stop();
    }
  });

  it('refuses to start with no index.html in the dist directory, naming the path', () => {
    const empty = mkdtempSync(join(tmpdir(), 'dmd-empty-dist-'));
    try {
      expect(() => withClient(app, empty)).toThrow(join(empty, 'index.html'));
      expect(() => withClient(app, empty)).toThrow('npm run build');
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe('the API alone', () => {
  it('answers a missing /api path with a JSON 404 and the CSP', async () => {
    const res = await app.request('/api/no-such-tunnel');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not found' });
    expectHardened(res);
  });
});

describe('servesClient', () => {
  it('serves the built client in production and in Dev mode', () => {
    expect(servesClient({ NODE_ENV: 'production' })).toBe(true);
    expect(servesClient({ NODE_ENV: 'development' })).toBe(true);
  });

  it('leaves the client to Vite otherwise, as under npm run dev', () => {
    expect(servesClient({})).toBe(false);
    expect(servesClient({ NODE_ENV: 'test' })).toBe(false);
  });
});

describe('clientDistDir', () => {
  it('defaults to the client workspace build, found from the server source', () => {
    expect(clientDistDir({})).toBe(DEFAULT_CLIENT_DIST);
    expect(DEFAULT_CLIENT_DIST).toBe(resolve(import.meta.dirname, '../../client/dist'));
    expect(clientDistDir({ CLIENT_DIST: '' })).toBe(DEFAULT_CLIENT_DIST);
  });

  it('takes CLIENT_DIST when set', () => {
    expect(clientDistDir({ CLIENT_DIST: '/srv/dmd/dist' })).toBe('/srv/dmd/dist');
  });
});
