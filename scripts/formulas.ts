/**
 * Builds every computed table, inline value, and Table of Contents in docs/FORMULAS.md from the real game code.
 *
 *   npm run formulas              rewrite marked tables, values, and TOC in docs/FORMULAS.md in place (stock defaults)
 *   npm run formulas -- --stdout  print the TOC, all tables, and inline values as Markdown to stdout without modifying the file
 *
 * scripts/formulas.test.ts fails when a table, value, or TOC here doesn't match docs/FORMULAS.md, so after
 * retuning or editing headings, run `npm run formulas` to update the doc in place.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadConfig } from '@dmd/shared/node';
import {
  bufferCap,
  chipCount,
  chipsToUpgrade,
  COMBAT,
  combatOdds,
  CLOCK,
  lanLength,
  deviceRate,
  DIG_CURVE,
  digSeconds,
  PACING_TARGETS,
  dwarfPrice,
  ECONOMY,
  FLOATER,
  encryptedChipCount,
  firstDepthOfLan,
  bugChipCount,
  bugsAtLevel,
  BUG_SPAWN,
  GENERATOR_VERSION,
  hardwareFor,
  holeChance,
  MAX_BUG_LEVEL,
  MAX_PRODUCING_DEVICES,
  LAYOUT,
  buriedDeviceSize,
  multiRockReward,
  DEVICE_FOOTPRINT,
  FORK_FOOTPRINT,
  portSize,
  portWidth,
  ladder,
  LOOT,
  MINE_HEIGHT,
  MINE_WIDTH,
  PACE_SIM,
  UPDATES,
  commPortTechs,
  installConfig,
  currentConfig,
  modelAt,
  topTier,
  PRODUCING_KINDS,
  LADDERS_IN_USE,
  placeOf,
  COMM_PORT,
  commPortBandwidth,
  commPortCapacity,
  ROCK_CURVE,
  rockLevelCounts,
  rockMedian,
  encryptedMedian,
  rockSize,
  strikeDamage,
  byteLoot,
  type ProducingKind,
} from '../packages/shared/src/index.ts';

export interface Table {
  id: string;
  markdown: string;
}

const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const fmt3 = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 3 });
const pct = (x: number) => `${fmt(Math.round(x * 1000) / 10)}%`;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

function table(header: (string | number)[], rows: (string | number)[][]): string {
  const line = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

/** A table with one header row and one or more labelled value rows, columns along `xs`. */
function wide<T>(label: string, xs: T[], head: (x: T) => string | number, rows: [string, (x: T) => string | number][]) {
  return table([label, ...xs.map(head)], rows.map(([name, f]) => [name, ...xs.map(f)]));
}

/** Each LAN whose port width differs (LAN 1, LAN 2, then LAN 3 on). */
const portLans = () =>
  range(0, 2).map((c) => ({ c, label: c === 2 ? 'LAN 3 on' : `LAN ${c + 1}` }));

const KINDS = PRODUCING_KINDS;
const KIND_NAME: Record<ProducingKind, string> = { cpu: 'CPU', dram: 'DRAM', storage: 'Storage', vram: 'VRAM', coprocessor: 'Coprocessor' };

