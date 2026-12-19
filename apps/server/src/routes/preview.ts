import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Hono } from 'hono';
import { BUGS, MINE_HEIGHT, MINE_WIDTH, placeDevice, type Block, type Glyph, type Theme } from '@dmd/shared';

const GENERIC_FONTS = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'math', 'emoji', 'fangsong',
  'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded',
]);

const family = (name: string) => (GENERIC_FONTS.has(name) ? name : `'${name}'`);

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const UNIFONT_CSS_PATH = resolve(import.meta.dirname, '../../../client/src/fonts/unifont.css');
const UNIFONT_CSS = existsSync(UNIFONT_CSS_PATH) ? readFileSync(UNIFONT_CSS_PATH, 'utf8') : '';

const NOTO_EMOJI_DIR = resolve(import.meta.dirname, '../../../../node_modules/@fontsource/noto-emoji');
const NOTO_EMOJI_CSS_PATH = resolve(NOTO_EMOJI_DIR, 'index.css');
const NOTO_EMOJI_FILES_DIR = resolve(NOTO_EMOJI_DIR, 'files');
const NOTO_EMOJI_CSS = existsSync(NOTO_EMOJI_CSS_PATH)
  ? readFileSync(NOTO_EMOJI_CSS_PATH, 'utf8').replaceAll('url(./files/', 'url(/preview/noto-emoji/')
  : '';
const NOTO_EMOJI_FILE_RE = /^noto-emoji-\d+-400-normal\.(woff2?)$/;

/** Full-width (16×16) Unifont bug glyphs that must not be 2× stretched. */
const UNIFONT_WIDE_GLYPHS = new Set(['⍼', '⦸', '⤼', '♲', '⩶']);

function glyphChar(g: Glyph): string {
  return typeof g === 'string' ? g : g.ch;
}

function glyphClasses(g: Glyph, base: string): string {
  const parts = [base];
  if (UNIFONT_WIDE_GLYPHS.has(glyphChar(g))) parts.push('glyph-wide');
  if (typeof g !== 'string') {
    if (g.ink) parts.push(`glyph-ink-${g.ink}`);
    if (g.bg) parts.push(`glyph-bg-${g.bg}`);
  }
  return parts.join(' ');
}

function renderGlyph(g: Glyph, extraClass = ''): string {
  const cls = glyphClasses(g, extraClass ? `glyph ${extraClass}` : 'glyph');
  return `<span class="${esc(cls)}">${esc(glyphChar(g))}</span>`;
}

function resolveThemeAndPalette(
  themes: Readonly<Record<string, Theme>>,
  themeId: string | undefined,
  paletteParam: string | undefined,
): { theme: Theme; paletteIndex: number } | null {
  const list = Object.values(themes);
  const id = themeId?.trim() || list[0]?.id;
  if (!id) return null;
  const theme = themes[id];
  if (!theme) return null;
  const count = theme.palettes?.length ?? 0;
  const parsed = paletteParam ? Number.parseInt(paletteParam, 10) : 0;
  const paletteIndex = count > 0 && Number.isFinite(parsed) && parsed >= 0 ? parsed % count : 0;
  return { theme, paletteIndex };
}

function renderVarsCss(theme: Theme, paletteIndex: number): string {
  const palette = theme.palettes?.[paletteIndex] ?? {};
  const inks = { ...theme.inks, ...palette };
  const inkVars = Object.entries(inks)
    .map(([name, colour]) => `  --ink-${name}: ${colour};`)
    .join('\n');
  const fontStack = [...theme.font.map(family), 'monospace'].join(', ');
  const fontFace = family(theme.font[0] ?? 'monospace');
  const inkClasses = Object.keys(inks)
    .map((name) => `.glyph-ink-${name} { color: var(--ink-${name}); }\n.glyph-bg-${name} { background: var(--ink-${name}); }`)
    .join('\n');

  return `:root, .theme-${theme.id} {\n${inkVars}\n  --font: ${fontStack};\n  --font-face: ${fontFace};\n}\n${inkClasses}\n`;
}

