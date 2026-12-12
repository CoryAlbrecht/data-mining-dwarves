/**
 * MineGenerator: makes the Mine at a depth. `generateMine(depth)` and `generateAuthoredMine(depth)`
 * are its interfaces; everything else here (seeds, the per-rock curve picker, hole chance, loot
 * kind, encrypted bit-rock and Device placement) stays inside, so the generator can change without
 * touching `@dmd/shared`. Every random choice comes from the depth's seeded streams, never
 * `Math.random`, the clock or saved state. A change to what any depth generates bumps
 * GENERATOR_VERSION (layout.ts).
 */
import { BUG_SPAWN, bugLevelFor, bugSpecies } from './bugs.ts';
import {
  compileMine,
  toAuthoredMine,
  type AuthoredMine,
  type Campaign,
} from './campaigns.ts';
import { CRON_CHIP, DUPLEX_CHIP } from './commPort.ts';
import type { DeviceLadder } from './deviceLadders.ts';
import { deviceModels, FORGE_ID } from './devices.ts';
import { rockSize } from './digging.ts';
import { currentConfig, LADDERS_IN_USE, withConfig, type GameConfig, type LadderInUse } from './gameConfig.ts';
import { encryptedMedian, hardwareFor, placeOf, rockMedian, startTech, themeOfLan } from './lans.ts';
import {
  buriedDeviceSize,
  deviceFootprint,
  FORK_FOOTPRINT,
  holeChance,
  LAYOUT,
  MINE_HEIGHT,
  MINE_WIDTH,
  mineSeed,
  placeDevice,
  portSize,
  portWidth,
  rockLevelCounts,
  themeSeed,
} from './layout.ts';
import {
  byteLoot,
  chipCount,
  commPortTechChipsFor,
  encryptedBytes,
  encryptedChipCount,
  LOOT,
  mineChipPool,
  type LootKind,
} from './loot.ts';
import { mulberry32 } from './rng.ts';
import type { Theme } from './themes.ts';
import type { Block, DeviceDef, LevelTheme, Loot, MineDef, RockBlock } from './types.ts';

const W = MINE_WIDTH;
const H = MINE_HEIGHT;

function levelTheme(lan: number, seed: number): LevelTheme {
  const theme = themeOfLan(lan);
  const rand = mulberry32(themeSeed(seed));
  const name = theme.mineNames ? pickWith(rand, theme.mineNames) : theme.name;
  const palette = theme.palettes ? pickWith(rand, theme.palettes) : {};
  return { id: theme.id, name, font: theme.font, inks: { ...theme.inks, ...palette }, glyphs: theme.glyphs };
}

const idx = (x: number, y: number) => y * W + x;

/**
 * Seed of the port's own random stream. Keeping the port's position apart means retuning holes,
 * rocks or loot never moves it under a saved Mine.
 */
function portSeed(seed: number): number {
  return seed ^ 0x9e3779b9;
}

/**
 * Seed of the hidden Bugs' own random stream (which rocks, species, chips). Keeping it apart means
 * retuning Bugs never reshuffles rocks or loot, and retuning those moves Bugs only with their rocks.
 */
function bugSeed(seed: number): number {
  return seed ^ 0x85ebca6b;
}

/**
 * Seed of the encrypted bit-rocks' own random stream (their cells and chips). Keeping it apart
 * means retuning them never reshuffles holes, ordinary rocks or their loot.
 */
function encryptedSeed(seed: number): number {
  return seed ^ 0xc2b2ae35;
}

/** The Levels `rockLevelCounts(n, median)` hands out, one per rock, easiest first. */
function rockLevels(n: number, median: number): number[] {
  return rockLevelCounts(n, median).flatMap(([level, count]) => Array<number>(count).fill(level));
}

