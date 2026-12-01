import { tunable } from './tunables.ts';

/**
 * Dwarf vs Bug combat (DESIGN.md "Bugs and combat"). The attacker rolls a dieSides-sided die
 * (twice, keeping the higher, while advantage is 1) plus levelWeight per Level it has over the
 * defender; the defender rolls one die. Higher total wins; at or below the defender's roll minus
 * fumbleMargin the attacker fumbles.
 */
export const COMBAT = tunable('COMBAT', {
  dieSides: 20,
  levelWeight: 2,
  fumbleMargin: 10,
  /** 1: the attacker rolls two dice and keeps the higher. 0: one die, like the defender. */
  advantage: 1,
} as const);

/** How one attack ends: the defender loses (win), nothing happens (hold), or the attacker does (fumble). */
export type CombatResult = 'win' | 'hold' | 'fumble';

function rollDie(rng: () => number): number {
  return 1 + Math.min(COMBAT.dieSides - 1, Math.floor(rng() * COMBAT.dieSides));
}

function judge(total: number, defence: number): CombatResult {
  if (total > defence) return 'win';
  return total <= defence - COMBAT.fumbleMargin ? 'fumble' : 'hold';
}

/**
 * One attack. `rng` is a uniform 0–1 source (Math.random live, scripted in tests); it is drawn
 * for the attacker's die (dice) first, then the defender's.
 */
export function combat(attackerLevel: number, defenderLevel: number, rng: () => number): CombatResult {
  const first = rollDie(rng);
  const roll = COMBAT.advantage ? Math.max(first, rollDie(rng)) : first;
  const total = roll + COMBAT.levelWeight * (attackerLevel - defenderLevel);
  return judge(total, rollDie(rng));
}

/** Exact chances of each result when the attacker is `delta` Levels above the defender. */
export function combatOdds(delta: number): Record<CombatResult, number> {
  const n = COMBAT.dieSides;
  // Chance the attacker's kept die shows k: k² − (k−1)² of n² with advantage, else 1 of n.
  const attack = (k: number) => (COMBAT.advantage ? (2 * k - 1) / (n * n) : 1 / n);
  const odds = { win: 0, hold: 0, fumble: 0 };
  for (let k = 1; k <= n; k++) {
    for (let d = 1; d <= n; d++) odds[judge(k + COMBAT.levelWeight * delta, d)] += attack(k) / n;
  }
  return odds;
}