const PREVIEW_CSS = `
:root {
  --bg: #121118;
  --panel: #1f1d2a;
  --panel-2: #2b2839;
  --text: #ece8f4;
  --muted: #a39db3;
  --gold: #f2b84b;
  --select: #7fd8ff;
  color-scheme: dark;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 16px;
  background: #111;
  color: #eee;
  font-family: system-ui, sans-serif;
}
.preview-nav {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-bottom: 16px;
  padding: 10px 12px;
  background: #1c1c1c;
  border: 1px solid #333;
  border-radius: 6px;
}
.preview-nav a {
  color: #9cdcfe;
  text-decoration: none;
  padding: 4px 8px;
  border: 1px solid #444;
  border-radius: 4px;
  font-size: 13px;
  white-space: nowrap;
}
.preview-nav a.active {
  background: #2d4f67;
  color: #fff;
  border-color: #6cb6ff;
}
.preview-mines {
  display: flex;
  flex-wrap: wrap;
  gap: 24px;
  align-items: flex-start;
}
.preview-panel {
  --ink: var(--text);
  --ink-dim: color-mix(in srgb, var(--ink) 40%, transparent);
  background: var(--rock-dark, var(--bg));
  border-radius: 12px;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: var(--ink);
  font-family: var(--font, monospace);
}
.preview-panel h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  padding: 0 4px;
}
.mine {
  position: relative;
  width: 432px;
  max-width: 100%;
}
.footprint, .device-fill {
  position: absolute;
  pointer-events: none;
}
.mine-grid {
  display: grid;
  grid-template-columns: repeat(10, 1fr);
  gap: 0;
  line-height: 1;
  user-select: none;
}
.wall, .cell {
  position: relative;
  aspect-ratio: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  container-type: size;
  color: var(--ink);
}
.wall .glyph, .cell:not(.cell-label) .glyph, .dwarf .glyph {
  display: inline-block;
  font-size: 100cqh;
  line-height: 1;
  transform: scaleX(2);
}
.wall { color: var(--ink-dim); }
.wall-port, .wall-entry { color: var(--ink); }
.wall .glyph.port-label {
  transform: none;
  font-size: min(34cqh, calc(180cqw / var(--chars, 4)));
  letter-spacing: -0.02em;
  white-space: nowrap;
  color: var(--ink);
}
.wall .glyph.port-label-stack, .wall .glyph.port-label-big {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
}
.wall .glyph.port-label-big {
  font-size: min(48cqh, calc(170cqw / var(--chars, 4)));
}
.chars-3 { --chars: 3; }
.chars-4 { --chars: 4; }
.chars-5 { --chars: 5; }
.chars-6 { --chars: 6; }
.corner {
  position: absolute;
  top: 0;
  right: 1px;
  font-size: 25cqh;
  line-height: 1;
  color: var(--ink);
}
.cell { color: var(--ink-dim); }
.cell-lit { color: var(--ink); }
.cell-item .glyph { color: var(--gold); }
.item, .bug {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  background: none;
  font-size: inherit;
  color: inherit;
  font-family: inherit;
}
@property --fill { syntax: '<number>'; inherits: false; initial-value: 0; }
.cell-hardware { color: var(--ink); }
.device-fill {
  background: linear-gradient(
    to top,
    color-mix(in srgb, var(--ink) 20%, transparent) calc(var(--fill) * 100%),
    color-mix(in srgb, var(--ink) 10%, transparent) 0
  );
}
.device-fill-m1-cpu { left: 10%; top: calc(3 / 14 * 100%); width: 20%; height: calc(2 / 14 * 100%); --fill: 0.65; }
.device-fill-m1-ram { left: 70%; top: calc(6 / 14 * 100%); width: 20%; height: calc(2 / 14 * 100%); --fill: 1; }
.device-fill-m1-disk { left: 10%; top: calc(9 / 14 * 100%); width: 20%; height: calc(2 / 14 * 100%); --fill: 0.35; }
.device-fill-m2-copro { left: 70%; top: calc(8 / 14 * 100%); width: 20%; height: calc(2 / 14 * 100%); --fill: 0.5; }
.device-fill-m2-vram { left: 10%; top: calc(8 / 14 * 100%); width: 20%; height: calc(2 / 14 * 100%); --fill: 0.75; }
.cell-label .glyph {
  font-size: 34cqh;
  letter-spacing: -0.02em;
  line-height: 32cqh;
  text-align: center;
}
.cell-device-mark { --mark-size: 100cqh; }
.cell-device-mark .glyph {
  display: inline-block;
  font-family: 'DMD Unifont', 'Noto Emoji', monospace;
  font-variant-emoji: text;
  font-size: var(--mark-size);
  line-height: 1;
  letter-spacing: 0;
  transform: scaleX(2);
}
.cell-device-mark-square .glyph { transform: none; }
.cell-device-mark-small { --mark-size: 180cqh; }
.cell-device-mark-small .glyph { transform: none; }
.cell-hardware.cell-unaffordable { color: var(--ink-dim); }
.cell-full .glyph { animation: pulse 4s ease-in-out infinite; }
.dig-bar {
  position: absolute;
  top: 0;
  left: 0;
  height: 10%;
  background: var(--ink);
  z-index: 2;
  pointer-events: none;
}
.dig-bar-half { width: 55%; }
.tiny {
  position: absolute;
  right: 1px;
  bottom: 0;
  font-size: 30cqh;
  line-height: 1;
  padding: 0 0.15em;
  background: var(--tiny-bg, var(--rock-dark, var(--bg)));
  z-index: 1;
}
.dwarf {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  background: none;
  color: var(--ink);
  font-size: inherit;
  z-index: 1;
}
.dwarf-frames { position: absolute; inset: 0; }
.dwarf-frame {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
}
.dwarf-frame-on { opacity: 1; }
.dwarf-selected .dwarf-frames { animation: blink 1.2s ease-in-out infinite; }
@keyframes blink { 0%, 35%, 100% { opacity: 1; } 50%, 85% { opacity: 0.1; } }
@keyframes pulse { 0%, 50%, 100% { opacity: 1; } 75% { opacity: 0.45; } }
@media (prefers-reduced-motion: reduce) {
  .cell-full .glyph { animation: none; }
  .dwarf-selected .dwarf-frames { animation: none; }
}
`;

