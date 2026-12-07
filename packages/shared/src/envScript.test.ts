import { describe, expect, it } from 'vitest';
import { envScript } from './index.ts';

/** What a page that ran `script` would find in `globalThis.__DMD_ENV__`. */
function envAfterRunning(script: string): unknown {
  const page: { __DMD_ENV__?: unknown } = {};
  // The script's own `globalThis` is the page here.
  new Function('globalThis', script)(page);
  return page.__DMD_ENV__;
}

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
});
