import { describe, expect, it } from 'vitest';
import { combat, combatOdds } from './combat.ts';

/** A random source that returns these d20 faces in order. */
const dice = (...faces: number[]) => {
  const q = faces.map((f) => (f - 0.5) / 20);
  return () => {
    if (!q.length) throw new Error('out of dice');
    return q.shift()!;
  };
};

describe('combat', () => {
  // Rolls in order: the attacker's two dice (it keeps the higher), then the defender's one.
  it('is a Win when the attacker total beats the defender roll', () => {
    expect(combat(3, 3, dice(4, 11, 10))).toBe('win'); // 11 > 10
  });

  it('is a Hold when the total ties the defender roll', () => {
    expect(combat(3, 3, dice(10, 2, 10))).toBe('hold');
  });

  it('is a Hold one above the fumble line, and a Fumble on it', () => {
    expect(combat(3, 3, dice(10, 1, 19))).toBe('hold'); // 10 > 19 − 10
    expect(combat(3, 3, dice(9, 1, 19))).toBe('fumble'); // 9 ≤ 19 − 10
  });

  it('adds 2 per Level of difference to the attacker total', () => {
    expect(combat(4, 3, dice(9, 1, 10))).toBe('win'); // 9 + 2 = 11 > 10
    expect(combat(2, 3, dice(11, 1, 10))).toBe('hold'); // 11 − 2 = 9
    expect(combat(1, 3, dice(5, 1, 11))).toBe('fumble'); // 5 − 4 = 1 ≤ 11 − 10
  });
});

describe('combatOdds', () => {
  it('gives equal Levels about 64% Win, 31% Hold and 5% Fumble', () => {
    const o = combatOdds(0);
    expect(Math.round(o.win * 100)).toBe(64);
    expect(Math.round(o.hold * 100)).toBe(31);
    expect(Math.round(o.fumble * 100)).toBe(5);
    expect(o.win + o.hold + o.fumble).toBeCloseTo(1, 12);
  });

  it('matches combat() over every roll, for Δ −4 to +4', () => {
    for (let delta = -4; delta <= 4; delta++) {
      const n = { win: 0, hold: 0, fumble: 0 };
      for (let a = 1; a <= 20; a++)
        for (let b = 1; b <= 20; b++)
          for (let d = 1; d <= 20; d++) n[combat(5 + delta, 5, dice(a, b, d))]++;
      const o = combatOdds(delta);
      expect(o.win).toBeCloseTo(n.win / 8000, 12);
      expect(o.hold).toBeCloseTo(n.hold / 8000, 12);
      expect(o.fumble).toBeCloseTo(n.fumble / 8000, 12);
    }
  });
});