function wallCell(content: string, extraClass = '', title = ''): string {
  const cls = extraClass ? `wall ${extraClass}` : 'wall';
  const titleAttr = title ? ` title="${esc(title)}"` : '';
  return `<div class="${cls}"${titleAttr}>${content}</div>`;
}

function mineCell(content: string, extraClass = '', title = '', extraAttrs = ''): string {
  const cls = extraClass ? `cell ${extraClass}` : 'cell';
  const titleAttr = title ? ` title="${esc(title)}"` : '';
  return `<div class="${cls}"${titleAttr}${extraAttrs}>${content}</div>`;
}

function dwarfButton(theme: Theme, level: number, state: 'idle' | 'mining' | 'selected'): string {
  const frames = theme.glyphs.dwarf;
  const active = state === 'mining' ? 1 % frames.length : 0;
  const cls = state === 'idle' ? 'dwarf' : `dwarf dwarf-${state}`;
  const frameHtml = frames
    .map((g, i) => `<span class="dwarf-frame${i === active ? ' dwarf-frame-on' : ''}">${renderGlyph(g)}</span>`)
    .join('');
  return `<button type="button" class="${cls}"><span class="dwarf-frames">${frameHtml}</span><small class="tiny">${level}</small></button>`;
}

function emptyGrid(): string[][] {
  return Array.from({ length: MINE_HEIGHT }, () => Array.from({ length: MINE_WIDTH }, () => mineCell('')));
}

