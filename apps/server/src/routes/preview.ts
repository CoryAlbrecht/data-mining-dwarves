import { Hono } from 'hono';
import { BUGS, type Glyph, type Theme } from '@dmd/shared';

const GENERIC_FONTS = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'math', 'emoji', 'fangsong',
  'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded',
]);

const family = (name: string) => (GENERIC_FONTS.has(name) ? name : `'${name}'`);

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function glyphChar(g: Glyph): string {
  return typeof g === 'string' ? g : g.ch;
}

function glyphClasses(g: Glyph, base: string): string {
  if (typeof g === 'string') return base;
  const parts = [base];
  if (g.ink) parts.push(`glyph-ink-${g.ink}`);
  if (g.bg) parts.push(`glyph-bg-${g.bg}`);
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
  padding: 12px;
  border-radius: 6px;
  background: var(--bg, #000);
  color: var(--ink, #fff);
  font-family: var(--font, monospace);
}
.preview-panel h2 {
  margin: 0 0 8px 0;
  font-size: 14px;
  font-weight: 600;
}
.mine {
  position: relative;
  display: inline-block;
  font-family: var(--font, monospace);
  background: var(--bg, #000);
  color: var(--ink, #fff);
}
.mine-grid {
  display: grid;
  grid-template-columns: repeat(8, 2.2rem);
  grid-auto-rows: 2.2rem;
  position: relative;
  z-index: 1;
}
.wall, .cell {
  container-type: size;
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.3rem;
  line-height: 1;
  user-select: none;
}
.device-fill {
  position: absolute;
  left: 12.5%;
  top: 25%;
  width: 25%;
  height: 25%;
  background: var(--ink-device, rgba(100, 180, 255, 0.2));
  opacity: 0.35;
  z-index: 0;
  pointer-events: none;
}
.port-label {
  font-size: 0.7rem;
  line-height: 1;
}
.port-label-big {
  font-size: 0.85rem;
}
.tiny {
  position: absolute;
  bottom: 1px;
  right: 2px;
  font-size: 0.55rem;
}
.cell-fork-mark .glyph {
  display: inline-block;
  transform: scaleX(1.6);
}
`;

function renderMineOne(theme: Theme): string {
  const g = theme.glyphs;
  // 6x5 interior -> 8 columns with walls
  const cells: string[] = [];

  // Top wall (8 cols): tl, h, buried comm port, open comm port, open usb port, h, h, tr
  cells.push(`<div class="wall">${renderGlyph(g.wall.tl)}</div>`);
  cells.push(`<div class="wall">${renderGlyph(g.gapL)}</div>`);
  cells.push(`<div class="wall wall-port" title="Buried Comm port">${renderGlyph(g.portBuried)}<small class="tiny">1</small></div>`);
  cells.push(`<div class="wall wall-port wall-port-open" title="Open Comm port"><span class="glyph port-label port-label-big">0/1</span></div>`);
  cells.push(`<div class="wall wall-port wall-port-open" title="USB port"><span class="glyph port-label">USB</span></div>`);
  cells.push(`<div class="wall">${renderGlyph(g.gapR)}</div>`);
  cells.push(`<div class="wall">${renderGlyph(g.wall.h)}</div>`);
  cells.push(`<div class="wall">${renderGlyph(g.wall.tr)}</div>`);

  // Row 0: rocks (3 wear states) + encrypted (3 wear states)
  cells.push(`<div class="wall">${renderGlyph(g.wall.v)}</div>`);
  cells.push(`<div class="cell" title="Rock wear 0">${renderGlyph(g.rock[0] ?? g.rock[0]!)}</div>`);
  cells.push(`<div class="cell" title="Rock wear 1">${renderGlyph(g.rock[1] ?? g.rock[0]!)}</div>`);
  cells.push(`<div class="cell" title="Rock wear 2">${renderGlyph(g.rock[2] ?? g.rock[0]!)}</div>`);
  cells.push(`<div class="cell" title="Encrypted wear 0">${renderGlyph(g.encrypted[0] ?? g.encrypted[0]!)}</div>`);
  cells.push(`<div class="cell" title="Encrypted wear 1">${renderGlyph(g.encrypted[1] ?? g.encrypted[0]!)}</div>`);
  cells.push(`<div class="cell" title="Encrypted wear 2">${renderGlyph(g.encrypted[2] ?? g.encrypted[0]!)}</div>`);
  cells.push(`<div class="wall">${renderGlyph(g.wall.v)}</div>`);

  // Row 1: dwarves (idle, mining, selected), item, device hardware, fork()
  cells.push(`<div class="wall">${renderGlyph(g.wall.v)}</div>`);
  cells.push(`<div class="cell" title="Dwarf idle">${renderGlyph(g.dwarf[0] ?? '@', 'dwarf')}</div>`);
  cells.push(`<div class="cell" title="Dwarf mining">${renderGlyph(g.dwarf[1] ?? g.dwarf[0] ?? '@', 'dwarf dwarf-mining')}</div>`);
  cells.push(`<div class="cell" title="Dwarf selected">${renderGlyph(g.dwarf[0] ?? '@', 'dwarf dwarf-selected')}</div>`);
  cells.push(`<div class="cell" title="Item">${renderGlyph(g.item, 'item')}</div>`);
  cells.push(`<div class="cell cell-hardware" title="Device"><span class="glyph">CPU</span></div>`);
  cells.push(`<div class="cell cell-hardware cell-fork-mark" title="fork()"><span class="glyph">⑂</span></div>`);
  cells.push(`<div class="wall">${renderGlyph(g.wall.v)}</div>`);

  // Bottom wall
  cells.push(`<div class="wall">${renderGlyph(g.wall.bl)}</div>`);
  cells.push(`<div class="wall">${renderGlyph(g.wall.h)}</div>`);
  cells.push(`<div class="wall">${renderGlyph(g.gapL)}</div>`);
  cells.push(`<div class="wall wall-entry" title="Entry"><span class="glyph"> </span></div>`);
  cells.push(`<div class="wall">${renderGlyph(g.gapR)}</div>`);
  cells.push(`<div class="wall">${renderGlyph(g.wall.h)}</div>`);
  cells.push(`<div class="wall">${renderGlyph(g.wall.h)}</div>`);
  cells.push(`<div class="wall">${renderGlyph(g.wall.br)}</div>`);

  return `
    <section class="preview-panel theme-${esc(theme.id)}">
      <h2>Mine 1: Rocks, Dwarves, Items, Devices &amp; Ports</h2>
      <div class="mine">
        <div class="device-fill"></div>
        <div class="mine-grid">
          ${cells.join('\n          ')}
        </div>
      </div>
    </section>
  `;
}

function renderMineTwo(theme: Theme): string {
  const g = theme.glyphs;
  const cells: string[] = [];

  // Top wall
  cells.push(`<div class="wall">${renderGlyph(g.wall.tl)}</div>`);
  for (let i = 0; i < 6; i++) cells.push(`<div class="wall">${renderGlyph(g.wall.h)}</div>`);
  cells.push(`<div class="wall">${renderGlyph(g.wall.tr)}</div>`);

  // 3 rows of 6 bugs = 18 bugs
  for (let row = 0; row < 3; row++) {
    cells.push(`<div class="wall">${renderGlyph(g.wall.v)}</div>`);
    for (let col = 0; col < 6; col++) {
      const bug = BUGS[row * 6 + col]!;
      const bugGlyph: Glyph = g.bugs?.[bug.id] ?? bug.glyph;
      cells.push(
        `<div class="cell" data-bug-id="${esc(bug.id)}" title="${esc(bug.name)} (L${bug.level})">${renderGlyph(bugGlyph, 'bug')}</div>`,
      );
    }
    cells.push(`<div class="wall">${renderGlyph(g.wall.v)}</div>`);
  }

  // Bottom wall
  cells.push(`<div class="wall">${renderGlyph(g.wall.bl)}</div>`);
  for (let i = 0; i < 6; i++) cells.push(`<div class="wall">${renderGlyph(g.wall.h)}</div>`);
  cells.push(`<div class="wall">${renderGlyph(g.wall.br)}</div>`);

  return `
    <section class="preview-panel theme-${esc(theme.id)}">
      <h2>Mine 2: All 18 Bug Species</h2>
      <div class="mine">
        <div class="mine-grid">
          ${cells.join('\n          ')}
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
  <link rel="stylesheet" href="/themes/all.css">
  <link rel="stylesheet" href="/preview/preview.css">
  <link rel="stylesheet" href="${varsHref}">
</head>
<body class="theme-${esc(theme.id)}">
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
    });
}