export function tables(): Table[] {
  const t: Table[] = [];
  const add = (id: string, markdown: string) => t.push({ id, markdown });

  // ── 1. Digging ──
  add(
    'dig-curve',
    table(
      ['Constant', 'Value', 'Meaning'],
      [
        ['`baseRockSize`', `${DIG_CURVE.baseRockSize} B`, 'Size of a Level 1 bit-rock'],
        ['`baseSeconds`', `${DIG_CURVE.baseSeconds} s`, 'Time for an L1 dwarf to dig a Level 1 rock alone'],
        ['`rockGrowth`', DIG_CURVE.rockGrowth, 'Size multiplier per rock Level'],
        ['`rockBend`', DIG_CURVE.rockBend, 'Extra size multiplier per rock Level, compounding (1 = plain exponential)'],
        ['`dwarfGrowth`', DIG_CURVE.dwarfGrowth, 'Strike multiplier per dwarf Level'],
        ['`strikeSeconds`', `${DIG_CURVE.strikeSeconds} s`, 'Time between Strikes'],
        ['`walkSeconds`', `${DIG_CURVE.walkSeconds} s`, 'Time for a dwarf to walk one cell'],
      ],
    ),
  );
  const duration = (s: number) => {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = Math.round(s % 60);
    return h ? `${h} h ${m} m` : m ? (sec ? `${m} m ${sec} s` : `${m} m`) : `${sec} s`;
  };
  add(
    'pacing',
    table(
      ['Dwarf', 'Rock', 'Target', 'digSeconds', 'Off by'],
      PACING_TARGETS.map(([d, r, target]) => {
        const got = digSeconds(d, r);
        const off = Math.round((got / target - 1) * 100);
        return [`L${d}`, `L${r}`, duration(target), duration(got), `${off > 0 ? '+' : off < 0 ? '−' : ''}${Math.abs(off)}%`];
      }),
    ),
  );
  add('rock-size', wide('r', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15], String, [['bytes', (r) => fmt(rockSize(r))]]));
  add('strike', wide('d', range(1, 9), String, [['B/Strike', (d) => fmt(strikeDamage(d))]]));
  add(
    'dig-grid',
    table(
      ['Dwarf \\ Rock', ...range(1, 10).map((r) => `L${r}`)],
      range(1, 8).map((d) => [`**L${d}**`, ...range(1, 10).map((r) => fmt(digSeconds(d, r)))]),
    ),
  );

  // ── 2. Dwarves ──
  let total = 0;
  const prices = range(0, 14).map((n) => {
    total += dwarfPrice(n);
    return { price: dwarfPrice(n), total };
  });
  add(
    'fork-price',
    wide('Dwarf #', range(1, 15), String, [
      ['Price', (k) => fmt(prices[k - 1]!.price)],
      ['Running total', (k) => fmt(prices[k - 1]!.total)],
    ]),
  );

  // ── 3. LANs ──
  add(
    'lan-length',
    wide('LAN', range(0, 4), (c) => `LAN ${c + 1}`, [
      ['Mines', (c) => lanLength(c)],
      ['Depths', (c) => `${firstDepthOfLan(c)}–${firstDepthOfLan(c) + lanLength(c) - 1}`],
    ]),
  );
  add(
    'mine-dimensions',
    table(
      ['Constant', 'Value', 'Meaning'],
      [
        ['`MINE_WIDTH`', MINE_WIDTH, 'Mine grid width in cells'],
        ['`MINE_HEIGHT`', MINE_HEIGHT, 'Mine grid height in cells'],
        ['`DEVICE_FOOTPRINT`', `${DEVICE_FOOTPRINT.w}×${DEVICE_FOOTPRINT.h}`, 'Producing Device footprint (`w × h`)'],
        ['`FORK_FOOTPRINT`', `${FORK_FOOTPRINT.w}×${FORK_FOOTPRINT.h}`, '`fork()` footprint (`w × h`)'],
      ],
    ),
  );

  // ── 4. Rock curve ──
  add(
    'rock-curve',
    table(
      ['Constant', 'Value', 'Meaning'],
      [
        ['`firstMedian`', ROCK_CURVE.firstMedian, 'Median of the very first Mine'],
        ['`perMine`', ROCK_CURVE.perMine, 'Rise per Mine within a LAN'],
        ['`handover`', ROCK_CURVE.handover, "A new LAN starts this far up the last one's first-to-last rise"],
        ['`encryptedMedianAbove`', ROCK_CURVE.encryptedMedianAbove, "Encrypted curve's first median sits this far above `firstMedian`"],
        ['`encryptedPerMineAbove`', ROCK_CURVE.encryptedPerMineAbove, "Encrypted curve's rise per Mine is this much more than `perMine`"],
      ],
    ),
  );
  const lastDepth = (c: number) => firstDepthOfLan(c) + lanLength(c) - 1;
  add(
    'medians',
    table(
      ['LAN', 'First Mine median', 'Last Mine median'],
      range(0, 3).map((c) => [
        `LAN ${c + 1} (depths ${firstDepthOfLan(c)}–${lastDepth(c)})`,
        fmt3(rockMedian(firstDepthOfLan(c))),
        fmt3(rockMedian(lastDepth(c))),
      ]),
    ),
  );
  add(
    'encrypted-medians',
    table(
      ['LAN', 'First Mine encrypted median', 'Last Mine encrypted median'],
      range(0, 3).map((c) => [
        `LAN ${c + 1} (depths ${firstDepthOfLan(c)}–${lastDepth(c)})`,
        fmt3(encryptedMedian(firstDepthOfLan(c))),
        fmt3(encryptedMedian(lastDepth(c))),
      ]),
    ),
  );
  const spreads: [string, number][] = [
    [`${fmt3(rockMedian(1))} (LAN 1 first)`, rockMedian(1)],
    [`${fmt3(rockMedian(2))} (LAN 1 second)`, rockMedian(2)],
    ...range(0, 2).map((c): [string, number] => [`${fmt3(rockMedian(lastDepth(c)))} (LAN ${c + 1} last)`, rockMedian(lastDepth(c))]),
  ];
  add(
    'spreads',
    table(
      ['Median', 'Spread'],
      spreads.map(([label, m]) => [label, rockLevelCounts(60, m).map(([l, n]) => `${l}: ${n}`).join(', ')]),
    ),
  );

  add(
    'multi-rock',
    table(
      ['Constant', 'Value', 'Meaning'],
      [['`multiRock`', LAYOUT.multiRock, "Share of its cells' rock Sizes a buried Device or port holds"]],
    ),
  );
  // Rocks' worth: a multi-rock's Size over one rock's, at a Level big enough that rounding vanishes.
  const worth = (size: number) => fmt(size / rockSize(20));
  add(
    'multi-rock-sizes',
    table(
      ['LAN', 'Device Footprint', "Device rocks' worth", 'Port width', "Port rocks' worth"],
      portLans().map(({ c, label }) => [
        label,
        `${DEVICE_FOOTPRINT.w}×${DEVICE_FOOTPRINT.h}`,
        worth(buriedDeviceSize(20, DEVICE_FOOTPRINT.w, DEVICE_FOOTPRINT.h)),
        portWidth(c),
        worth(portSize(20, portWidth(c))),
      ]),
    ),
  );

  // ── 5. Generation ──
  add(
    'holes',
    wide(
      'Row from bottom',
      range(0, MINE_HEIGHT - 1),
      (r) => (r === MINE_HEIGHT - 1 ? `${r} (top)` : String(r)),
      [['Hole chance', (r) => pct(holeChance(r))]],
    ),
  );
  // The roster, two species a Level, with what each Level pays when defeated.
  add(
    'bugs',
    table(
      ['Level', 'Bugs', 'Chips when defeated'],
      range(1, MAX_BUG_LEVEL).map((level) => [
        String(level),
        bugsAtLevel(level).map((b) => `${b.glyph} ${b.name}`).join(', '),
        String(bugChipCount(level)),
      ]),
    ),
  );

  // ── 6. Loot ──
  const s = LOOT.share;
  add(
    'loot-share',
    table(
      ['Kind', 'Share', 'Then picks'],
      [
        ['bytes', pct(s.bytes), '`byteLoot` below'],
        ['device', pct(s.device), "One of this Mine's producing Devices, evenly"],
        [
          'commPortTech',
          pct(s.commPortTech),
          `This Mine's start technology or the next one (the next only from depth ${LOOT.nextTechFromDepth}), evenly`,
        ],
        [
          'other',
          pct(s.other),
          `A producing model not in this Mine, at most ${LOOT.otherTierWindow} tiers above this Mine's model of that kind (any tier if the Mine has none of that kind). Falls back to bytes if there are none.`,
        ],
        ['duplex', pct(s.duplex), '1 Duplex chip'],
        ['cron', pct(s.cron), '1 cron job'],
      ],
    ),
  );
  add(
    'byte-loot',
    wide(
      'Rock Level ╲ Depth',
      [1, 4, 5, 12, 13, 28, 60],
      String,
      [1, 3, 5, 7, 9, 12].map((r): [string, (d: number) => string] => [`L${r}`, (d) => fmt(byteLoot(r, d))]),
    ),
  );
  // Rocks' worth: an uncover reward over one bytes rock's loot, at a Level where rounding vanishes.
  const lootWorth = (cells: number) => fmt(multiRockReward(20, cells, 1) / byteLoot(20, 1));
  const rewardAt: [number, number][] = [[5, 5], [9, 13], [12, 28]];
  add(
    'uncover-reward',
    table(
      ['Footprint', 'LAN', "Bytes rocks' worth", ...rewardAt.map(([r, d]) => `L${r}, depth ${d}`)],
      [
        [
          `${DEVICE_FOOTPRINT.w}×${DEVICE_FOOTPRINT.h}`,
          'All LANs',
          lootWorth(DEVICE_FOOTPRINT.w * DEVICE_FOOTPRINT.h),
          ...rewardAt.map(([r, d]) => fmt(multiRockReward(r, DEVICE_FOOTPRINT.w * DEVICE_FOOTPRINT.h, d))),
        ],
      ],
    ),
  );
  const { levelsPerChip } = LOOT;
  const bands = range(0, 4).map((k) => [k * levelsPerChip + 1, (k + 1) * levelsPerChip] as const);
  add(
    'chip-stacks',
    wide('Rock Level', bands, ([a, b]) => `${a}–${b}`, [
      ['Ordinary stack', ([a]) => `${chipCount(a, 1)} (${pct(LOOT.bonusChance)}: ${chipCount(a, 0)})`],
    ]),
  );
  // Encrypted bit-rock chips at representative Levels (level + chipsAboveLevel).
  const encLevels = [1, 3, 5, 7, 10, 15, 20];
  add(
    'encrypted-chips',
    wide('Rock Level', encLevels, (l) => `${l}`, [
      ['Chips', (l) => encryptedChipCount(l)],
    ]),
  );

  // ── 7. Devices ──
  add(
    'kind-rates',
    table(
      ['Kind', '`baseFillRate` (B/s at tier 0, L1)', 'Ladder length'],
      [
        ...KINDS.map((k) => [KIND_NAME[k], fmt(currentConfig().ladders[k]!.baseFillRate), ladder(k).length]),
        ['fork()', "0 (doesn't produce)", 'n/a'],
      ],
    ),
  );
  add(
    'device-output',
    table(
      ['Model', 'Tier', 'L1 B/s', 'L5 B/s', 'L10 B/s', 'Buffer at L1'],
      KINDS.flatMap((k) =>
        [0, 3, 6].map((tier) => {
          const m = modelAt(k, tier);
          return [m.name, tier, ...[1, 5, 10].map((l) => fmt(deviceRate(m, l))), `${fmt(bufferCap(m, 1))} B`];
        }),
      ),
    ),
  );
  let chips = 0;
  const steps = range(1, 12).map((l) => {
    chips += chipsToUpgrade(l);
    return { to: l + 1, need: chipsToUpgrade(l), total: chips };
  });
  add(
    'upgrade-cost',
    wide('To Level', steps, (x) => x.to, [
      ['Chips', (x) => fmt(x.need)],
      ['Running total from L1', (x) => fmt(x.total)],
    ]),
  );
  add(
    'theme-tiers',
    table(
      ['Theme', 'Type', 'Ladder', 'Tiers', '`firstMine`'],
      Object.values(currentConfig().themes).flatMap((theme) =>
        LADDERS_IN_USE.flatMap((k) => {
          const use = theme.devices[k];
          return use ? [[`\`${theme.id}\``, k === 'comm' ? 'Comm' : KIND_NAME[k], `\`${use.ladder}\``, `${use.tiers[0]}–${use.tiers[1]}`, use.firstMine ?? 0]] : [];
        }),
      ),
    ),
  );
  add(
    'hardware',
    table(
      ['Depth', 'Place', ...KINDS.map((k) => KIND_NAME[k])],
      [1, 3, 4, 5, 12, 13, 17, 24, 28].map((depth) => {
        const p = placeOf(depth);
        const models = hardwareFor(depth);
        return [
          depth,
          `LAN ${p.lan + 1} #${p.index + 1}`,
          ...KINDS.map((k) => {
            const m = models.find((x) => x.kind === k);
            if (!m) return 'n/a';
            return m.tier === topTier(k) ? `${m.name} (ladder end)` : m.name;
          }),
        ];
      }),
    ),
  );

  // ── 8. Comm ports ──
  const commLevels = [1, 2, 3, 4, 5, 6, 8, 10];
  /** One row per Comm Port Technology, one column per port Level in commLevels. */
  const byTier = (f: (level: number, tier: number) => number) =>
    table(
      ['Tier', 'Technology', ...commLevels.map((l) => `L${l}`)],
      commPortTechs().map((tech) => [tech.tier, tech.name, ...commLevels.map((l) => f(l, tech.tier))]),
    );
  add(
    'comm-port',
    table(
      ['Constant (`COMM_PORT`)', 'Value', 'Meaning'],
      [
        ['`capacityDivisor`', COMM_PORT.capacityDivisor, 'Comm port capacity is (Level + tier + 2) over this, rounded down'],
        ['`bandwidthGrowth`', COMM_PORT.bandwidthGrowth, 'Bandwidth multiplier per port Level'],
      ],
    ),
  );
  add('comm-port-capacity', byTier(commPortCapacity));
  add('comm-port-bandwidth', byTier(commPortBandwidth));
  add('comm-port-techs', table(['Tier', 'Technology', 'Speed', 'Chip id'], commPortTechs().map((t) => [t.tier, t.name, t.speed, `\`${t.id}\``])));

  // ── 10. Time ──
  add(
    'time',
    table(
      ['What', 'Value', 'Source'],
      [
        ['Game tick', `${CLOCK.tickMs} ms`, '`CLOCK.tickMs` in `packages/shared/src/clock.ts`'],
        [
          'Gap between ticks that counts as time away',
          `over ${CLOCK.maxCatchUpSeconds} s`,
          '`CLOCK.maxCatchUpSeconds` in `packages/shared/src/clock.ts`',
        ],
        [
          'Time away credited at once',
          `at most ${CLOCK.maxOfflineSeconds / 3600} h`,
          '`CLOCK.maxOfflineSeconds` in `packages/shared/src/clock.ts`',
        ],
        [
          'Welcome-back summary',
          `after more than ${CLOCK.welcomeBackSeconds / 60} min away`,
          '`CLOCK.welcomeBackSeconds` in `packages/shared/src/clock.ts`',
        ],
        ['Device fill drain after a collect', `${CLOCK.drainMs} ms (at once under reduced motion)`, '`CLOCK.drainMs` in `packages/shared/src/clock.ts`'],
        ['Floater on screen', `${FLOATER.seconds} s`, '`FLOATER.seconds` in `packages/shared/src/floater.ts`'],
        [
          'Floater rise while on screen',
          `${FLOATER.riseCells} of a cell's height`,
          '`FLOATER.riseCells` in `packages/shared/src/floater.ts`',
        ],
        ['Collect minimum', `${ECONOMY.minCollect} B`, '`ECONOMY.minCollect` in `packages/shared/src/devices.ts`'],
        ['Dev fast-forward', '`?speed=N` multiplies every tick, except held-key walking (real time); Dev mode only (`npm run dev`, or a server with `NODE_ENV=development`)', '`speedFromQuery` in `apps/client/src/state/simulation.ts`, passed to `initSimulation` at startup'],
      ],
    ),
  );

  const pace = (key: keyof typeof PACE_SIM) => `\`PACE_SIM.${key}\` in \`packages/shared/src/pace.ts\``;
  add(
    'pace-sim',
    table(
      ['Simulated player', 'Time', 'Source'],
      [
        ['Tap an Item', `${PACE_SIM.itemTapMs} ms`, pace('itemTapMs')],
        ['Collect a Buffer', `${PACE_SIM.collectMs} ms`, pace('collectMs')],
        ['fork() a dwarf', `${PACE_SIM.forkMs} ms`, pace('forkMs')],
        ['Upgrade a Device', `${PACE_SIM.upgradeMs} ms`, pace('upgradeMs')],
        ['Send a dwarf to a target, or to merge', `${PACE_SIM.sendMs} ms`, pace('sendMs')],
        ['Keep a moved-aside dwarf off its target', `${fmt(PACE_SIM.benchMs / 1000)} s`, pace('benchMs')],
        ['Stop a run ("did not finish") after', `${fmt(PACE_SIM.capSeconds / 3600)} h of game time`, pace('capSeconds')],
      ],
    ),
  );

  // ── 12. Combat ──
  add(
    'combat-params',
    table(
      ['Constant', 'Value', 'Meaning'],
      [
        ['`dieSides`', COMBAT.dieSides, 'Die sides (`dN`)'],
        ['`levelWeight`', COMBAT.levelWeight, 'Attacker bonus per Level over defender'],
        ['`fumbleMargin`', COMBAT.fumbleMargin, 'Fumble if total ≤ defender roll − `fumbleMargin`'],
        ['`advantage`', `${COMBAT.advantage} (${COMBAT.advantage ? 'on' : 'off'})`, 'Roll twice and keep higher when `1`'],
      ],
    ),
  );
  // Exact odds of each result by how many Levels the attacker has over the defender.
  add(
    'combat-odds',
    table(
      ['Attacker − defender Levels', 'Win', 'Hold', 'Fumble'],
      range(-4, 4).map((delta) => {
        const o = combatOdds(delta);
        return [delta > 0 ? `+${delta}` : delta < 0 ? `−${-delta}` : '0', pct(o.win), pct(o.hold), pct(o.fumble)];
      }),
    ),
  );

  return t;
}