function hwLabel(text: string, title: string, extra = ''): string {
  return mineCell(`<span class="glyph">${esc(text)}</span>`, `cell-hardware cell-lit cell-label${extra ? ` ${extra}` : ''}`, title);
}

function hwGlyph(gl: Glyph, title: string, tiny?: string | number, extra = ''): string {
  const tinyClass = tiny === '⟳' ? 'tiny tiny-cron' : 'tiny';
  return mineCell(
    `${renderGlyph(gl)}${tiny !== undefined ? `<small class="${tinyClass}">${esc(String(tiny))}</small>` : ''}`,
    `cell-hardware cell-lit${extra ? ` ${extra}` : ''}`,
    title,
  );
}

/** Lay a 2×2 Device into the preview grid using the canonical shared `placeDevice` role mapping. */
function placePreviewDevice(
  grid: string[][],
  x: number,
  y: number,
  cells: { upgrade: string; collect: string; labels: [string, string] },
): void {
  const blocks: Block[] = Array.from({ length: MINE_WIDTH * MINE_HEIGHT }, () => ({ kind: 'empty' }));
  placeDevice(blocks, { id: 0, model: '', x, y, w: 2, h: 2, buried: false, level: 1, size: 1 });
  for (let row = y; row < y + 2; row++) {
    for (let col = x; col < x + 2; col++) {
      const b = blocks[row * MINE_WIDTH + col];
      if (b?.kind !== 'device') continue;
      if (b.role === 'upgrade') grid[row]![col] = cells.upgrade;
      else if (b.role === 'collect') grid[row]![col] = cells.collect;
      else grid[row]![col] = cells.labels[b.label] ?? '';
    }
  }
}

function renderMineGrid(theme: Theme, topWalls: string[], grid: string[][], bottomWalls: string[]): string {
  const g = theme.glyphs;
  const out: string[] = [];
  out.push(wallCell(renderGlyph(g.wall.tl)));
  out.push(...topWalls);
  out.push(wallCell(renderGlyph(g.wall.tr)));
  for (let y = 0; y < MINE_HEIGHT; y++) {
    out.push(wallCell(renderGlyph(g.wall.v)));
    out.push(...grid[y]!);
    out.push(wallCell(renderGlyph(g.wall.v)));
  }
  out.push(wallCell(renderGlyph(g.wall.bl)));
  out.push(...bottomWalls);
  out.push(wallCell(renderGlyph(g.wall.br)));
  return out.join('\n          ');
}

type RockWear = 0 | 1 | 2;

const WEAR_LABELS: Record<RockWear, string> = {
  0: 'untouched',
  1: 'partly dug',
  2: 'nearly dug out',
};

function previewRock(
  theme: Theme,
  wear: RockWear,
  level: number,
  options: { encrypted?: boolean; lit?: boolean; digBar?: boolean } = {},
): string {
  const { encrypted = false, lit = false, digBar = false } = options;
  const glyphs = encrypted ? theme.glyphs.encrypted : theme.glyphs.rock;
  const glyph = glyphs[wear] ?? glyphs[0]!;
  const kind = encrypted ? 'Encrypted bit-rock' : 'Bit-rock';
  return mineCell(
    `${renderGlyph(glyph)}<small class="tiny">${level}</small>${digBar ? '<span class="dig-bar dig-bar-half"></span>' : ''}`,
    lit ? 'cell-rock cell-lit' : 'cell-rock',
    `${kind}, Level ${level} — ${WEAR_LABELS[wear]}`,
  );
}

