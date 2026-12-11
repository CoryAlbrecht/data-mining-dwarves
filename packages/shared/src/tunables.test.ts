/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import {
  assertKnownOverrides,
  currentEnv,
  DIG_CURVE,
  envKeyPart,
  currentConfig,
  identityHash,
  levelsCache,
  levelsCacheName,
  GENERATOR_VERSION,
  knownOverrideNames,
  mineIdentity,
  mineId,
  minePath,
  overridesHash,
  registeredTunables,
  withOverrides,
  type Env,
} from './index.ts';
import * as shared from './index.ts';

// Load every module of the package, not only those index.ts imports, so a tunable declared in a
// module index.ts forgot is registered too, and the export check below catches it.
import.meta.glob(['./**/*.ts', '!./**/*.test.ts'], { eager: true });

describe('withOverrides', () => {
  const defaults = { rockGrowth: 1.6, bytes: { base: 8 }, columns: [2, 3], label: 'x' } as const;

  it('replaces a key named DMD_<OBJECT>__<KEY>, at any depth', () => {
    const env = { DMD_CURVE__ROCK_GROWTH: '2.4', DMD_CURVE__BYTES__BASE: '10', DMD_CURVE__COLUMNS: '[1, 5]' };
    expect(withOverrides('CURVE', defaults, env)).toEqual({
      rockGrowth: 2.4,
      bytes: { base: 10 },
      columns: [1, 5],
      label: 'x',
    });
  });

  it('keeps the defaults with no overrides, and leaves them untouched', () => {
    expect(withOverrides('CURVE', defaults, {})).toEqual(defaults);
    withOverrides('CURVE', defaults, { DMD_CURVE__ROCK_GROWTH: '9' });
    expect(defaults.rockGrowth).toBe(1.6);
  });

  it('stops on a malformed value, naming the variable', () => {
    expect(() => withOverrides('CURVE', defaults, { DMD_CURVE__ROCK_GROWTH: 'fast' })).toThrow(
      'DMD_CURVE__ROCK_GROWTH',
    );
    expect(() => withOverrides('CURVE', defaults, { DMD_CURVE__ROCK_GROWTH: '' })).toThrow('expected a number');
    expect(() => withOverrides('CURVE', defaults, { DMD_CURVE__COLUMNS: '2,3' })).toThrow('DMD_CURVE__COLUMNS');
  });

  it('stops on an empty array, naming the variable', () => {
    expect(() => withOverrides('CURVE', defaults, { DMD_CURVE__COLUMNS: '[]' })).toThrow(
      'DMD_CURVE__COLUMNS="[]": expected 2 numbers',
    );
  });

  it('stops on an array whose length differs from the default, naming the variable and length', () => {
    expect(() => withOverrides('CURVE', defaults, { DMD_CURVE__COLUMNS: '[1]' })).toThrow(
      'DMD_CURVE__COLUMNS="[1]": expected 2 numbers',
    );
    expect(() => withOverrides('CURVE', defaults, { DMD_CURVE__COLUMNS: '[1,2,3]' })).toThrow('expected 2 numbers');
  });
});

describe('envKeyPart', () => {
  it('turns code keys into SCREAMING_SNAKE_CASE', () => {
    expect(envKeyPart('rockGrowth')).toBe('ROCK_GROWTH');
    expect(envKeyPart('kernel-panic')).toBe('KERNEL_PANIC');
    expect(envKeyPart('maxOfflineSeconds')).toBe('MAX_OFFLINE_SECONDS');
    expect(envKeyPart('base')).toBe('BASE');
  });
});

describe('assertKnownOverrides', () => {
  it('accepts every key of the registered tunables, and env vars without the prefix', () => {
    expect(() =>
      assertKnownOverrides({
        DMD_DIG_CURVE__ROCK_GROWTH: '2.4',
        DMD_ROCK_CURVE__FIRST_MEDIAN: '3.25',
        DMD_BUG_SPAWN__PER_MINE: '8',
        DMD_BUG_SPAWN__CHIPS_PER_LEVEL: '1',
        DMD_PART_PACE__DRAM__PER_LEVEL: '2',
        HOME: '/home/dwarf',
      }),
    ).not.toThrow();
  });

  it('stops on a key that names no tunable, naming it', () => {
    expect(() => assertKnownOverrides({ DMD_DIG_CURVE__ROCK_GROWHT: '2' })).toThrow('DMD_DIG_CURVE__ROCK_GROWHT');
    expect(() => assertKnownOverrides({ DMD_NOPE: '1' })).toThrow('names no tunable');
    // The Bug roster is fixed: neither a Bug's name nor its Level is tunable.
    expect(() => assertKnownOverrides({ DMD_BUGS__TYPO_LOCUST__LEVEL: '2' })).toThrow('DMD_BUGS__TYPO_LOCUST__LEVEL');
    // The Entry's column is not tunable: it is any column fork() leaves free.
    expect(() => assertKnownOverrides({ DMD_LAYOUT__ENTRY_COLUMNS: '[3]' })).toThrow('names no tunable');
  });

  it('accepts the walk time (#79)', () => {
    expect(() => assertKnownOverrides({ DMD_DIG_CURVE__WALK_SECONDS: '0.2' })).not.toThrow();
    // A tap never damages a Bug, so tap damage is no longer a tunable.
    expect(() => assertKnownOverrides({ DMD_TAP__DAMAGE: '2' })).toThrow('names no tunable');
  });

  it('leaves the Device ladders to their files (config/devices/), and fork() footprint fixed', () => {
    expect(() => assertKnownOverrides({ DMD_LADDERS__CPU__RATE: '2' })).toThrow('names no tunable');
    expect(() => assertKnownOverrides({ DMD_ECONOMY__BUFFER_SECONDS: '300' })).toThrow('names no tunable');
    expect(() => assertKnownOverrides({ DMD_COMM_PORT_TECHS__SPEED: '9' })).toThrow('names no tunable');
    expect(() => assertKnownOverrides({ DMD_FORK_FOOTPRINT__W: '3' })).toThrow('names no tunable');
  });

  it('stops on a value that does not parse as its tunable, naming it', () => {
    expect(() => assertKnownOverrides({ DMD_DIG_CURVE__ROCK_GROWTH: 'steep' })).toThrow(
      'DMD_DIG_CURVE__ROCK_GROWTH="steep": expected a number',
    );
  });

  it('only checks: the tunables keep their values', () => {
    const before = DIG_CURVE.rockGrowth;
    assertKnownOverrides({ DMD_DIG_CURVE__ROCK_GROWTH: String(before + 1) });
    expect(DIG_CURVE.rockGrowth).toBe(before);
  });
});