export interface Value {
  id: string;
  value: string;
}

export interface RewriteResult {
  doc: string;
  updated: string[];
  updatedValues: string[];
  updatedToc: boolean;
}

const MARKER = /^<!-- ([\w-]+) -->$/;
const VAL_OPEN = /<!-- val:([\w-]+) -->/g;
const VAL_CLOSE = '<!-- /val -->';
const TOC_OPEN = '<!-- toc -->';
const TOC_CLOSE = '<!-- /toc -->';

function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} -]/gu, '')
    .replace(/ /g, '-');
}

/**
 * Extracts `##` and `###` headings from `doc` (ignoring fenced code blocks and `## Contents`)
 * and renders a nested Markdown Table of Contents with GitHub-compatible anchor slugs.
 */
export function buildToc(doc: string): string {
  const entries: string[] = [];
  const seenSlugs = new Set<string>();
  let fence: { char: string; len: number } | null = null;

  for (const rawLine of doc.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (fence === null) {
      const m = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (m) {
        fence = { char: m[1]![0]!, len: m[1]!.length };
        continue;
      }
    } else {
      if (new RegExp(`^ {0,3}${fence.char}{${fence.len},}[ \\t]*$`).test(line)) {
        fence = null;
      }
      continue;
    }

    const m = line.match(/^(#{2,3})[ \t]+(.+?)[ \t]*$/);
    if (!m) continue;

    const level = m[1]!.length;
    const text = m[2]!.trim();
    if (level === 2 && text === 'Contents') continue;

    const base = slugifyHeading(text);
    let slug = base;
    let n = 1;
    while (seenSlugs.has(slug)) {
      slug = `${base}-${n}`;
      n++;
    }
    seenSlugs.add(slug);

    entries.push(level === 2 ? `- [${text}](#${slug})` : `  - [${text}](#${slug})`);
  }

  return entries.join('\n');
}

function rewriteToc(doc: string): { doc: string; updatedToc: boolean } {
  const lines = doc.split('\n');
  const openIndices: number[] = [];
  const closeIndices: number[] = [];

  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === TOC_OPEN) openIndices.push(i);
    else if (lines[i] === TOC_CLOSE) closeIndices.push(i);
  }

  if (openIndices.length === 0 && closeIndices.length === 0) {
    return { doc, updatedToc: false };
  }
  if (openIndices.length > 1) {
    throw new Error(`Duplicate TOC marker: ${TOC_OPEN}`);
  }
  if (openIndices.length === 0 && closeIndices.length > 0) {
    throw new Error(`Unmatched TOC closing marker: ${TOC_CLOSE}`);
  }
  if (closeIndices.length > 1) {
    throw new Error(`Duplicate TOC closing marker: ${TOC_CLOSE}`);
  }
  if (closeIndices.length === 0 || closeIndices[0]! < openIndices[0]!) {
    throw new Error(`Unclosed TOC marker: ${TOC_OPEN}`);
  }

  const openIdx = openIndices[0]!;
  const closeIdx = closeIndices[0]!;
  const toc = buildToc(doc);
  const existing = lines.slice(openIdx + 1, closeIdx).join('\n');
  const updatedToc = existing !== toc;
  const middle = toc === '' ? [] : [toc];
  const nextDoc = [...lines.slice(0, openIdx + 1), ...middle, ...lines.slice(closeIdx)].join('\n');
  return { doc: nextDoc, updatedToc };
}

