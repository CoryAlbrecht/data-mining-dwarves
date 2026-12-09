import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { minePath } from '@dmd/shared';
import { app, createApp } from './app.ts';
import { captureLogs } from './captureLogs.ts';

// A throwaway route that throws, mounted before this file's first request (Hono builds its router
// then). Each test file gets its own copy of the app, so the production app never carries it.
app.route('/boom', new Hono().get('/', () => {
  throw new Error('cave-in at the bit face');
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

  it('emits upgrade-insecure-requests and HSTS when the server has TLS enabled', async () => {
    const tlsApp = createApp({ tls: true });
    const res = await tlsApp.request('/api/health');
    expect(res.status).toBe(200);
    expectSecureHeaders(res, { https: true });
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
