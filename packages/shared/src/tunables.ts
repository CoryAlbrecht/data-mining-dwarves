/**
 * Env overrides for tunables (docs/adr/0002-tunables-from-env-overrides.md). The numbers written
 * in the code are the defaults; a `DMD_<OBJECT>__<KEY>` variable replaces one of them, e.g.
 * `DMD_DIG_CURVE__ROCK_GROWTH=2.4` or, for a nested key, `DMD_LOOT__BYTES__BASE=10`. Keys are the
 * code's keys in SCREAMING_SNAKE_CASE (`rockGrowth` → `ROCK_GROWTH`, `kernel-panic` →
 * `KERNEL_PANIC`). Only numbers and arrays of numbers can be overridden. An array override must be
 * exactly as long as its default.
 *
 * On the server the variables come from `process.env`. In the client they come from
 * `globalThis.__DMD_ENV__`, which `/dmd-env.js` sets before the game's own code runs: the server
 * (and `npm run dev`) generate it from their own overrides with `envScript` (envScript.ts,
 * docs/adr/0006-tunables-served-at-runtime.md).
 */

/** Every variable this module reads starts with this. */
export const OVERRIDE_PREFIX = 'DMD_';

export type Env = Readonly<Record<string, string | undefined>>;

/** The variables in effect: `/dmd-env.js`'s copy in the client, `process.env` elsewhere. */
export function currentEnv(): Env {
  const g = globalThis as { __DMD_ENV__?: Env; process?: { env: Env } };
  return g.__DMD_ENV__ ?? g.process?.env ?? {};
}

/** Only the `DMD_*` entries of `env`, sorted by name. */
export function overridesIn(env: Env): [string, string][] {
  return Object.entries(env)
    .filter((e): e is [string, string] => e[0].startsWith(OVERRIDE_PREFIX) && e[1] !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** A tunable's type once overrides may have replaced its numbers: literal types widen. */
export type Tuned<T> = T extends number
  ? number
  : T extends readonly (infer U)[]
    ? readonly Tuned<U>[]
    : T extends object
      ? { readonly [K in keyof T]: Tuned<T[K]> }
      : T;

/** `rockGrowth` → `ROCK_GROWTH`, `kernel-panic` → `KERNEL_PANIC`. */
export function envKeyPart(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .toUpperCase();
}

/** Every variable name the registered tunables answer to, with the default it overrides. */
const registeredOverrideNames = new Map<string, number | readonly number[]>();

/**
 * One entry per `tunable` call: the name it was given, with the object it returned. A list, not a
 * map, so that two calls given the same name both stay in it.
 */
const registeredTunableEntries: (readonly [string, object])[] = [];

function parse(name: string, raw: string, fallback: number | readonly number[]): number | number[] {
  if (typeof fallback === 'number') {
    const n = raw.trim() === '' ? NaN : Number(raw);
    if (!Number.isFinite(n)) throw new Error(`${name}=${JSON.stringify(raw)}: expected a number`);
    return n;
  }
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    list = undefined;
  }
  if (!Array.isArray(list) || !list.every((x) => typeof x === 'number' && Number.isFinite(x))) {
    throw new Error(`${name}=${JSON.stringify(raw)}: expected a JSON array of numbers, e.g. [2,3,4]`);
  }
  // An empty or reshaped array would only fail later, deep in Mine generation: stop here instead.
  if (list.length !== fallback.length) {
    throw new Error(`${name}=${JSON.stringify(raw)}: expected ${fallback.length} numbers, as many as the default`);
  }
  return list as number[];
}

function overridable(v: unknown): v is number | readonly number[] {
  return typeof v === 'number' || (Array.isArray(v) && v.every((x) => typeof x === 'number'));
}

function apply(path: string, value: unknown, env: Env): unknown {
  if (overridable(value)) {
    const raw = env[path];
    return raw === undefined ? value : parse(path, raw, value);
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, apply(`${path}__${envKeyPart(k)}`, v, env)]));
  }
  return value;
}

/** Every variable name under `path` that `apply` would read, with the default it overrides. */
function* overrideNames(path: string, value: unknown): Generator<[string, number | readonly number[]]> {
  if (overridable(value)) {
    yield [path, value];
  } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value)) yield* overrideNames(`${path}__${envKeyPart(k)}`, v);
  }
}

/**
 * `defaults` with every `DMD_<name>__<KEY>` override in `env` applied, as a new object. It never
 * registers the keys, so tests can call it freely; a malformed value throws, naming the variable.
 */
export function withOverrides<T extends object>(name: string, defaults: T, env: Env): Tuned<T> {
  return apply(`${OVERRIDE_PREFIX}${name}`, defaults, env) as Tuned<T>;
}

/**
 * Declare a tunable object: `name` is its exported constant's name. Returns `defaults` with the
 * current env's overrides applied, and records its keys for `assertKnownOverrides`.
 */
export function tunable<T extends object>(name: string, defaults: T): Tuned<T> {
  const path = `${OVERRIDE_PREFIX}${name}`;
  for (const [k, v] of overrideNames(path, defaults)) registeredOverrideNames.set(k, v);
  const tuned = apply(path, defaults, currentEnv()) as Tuned<T>;
  registeredTunableEntries.push([name, tuned]);
  return tuned;
}

/**
 * Every `tunable` call so far, in call order: the name passed to it, with the object it returned.
 * A test checks each name against the constant it is exported as.
 */
export function registeredTunables(): readonly (readonly [string, object])[] {
  return [...registeredTunableEntries];
}

/**
 * Every variable name the registered tunables answer to, as `tunable` recorded them: the names
 * `assertKnownOverrides` accepts.
 */
export function knownOverrideNames(): readonly string[] {
  return [...registeredOverrideNames.keys()];
}

/**
 * Every variable name the registered tunables answer to, with the code default it overrides (never
 * an overridden value): the list `npm run tunables:env` writes into config/.env.
 */
export function knownOverrideDefaults(): readonly (readonly [string, number | readonly number[]])[] {
  return [...registeredOverrideNames.entries()];
}

/**
 * Throw if `env` holds a `DMD_*` variable that names no tunable, or one whose value does not parse
 * as its tunable's type. Call it at startup, after the shared package has loaded (so every tunable
 * is registered). It only checks: the tunables keep the values they loaded with.
 */
export function assertKnownOverrides(env: Env = currentEnv()): void {
  const entries = overridesIn(env);
  const unknown = entries.map(([k]) => k).filter((k) => !registeredOverrideNames.has(k));
  if (unknown.length) {
    throw new Error(`${unknown.join(', ')}: names no tunable (see "Overriding a tunable" in docs/FORMULAS.md)`);
  }
  for (const [k, raw] of entries) parse(k, raw, registeredOverrideNames.get(k)!);
}

/**
 * A short hash of the overrides in `env`, or '' when there are none. Changes whenever any
 * override's name or value does.
 */
export function overridesHash(env: Env = currentEnv()): string {
  const entries = overridesIn(env);
  if (!entries.length) return '';
  return shortHash(entries.map(([k, v]) => `${k}=${v}\n`).join(''));
}

/** FNV-1a, 32-bit, in base 36: short, stable, and the same in Node and the browser. */
export function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (const ch of text) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}