function rewriteInlineValues(doc: string, values: Value[]): { doc: string; updatedValues: string[] } {
  const byId = new Map(values.map((v) => [v.id, v.value]));
  const seen = new Set<string>();
  const updatedSet = new Set<string>();
  const updatedValues: string[] = [];

  let out = '';
  let cursor = 0;

  for (const match of doc.matchAll(VAL_OPEN)) {
    const id = match[1]!;
    const openStart = match.index!;
    if (openStart < cursor) continue;

    const openEnd = openStart + match[0].length;
    const closeStart = doc.indexOf(VAL_CLOSE, openEnd);
    if (closeStart < 0) {
      throw new Error(`Unclosed value marker: <!-- val:${id} -->`);
    }

    const nextOpen = doc.indexOf('<!-- val:', openEnd);
    if (nextOpen >= 0 && nextOpen < closeStart) {
      throw new Error(`Unclosed value marker: <!-- val:${id} -->`);
    }

    const target = byId.get(id);
    if (target === undefined) {
      throw new Error(`Unknown value marker: <!-- val:${id} -->`);
    }
    seen.add(id);

    const existing = doc.slice(openEnd, closeStart);
    if (existing !== target && !updatedSet.has(id)) {
      updatedSet.add(id);
      updatedValues.push(id);
    }

    out += doc.slice(cursor, openEnd) + target + VAL_CLOSE;
    cursor = closeStart + VAL_CLOSE.length;
  }

  out += doc.slice(cursor);

  const unused = values.filter((v) => !seen.has(v.id)).map((v) => v.id);
  if (unused.length > 0) {
    throw new Error(`Unused value generator(s): ${unused.join(', ')}`);
  }

  return { doc: out, updatedValues };
}

