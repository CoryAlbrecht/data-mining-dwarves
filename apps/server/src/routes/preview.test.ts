import { describe, expect, it } from 'vitest';
import { BUGS, MINE_HEIGHT, MINE_WIDTH } from '@dmd/shared';
import { app } from '../app.ts';

const THEMES = ['VT-100', 'CGA', 'EGA', 'VGA', 'classic'] as const;

describe('preview route', () => {
  it.each(THEMES)('renders /preview for %s with strict CSP and no inline styles or scripts', async (theme) => {
    const res = await app.request(`/preview?theme=${encodeURIComponent(theme)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const csp = res.headers.get('content-security-policy');
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");

    const html = await res.text();
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<html');
    expect(html).toContain('</html>');
    expect(html).not.toMatch(/<script[\s>]/i);
    expect(html).not.toMatch(/<style[\s>]/i);
    expect(html).not.toMatch(/\sstyle=/i);

    expect(html).toContain(`theme-${theme}`);
    expect(html).toContain('wall-port');
    expect(html).toContain('wall-port-open');
    expect(html).toContain('port-label');
    expect(html).toContain('port-label-big');
    expect(html).toContain('port-label-stack');
    expect(html).toContain('wall-entry');
    expect(html).toContain('cell-hardware');
    expect(html).toContain('cell-label');
    expect(html).toContain('cell-buried');
    expect(html).toContain('cell-item');
    expect(html).toContain('device-fill');
    expect(html).toContain('cell-device-mark');
    expect(html).toContain('cell-device-mark-square');
    expect(html).toContain('cell-device-mark-small');
    expect(html).toContain('>⚙<');
    expect(html).toContain('>⛮<');
    expect(html).toContain('>▤<');
    expect(html).toContain('>▦<');
    expect(html).toContain('dwarf-mining');
    expect(html).toContain('dwarf-selected');
    expect(html).toContain('dig-bar');
    expect(html).toContain('tiny');

    // 2 Mines, each 8x12 interior (96 .cell) + 10x14 perimeter (44 .wall) = 192 cells, 88 walls
    expect(html.match(/class="wall(?:\s|")/g)?.length).toBe(88);
    expect(html.match(/class="cell(?:\s|")/g)?.length).toBe(192);

    // Stylesheet order: unifont.css -> preview.css -> /themes/all.css -> vars.css
    const unifontIdx = html.indexOf('/preview/unifont.css');
    const notoIdx = html.indexOf('/preview/noto-emoji.css');
    const previewCssIdx = html.indexOf('/preview/preview.css');
    const themesCssIdx = html.indexOf('/themes/all.css');
    const varsCssIdx = html.indexOf('/preview/vars.css');
    expect(unifontIdx).toBeGreaterThan(-1);
    expect(notoIdx).toBeGreaterThan(unifontIdx);
    expect(previewCssIdx).toBeGreaterThan(notoIdx);
    expect(themesCssIdx).toBeGreaterThan(previewCssIdx);
    expect(varsCssIdx).toBeGreaterThan(themesCssIdx);

    for (const bug of BUGS) {
      expect(html).toContain(bug.id);
    }
  });

  it('supports palette index on EGA and VGA', async () => {
    for (const [theme, palette] of [['EGA', 1], ['VGA', 2]] as const) {
      const res = await app.request(`/preview?theme=${theme}&palette=${palette}`);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain(`/preview/vars.css?theme=${theme}&amp;palette=${palette}`);
    }
  });

  it('returns 404 for an unknown theme id', async () => {
    expect((await app.request('/preview?theme=nonexistent')).status).toBe(404);
    expect((await app.request('/preview/vars.css?theme=nonexistent')).status).toBe(404);
  });

  it('serves /preview/vars.css and /preview/preview.css as text/css', async () => {
    const vars = await app.request('/preview/vars.css?theme=CGA&palette=0');
    expect(vars.status).toBe(200);
    expect(vars.headers.get('content-type')).toContain('text/css');
    const varsCss = await vars.text();
    expect(varsCss).toContain('--font:');
    expect(varsCss).toContain('--ink-');

    const css = await app.request('/preview/preview.css');
    expect(css.status).toBe(200);
    expect(css.headers.get('content-type')).toContain('text/css');
    const cssText = await css.text();
    expect(cssText).toContain('grid-template-columns: repeat(10, 1fr)');
    expect(cssText).toContain('gap: 0');
    expect(cssText).toContain('container-type: size');
    expect(cssText).toContain('aspect-ratio: 1');
    expect(cssText).toContain('font-size: 100cqh');
    expect(cssText).toContain('transform: scaleX(2)');
    expect(cssText).toContain('.port-label');
    expect(cssText).toContain('.cell-label');
    expect(cssText).toContain('.tiny');
    expect(cssText).toContain('.device-fill');

    const unifontCss = await app.request('/preview/unifont.css');
    expect(unifontCss.status).toBe(200);
    expect(unifontCss.headers.get('content-type')).toContain('text/css');
    expect(await unifontCss.text()).toContain('DMD Unifont');

    const notoCss = await app.request('/preview/noto-emoji.css');
    expect(notoCss.status).toBe(200);
    expect(notoCss.headers.get('content-type')).toContain('text/css');
    expect(await notoCss.text()).toContain('Noto Emoji');

    const notoFont = await app.request('/preview/noto-emoji/noto-emoji-3-400-normal.woff2');
    expect(notoFont.status).toBe(200);
  });

  it('serves /themes/all.css and /fonts/unifont/* on the API server', async () => {
    const allCss = await app.request('/themes/all.css');
    expect(allCss.status).toBe(200);
    expect(allCss.headers.get('content-type')).toContain('text/css');

    const unifont = await app.request('/fonts/unifont/unifont-0000-024f.woff2');
    expect(unifont.status).toBe(200);
    const upper = await app.request('/fonts/unifont/unifont-1fb00-1fbff.woff2');
    expect(upper.status).toBe(200);
  });

  it('keeps preview .cell-label specificity below theme overrides and sizes CGA labels for square glyphs', async () => {
    const css = await app.request('/preview/preview.css');
    const cssText = await css.text();
    expect(cssText).toContain('.cell-label .glyph {');
    expect(cssText).not.toContain('.cell.cell-label:not(.cell-device-mark) .glyph');
    expect(cssText).toContain('.device-fill-m1-ram { left: 70%;');
    expect(cssText).toContain('width: 20%;');

    const allCss = await app.request('/themes/all.css');
    const allCssText = await allCss.text();
    expect(allCssText).toContain('.theme-CGA .cell-label .glyph { font-size: 19cqh; line-height: 24cqh; }');
    expect(allCssText).toContain('.theme-CGA .tiny { font-size: 19cqh; text-shadow: none; }');
    expect(allCssText).toContain('.theme-CGA .tiny.tiny-cron { font-size: 38cqh; background: transparent; color: var(--ink-bright-white); }');
    expect(allCssText).toContain('.theme-VT-100 .tiny { font-size: 38cqh; text-shadow: none; }');
    expect(allCssText).toContain('.theme-EGA .tiny { font-size: 38cqh; text-shadow: none; }');
    expect(allCssText).toContain('.theme-VGA .tiny { font-size: 38cqh; text-shadow: none; }');
    expect(allCssText).not.toContain('.theme-VT-100 .tiny.tiny-cron');
    expect(allCssText).toContain('.theme-EGA .tiny.tiny-cron { background: transparent; color: var(--ink-bright-white); }');
    expect(allCssText).toContain('.theme-VGA .tiny.tiny-cron { background: transparent; color: var(--ink-bright-white); }');
    expect(allCssText).toContain('calc(90cqw / var(--chars))');
    expect(allCssText).toContain('calc(95cqw / var(--chars))');
    expect(allCssText).toContain('.theme-EGA .cell-label .glyph { font-size: 40cqh; transform: none; }');
    expect(allCssText).toContain('.theme-VGA .cell-label .glyph { font-size: 40cqh; transform: none; }');
  });

  it('stacks Device upgrade above collect/spawn in the inner column and puts buried Level badge on upgrade', async () => {
    const res = await app.request('/preview?theme=EGA&palette=0');
    expect(res.status).toBe(200);
    const html = await res.text();
    const sections = html.split('<section class="preview-panel').slice(1);
    expect(sections).toHaveLength(2);
    const [m1 = [], m2 = []] = sections.map((s) => {
      const cells = s.match(/<div class="cell[^"]*"[^>]*>[\s\S]*?<\/div>/g) ?? [];
      expect(cells).toHaveLength(MINE_WIDTH * MINE_HEIGHT);
      return cells;
    });
    const at = (cells: string[], x: number, y: number) => cells[y * MINE_WIDTH + x]!;

    // Mine 1 left-wall CPU (x=0..1, y=2..3)
    expect(at(m1, 0, 2)).toContain('cell-label');
    expect(at(m1, 0, 2)).toContain('cell-device-mark-square');
    expect(at(m1, 0, 2)).toContain('>⚙<');
    expect(at(m1, 1, 2)).toContain('title="Upgrade CPU (Level 2)"');
    expect(at(m1, 1, 2)).toContain('<small class="tiny">2</small>');
    expect(at(m1, 0, 3)).toContain('cell-label');
    expect(at(m1, 0, 3)).toContain('>4004<');
    expect(at(m1, 1, 3)).toContain('title="Collect 13 B"');

    // Mine 1 right-wall buried Device (x=6..7, y=2..3)
    expect(at(m1, 6, 2)).toContain('cell-buried');
    expect(at(m1, 6, 2)).toContain('cell-lit');
    expect(at(m1, 6, 2)).toContain('<small class="tiny">3</small>');
    expect(at(m1, 7, 2)).toContain('cell-buried');
    expect(at(m1, 7, 2)).not.toContain('class="tiny"');
    expect(at(m1, 6, 3)).toContain('cell-buried');
    expect(at(m1, 6, 3)).toContain('cell-lit');
    expect(at(m1, 6, 3)).not.toContain('class="tiny"');
    expect(at(m1, 7, 3)).toContain('cell-buried');
    expect(at(m1, 7, 3)).not.toContain('class="tiny"');

    // Mine 1 right-wall RAM (x=6..7, y=5..6)
    expect(at(m1, 6, 5)).toContain('title="Upgrade RAM (Level 3)"');
    expect(at(m1, 6, 5)).toContain('<small class="tiny">3</small>');
    expect(at(m1, 7, 5)).toContain('cell-label');
    expect(at(m1, 7, 5)).toContain('cell-device-mark-small');
    expect(at(m1, 7, 5)).toContain('>▤<');
    expect(at(m1, 6, 6)).toContain('title="Collect 64 B (full)"');
    expect(at(m1, 6, 6)).toContain('cell-full');
    expect(at(m1, 7, 6)).toContain('cell-label');
    expect(at(m1, 7, 6)).toContain('>64kB<');

    // Mine 1 left-wall DISK (x=0..1, y=8..9)
    expect(at(m1, 0, 8)).toContain('cell-label');
    expect(at(m1, 0, 8)).toContain('>DISK<');
    expect(at(m1, 1, 8)).toContain('title="Upgrade DISK (Level 1)"');
    expect(at(m1, 1, 8)).toContain('<small class="tiny">1</small>');
    expect(at(m1, 0, 9)).toContain('cell-label');
    expect(at(m1, 0, 9)).toContain('>5¼″ FD<');
    expect(at(m1, 1, 9)).toContain('title="Automated DISK"');
    expect(at(m1, 1, 9)).toContain('<small class="tiny tiny-cron">⟳</small>');

    // Mine 1 right-wall fork() (x=6..7, y=10..11)
    expect(at(m1, 6, 10)).toContain('title="Upgrade fork() (Level 1)"');
    expect(at(m1, 6, 10)).toContain('<small class="tiny">1</small>');
    expect(at(m1, 7, 10)).toContain('cell-label');
    expect(at(m1, 7, 10)).toContain('cell-device-mark');
    expect(at(m1, 7, 10)).toContain('cell-device-mark-square');
    expect(at(m1, 7, 10)).toContain('>🯅<');
    expect(at(m1, 6, 11)).toContain('title="Spawn a dwarf"');
    expect(at(m1, 6, 11)).toContain('>⑂<');
    expect(at(m1, 7, 11)).toContain('cell-label');
    expect(at(m1, 7, 11)).toContain('>63 B<');

    // Mine 2 left-wall VRAM (x=0..1, y=7..8)
    expect(at(m2, 0, 7)).toContain('cell-label');
    expect(at(m2, 0, 7)).toContain('cell-device-mark-small');
    expect(at(m2, 0, 7)).toContain('>▦<');
    expect(at(m2, 1, 7)).toContain('title="Upgrade VRAM (Level 2)"');
    expect(at(m2, 1, 7)).toContain('<small class="tiny">2</small>');
    expect(at(m2, 0, 8)).toContain('cell-label');
    expect(at(m2, 0, 8)).toContain('>16kB CGA<');
    expect(at(m2, 1, 8)).toContain('title="Collect 24 B"');

    // Mine 2 right-wall COPRO (x=6..7, y=7..8)
    expect(at(m2, 6, 7)).toContain('title="Upgrade COPRO (Level 2)"');
    expect(at(m2, 6, 7)).toContain('<small class="tiny">2</small>');
    expect(at(m2, 7, 7)).toContain('cell-label');
    expect(at(m2, 7, 7)).toContain('cell-device-mark-square');
    expect(at(m2, 7, 7)).toContain('>⛮<');
    expect(at(m2, 6, 8)).toContain('title="Collect 42 B"');
    expect(at(m2, 7, 8)).toContain('cell-label');
    expect(at(m2, 7, 8)).toContain('>8087<');

    // Mine 2 left-wall unaffordable fork() (x=0..1, y=10..11)
    expect(at(m2, 0, 10)).toContain('cell-label');
    expect(at(m2, 0, 10)).toContain('cell-device-mark');
    expect(at(m2, 0, 10)).toContain('cell-device-mark-square');
    expect(at(m2, 0, 10)).toContain('>🯅<');
    expect(at(m2, 1, 10)).toContain('title="Upgrade fork() (Level 1)"');
    expect(at(m2, 1, 10)).toContain('<small class="tiny">1</small>');
    expect(at(m2, 0, 11)).toContain('cell-label');
    expect(at(m2, 0, 11)).toContain('cell-unaffordable');
    expect(at(m2, 0, 11)).toContain('>1.2 kB<');
    expect(at(m2, 1, 11)).toContain('title="Spawn a dwarf"');
    expect(at(m2, 1, 11)).toContain('>⑂<');

    // .device-fill overlays
    expect(html).toContain('device-fill-m1-cpu');
    expect(html).toContain('device-fill-m1-ram');
    expect(html).toContain('device-fill-m1-disk');
    expect(html).toContain('device-fill-m2-vram');
    expect(html).toContain('device-fill-m2-copro');
  });

  it('includes dig progress in bit-rock and encrypted bit-rock tooltips across both preview Mines', async () => {
    const res = await app.request('/preview?theme=EGA&palette=0');
    expect(res.status).toBe(200);
    const html = await res.text();
    const sections = html.split('<section class="preview-panel').slice(1);
    expect(sections).toHaveLength(2);
    const [m1 = [], m2 = []] = sections.map((s) => {
      const cells = s.match(/<div class="cell[^"]*"[^>]*>[\s\S]*?<\/div>/g) ?? [];
      expect(cells).toHaveLength(MINE_WIDTH * MINE_HEIGHT);
      return cells;
    });
    const at = (cells: string[], x: number, y: number) => cells[y * MINE_WIDTH + x]!;

    // Mine 1 ordinary bit-rocks
    expect(at(m1, 0, 0)).toContain('title="Bit-rock, Level 1 — untouched"');
    expect(at(m1, 1, 0)).toContain('title="Bit-rock, Level 2 — partly dug"');
    expect(at(m1, 0, 1)).toContain('title="Bit-rock, Level 1 — nearly dug out"');

    // Mine 1 encrypted bit-rocks
    expect(at(m1, 5, 0)).toContain('title="Encrypted bit-rock, Level 2 — untouched"');
    expect(at(m1, 4, 1)).toContain('title="Encrypted bit-rock, Level 2 — partly dug"');
    expect(at(m1, 5, 1)).toContain('title="Encrypted bit-rock, Level 3 — nearly dug out"');

    // Mine 1 buried hardware unchanged
    expect(at(m1, 6, 2)).toContain('title="Buried hardware, Level 3"');

    // Mine 2 ordinary bit-rocks
    expect(at(m2, 0, 0)).toContain('title="Bit-rock, Level 3 — untouched"');
    expect(at(m2, 1, 0)).toContain('title="Bit-rock, Level 3 — partly dug"');
    expect(at(m2, 3, 2)).toContain('title="Bit-rock, Level 2 — nearly dug out"');

    // Mine 2 encrypted bit-rocks
    expect(at(m2, 0, 2)).toContain('title="Encrypted bit-rock, Level 3 — untouched"');
    expect(at(m2, 7, 2)).toContain('title="Encrypted bit-rock, Level 3 — partly dug"');
    expect(at(m2, 2, 7)).toContain('title="Encrypted bit-rock, Level 2 — nearly dug out"');
  });

  it('renders CGA bit-rock and encrypted bit-rock wear stages with brown and magenta inks', async () => {
    const res = await app.request('/preview?theme=CGA');
    expect(res.status).toBe(200);
    const html = await res.text();
    const sections = html.split('<section class="preview-panel').slice(1);
    expect(sections).toHaveLength(2);
    const m1 = sections[0]!.match(/<div class="cell[^"]*"[^>]*>[\s\S]*?<\/div>/g) ?? [];
    expect(m1).toHaveLength(MINE_WIDTH * MINE_HEIGHT);
    const at = (x: number, y: number) => m1[y * MINE_WIDTH + x]!;

    expect(at(0, 0)).toContain('<span class="glyph glyph-ink-brown">▓</span>');
    expect(at(1, 0)).toContain('<span class="glyph glyph-ink-brown">▒</span>');
    expect(at(0, 1)).toContain('<span class="glyph glyph-ink-brown">░</span>');

    expect(at(5, 0)).toContain('<span class="glyph glyph-ink-light-magenta">╬</span>');
    expect(at(4, 1)).toContain('<span class="glyph glyph-ink-magenta">┼</span>');
    expect(at(5, 1)).toContain('<span class="glyph glyph-ink-magenta">·</span>');
  });
});
