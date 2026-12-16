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
    expect(html).toContain('port-label');
    expect(html).toContain('cell-hardware');
    expect(html).toContain('device-fill');
    expect(html).toContain('cell-fork-mark');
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
  });

  it('serves /themes/all.css and /fonts/unifont/* on the API server', async () => {
    const allCss = await app.request('/themes/all.css');
    expect(allCss.status).toBe(200);
    expect(allCss.headers.get('content-type')).toContain('text/css');

    const unifont = await app.request('/fonts/unifont/unifont-0000-024f.woff2');
    expect(unifont.status).toBe(200);
  });
});