function renderMineOne(theme: Theme): string {
  const g = theme.glyphs;
  const rock = (wear: RockWear, level: number, lit = false, digBar = false) =>
    previewRock(theme, wear, level, { lit, digBar });
  const enc = (wear: RockWear, level: number, lit = false) =>
    previewRock(theme, wear, level, { encrypted: true, lit });
  const item = (title = 'Chips') =>
    mineCell(`<button type="button" class="item">${renderGlyph(g.item)}</button>`, 'cell-item cell-lit', title);

  // Top wall (8 interior cols): open 3-wide Comm port at x=2..4 framed by gapL/gapR
  const topWalls = [
    wallCell(renderGlyph(g.wall.h)),
    wallCell(renderGlyph(g.gapL)),
    wallCell(
      '<span class="glyph port-label port-label-stack chars-6"><span>RS-232</span><span>9600</span></span><span class="corner">⇅</span>',
      'wall-port wall-port-open',
      'Comm port: RS-232 9600',
    ),
    wallCell('<span class="glyph port-label port-label-big chars-3">1/3</span>', 'wall-port wall-port-open', 'Comm port capacity'),
    wallCell('<span class="glyph port-label port-label-big chars-3">≤L3</span>', 'wall-port wall-port-open', 'Comm port bandwidth'),
    wallCell(renderGlyph(g.gapR)),
    wallCell(renderGlyph(g.wall.h)),
    wallCell(renderGlyph(g.wall.h)),
  ];

  const grid = emptyGrid();

  // Row 0: rocks + encrypted rocks + open path under Comm port
  grid[0]![0] = rock(0, 1);
  grid[0]![1] = rock(1, 2, true);
  grid[0]![2] = mineCell(dwarfButton(theme, 1, 'idle'), 'cell-lit', 'Dwarf idle');
  grid[0]![5] = enc(0, 2, true);
  grid[0]![6] = rock(0, 3);
  grid[0]![7] = rock(0, 3);

  // Row 1: rocks across wear states, encrypted wear states, active dig bar + mining dwarf
  grid[1]![0] = rock(2, 1, true, true);
  grid[1]![1] = mineCell(dwarfButton(theme, 2, 'mining'), 'cell-lit', 'Dwarf mining');
  grid[1]![3] = item('A chip');
  grid[1]![4] = enc(1, 2, true);
  grid[1]![5] = enc(2, 3, true);
  grid[1]![6] = rock(1, 3, true);
  grid[1]![7] = rock(0, 4);

  // Rows 2-3: 2x2 CPU (x=0..1) + 2x2 buried Device (x=6..7)
  placePreviewDevice(grid, 0, 2, {
    upgrade: hwGlyph(g.upgrade, 'Upgrade CPU (Level 2)', 2),
    collect: hwGlyph(g.collect, 'Collect 13 B'),
    labels: [hwLabel('⚙', 'Intel 4004', 'cell-device-mark cell-device-mark-square'), hwLabel('4004', 'Intel 4004')],
  });
  grid[2]![3] = rock(1, 2, true);
  grid[3]![4] = rock(0, 2);
  placePreviewDevice(grid, 6, 2, {
    upgrade: mineCell(`${renderGlyph(g.rock[0]!)}<small class="tiny">3</small>`, 'cell-buried cell-lit', 'Buried hardware, Level 3'),
    collect: mineCell(renderGlyph(g.rock[1]!), 'cell-buried cell-lit', 'Buried hardware, Level 3'),
    labels: [
      mineCell(renderGlyph(g.rock[0]!), 'cell-buried', 'Buried hardware, Level 3'),
      mineCell(renderGlyph(g.rock[0]!), 'cell-buried', 'Buried hardware, Level 3'),
    ],
  });

  // Row 4: scattered rocks & item
  grid[4]![1] = item('16 B');
  grid[4]![2] = rock(2, 2, true);
  grid[4]![5] = enc(0, 3, true);
  grid[4]![6] = rock(1, 3, true);

  // Rows 5-6: 2x2 RAM (x=6..7)
  grid[5]![0] = rock(0, 2);
  grid[5]![1] = rock(1, 2, true);
  grid[5]![4] = mineCell(dwarfButton(theme, 2, 'selected'), 'cell-lit', 'Dwarf selected');
  grid[6]![0] = rock(0, 2);
  grid[6]![2] = enc(1, 2, true);
  placePreviewDevice(grid, 6, 5, {
    upgrade: hwGlyph(g.upgrade, 'Upgrade RAM (Level 3)', 3),
    collect: hwGlyph(g.collect, 'Collect 64 B (full)', undefined, 'cell-full'),
    labels: [hwLabel('▤', '64 kB DRAM', 'cell-device-mark cell-device-mark-small'), hwLabel('64kB', '64 kB DRAM')],
  });

  // Row 7: breather
  grid[7]![3] = rock(2, 1, true);
  grid[7]![4] = item('A chip');

  // Rows 8-9: 2x2 DISK (x=0..1, automated)
  placePreviewDevice(grid, 0, 8, {
    upgrade: hwGlyph(g.upgrade, 'Upgrade DISK (Level 1)', 1),
    collect: hwGlyph(g.collect, 'Automated DISK', '⟳'),
    labels: [hwLabel('DISK', '5¼″ Floppy'), hwLabel('5¼″ FD', '5¼″ Floppy')],
  });
  grid[8]![4] = rock(0, 1);
  grid[9]![5] = rock(1, 1, true);

  // Rows 10-11: 2x2 fork() (x=6..7) + Entry path at x=3
  grid[10]![2] = rock(2, 1, true);
  placePreviewDevice(grid, 6, 10, {
    upgrade: hwGlyph(g.upgrade, 'Upgrade fork() (Level 1)', 1),
    collect: hwGlyph(g.spawn, 'Spawn a dwarf'),
    labels: [hwLabel('🯅', 'fork()', 'cell-device-mark cell-device-mark-square'), hwLabel('63 B', 'fork()')],
  });

  const bottomWalls = [
    wallCell(renderGlyph(g.wall.h)),
    wallCell(renderGlyph(g.wall.h)),
    wallCell(renderGlyph(g.gapL)),
    wallCell('<span class="glyph"> </span>', 'wall-entry', 'Entry'),
    wallCell(renderGlyph(g.gapR)),
    wallCell(renderGlyph(g.wall.h)),
    wallCell(renderGlyph(g.wall.h)),
    wallCell(renderGlyph(g.wall.h)),
  ];

  return `
    <section class="preview-panel level theme-${esc(theme.id)}">
      <h2>Mine 1: Gameplay Mine — Devices, Rocks, Dwarves &amp; Comm Port</h2>
      <div class="mine">
        <div class="device-fill device-fill-m1-cpu"></div>
        <div class="device-fill device-fill-m1-ram"></div>
        <div class="device-fill device-fill-m1-disk"></div>
        <div class="mine-grid">
          ${renderMineGrid(theme, topWalls, grid, bottomWalls)}
        </div>
      </div>
    </section>
  `;
}