/**
 * Rewrites every `<!-- <id> -->` table, `<!-- val:<id> -->...<!-- /val -->` span, and
 * optional `<!-- toc -->...<!-- /toc -->` block in `doc` with the matching entries from
 * `generated`, `values`, and `buildToc(doc)`.
 * Throws if any table marker is duplicated/unknown/missing, any value marker is
 * unknown/unclosed/unused, or any TOC marker is unclosed/unmatched/duplicated.
 */
export function rewriteFormulasDoc(
  doc: string,
  generated: Table[],
  values: Value[] = [],
): RewriteResult {
  const byId = new Map(generated.map((t) => [t.id, t.markdown]));
  const lines = doc.split('\n');
  const out: string[] = [];
  const seen = new Set<string>();
  const updated: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    out.push(line);
    const id = line.match(MARKER)?.[1];
    if (!id || id === 'toc') continue;

    if (seen.has(id)) throw new Error(`Duplicate table marker: <!-- ${id} -->`);
    seen.add(id);

    const markdown = byId.get(id);
    if (markdown === undefined) throw new Error(`Unknown table marker: <!-- ${id} -->`);

    let end = i + 1;
    while (end < lines.length && lines[end]!.startsWith('|')) end++;
    const existing = lines.slice(i + 1, end).join('\n');
    if (existing !== markdown) updated.push(id);
    out.push(markdown);
    i = end - 1;
  }

  const missing = generated.filter((t) => !seen.has(t.id)).map((t) => t.id);
  if (missing.length > 0) throw new Error(`Missing table marker(s): ${missing.join(', ')}`);

  const withValues = rewriteInlineValues(out.join('\n'), values);
  const withToc = rewriteToc(withValues.doc);
  return {
    doc: withToc.doc,
    updated,
    updatedValues: withValues.updatedValues,
    updatedToc: withToc.updatedToc,
  };
}

