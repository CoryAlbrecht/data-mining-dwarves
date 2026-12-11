import { shortHash } from './tunables.ts';

/** Small deterministic PRNG (mulberry32) so a level seed always produces the same mine. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A uniform 0–1 roll fixed by `key`: the same key always gives the same roll, in Node and the
 * browser. For one-off picks that stand apart from a Mine's seeded streams, such as which of
 * several Device models on a tier a Mine gets; build the key from what the pick depends on,
 * e.g. `tier:<depth>:<kind>`.
 */
export function rollFor(key: string): number {
  return parseInt(shortHash(key), 36) / 2 ** 32;
}
