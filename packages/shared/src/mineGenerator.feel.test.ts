import { describe, expect, it } from 'vitest';
import {
  commPortTechChipsFor,
  CRON_CHIP,
  DUPLEX_CHIP,
  FORGE_ID,
  generateMine,
  LOOT,
  type LootKind,
  type MineDef,
} from './index.ts';
import { countChips, producingModels, rocksOf } from './mineCounts.ts';

const DEPTHS = Array.from({ length: 200 }, (_, k) => k + 1);
const MINES: readonly MineDef[] = DEPTHS.map(generateMine);

const mean = (xs: readonly number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;

/**
 * DESIGN.md's feel targets: a guard on the sample's average or rate, with a loose band. Each
 * comment gives the value measured over depths 1–200. Retuning a default on purpose moves the band.
 */
describe('Mine feel targets (DESIGN.md)', () => {
  it('fork() chips: a Mine holds about 91 of them on average', () => {
    const avg = mean(MINES.map((m) => countChips(m, (chip) => chip === FORGE_ID).all));
    // Measured 90.62, counting ordinary and encrypted bit-rocks and Bugs.
    expect(avg).toBeGreaterThan(80);
    expect(avg).toBeLessThan(100);
  });

  it('With the encrypted bit-rocks and Bugs below, the first two LANs hold about 41 chips per producing Device per Mine', () => {
    const perDevice = MINES.filter((m) => m.lan < 2).map((m) => {
      const producing = producingModels(m);
      return countChips(m, (chip) => producing.has(chip)).all / producing.size;
    });
    // Measured 40.76 over depths 1–12.
    expect(mean(perDevice)).toBeGreaterThan(34);
    expect(mean(perDevice)).toBeLessThan(48);
  });

  it('Loot odds for ordinary bit-rocks follow LOOT.share', () => {
    const seen = Object.fromEntries(Object.keys(LOOT.share).map((k) => [k, 0])) as Record<LootKind, number>;
    let total = 0;
    for (const mine of MINES) {
      const producing = producingModels(mine);
      const commPortChips = new Set(commPortTechChipsFor(mine.depth));
      for (const { rock } of rocksOf(mine)) {
        if (rock.encrypted) continue;
        const loot = rock.loot;
        // fork() chips are a set number per Mine, placed apart from the loot roll.
        if (loot.kind === 'chip' && loot.chip === FORGE_ID) continue;
        total++;
        if (loot.kind === 'bytes') seen.bytes++;
        else if (producing.has(loot.chip)) seen.device++;
        else if (commPortChips.has(loot.chip)) seen.commPortTech++;
        else if (loot.chip === DUPLEX_CHIP) seen.duplex++;
        else if (loot.chip === CRON_CHIP) seen.cron++;
        else seen.other++;
      }
    }
    // Measured over 4046 rocks: bytes 0.561, device 0.254, commPortTech 0.061, other 0.094, duplex 0.016,
    // cron 0.014.
    for (const [kind, share] of Object.entries(LOOT.share) as [LootKind, number][]) {
      const rate = seen[kind] / total;
      expect(Math.abs(rate - share), kind).toBeLessThan(share * 0.25 + 0.01);
    }
  });
});
