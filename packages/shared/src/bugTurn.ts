import { neighbor, type Direction } from './digging.ts';
import type { Block } from './types.ts';

/** What a Bug turn needs to know about one Mine: its cells, row-major, `width` × `height`. Never mutated. */
export interface BugTurnMine {
  blocks: Block[];
  width: number;
  height: number;
}

/** A Bug whose step would have entered a dwarf's cell. It stays put: the attack is for combat. */
export interface BugAttack {
  /** The Bug's cell. */
  bug: number;
  /** The cell of the dwarf it attacks. */
  dwarf: number;
}

/** The result of one Bug turn. `blocks` is the input array itself when nothing changed. */
export interface BugTurn {
  blocks: Block[];
  attacks: BugAttack[];
}

const DIRS: readonly Direction[] = ['up', 'left', 'down', 'right'];

/** Cells a Bug can step into: holes and Items. */
function open(b: Block | undefined): boolean {
  return b?.kind === 'empty' || b?.kind === 'item';
}

/**
 * One Bug turn in a Mine, after a dwarf's completed step there (DESIGN.md "Moving dwarves").
 * Revealed Bugs act one at a time in cell-index order. A stunned Bug clears its stun instead of
 * moving. Any other Bug takes one orthogonal step along the shortest walkable path (holes and
 * Items) to the nearest dwarf by path length; ties go to the lowest cell index, first for the
 * dwarf, then for the step. A Bug with no path stays put. A Bug whose step would enter a dwarf's
 * cell stays put and is reported in `attacks`. A Bug carries the Item it stands on as its `item`
 * and leaves it behind when it steps off. A Bug on a cell in `skip` (one that fought during this
 * dwarf step) does nothing at all this turn, keeping any stun. Deterministic: no randomness.
 */
export function bugTurn(mine: BugTurnMine, dwarves: readonly number[], skip: ReadonlySet<number> = new Set()): BugTurn {
  const { width, height } = mine;
  let blocks = mine.blocks;
  const attacks: BugAttack[] = [];
  const dwarfCells = new Set(dwarves);
  const order = blocks.flatMap((b, i) => (b.kind === 'bug' && b.revealed && !skip.has(i) ? [i] : []));

  const write = (i: number, b: Block) => {
    if (blocks === mine.blocks) blocks = blocks.slice();
    blocks[i] = b;
  };
  const neighbors = (c: number) =>
    DIRS.map((dir) => neighbor(c, dir, width, height)).filter((n): n is number => n !== null);

  /** Path lengths from `from` over open cells; dwarf cells are reached but not walked through. */
  const distances = (from: number): Map<number, number> => {
    const dist = new Map([[from, 0]]);
    const queue = [from];
    while (queue.length) {
      const c = queue.shift()!;
      if (c !== from && dwarfCells.has(c)) continue;
      for (const n of neighbors(c)) {
        if (dist.has(n) || (!open(blocks[n]) && !dwarfCells.has(n))) continue;
        dist.set(n, dist.get(c)! + 1);
        queue.push(n);
      }
    }
    return dist;
  };

  for (const at of order) {
    const bug = blocks[at];
    if (bug?.kind !== 'bug') continue;
    if (bug.stunned) {
      write(at, { ...bug, stunned: false });
      continue;
    }
    const fromBug = distances(at);
    let target: number | null = null;
    for (const d of [...dwarfCells].sort((a, b) => a - b)) {
      const k = fromBug.get(d);
      if (k !== undefined && (target === null || k < fromBug.get(target)!)) target = d;
    }
    if (target === null) continue;
    const toTarget = distances(target);
    const want = fromBug.get(target)! - 1;
    const step = neighbors(at)
      .filter((n) => n === target || (open(blocks[n]) && !dwarfCells.has(n) && toTarget.get(n) === want))
      .sort((a, b) => a - b)[0]!;
    if (step === target) {
      attacks.push({ bug: at, dwarf: target });
      continue;
    }
    const { item, ...walker } = bug;
    const into = blocks[step]!;
    write(at, item ? { kind: 'item', loot: item } : { kind: 'empty' });
    write(step, into.kind === 'item' ? { ...walker, item: into.loot } : walker);
  }
  return { blocks, attacks };
}
