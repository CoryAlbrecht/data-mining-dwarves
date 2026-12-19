import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const pagesDir = dirname(fileURLToPath(import.meta.url));
const clientDir = resolve(pagesDir, '../..');
const indexHtml = readFileSync(resolve(clientDir, 'index.html'), 'utf8');
const vt100Css = readFileSync(resolve(pagesDir, 'vt100.css'), 'utf8');

describe('VT-100 splash page ASCII-art banners', () => {
  it('keeps the splash page zero-JS', () => {
    expect(indexHtml).not.toMatch(/<script\b/i);
  });

  it('left-aligns .banner text and uses 16px base font-size', () => {
    const bannerBlock = vt100Css.match(/\.banner\s*\{([^}]*)\}/);
    expect(bannerBlock).not.toBeNull();
    expect(bannerBlock?.[1]).toMatch(/text-align:\s*left\s*;/);
    expect(bannerBlock?.[1]).toMatch(/font-size:\s*16px\s*;/);
  });

  it.each(['narrow', 'medium', 'wide'] as const)(
    'matches .banner-slot-%s dimensions to the %s ASCII art in index.html',
    (tier) => {
      const preMatch = indexHtml.match(
        new RegExp(`<pre class="banner banner-${tier}"[^>]*>([\\s\\S]*?)</pre>`),
      );
      expect(preMatch).not.toBeNull();
      const lines = (preMatch?.[1] ?? '').split('\n');
      const maxCols = Math.max(...lines.map((l) => [...l].length));
      const rows = lines.length;

      const slotMatch = vt100Css.match(
        new RegExp(`\\.banner-slot-${tier}\\s*\\{([^}]*)\\}`),
      );
      expect(slotMatch).not.toBeNull();
      expect(slotMatch?.[1]).toMatch(new RegExp(`--banner-cols:\\s*${maxCols}\\s*;`));
      expect(slotMatch?.[1]).toMatch(new RegExp(`--banner-rows:\\s*${rows}\\s*;`));
    },
  );
});
