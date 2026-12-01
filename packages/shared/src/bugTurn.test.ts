import { describe, expect, it } from 'vitest';
import { BUG_TURN, bugTurn, idleBugTurn } from './bugTurn.ts';
import type { Block, BugBlock, Loot } from './types.ts';

const LOOT: Loot = { kind: 'bytes', amount: 50 };

/**
 * A Mine drawn as rows of characters: `.` hole, `#` rock, `$` Item, `X` Device cell, `D` a dwarf
 * standing in a hole, `B` a Bug, `b` a stunned Bug, `h` a hidden (unrevealed) Bug.
 */
function mine(...rows: string[]) {
  const width = rows[0]!.length;
  const blocks: Block[] = [];
  const dwarves: number[] = [];
  for (const ch of rows.join('')) {
    const i = blocks.length;
    if (ch === 'D') dwarves.push(i);
    blocks.push(block(ch));
  }
  return { blocks, width, height: rows.length, dwarves };
}

function block(ch: string): Block {
  const bug = (revealed: boolean, stunned: boolean): Block =>
    ({ kind: 'bug', species: 'typo-locust', level: 1, revealed, stunned });
  switch (ch) {
    case '#': return { kind: 'rock', level: 1, size: 120, remaining: 120, loot: LOOT };
    case '$': return { kind: 'item', loot: LOOT };
    case 'X': return { kind: 'device', device: 0, role: 'label', label: 0 };
    case 'B': return bug(true, false);
    case 'b': return bug(true, true);
    case 'h': return bug(false, false);
    default: return { kind: 'empty' };
  }
}

/** The blocks drawn back as rows (dwarves are not blocks, so their holes draw as `.`). */
function draw(blocks: readonly Block[], width: number): string[] {
  const chars = blocks.map((b) => {
    switch (b.kind) {
      case 'rock': return '#';
      case 'item': return '$';
      case 'device': return 'X';
      case 'bug': return !b.revealed ? 'h' : b.stunned ? 'b' : 'B';
      default: return '.';
    }
  });
  const rows: string[] = [];
  for (let i = 0; i < chars.length; i += width) rows.push(chars.slice(i, i + width).join(''));
  return rows;
}

function turn(...rows: string[]) {
  const m = mine(...rows);
  const result = bugTurn(m, m.dwarves);
  return { ...result, rows: draw(result.blocks, m.width) };
}

describe('a Bug turn', () => {
  it('moves a Bug one step toward the nearest dwarf', () => {
    expect(turn(
      'B...D',
    ).rows).toEqual([
      '.B...',
    ]);
  });

  it('chases the dwarf nearest by path length, not by straight-line distance', () => {
    expect(turn(
      '.....',
      '.###.',
      'D#B..',
      '....D',
    ).rows).toEqual([
      '.....',
      '.###.',
      '.#.B.',
      '.....',
    ]);
  });

  it('breaks a tie between dwarves toward the lower cell index', () => {
    expect(turn(
      '..D..',
      '.....',
      'D.B.D',
    ).rows).toEqual([
      '.....',
      '..B..',
      '.....',
    ]);
  });

  it('breaks a tie between equally short steps toward the lower cell index', () => {
    expect(turn(
      '.B.',
      '...',
      '..D',
    ).rows).toEqual([
      '..B',
      '...',
      '...',
    ]);
    expect(turn(
      '...',
      '..B',
      'D..',
    ).rows).toEqual([
      '...',
      '.B.',
      '...',
    ]);
  });

  it('stays put with no walkable path to any dwarf', () => {
    const r = turn(
      'B.#.D',
    );
    expect(r.rows).toEqual(['B.#..']);
    expect(r.attacks).toEqual([]);
  });

  it('stays put when the only way passes another Bug, a Device or a rock', () => {
    expect(turn('B.B.D').rows).toEqual(['B..B.']);
    expect(turn('B.X.D').rows).toEqual(['B.X..']);
  });

  it('walks over an Item, carrying it as its own until it steps off, then leaves it there', () => {
    const m = mine('B$..D');
    const first = bugTurn(m, m.dwarves);
    expect(draw(first.blocks, m.width)).toEqual(['.B...']);
    expect(first.blocks[1]).toMatchObject({ kind: 'bug', item: LOOT });
    const second = bugTurn({ ...m, blocks: first.blocks }, m.dwarves);
    expect(draw(second.blocks, m.width)).toEqual(['.$B..']);
    expect(second.blocks[2]).not.toHaveProperty('item');
  });

  it('leaves the loot of its rock behind when it first steps off', () => {
    const m = mine('B..D');
    const blocks = m.blocks.slice();
    blocks[0] = { ...(blocks[0] as BugBlock), item: LOOT };
    expect(draw(bugTurn({ ...m, blocks }, m.dwarves).blocks, m.width)).toEqual(['$B..']);
  });

  it('clears a stun instead of moving', () => {
    const r = turn('b..D');
    expect(r.rows).toEqual(['B...']);
    expect(r.attacks).toEqual([]);
  });

  it('leaves hidden Bugs alone', () => {
    const r = turn('h..D');
    expect(r.rows).toEqual(['h...']);
  });

  it('reports an attack instead of stepping into a dwarf', () => {
    const r = turn(
      '.D.',
      '.B.',
      '...',
    );
    expect(r.rows).toEqual(['...', '.B.', '...']);
    expect(r.attacks).toEqual([{ bug: 4, dwarf: 1 }]);
  });

  it('moves several Bugs one at a time in cell-index order', () => {
    // The Bug in cell 0 goes first and takes cell 1, so the Bug in cell 2 goes down instead.
    expect(turn(
      'B.B',
      '.D.',
    ).rows).toEqual([
      '.B.',
      '..B',
    ]);
    // The Bug in cell 0 moves while cell 2 still holds the other Bug, so it has no path yet.
    expect(turn('B.B...D').rows).toEqual(['B..B...']);
  });

  it('returns the same blocks when nothing moves', () => {
    const m = mine('B#D');
    expect(bugTurn(m, m.dwarves)).toEqual({ blocks: m.blocks, attacks: [] });
    expect(bugTurn(m, m.dwarves).blocks).toBe(m.blocks);
  });
});

describe('a Bug that fought this step', () => {
  it('skips its move, stun and all, while the others act', () => {
    const m = mine('B.D.', 'b...', '...B');
    const result = bugTurn(m, m.dwarves, new Set([0, 4]));
    expect(draw(result.blocks, m.width)).toEqual(['B...', 'b..B', '....']);
  });
});

describe('an idle Bug turn', () => {
  it('moves the Bugs that are not stunned and leaves the stunned ones stunned', () => {
    const m = mine('B..D', '....', 'b...');
    const result = idleBugTurn(m, m.dwarves);
    expect(draw(result.blocks, m.width)).toEqual(['.B..', '....', 'b...']);
  });

  it('reports the attacks its Bugs make', () => {
    const m = mine('BD');
    expect(idleBugTurn(m, m.dwarves).attacks).toEqual([{ bug: 0, dwarf: 1 }]);
  });

  it('waits 5 seconds of no dwarf step by default', () => {
    expect(BUG_TURN.idleSeconds).toBe(5);
  });
});