export function values(): Value[] {
  const procedural = currentConfig().lans;
  return [
    { id: 'generator-version', value: String(GENERATOR_VERSION) },
    { id: 'procedural-lans', value: procedural.map((l) => `${l.theme} (${l.mines})`).join(', ') },
    { id: 'encrypted-per-mine', value: String(LOOT.encrypted.perMine) },
    { id: 'encrypted-clear-bottom', value: String(LOOT.encrypted.clearBottom) },
    { id: 'encrypted-max-per-row', value: String(LOOT.encrypted.maxPerRow) },
    {
      id: 'encrypted-max-total',
      value: String((MINE_HEIGHT - LOOT.encrypted.clearBottom) * LOOT.encrypted.maxPerRow),
    },
    { id: 'encrypted-eligible-max-row', value: String(MINE_HEIGHT - LOOT.encrypted.clearBottom - 1) },
    { id: 'layout-jitter-chance', value: String(LAYOUT.jitterChance) },
    { id: 'layout-jitter-rows', value: String(LAYOUT.jitterRows) },
    { id: 'layout-clear-top', value: String(LAYOUT.clearTop) },
    { id: 'layout-clear-bottom', value: String(LAYOUT.clearBottom) },
    { id: 'layout-multi-rock', value: String(LAYOUT.multiRock) },
    { id: 'bug-spawn-clear-bottom', value: String(BUG_SPAWN.clearBottom) },
    { id: 'economy-min-collect', value: String(ECONOMY.minCollect) },
    { id: 'max-producing-devices', value: String(MAX_PRODUCING_DEVICES) },
    { id: 'updates-check-minutes', value: String(UPDATES.checkMinutes) },
    { id: 'updates-mismatch-wait-seconds', value: String(UPDATES.mismatchWaitSeconds) },
  ];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const stdout = args.includes('--stdout');
  const docIndex = args.indexOf('--doc');
  const docTarget: string | URL =
    docIndex >= 0 && args[docIndex + 1] ? args[docIndex + 1]! : new URL('../docs/FORMULAS.md', import.meta.url);

  // Ignore local DMD_* and CONFIG_DIR overrides so stock defaults are always written.
  installConfig(loadConfig({}));

  if (stdout) {
    try {
      const docText = readFileSync(docTarget, 'utf8');
      console.log(`${TOC_OPEN}\n${buildToc(docText)}\n${TOC_CLOSE}\n`);
      for (const { id, markdown } of tables()) console.log(`<!-- ${id} -->\n${markdown}\n`);
      for (const { id, value } of values()) console.log(`<!-- val:${id} -->${value}<!-- /val -->`);
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
  } else {
    try {
      const before = readFileSync(docTarget, 'utf8');
      const { doc: after, updated, updatedValues, updatedToc } = rewriteFormulasDoc(before, tables(), values());
      if (updated.length === 0 && updatedValues.length === 0 && !updatedToc) {
        console.log('docs/FORMULAS.md: all tables, values, and TOC already up to date');
      } else {
        writeFileSync(docTarget, after);
        if (updatedToc) {
          console.log('docs/FORMULAS.md: updated Table of Contents');
        }
        if (updated.length > 0) {
          console.log(`docs/FORMULAS.md: updated ${updated.length} table(s): ${updated.join(', ')}`);
        }
        if (updatedValues.length > 0) {
          console.log(`docs/FORMULAS.md: updated ${updatedValues.length} value(s): ${updatedValues.join(', ')}`);
        }
      }
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
  }
}
