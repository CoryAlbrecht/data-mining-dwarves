/**
 * Measures generated Mines, so a tuning change (holes, Rock curve, loot) is judged on numbers.
 *
 *   npm run mine-stats                 depths 1–12 (the first two LANs)
 *   npm run mine-stats -- 1 40         any depth range
 *
 * One row per depth, then the average.
 */
import { pathToFileURL } from 'node:url';
import { loadConfig } from '@dmd/shared/node';
import { FORGE_ID, generateMine, installConfig, rockMedian, type MineDef } from '@dmd/shared';
import { byteLootOf, countChips, producingModels } from '../packages/shared/src/mineCounts.ts';

export interface MineStats {
  depth: number;
  median: number;
  rocks: number;
  holes: number;
  /** Bugs hidden in the Mine's bit-rocks (counted among `rocks` too). */
  bugs: number;
  encrypted: number;
  /** Producing Devices (CPU, DRAM, storage, VRAM, coprocessor) in the Mine. */
  devices: number;
  /** Chips for those Devices held by the Mine's bit-rocks and Bugs, per Device. */
  chipsPerDevice: number;
  /** Share of bit-rocks holding bytes. */
  byteShare: number;
  /** Average bytes in a bytes bit-rock (byte loot). */
  byteLoot: number;
  /** fork() chips in the Mine, from every source: ordinary and encrypted bit-rocks and Bugs. */
  forkChips: number;
}

export function mineStats(def: MineDef): MineStats {
  const producing = producingModels(def);
  const bytes = byteLootOf(def);
  let rocks = 0, holes = 0, bugs = 0, encrypted = 0;
  for (const b of def.blocks) {
    if (b.kind === 'empty') holes++;
    else if (b.kind === 'rock') {
      rocks++;
      if (b.bug) bugs++;
      if (b.encrypted) encrypted++;
    }
  }
  const chips = countChips(def, (chip) => producing.has(chip)).all;
  return {
    depth: def.depth,
    median: rockMedian(def.depth),
    rocks,
    holes,
    bugs,
    encrypted,
    devices: producing.size,
    chipsPerDevice: producing.size ? chips / producing.size : 0,
    byteShare: rocks ? bytes.length / rocks : 0,
    byteLoot: bytes.length ? bytes.reduce((a, x) => a + x, 0) / bytes.length : 0,
    forkChips: countChips(def, (chip) => chip === FORGE_ID).all,
  };
}

/** Column, header, decimals per row, decimals in the average row. */
const COLUMNS: [keyof MineStats, string, number, number][] = [
  ['median', 'Median', 2, 2],
  ['rocks', 'Rocks', 0, 1],
  ['holes', 'Holes', 0, 1],
  ['bugs', 'Bugs', 0, 1],
  ['encrypted', 'Encrypted', 0, 1],
  ['devices', 'Devices', 0, 1],
  ['chipsPerDevice', 'Chips/Device', 2, 2],
  ['byteShare', 'Byte share', 2, 2],
  ['byteLoot', 'Byte loot', 0, 0],
  ['forkChips', 'fork() chips', 0, 2],
];

function main() {
  installConfig(loadConfig(process.env));
  const [from = 1, to = 12] = process.argv.slice(2).map(Number);
  const rows = Array.from({ length: to - from + 1 }, (_, k) => mineStats(generateMine(from + k)));
  const avg = (k: keyof MineStats) => rows.reduce((a, r) => a + r[k], 0) / rows.length;
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  console.log(line(['Depth', ...COLUMNS.map(([, h]) => h)]));
  console.log(line(['---:', ...COLUMNS.map(() => '---:')]));
  for (const r of rows) console.log(line([String(r.depth), ...COLUMNS.map(([k, , dp]) => r[k].toFixed(dp))]));
  console.log(line([`avg ${from}–${to}`, ...COLUMNS.map(([k, , , dp]) => avg(k).toFixed(dp))]));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