/** Which kind of loot a bit-rock holds, from a uniform 0–1 roll. */
function lootKind(roll: number): LootKind {
  let edge = 0;
  for (const [kind, share] of Object.entries(LOOT.share) as [LootKind, number][]) {
    edge += share;
    if (roll < edge) return kind;
  }
  return 'cron';
}

/** One of the whole numbers from..to, picked evenly by `roll`, a uniform 0–1 draw. */
function evenPick(from: number, to: number, roll: number): number {
  return from + Math.min(to - from, Math.floor(roll * (to - from + 1)));
}

/** fork() chips hidden in ordinary bit-rocks in one Mine. */
function forkChipCount(roll: number): number {
  return evenPick(LOOT.forkChips.min, LOOT.forkChips.max, roll);
}

/**
 * Where the port sits in the top Wall. It has its own random stream, so retuning holes, rocks or
 * loot never moves the port under a saved Mine.
 */
function portX(seed: number, width: number): number {
  return Math.floor(mulberry32(portSeed(seed))() * (W - width + 1));
}

const pickWith = <T>(rand: () => number, xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

/** Shuffle `xs` in place with `rand`. */
function shuffleWith<T>(rand: () => number, xs: T[]): T[] {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [xs[i], xs[j]] = [xs[j]!, xs[i]!];
  }
  return xs;
}

/**
 * Cells for `count` encrypted bit-rocks, ordered topmost-row first, in a grid where a free cell is
 * `null` (not a hole or part of a Device). Rocks are distributed evenly top-down across rows
 * `0 .. H - clearBottom - 1`: one per row from row 0 down on the first pass, then subsequent
 * passes from row 0 down up to `maxPerRow` per row. If a target row has reached `maxPerRow` or
 * has no free cell, placement spills down to the next eligible row (wrapping within eligible rows
 * before falling back to holes in eligible rows as a last resort).
 */
function placeEncrypted(
  blocks: readonly (Block | null)[],
  count: number,
  rand: () => number,
): number[] {
  const { maxPerRow, clearBottom } = LOOT.encrypted;
  const eligibleRows = Math.max(0, H - clearBottom);
  const maxAllowed = eligibleRows * Math.max(0, maxPerRow);
  if (count > maxAllowed) {
    throw new Error(
      `Too many encrypted bit-rocks (${count}): at most ${maxAllowed} fit in ${eligibleRows} eligible rows at ${maxPerRow} per row (check LOOT.encrypted)`,
    );
  }
  const taken = new Set<number>();
  const rowCounts = new Array<number>(eligibleRows).fill(0);
  const row = (y: number) => Array.from({ length: W }, (_, x) => idx(x, y)).filter((i) => !taken.has(i));
  const firstRowFrom = (from: number, ok: (i: number) => boolean) => {
    for (let offset = 0; offset < eligibleRows; offset++) {
      const y = (from + offset) % eligibleRows;
      if (rowCounts[y]! >= maxPerRow) continue;
      const cells = row(y).filter(ok);
      if (cells.length) return { y, cells };
    }
    return undefined;
  };
  const cells: number[] = [];
  for (let k = 0; k < count; k++) {
    const targetRow = k % eligibleRows;
    const hit =
      firstRowFrom(targetRow, (i) => blocks[i] === null) ??
      firstRowFrom(targetRow, (i) => blocks[i]?.kind === 'empty');
    if (!hit) {
      throw new Error(
        `No eligible cell left for encrypted bit-rock ${k + 1} of ${count} in rows 0..${eligibleRows - 1} (check LOOT.encrypted)`,
      );
    }
    const cell = pickWith(rand, hit.cells);
    taken.add(cell);
    rowCounts[hit.y]!++;
    cells.push(cell);
  }
  return cells.sort((a, b) => Math.floor(a / W) - Math.floor(b / W));
}

/**
 * Deterministically generate a Mine. The same depth always yields the same Mine, which keeps
 * leaderboard runs comparable and lets the client cache Mines offline.
 */
