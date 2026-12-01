import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { minePath } from '@dmd/shared';
import { app } from './app.ts';
import { captureLogs } from './captureLogs.ts';
import { clientDistDir, DEFAULT_CLIENT_DIST, withClient } from './withClient.ts';

/** A small stand-in for apps/client/dist, one file per cache class. */
const FILES: Record<string, string> = {
  'index.html': '<!doctype html><title>Data Mining Dwarves</title>',
  'sw.js': 'self.addEventListener("install", () => {});',
  'registerSW.js': 'navigator.serviceWorker.register("/sw.js");',
  'workbox-6829fd8d.js': '/* workbox runtime */',
  'manifest.webmanifest': '{"name":"Data Mining Dwarves"}',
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

const CSP =
  "default-src 'self'; script-src 'self'; worker-src 'self'; manifest-src 'self'; img-src 'self' data:; " +
  "object-src 'none'; base-uri 'self'; frame-ancestors 'none'; upgrade-insecure-requests";

const expectHardened = (res: Response) => {
  expect(res.headers.get('content-security-policy')).toBe(CSP);
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  expect(res.headers.get('strict-transport-security')).toContain('max-age=');
};

describe('withClient', () => {
  it('serves index.html at / with no-cache', async () => {
    const res = await server.request('/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toBe(FILES['index.html']);
    expect(res.headers.get('cache-control')).toBe('no-cache');
  });

  it.each([
    ['/assets/index-BaQ6xA8W.js', 'public, max-age=31536000, immutable'],
    ['/index.html', 'no-cache'],
    ['/sw.js', 'no-cache'],
    ['/registerSW.js', 'no-cache'],
    ['/manifest.webmanifest', 'no-cache'],
    ['/workbox-6829fd8d.js', 'no-cache'],
    ['/fonts/unifont/unifont-0000-024f.woff2', 'public, max-age=86400'],
    ['/icons/icon.svg', 'public, max-age=86400'],
  ])('serves %s with Cache-Control: %s', async (path, cacheControl) => {
    const res = await server.request(path);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(cacheControl);
    expectHardened(res);
  });

  it('still serves the API, its own cache headers intact', async () => {
    const health = await server.request('/api/health');
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true });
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
      await server.request('/sw.js');
      await logs.settled();
      expect(logs.entries.find((e) => e.message === 'request')).toMatchObject({ path: '/sw.js', status: 200 });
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