function renderMineTwo(theme: Theme): string {
  const g = theme.glyphs;
  const rock = (wear: RockWear, level: number, lit = false) =>
    previewRock(theme, wear, level, { lit });
  const enc = (wear: RockWear, level: number) =>
    previewRock(theme, wear, level, { encrypted: true, lit: true });

  // Top wall: 2-wide buried Comm port (x=1..2) + 2-wide open USB port (x=5..6)
  const topWalls = [
    wallCell(renderGlyph(g.gapL)),
    wallCell(renderGlyph(g.portBuried), 'wall-port', 'Buried Comm port'),
    wallCell(`${renderGlyph(g.portBuried)}<small class="tiny">4</small>`, 'wall-port', 'Buried Comm port, Level 4'),
    wallCell(renderGlyph(g.gapR)),
    wallCell(renderGlyph(g.gapL)),
    wallCell('<span class="glyph port-label chars-4">USB</span>', 'wall-port wall-port-open', 'USB port'),
    wallCell('<span class="glyph port-label chars-4"> </span>', 'wall-port wall-port-open', 'USB port'),
    wallCell(renderGlyph(g.gapR)),
  ];

  const grid = emptyGrid();

  // Row 0: rock cap
  for (let x = 0; x < MINE_WIDTH; x++) {
    if (x !== 5) grid[0]![x] = rock(x % 2 === 0 ? 0 : 1, 3, x === 4 || x === 6);
  }

  // Rows 1, 3, 5: all 18 Bug species (6 per row, x=1..6)
  const bugRows = [1, 3, 5] as const;
  for (let r = 0; r < bugRows.length; r++) {
    const y = bugRows[r]!;
    grid[y]![0] = rock(0, 4);
    for (let col = 0; col < 6; col++) {
      const bug = BUGS[r * 6 + col]!;
      const bugGlyph: Glyph = g.bugs?.[bug.id] ?? bug.glyph;
      grid[y]![col + 1] = mineCell(
        `<button type="button" class="bug">${renderGlyph(bugGlyph)}<small class="tiny">${bug.level}</small></button>`,
        'cell-bug cell-lit',
        `${bug.name} (L${bug.level})`,
        ` data-bug-id="${esc(bug.id)}"`,
      );
    }
    grid[y]![7] = rock(0, 4);
  }

  // Rows 2 & 4: breather rows with rocks & items
  grid[2]![0] = enc(0, 3);
  grid[2]![3] = rock(2, 2, true);
  grid[2]![7] = enc(1, 3);
  grid[4]![0] = rock(1, 3, true);
  grid[4]![4] = mineCell(`<button type="button" class="item">${renderGlyph(g.item)}</button>`, 'cell-item cell-lit', 'A chip');
  grid[4]![7] = rock(0, 3);

  // Rows 7-8: 2x2 VRAM Device (x=0..1) + 2x2 COPRO Device (x=6..7) + rocks
  placePreviewDevice(grid, 0, 7, {
    upgrade: hwGlyph(g.upgrade, 'Upgrade VRAM (Level 2)', 2),
    collect: hwGlyph(g.collect, 'Collect 24 B'),
    labels: [hwLabel('▦', '16 kB CGA VRAM', 'cell-device-mark cell-device-mark-small'), hwLabel('16kB CGA', '16 kB CGA VRAM')],
  });
  grid[7]![3] = rock(0, 2);
  grid[7]![2] = enc(2, 2);
  placePreviewDevice(grid, 6, 7, {
    upgrade: hwGlyph(g.upgrade, 'Upgrade COPRO (Level 2)', 2),
    collect: hwGlyph(g.collect, 'Collect 42 B'),
    labels: [hwLabel('⛮', '8087 Coprocessor', 'cell-device-mark cell-device-mark-square'), hwLabel('8087', '8087 Coprocessor')],
  });

  // Rows 10-11: unaffordable fork() (x=0..1) + idle dwarf near Entry (x=4)
  placePreviewDevice(grid, 0, 10, {
    upgrade: hwGlyph(g.upgrade, 'Upgrade fork() (Level 1)', 1),
    collect: hwGlyph(g.spawn, 'Spawn a dwarf'),
    labels: [hwLabel('🯅', 'fork()', 'cell-device-mark cell-device-mark-square'), hwLabel('1.2 kB', 'fork() (unaffordable)', 'cell-unaffordable')],
  });
  grid[11]![4] = mineCell(dwarfButton(theme, 1, 'idle'), 'cell-lit', 'Dwarf idle');

  const bottomWalls = [
    wallCell(renderGlyph(g.wall.h)),
    wallCell(renderGlyph(g.wall.h)),
    wallCell(renderGlyph(g.wall.h)),
    wallCell(renderGlyph(g.gapL)),
    wallCell('<span class="glyph"> </span>', 'wall-entry', 'Entry'),
    wallCell(renderGlyph(g.gapR)),
    wallCell(renderGlyph(g.wall.h)),
    wallCell(renderGlyph(g.wall.h)),
  ];

  return `
    <section class="preview-panel level theme-${esc(theme.id)}">
      <h2>Mine 2: All 18 Bug Species &amp; Buried/USB Ports</h2>
      <div class="mine">
        <div class="device-fill device-fill-m2-vram"></div>
        <div class="device-fill device-fill-m2-copro"></div>
        <div class="mine-grid">
          ${renderMineGrid(theme, topWalls, grid, bottomWalls)}
        </div>
      </div>
    </section>
  `;
}