export function generateMine(depth: number): MineDef {
  const seed = mineSeed(depth);
  const rand = mulberry32(seed);
  const pick = <T>(xs: readonly T[]): T => pickWith(rand, xs);
  const shuffle = <T>(xs: T[]): T[] => shuffleWith(rand, xs);

  const place = placeOf(depth);
  const median = rockMedian(depth);
  const hardware = hardwareFor(depth);
  const blocks: (Block | null)[] = Array(W * H).fill(null);
  const devices: DeviceDef[] = [];

  // 1. fork(): a 2×2 in a bottom corner, uncovered from the start.
  const forkLeft = rand() < LAYOUT.forkLeftChance;
  const fork: DeviceDef = {
    id: 0,
    model: FORGE_ID,
    x: forkLeft ? 0 : W - FORK_FOOTPRINT.w,
    y: H - FORK_FOOTPRINT.h,
    w: FORK_FOOTPRINT.w,
    h: FORK_FOOTPRINT.h,
    buried: false,
    level: 0,
    size: 0,
  };
  devices.push(fork);

  // 2. The Entry: the column of the bottom Wall beside fork(), so every Mine's reserved fork() spot
  //    sits next to where dwarves arrive (ADR 0008). The draw that used to pick its column is kept,
  //    so the rest of the Mine's stream is unchanged.
  rand();
  const entry = forkLeft ? fork.w : W - fork.w - 1;

  // 3. Producing Devices against the sides, alternating, spread out vertically
  //    between the top clear row and the bottom clear rows.
  const { w: dw, h: dh } = deviceFootprint(place.lan);
  const top = LAYOUT.clearTop;
  const span = H - LAYOUT.clearTop - LAYOUT.clearBottom;
  const firstSide = rand() < LAYOUT.firstSideLeftChance ? 0 : 1;
  const sides: [typeof hardware, typeof hardware] = [[], []];
  hardware.forEach((m, k) => sides[(firstSide + k) % 2]!.push(m));
  sides.forEach((models, side) => {
    const gap = (span - models.length * dh) / (models.length + 1);
    models.forEach((m, k) => {
      devices.push({
        id: devices.length,
        model: m.id,
        x: side === 0 ? 0 : W - dw,
        y: top + Math.round(gap * (k + 1) + k * dh),
        w: dw,
        h: dh,
        buried: true,
        level: 0, // set from the rock curve below
        size: 0,
      });
    });
  });
  for (const d of devices) placeDevice(blocks as Block[], d);

  // 4. Holes: the whole bottom row, everything touching fork(), then 60% → 12% going up.
  const touchesFork = (x: number, y: number) =>
    x >= fork.x - 1 && x <= fork.x + fork.w && y >= fork.y - 1 && y <= fork.y + fork.h;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      if (blocks[i]) continue;
      if (touchesFork(x, y) || rand() < holeChance(H - 1 - y)) blocks[i] = { kind: 'empty' };
    }
  }

  const deviceIds = hardware.map((d) => d.id);
  const commPortTechChips = commPortTechChipsFor(depth);
  const localChips = mineChipPool(depth);

  // 5. Encrypted bit-rocks (the treasure chests): Levels from the Encrypted curve, hardest first,
  //    one per row down from the top, no jitter. Cells and chips come from their own stream.
  const encRand = mulberry32(encryptedSeed(seed));
  const encMedian = encryptedMedian(depth);
  const encLevels = rockLevels(LOOT.encrypted.perMine, encMedian).reverse();
  const encCells = placeEncrypted(blocks, encLevels.length, encRand);
  encCells.forEach((cell, k) => {
    const level = encLevels[k]!;
    const size = rockSize(level);
    const chip = pickWith(encRand, localChips);
    const loot: Loot = { kind: 'chip', chip, count: encryptedChipCount(level), bytes: encryptedBytes(level, depth) };
    blocks[cell] = { kind: 'rock', level, size, remaining: size, encrypted: true, loot };
  });

  // 6. Ordinary bit-rocks in the cells left: Levels from the Rock curve, easiest at the bottom,
  //    hardest at the top, then each rock has a 50% chance to swap with one up to 1 row away.
  const rockCells: number[] = [];
  for (let y = H - 1; y >= 0; y--) {
    const row = shuffle(Array.from({ length: W }, (_, x) => idx(x, y)).filter((i) => !blocks[i]));
    rockCells.push(...row);
  }
  const levels = rockLevels(rockCells.length, median);
  const levelAt = new Map(rockCells.map((cell, k) => [cell, levels[k]!]));
  for (const cell of rockCells) {
    if (rand() >= LAYOUT.jitterChance) continue;
    const y = Math.floor(cell / W);
    const near = rockCells.filter((c) => c !== cell && Math.abs(Math.floor(c / W) - y) <= LAYOUT.jitterRows);
    if (!near.length) continue;
    const other = pick(near);
    const a = levelAt.get(cell)!;
    levelAt.set(cell, levelAt.get(other)!);
    levelAt.set(other, a);
  }

  const distinct = [...new Set(levels)].sort((a, b) => b - a);
  const hardest = distinct[0] ?? Math.round(median);
  const second = distinct[1] ?? hardest;

  const here = new Set(deviceIds);
  const otherChips = deviceModels()
    .filter((m) => {
      const local = hardware.find((d) => d.kind === m.kind);
      return m.kind !== 'forge' && !here.has(m.id) && (!local || m.tier <= local.tier + LOOT.otherTierWindow);
    })
    .map((m) => m.id);

  const modelChips = (chip: string, level: number): Loot => ({ kind: 'chip', chip, count: chipCount(level, rand()) });
  const rockLoot = (level: number): Loot => {
    const kind = lootKind(rand());
    if (kind === 'device') return modelChips(pick(deviceIds), level);
    if (kind === 'commPortTech') return modelChips(pick(commPortTechChips), level);
    if (kind === 'other' && otherChips.length) return modelChips(pick(otherChips), level);
    if (kind === 'duplex') return { kind: 'chip', chip: DUPLEX_CHIP, count: 1 };
    if (kind === 'cron') return { kind: 'chip', chip: CRON_CHIP, count: 1 };
    return { kind: 'bytes', amount: byteLoot(level, depth) };
  };

  // 7. fork() chips: a set number, one each in ordinary bit-rocks picked at random.
  const forkCells = new Set(shuffle([...rockCells]).slice(0, forkChipCount(rand())));
  for (const cell of rockCells) {
    const level = levelAt.get(cell)!;
    const size = rockSize(level);
    const loot: Loot = forkCells.has(cell) ? { kind: 'chip', chip: FORGE_ID, count: 1 } : rockLoot(level);
    blocks[cell] = { kind: 'rock', level, size, remaining: size, loot };
  }

  // 8. Bugs hide in a set number of ordinary bit-rocks, never in the bottom BUG_SPAWN.clearBottom
  //    rows, each at its rock's Level (capped at 9) and one of that Level's two species. Drawn from
  //    their own stream.
  const bugRand = mulberry32(bugSeed(seed));
  const lowest = H - BUG_SPAWN.clearBottom;
  const hideouts = rockCells.filter((cell) => Math.floor(cell / W) < lowest).sort((a, b) => a - b);
  for (const cell of shuffleWith(bugRand, hideouts).slice(0, BUG_SPAWN.perMine)) {
    const rock = blocks[cell] as RockBlock;
    const level = bugLevelFor(rock.level);
    rock.bug = { species: bugSpecies(level, bugRand()), level, chip: pickWith(bugRand, localChips) };
  }

  // 9. Hardness: buried Devices use the second-hardest ordinary Level; the port the hardest.
  for (const d of devices) {
    if (!d.buried) continue;
    d.level = second;
    d.size = buriedDeviceSize(second, d.w, d.h);
  }
  const pw = portWidth(place.lan);
  const exit = {
    kind: place.last ? ('usb' as const) : ('port' as const),
    x: portX(seed, pw),
    width: pw,
    level: hardest,
    size: portSize(hardest, pw),
    ...(place.last ? {} : { tech: startTech(depth) }),
  };

  return {
    depth,
    lan: place.lan,
    lanIndex: place.index,
    seed,
    width: W,
    height: H,
    entry,
    blocks: blocks as Block[],
    devices,
    exit,
    theme: levelTheme(place.lan, seed),
  };
}