describe('the Mine cache name', () => {
  it('is the generator version alone with no overrides', () => {
    expect(overridesHash({ HOME: '/x' })).toBe('');
    expect(levelsCacheName('')).toBe(`dmd-levels-v${GENERATOR_VERSION}`);
  });

  it('changes when an override does', () => {
    const a = overridesHash({ DMD_ROCK_CURVE__PER_MINE: '0.6' });
    const b = overridesHash({ DMD_ROCK_CURVE__PER_MINE: '0.7' });
    const c = overridesHash({ DMD_ROCK_CURVE__HANDOVER: '0.6' });
    expect(new Set(['', a, b, c]).size).toBe(4);
    expect(levelsCacheName(a)).toBe(`dmd-levels-v${GENERATOR_VERSION}-${a}`);
  });
});

describe('the Mine request URL', () => {
  it('carries the generator version and the identity hash of the overrides and config files', () => {
    expect(minePath(3)).toBe(`/levels/3?g=${GENERATOR_VERSION}-${identityHash()}`);
    expect(minePath(3, mineIdentity())).toBe(minePath(3));
  });

  it('changes when a config file in use changes', () => {
    const config = currentConfig();
    expect(identityHash({}, { ...config, hash: `${config.hash}x` })).not.toBe(identityHash({}, config));
  });

  it('changes when the generator version changes', () => {
    expect(minePath(1, mineId('', GENERATOR_VERSION + 1))).not.toBe(minePath(1, mineId('')));
  });

  it('changes when an override is added, removed or changed', () => {
    const none = minePath(1, mineId(overridesHash({})));
    const one = minePath(1, mineId(overridesHash({ DMD_ROCK_CURVE__PER_MINE: '0.6' })));
    const changed = minePath(1, mineId(overridesHash({ DMD_ROCK_CURVE__PER_MINE: '0.7' })));
    const two = minePath(1, mineId(overridesHash({ DMD_ROCK_CURVE__PER_MINE: '0.6', DMD_LOOT__BYTES__BASE: '100' })));
    expect(new Set([none, one, changed, two]).size).toBe(4);
    // Removing the override takes the URL back to the no-override one.
    expect(minePath(1, mineId(overridesHash({ HOME: '/x' })))).toBe(none);
  });
});

describe('currentEnv', () => {
  it('reads the copy /dmd-env.js leaves in globalThis.__DMD_ENV__ when there is one', () => {
    const g = globalThis as { __DMD_ENV__?: Env };
    g.__DMD_ENV__ = { DMD_DIG_CURVE__ROCK_GROWTH: '3' };
    try {
      expect(currentEnv()).toEqual({ DMD_DIG_CURVE__ROCK_GROWTH: '3' });
    } finally {
      delete g.__DMD_ENV__;
    }
    expect(currentEnv()).not.toHaveProperty('DMD_DIG_CURVE__ROCK_GROWTH');
  });
});

describe('tests run on the code defaults', () => {
  it('whatever the env files hold', () => {
    expect(DIG_CURVE.rockGrowth).toBe(2.4);
    expect(levelsCache()).toBe(`dmd-levels-v${GENERATOR_VERSION}-${identityHash({}, currentConfig())}`);
  });
});

/** The names `withOverrides` reads from the env while applying overrides to `defaults`. */
function namesRead(name: string, defaults: object): string[] {
  const read: string[] = [];
  const env = new Proxy({} as Env, {
    get(_, key) {
      if (typeof key === 'string') read.push(key);
      return undefined;
    },
  });
  withOverrides(name, defaults, env);
  return read;
}

describe('registered tunables', () => {
  it('answer to exactly the env names that applying overrides reads', () => {
    const read = registeredTunables().flatMap(([name, value]) => namesRead(name, value));
    expect(read.sort()).toEqual([...knownOverrideNames()].sort());
  });

  it('are each exported from @dmd/shared under the name they were registered with', () => {
    const exported: Record<string, unknown> = shared;
    const registered = registeredTunables();
    expect(registered.length).toBeGreaterThan(0);
    for (const [name, value] of registered) {
      expect(exported[name], `tunable('${name}', …) is not exported as ${name}`).toBe(value);
    }
  });
});
