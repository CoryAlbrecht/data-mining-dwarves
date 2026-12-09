import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { minePath } from '@dmd/shared';
import { addVary, app, createApp } from './app.ts';
import { captureLogs } from './captureLogs.ts';

// A throwaway route that throws, mounted before this file's first request (Hono builds its router
// then). Each test file gets its own copy of the app, so the production app never carries it.
app.route('/boom', new Hono().get('/', () => {
  throw new Error('cave-in at the bit face');
}));
// A throwaway route that already varies its response, to show the server merges into Vary.
app.route('/varied', new Hono().get('/', (c) => {
  c.header('Vary', 'Accept-Encoding');
  return c.text('compressed, maybe');
}));

let logs: ReturnType<typeof captureLogs>;
beforeEach(() => {
  logs = captureLogs();
});
afterEach(() => {
  logs.stop();
});

const expectSecureHeaders = (res: Response, { https = false }: { https?: boolean } = {}) => {
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  // These headers hang on X-Forwarded-Proto, so a shared cache must key on it (#202).
  expect(res.headers.get('vary')).toBe('X-Forwarded-Proto');
  const csp = res.headers.get('content-security-policy');
  if (https) {
    expect(csp).toContain('upgrade-insecure-requests');
    expect(res.headers.get('strict-transport-security')).toContain('max-age=');
  } else {
    expect(csp).not.toContain('upgrade-insecure-requests');
    expect(res.headers.get('strict-transport-security')).toBeNull();
  }
};

describe('security headers', () => {
  it('ride on a success', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expectSecureHeaders(res);
  });

  it('ride on a 4xx, a 404 and a 500', async () => {
    const bad = await app.request(`/api${minePath(0)}`);
    expect(bad.status).toBe(400);
    expectSecureHeaders(bad);
    const missing = await app.request('/api/no-such-tunnel');
    expect(missing.status).toBe(404);
    expectSecureHeaders(missing);
    const broken = await app.request('/api/boom');
    expect(broken.status).toBe(500);
    expectSecureHeaders(broken);
  });

  it('emits upgrade-insecure-requests and HSTS when X-Forwarded-Proto is https', async () => {
    for (const proto of ['https', 'HTTPS', 'https, http']) {
      const res = await app.request('/api/health', { headers: { 'x-forwarded-proto': proto } });
      expect(res.status).toBe(200);
      expectSecureHeaders(res, { https: true });
    }
  });

  it('omits upgrade-insecure-requests and HSTS when X-Forwarded-Proto is http', async () => {
    const res = await app.request('/api/health', { headers: { 'x-forwarded-proto': 'http' } });
    expect(res.status).toBe(200);
    expectSecureHeaders(res, { https: false });
  });

  it('emits upgrade-insecure-requests and HSTS when the server has TLS enabled, with no Vary', async () => {
    const tlsApp = createApp({ tls: true });
    for (const proto of [undefined, 'http']) {
      const headers: Record<string, string> = proto ? { 'x-forwarded-proto': proto } : {};
      const res = await tlsApp.request('/api/health', { headers });
      expect(res.status).toBe(200);
      expect(res.headers.get('strict-transport-security')).toContain('max-age=');
      expect(res.headers.get('content-security-policy')).toContain('upgrade-insecure-requests');
      // With its own TLS the server ignores X-Forwarded-Proto, so nothing varies on it.
      expect(res.headers.get('vary')).toBeNull();
    }
  });

  it('honour a client-sent X-Forwarded-Proto: https, varying on it so a shared cache keys it apart', async () => {
    const spoofed = await app.request('/api/health', { headers: { 'x-forwarded-proto': 'https' } });
    expectSecureHeaders(spoofed, { https: true });
    const plain = await app.request('/api/health');
    expectSecureHeaders(plain);
  });

  it('merge X-Forwarded-Proto into a Vary the response already has', async () => {
    const res = await app.request('/api/varied');
    expect(res.status).toBe(200);
    expect(res.headers.get('vary')).toBe('Accept-Encoding, X-Forwarded-Proto');
  });

  it('leave CORS off: no Access-Control-* headers, even for a cross-origin preflight', async () => {
    const res = await app.request('/api/leaderboard', {
      method: 'OPTIONS',
      headers: { origin: 'https://elsewhere.example', 'access-control-request-method': 'POST' },
    });
    expect([...res.headers.keys()].filter((k) => k.startsWith('access-control-'))).toEqual([]);
  });

  it('keep Mine responses cacheable for the service worker', async () => {
    const res = await app.request(`/api${minePath(1)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('immutable');
    expectSecureHeaders(res);
  });
});

describe('addVary', () => {
  it.each([
    [null, 'X-Forwarded-Proto'],
    ['', 'X-Forwarded-Proto'],
    ['Accept-Encoding', 'Accept-Encoding, X-Forwarded-Proto'],
    ['Accept-Encoding, Origin', 'Accept-Encoding, Origin, X-Forwarded-Proto'],
    ['x-forwarded-proto', 'x-forwarded-proto'],
    ['Origin, X-Forwarded-Proto', 'Origin, X-Forwarded-Proto'],
    ['*', '*'],
  ])('turns Vary %j into %j', (before, after) => {
    const headers = new Headers(before === null ? {} : { Vary: before });
    addVary(headers, 'X-Forwarded-Proto');
    expect(headers.get('vary')).toBe(after);
  });
});

describe('request log', () => {
  it('writes one info entry per request with method, path, status and duration', async () => {
    await app.request('/api/health');
    await app.request(`/api${minePath(0)}`);
    await logs.settled();
    const requests = logs.entries.filter((e) => e.message === 'request');
    expect(requests).toHaveLength(2);
    expect(requests[0]).toMatchObject({ level: 'info', method: 'GET', path: '/api/health', status: 200 });
    expect(requests[1]).toMatchObject({ level: 'info', method: 'GET', path: '/api/levels/0', status: 400 });
    for (const entry of requests) expect(entry.durationMs).toEqual(expect.any(Number));
  });
});

describe('unhandled errors', () => {
  it('come back as a plain JSON 500 with no stack', async () => {
    const res = await app.request('/api/boom');
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({ error: 'internal error' });
    expect(body).not.toContain('cave-in');
  });

  it('are logged at error with the stack, method and path', async () => {
    await app.request('/api/boom', { method: 'GET' });
    await logs.settled();
    const errors = logs.entries.filter((e) => e.level === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ message: 'cave-in at the bit face', method: 'GET', path: '/api/boom' });
    expect(errors[0]?.stack).toContain('cave-in at the bit face');
    expect(errors[0]?.stack).toContain('app.hardening.test.ts');
    const request = logs.entries.find((e) => e.message === 'request');
    expect(request).toMatchObject({ path: '/api/boom', status: 500 });
  });
});
