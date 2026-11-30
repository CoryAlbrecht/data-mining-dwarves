import { mineOrder, neighbor } from '@dmd/shared';
import { updateDwarf } from './actions.ts';
import { dwarves, EXIT, isMinable, levelAt, underExit, type Dwarf, type LevelState } from './world.ts';

/** Is `target` something this dwarf can mine from where it stands? */
export function validTarget(lvl: LevelState, d: Dwarf, target: number): boolean {
  if (target === EXIT) return underExit(lvl.def, d.pos) && lvl.exit.value.buried;
  const { width, height } = lvl.def;
  const adjacent = (['up', 'left', 'down', 'right'] as const).some((dir) => neighbor(d.pos, dir, width, height) === target);
  return adjacent && isMinable(lvl, target);
}

/** Key for "the same thing being dug": a rock cell, a whole Device, or the port. */
export function digKey(lvl: LevelState, target: number): string {
  if (target === EXIT) return 'exit';
  const b = lvl.blocks.value[target];
  return b?.kind === 'device' ? `d${b.device}` : `c${target}`;
}

/** Bytes still to dig out of `target`: a rock, a buried Device (via any of its cells), or the port. */
export function remainingOf(lvl: LevelState, target: number): number {
  if (target === EXIT) return lvl.exit.value.buried ? lvl.exit.value.remaining : 0;
  const b = lvl.blocks.value[target];
  if (b?.kind === 'rock') return b.remaining;
  if (b?.kind !== 'device') return 0;
  const device = lvl.devices.value[b.device];
  return device?.buried ? device.remaining : 0;
}

/**
 * Idle dwarves start on the next thing next to them: odd Levels check W,A,S,D; even D,S,A,W.
 * "Up" from the top row under the port means the port. They never walk or pick things up. A
 * dwarf still walking a path is left alone.
 */
export function chooseTargets() {
  for (const d of dwarves.value) {
    const lvl = levelAt(d.depth);
    if (!lvl || d.path.length > 0) continue;
    if (d.target !== null && validTarget(lvl, d, d.target)) continue;
    const { width, height } = lvl.def;
    let next: number | null = null;
    for (const dir of mineOrder(d.level)) {
      const n = neighbor(d.pos, dir, width, height);
      if (n === null && dir === 'up' && validTarget(lvl, d, EXIT)) next = EXIT;
      else if (n !== null && isMinable(lvl, n)) next = n;
      if (next !== null) break;
    }
    if (next !== d.target) updateDwarf(d.id, { target: next });
  }
}
