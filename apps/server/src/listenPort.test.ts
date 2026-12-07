import { describe, expect, it } from 'vitest';
import { listenPort } from './listenPort.ts';

describe('listenPort', () => {
  it('listens on 8787 with nothing set', () => {
    expect(listenPort({})).toBe(8787);
  });

  it('listens on PORT', () => {
    expect(listenPort({ PORT: '9123' })).toBe(9123);
  });

  it('lets the dev-only API_PORT win over PORT', () => {
    expect(listenPort({ API_PORT: '8899', PORT: '9123' })).toBe(8899);
  });

  it('treats a set but empty value (`PORT=` in an env file) as unset', () => {
    expect(listenPort({ API_PORT: '', PORT: '' })).toBe(8787);
    expect(listenPort({ API_PORT: '', PORT: '9123' })).toBe(9123);
  });

  it.each(['http', '80.5', '-1', '65536'])('refuses PORT=%s', (port) => {
    expect(() => listenPort({ PORT: port })).toThrow(`PORT is "${port}"`);
  });
});
