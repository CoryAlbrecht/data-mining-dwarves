import { ladder, type Block, type MineDef } from '@dmd/shared';

export const TEST_CPU_ID = ladder('cpu')[0]!.id;

/**
 * A tiny hand-built 4×3 Mine (row-major cell numbers):
 *
 *   ╔═╡▒▒╞═╗   port over columns 1–2 (hardness 240 B)
 *   ║ 0 1 2 3║  R R R R      R = 120 B rock (Level 1)
 *   ║ 4 5 6 7║  . R C C      C = buried 4004 CPU, 2×1 (120 B); 6 = Collect button, 7 = label
 *   ║ 8 9 A B║  . . . .
 *   ╚══╡ ╞══╝  Entry under column 1 → dwarves arrive on cell 9
 *
 * Depth 4 is the last Mine of LAN 1, so it has a USB port instead.
 */
export const rock = (): Block => ({ kind: 'rock', level: 1, size: 120, remaining: 120, loot: { kind: 'bytes', amount: 50 } });
export const empty = (): Block => ({ kind: 'empty' });

export function fixture(depth: number): MineDef {
  return {
    depth,
    lan: 0,
    lanIndex: depth - 1,
    seed: depth,
    width: 4,
    height: 3,
    entry: 1,
    blocks: [
      rock(), rock(), rock(), rock(),
      empty(), rock(), { kind: 'device', device: 0, role: 'collect', label: -1 }, { kind: 'device', device: 0, role: 'label', label: 0 },
      empty(), empty(), empty(), empty(),
    ],
    devices: [{ id: 0, model: TEST_CPU_ID, x: 2, y: 1, w: 2, h: 1, buried: true, level: 1, size: 120 }],
    exit: { kind: depth === 4 ? 'usb' : 'port', x: 1, width: 2, level: 1, size: 240 },
    theme: {
      name: 'Test',
      id: 'test',
      font: ['monospace'],
      inks: { normal: '#0f0' },
      glyphs: {
        rock: ['▓', '▒', '░'], encrypted: ['╬'], item: '¤', dwarf: ['☺'],
        wall: { h: '═', v: '║', tl: '╔', tr: '╗', bl: '╚', br: '╝' },
        gapL: '╡', gapR: '╞', portBuried: '▒', portOpen: ' ',
        collect: '⇩', spawn: '+', upgrade: '⇧',
      },
    },
  };
}

/**
 * The test Mine with a fork() spot: a 4×4 Mine, the fixture's three rows over a bottom row that
 * holds fork(), a 2×1 Device (device 1) beside the Entry:
 *
 *   ║ 0 1 2 3║  R R R R
 *   ║ 4 5 6 7║  . R C C      C = buried 4004 CPU (device 0)
 *   ║ 8 9 A B║  . . . .
 *   ║ C D E F║  . . F F      F = fork(): E (14) = spawn button, F (15) = label
 *   ╚══╡ ╞══╝  Entry under column 1 → dwarves arrive on cell 13
 */
export function forkFixture(depth: number): MineDef {
  const def = fixture(depth);
  return {
    ...def,
    height: 4,
    blocks: [
      ...def.blocks,
      empty(), empty(), { kind: 'device', device: 1, role: 'collect', label: -1 }, { kind: 'device', device: 1, role: 'label', label: 0 },
    ],
    devices: [...def.devices, { id: 1, model: 'fork', x: 2, y: 3, w: 2, h: 1, buried: false, level: 0, size: 0 }],
  };
}
