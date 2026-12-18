import { describe, expect, it } from 'vitest';
import { BUGS } from '@dmd/shared';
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
    expect(allCssText).toContain('calc(90cqw / var(--chars))');
    expect(allCssText).toContain('calc(95cqw / var(--chars))');
    expect(allCssText).toContain('.theme-EGA .cell-label .glyph { font-size: 40cqh; transform: none; }');
    expect(allCssText).toContain('.theme-VGA .cell-label .glyph { font-size: 40cqh; transform: none; }');
  });
});
