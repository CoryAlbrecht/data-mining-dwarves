import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BUG_SPAWN, bugChipCount, FORGE_ID, GENERATOR_VERSION, getBug, LOOT, MAX_BUG_LEVEL, mineChipPool, type LevelDef } from '@dmd/shared';
import { generateLevel } from './levels.ts';

/**
 * Players cache Mines forever under a name that includes GENERATOR_VERSION. This fingerprint of
 * depths 1–200 catches any change to what a depth generates. If it fails on purpose: bump
 * GENERATOR_VERSION in packages/shared/src/layout.ts and record the new hash for the new version.
 */
const FINGERPRINTS: Record<number, string> = {
  4: '9fb6852c371acb59bb4aacd57b845d78444c8c84d4ddacfb66037239e0441c04',
  5: 'fa3209a10a0ec30a2df2a5b543e066575d1a6b05e8728d3238bac88e44e4f154',
  6: 'b52f3005970cf7d3604631338310369bcdeb4b260273482a7cd09591a829e0e1',
  7: '392b868bf3a54ef80ebb6625d73b1569be06111a306461e9396c22262537b45b',
  8: 'a4981fa9cd5e0e18c0327773550f19d91a1ba8730f3cfa214b4605444c3938dc',
  9: 'da221104ce58f5b94e7c17cb04237e90dd0f417b11339b7d9651bc4b92e18bb2',
  10: '9d6ab6b4ce28ff65ce81ed5ecd7be37dd1c3725afb60d714e914350571663921',
};

/** fork() chips in a Mine: in ordinary bit-rocks only, and from every source (Bugs hide in rocks). */
function forkChips(mine: LevelDef): { ordinary: number; all: number } {
  let ordinary = 0, all = 0;
  for (const b of mine.blocks) {
    if (b.kind !== 'rock') continue;
    if (b.bug?.chip === FORGE_ID) all += bugChipCount(b.bug.level);
    if (b.loot.kind !== 'chip' || b.loot.chip !== FORGE_ID) continue;
    all += b.loot.count;
    if (!b.encrypted) ordinary += b.loot.count;
  }
  return { ordinary, all };
}

describe('generateLevel', () => {
  it('is deterministic per depth', () => {
    expect(JSON.stringify(generateLevel(7))).toBe(JSON.stringify(generateLevel(7)));
  });

  it('spreads depth 1 over rock Levels 1–6, with the port and buried Devices at the top', () => {
    const mine = generateLevel(1);
    const counts = new Map<number, number>();
    for (const b of mine.blocks) if (b.kind === 'rock' && !b.encrypted) counts.set(b.level, (counts.get(b.level) ?? 0) + 1);
    // The Rock curve over 49 rocks, less the 6 the encrypted bit-rocks took from the upper half.
    expect(Object.fromEntries([...counts].sort(([a], [b]) => a - b))).toEqual({ 1: 5, 2: 12, 3: 15, 4: 7, 5: 3, 6: 1 });
    expect(mine.exit.level).toBe(6);
    const buried = mine.devices.filter((d) => d.buried);
    expect(buried.length).toBeGreaterThan(0);
    for (const d of buried) expect(d.level).toBe(5);
  });

  it('puts the Entry in any column fork() leaves free, never under fork()', () => {
    const seen = { left: new Set<number>(), right: new Set<number>() };
    for (let depth = 1; depth <= 200; depth++) {
      const mine = generateLevel(depth);
      const fork = mine.devices.find((d) => d.model === 'fork')!;
      expect(mine.entry < fork.x || mine.entry >= fork.x + fork.w).toBe(true);
      seen[fork.x === 0 ? 'left' : 'right'].add(mine.entry);
    }
    expect([...seen.left].sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7]);
    expect([...seen.right].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('fork() chips: every Mine hides 2 to 4 of them in ordinary bit-rocks', () => {
    for (let depth = 1; depth <= 200; depth++) {
      const { ordinary } = forkChips(generateLevel(depth));
      expect(ordinary).toBeGreaterThanOrEqual(LOOT.forkChips.min);
      expect(ordinary).toBeLessThanOrEqual(LOOT.forkChips.max);
    }
  });

  it('fork() chips: a Mine holds about 8 of them on average', () => {
    let total = 0;
    for (let depth = 1; depth <= 200; depth++) total += forkChips(generateLevel(depth)).all;
    // Measured 8.3 over depths 1–200, counting ordinary and encrypted bit-rocks and Bugs.
    expect(total / 200).toBeGreaterThan(5);
    expect(total / 200).toBeLessThan(9);
  });

  it('Bugs: every Mine hides 6 in ordinary bit-rocks above the bottom 2 rows, at the rock\'s Level capped at 9', () => {
    for (let depth = 1; depth <= 200; depth++) {
      const mine = generateLevel(depth);
      expect(mine.blocks.some((b) => b.kind === 'bug')).toBe(false);
      const hidden = mine.blocks.flatMap((b, cell) => (b.kind === 'rock' && b.bug ? [{ rock: b, bug: b.bug, cell }] : []));
      expect(hidden).toHaveLength(BUG_SPAWN.perMine);
      for (const { rock, bug, cell } of hidden) {
        expect(rock.encrypted).toBeFalsy();
        expect(Math.floor(cell / mine.width)).toBeLessThan(mine.height - BUG_SPAWN.clearBottom);
        expect(bug.level).toBe(Math.min(MAX_BUG_LEVEL, rock.level));
        expect(getBug(bug.species).level).toBe(bug.level);
      }
    }
  });

  it("Bugs: draw their chip from the same pool as encrypted bit-rocks, which mineChipPool gives for the depth", () => {
    for (let depth = 1; depth <= 200; depth++) {
      const mine = generateLevel(depth);
      const pool = new Set(mineChipPool(depth));
      for (const b of mine.blocks) {
        if (b.kind !== 'rock') continue;
        if (b.bug) expect(pool).toContain(b.bug.chip);
        if (b.encrypted && b.loot.kind === 'chip') expect(pool).toContain(b.loot.chip);
      }
    }
  });

  it('Bugs: the same depth always hides the same Bugs in the same rocks', () => {
    const hidden = (depth: number) => generateLevel(depth).blocks.flatMap((b, cell) => (b.kind === 'rock' && b.bug ? [[cell, b.bug]] : []));
    for (const depth of [1, 37, 150]) expect(hidden(depth)).toEqual(hidden(depth));
  });

  it(`generates exactly what generator version ${GENERATOR_VERSION} generated`, () => {
    const hash = createHash('sha256');
    for (let depth = 1; depth <= 200; depth++) hash.update(JSON.stringify(generateLevel(depth)));
    expect(hash.digest('hex')).toBe(FINGERPRINTS[GENERATOR_VERSION]);
  });
});
