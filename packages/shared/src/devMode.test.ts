import { afterEach, describe, expect, it } from 'vitest';
import { devMode, servedInDevMode } from './index.ts';

describe('devMode', () => {
  it('is NODE_ENV=development and nothing else', () => {
    expect(devMode({ NODE_ENV: 'development' })).toBe(true);
    expect(devMode({ NODE_ENV: 'production' })).toBe(false);
    expect(devMode({ NODE_ENV: 'dev' })).toBe(false);
    expect(devMode({})).toBe(false);
  });
});

describe('servedInDevMode', () => {
  const g = globalThis as { __DMD_DEV__?: unknown };
  afterEach(() => {
    delete g.__DMD_DEV__;
  });

  it('reads what /dmd-env.js left in globalThis.__DMD_DEV__', () => {
    expect(servedInDevMode()).toBe(false);
    g.__DMD_DEV__ = true;
    expect(servedInDevMode()).toBe(true);
    g.__DMD_DEV__ = false;
    expect(servedInDevMode()).toBe(false);
  });

  it('takes only a real true, not a truthy stand-in', () => {
    g.__DMD_DEV__ = 'true';
    expect(servedInDevMode()).toBe(false);
  });
});