function renderHtml(themes: Readonly<Record<string, Theme>>, theme: Theme, paletteIndex: number): string {
  const themeLinks = Object.values(themes)
    .map((t) => {
      const active = t.id === theme.id ? ' class="active"' : '';
      return `<a href="/preview?theme=${encodeURIComponent(t.id)}&amp;palette=0"${active}>${esc(t.name)} (${esc(t.id)})</a>`;
    })
    .join('\n      ');

  const paletteCount = theme.palettes?.length ?? 0;
  const paletteLinks =
    paletteCount > 0
      ? Array.from({ length: paletteCount }, (_, i) => {
          const active = i === paletteIndex ? ' class="active"' : '';
          return `<a href="/preview?theme=${encodeURIComponent(theme.id)}&amp;palette=${i}"${active}>Palette ${i}</a>`;
        }).join('\n      ')
      : '';

  const varsHref = `/preview/vars.css?theme=${encodeURIComponent(theme.id)}&amp;palette=${paletteIndex}`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Theme Preview: ${esc(theme.name)}</title>
  <link rel="stylesheet" href="/preview/unifont.css">
  <link rel="stylesheet" href="/preview/noto-emoji.css">
  <link rel="stylesheet" href="/preview/preview.css">
  <link rel="stylesheet" href="/themes/all.css">
  <link rel="stylesheet" href="${varsHref}">
</head>
<body>
  <nav class="preview-nav">
    <strong>Themes:</strong>
    ${themeLinks}
    ${paletteLinks ? `<strong>Palettes:</strong> ${paletteLinks}` : ''}
  </nav>
  <main class="preview-mines">
    ${renderMineOne(theme)}
    ${renderMineTwo(theme)}
  </main>
</body>
</html>
`;
}

export function previewRoutes(themes: Readonly<Record<string, Theme>>): Hono {
  return new Hono()
    .get('/', (c) => {
      const resolved = resolveThemeAndPalette(themes, c.req.query('theme'), c.req.query('palette'));
      if (!resolved) return c.text('Theme not found', 404);
      return c.html(renderHtml(themes, resolved.theme, resolved.paletteIndex));
    })
    .get('/vars.css', (c) => {
      const resolved = resolveThemeAndPalette(themes, c.req.query('theme'), c.req.query('palette'));
      if (!resolved) return c.text('Theme not found', 404);
      c.header('Content-Type', 'text/css; charset=utf-8');
      return c.body(renderVarsCss(resolved.theme, resolved.paletteIndex));
    })
    .get('/preview.css', (c) => {
      c.header('Content-Type', 'text/css; charset=utf-8');
      return c.body(PREVIEW_CSS);
    })
    .get('/unifont.css', (c) => {
      c.header('Content-Type', 'text/css; charset=utf-8');
      return c.body(UNIFONT_CSS);
    })
    .get('/noto-emoji.css', (c) => {
      c.header('Content-Type', 'text/css; charset=utf-8');
      return c.body(NOTO_EMOJI_CSS);
    })
    .get('/noto-emoji/:file', (c) => {
      const file = c.req.param('file');
      const match = NOTO_EMOJI_FILE_RE.exec(file);
      if (!match) return c.text('Not found', 404);
      const path = resolve(NOTO_EMOJI_FILES_DIR, file);
      if (!existsSync(path)) return c.text('Not found', 404);
      c.header('Content-Type', match[1] === 'woff2' ? 'font/woff2' : 'font/woff');
      c.header('Cache-Control', 'public, max-age=86400');
      return c.body(readFileSync(path));
    });
}