/** Deterministically generates a Mine in the shared `AuthoredMine` format. */
export function generateAuthoredMine(depth: number): AuthoredMine {
  return toAuthoredMine(generateMine(depth), themeOfLan(placeOf(depth).lan));
}

function laddersForTheme(
  theme: Theme,
  base: GameConfig['ladders'],
  allLadders?: ReadonlyMap<string, DeviceLadder>,
): GameConfig['ladders'] {
  if (!allLadders) return base;
  const out: Partial<Record<LadderInUse, DeviceLadder>> = { ...base };
  for (const type of LADDERS_IN_USE) {
    const use = theme.devices[type];
    if (!use) continue;
    const found = allLadders.get(use.ladder);
    if (found) out[type] = found;
  }
  return out as GameConfig['ladders'];
}

/**
 * Resolves the Mine at 1-based `depth` in `campaign` in file order, compiling authored Mines and
 * generating `mines: N` LANs using the Campaign's own LAN sequence and Theme ladders.
 */
export function campaignMine(
  campaign: Campaign,
  depth: number,
  themes?: Readonly<Record<string, Theme>>,
  allLadders?: ReadonlyMap<string, DeviceLadder>,
): MineDef {
  if (!Number.isInteger(depth) || depth < 1) {
    throw new Error(`Campaign "${campaign.id}": depth must be a positive whole number, not ${depth}`);
  }
  let firstDepth = 1;
  for (let lanIdx = 0; lanIdx < campaign.lans.length; lanIdx++) {
    const lan = campaign.lans[lanIdx]!;
    const length = typeof lan.mines === 'number' ? lan.mines : lan.mines.length;
    if (depth < firstDepth + length) {
      const lanIndex = depth - firstDepth;
      const baseConfig = currentConfig();
      const theme = themes?.[lan.theme] ?? baseConfig.themes[lan.theme];
      if (!theme) throw new Error(`Campaign "${campaign.id}": unknown Theme "${lan.theme}"`);
      if (Array.isArray(lan.mines)) {
        return compileMine(lan.mines[lanIndex]!, { depth, lan: lanIdx, lanIndex, theme });
      }
      const nextConfig: GameConfig = {
        ...baseConfig,
        ladders: laddersForTheme(theme, baseConfig.ladders, allLadders),
        themes: themes ? { ...baseConfig.themes, ...themes } : baseConfig.themes,
        lans: campaign.lans.map((l) => ({ theme: l.theme, mines: typeof l.mines === 'number' ? l.mines : l.mines.length })),
      };
      return withConfig(nextConfig, () => generateMine(depth));
    }
    firstDepth += length;
  }
  throw new Error(`Campaign "${campaign.id}": depth ${depth} is past the end (${firstDepth - 1} Mines)`);
}

/** Resolves every Mine of `campaign` in file order. */
export function campaignMines(
  campaign: Campaign,
  themes?: Readonly<Record<string, Theme>>,
  allLadders?: ReadonlyMap<string, DeviceLadder>,
): MineDef[] {
  const total = campaign.lans.reduce((sum, l) => sum + (typeof l.mines === 'number' ? l.mines : l.mines.length), 0);
  return Array.from({ length: total }, (_, k) => campaignMine(campaign, k + 1, themes, allLadders));
}
