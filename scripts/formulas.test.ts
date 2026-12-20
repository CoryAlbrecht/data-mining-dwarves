import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildToc, rewriteFormulasDoc, tables, values } from './formulas.ts';

const doc = readFileSync(new URL('../docs/FORMULAS.md', import.meta.url), 'utf8');
const lines = doc.split('\n');
const generated = tables();
const generatedValues = values();
const MARKER = /^<!-- ([\w-]+) -->$/;

/** The table under `<!-- id -->`: every `|` line straight after the marker. */
function markedTable(id: string): string | undefined {
  const at = lines.indexOf(`<!-- ${id} -->`);
  if (at < 0) return undefined;
  const end = lines.findIndex((line, i) => i > at && !line.startsWith('|'));
  return lines.slice(at + 1, end < 0 ? lines.length : end).join('\n');
}

/** First line of each Markdown table in the doc, with the line just above it. */
function docTables(): { above: string; first: string }[] {
  return lines.flatMap((line, i) => {
    const starts = line.startsWith('|') && !lines[i - 1]?.startsWith('|');
    return starts ? [{ above: lines[i - 1] ?? '', first: line }] : [];
  });
}

describe('docs/FORMULAS.md', () => {
  // Fails after a retune: run `npm run formulas` to update docs/FORMULAS.md in place.
  it.each(generated.map((t) => [t.id, t.markdown]))('has the current %s table', (id, markdown) => {
    expect(markedTable(id), `table "${id}" is stale or missing in docs/FORMULAS.md`).toBe(markdown);
  });

  it('has a marker for every generated table and a generator for every marker', () => {
    const markers = lines.flatMap((line) => line.match(MARKER)?.[1] ?? []).filter((id) => id !== 'toc');
    expect(markers.sort()).toEqual(generated.map((t) => t.id).sort());
  });

  it('has no table without a marker', () => {
    const unmarked = docTables().filter((t) => !MARKER.test(t.above));
    expect(
      unmarked.map((t) => t.first),
      'every table in FORMULAS.md must come from scripts/formulas.ts; put hand-written ones in prose, or delete an old copy',
    ).toEqual([]);
  });

  it('has current inline val: markers with no unknown or unused generators', () => {
    const result = rewriteFormulasDoc(doc, generated, generatedValues);
    expect(result.updatedValues).toEqual([]);
    expect(result.doc).toBe(doc);
  });

  it('has a current <!-- toc --> ... <!-- /toc --> block', () => {
    const openIdx = lines.indexOf('<!-- toc -->');
    const closeIdx = lines.indexOf('<!-- /toc -->');
    expect(openIdx).toBeGreaterThanOrEqual(0);
    expect(closeIdx).toBeGreaterThan(openIdx);
    expect(lines.slice(openIdx + 1, closeIdx).join('\n')).toBe(buildToc(doc));
    const result = rewriteFormulasDoc(doc, generated, generatedValues);
    expect(result.updatedToc).toBe(false);
  });
});

describe('buildToc', () => {
  it('builds a nested list for ## and ### headings, ignoring # and ####+', () => {
    const sample = [
      '# Document Title',
      '## First Section',
      '### Sub One',
      '#### Deep Heading',
      '## Second Section',
      '### Sub Two',
    ].join('\n');
    expect(buildToc(sample)).toBe([
      '- [First Section](#first-section)',
      '  - [Sub One](#sub-one)',
      '- [Second Section](#second-section)',
      '  - [Sub Two](#sub-two)',
    ].join('\n'));
  });

  it('excludes ## Contents', () => {
    const sample = [
      '## Contents',
      '<!-- toc -->',
      '<!-- /toc -->',
      '## Real Section',
    ].join('\n');
    expect(buildToc(sample)).toBe('- [Real Section](#real-section)');
  });

  it('ignores headings inside fenced code blocks', () => {
    const sample = [
      '## Before',
      '```markdown',
      '## Inside Backticks',
      '### Also Inside',
      '```',
      '~~~sh',
      '## Inside Tildes',
      '~~~',
      '## After',
    ].join('\n');
    expect(buildToc(sample)).toBe([
      '- [Before](#before)',
      '- [After](#after)',
    ].join('\n'));
  });

  it('follows GitHub-flavored Markdown anchor slug rules and deduplicates repeated headings', () => {
    const sample = [
      '## 1. Digging',
      '### fork() price',
      '### fork(), Entry and Devices',
      '### Dig time grid (one dwarf, seconds)',
      '### Bit-rock size',
      '### `code` heading',
      '### Bit-rock size',
      '### Bit-rock size',
    ].join('\n');
    expect(buildToc(sample)).toBe([
      '- [1. Digging](#1-digging)',
      '  - [fork() price](#fork-price)',
      '  - [fork(), Entry and Devices](#fork-entry-and-devices)',
      '  - [Dig time grid (one dwarf, seconds)](#dig-time-grid-one-dwarf-seconds)',
      '  - [Bit-rock size](#bit-rock-size)',
      '  - [`code` heading](#code-heading)',
      '  - [Bit-rock size](#bit-rock-size-1)',
      '  - [Bit-rock size](#bit-rock-size-2)',
    ].join('\n'));
  });
});

describe('rewriteFormulasDoc', () => {
  it('rewrites a stale marked table and reports its id', () => {
    const doc = [
      '# Title',
      '',
      '<!-- alpha -->',
      '| A |',
      '| --- |',
      '| old |',
      '',
      'Footer',
    ].join('\n');
    const newTable = ['| A |', '| --- |', '| new |'].join('\n');
    const result = rewriteFormulasDoc(doc, [{ id: 'alpha', markdown: newTable }]);
    expect(result.updated).toEqual(['alpha']);
    expect(result.doc).toBe(['# Title', '', '<!-- alpha -->', newTable, '', 'Footer'].join('\n'));
  });

  it('returns empty updated list and identical doc when all tables are current', () => {
    const table = ['| A |', '| --- |', '| cur |'].join('\n');
    const doc = ['# Title', '', '<!-- alpha -->', table, ''].join('\n');
    const result = rewriteFormulasDoc(doc, [{ id: 'alpha', markdown: table }]);
    expect(result.updated).toEqual([]);
    expect(result.doc).toBe(doc);
  });

  it('throws on missing marker', () => {
    expect(() => rewriteFormulasDoc('# Empty\n', [{ id: 'alpha', markdown: '| A |' }])).toThrow(
      /Missing table marker.*alpha/,
    );
  });

  it('throws on unknown marker', () => {
    const doc = '<!-- bogus -->\n| A |\n';
    expect(() => rewriteFormulasDoc(doc, [])).toThrow(/Unknown table marker.*bogus/);
  });

  it('throws on duplicate marker', () => {
    const table = '| A |';
    const doc = ['<!-- alpha -->', table, '', '<!-- alpha -->', table].join('\n');
    expect(() => rewriteFormulasDoc(doc, [{ id: 'alpha', markdown: table }])).toThrow(
      /Duplicate table marker.*alpha/,
    );
  });

  it('rewrites inline val: spans, allows repeated IDs, and reports updated value IDs', () => {
    const doc = 'Version <!-- val:ver -->1<!-- /val --> and again <!-- val:ver -->2<!-- /val -->, plus <!-- val:keep -->ok<!-- /val -->.';
    const result = rewriteFormulasDoc(doc, [], [
      { id: 'ver', value: '3' },
      { id: 'keep', value: 'ok' },
    ]);
    expect(result.updatedValues).toEqual(['ver']);
    expect(result.doc).toBe(
      'Version <!-- val:ver -->3<!-- /val --> and again <!-- val:ver -->3<!-- /val -->, plus <!-- val:keep -->ok<!-- /val -->.',
    );
  });

  it('throws on unknown val: ID', () => {
    const doc = 'Value <!-- val:nope -->1<!-- /val -->.';
    expect(() => rewriteFormulasDoc(doc, [], [])).toThrow(/Unknown value marker.*nope/);
  });

  it('throws on unclosed val: span', () => {
    const doc = 'Value <!-- val:ver -->1 without closing tag.';
    expect(() => rewriteFormulasDoc(doc, [], [{ id: 'ver', value: '1' }])).toThrow(/Unclosed value marker.*ver/);
  });

  it('throws on unused val: generator', () => {
    const doc = 'No markers here.';
    expect(() => rewriteFormulasDoc(doc, [], [{ id: 'unused-val', value: '1' }])).toThrow(
      /Unused value generator.*unused-val/,
    );
  });

  it('rewrites a stale TOC block and reports updatedToc: true', () => {
    const sample = [
      '## Contents',
      '<!-- toc -->',
      '- [Old](#old)',
      '<!-- /toc -->',
      '## New Section',
    ].join('\n');
    const result = rewriteFormulasDoc(sample, []);
    expect(result.updatedToc).toBe(true);
    expect(result.doc).toBe([
      '## Contents',
      '<!-- toc -->',
      '- [New Section](#new-section)',
      '<!-- /toc -->',
      '## New Section',
    ].join('\n'));
  });

  it('returns updatedToc: false when TOC is current or absent', () => {
    const withToc = [
      '## Contents',
      '<!-- toc -->',
      '- [Section](#section)',
      '<!-- /toc -->',
      '## Section',
    ].join('\n');
    const res1 = rewriteFormulasDoc(withToc, []);
    expect(res1.updatedToc).toBe(false);
    expect(res1.doc).toBe(withToc);

    const withoutToc = '## Section\n';
    const res2 = rewriteFormulasDoc(withoutToc, []);
    expect(res2.updatedToc).toBe(false);
    expect(res2.doc).toBe(withoutToc);
  });

  it('throws on malformed TOC markers', () => {
    expect(() => rewriteFormulasDoc('<!-- toc -->\n## A\n', [])).toThrow(/Unclosed TOC marker/);
    expect(() =>
      rewriteFormulasDoc('<!-- toc -->\n<!-- /toc -->\n<!-- toc -->\n<!-- /toc -->\n', []),
    ).toThrow(/Duplicate TOC marker/);
    expect(() => rewriteFormulasDoc('<!-- /toc -->\n## A\n', [])).toThrow(/Unmatched TOC closing marker/);
    expect(() =>
      rewriteFormulasDoc('<!-- toc -->\n<!-- /toc -->\n<!-- /toc -->\n', []),
    ).toThrow(/Duplicate TOC closing marker/);
  });
});

describe('formulas CLI', () => {
  const scriptPath = fileURLToPath(new URL('./formulas.ts', import.meta.url));
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function makeTempDoc(content: string): string {
    const dir = mkdtempSync(join(tmpdir(), 'formulas-cli-'));
    tempDirs.push(dir);
    const file = join(dir, 'FORMULAS.md');
    writeFileSync(file, content);
    return file;
  }

  function runCli(args: string[], envOverrides: Record<string, string> = {}) {
    return spawnSync(process.execPath, [scriptPath, ...args], {
      encoding: 'utf8',
      env: { ...process.env, ...envOverrides },
    });
  }

  it('rewrites stale tables in place, prints count and IDs, and ignores DMD_*/CONFIG_DIR', () => {
    const stale = doc.replace(
      /<!-- dig-curve -->\n(?:\|.*\n)+/,
      '<!-- dig-curve -->\n| Constant | Value | Meaning |\n| --- | --- | --- |\n| stale | 0 | stale |\n',
    );
    const file = makeTempDoc(stale);
    const res = runCli(['--doc', file], {
      DMD_DIG_CURVE__baseRockSize: '999999',
      CONFIG_DIR: '/nonexistent-config-dir',
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/1 table/);
    expect(res.stdout).toContain('dig-curve');
    expect(readFileSync(file, 'utf8')).toBe(doc);
  });

  it('skips writing and prints up-to-date message when all tables are current', () => {
    const file = makeTempDoc(doc);
    const res = runCli(['--doc', file]);
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/up to date/i);
    expect(readFileSync(file, 'utf8')).toBe(doc);
  });

  it('rewrites a stale TOC in place, reports it, and is idempotent', () => {
    const stale = doc.replace(
      /<!-- toc -->\n[\s\S]*?\n<!-- \/toc -->/,
      '<!-- toc -->\n- [Stale](#stale)\n<!-- /toc -->',
    );
    const file = makeTempDoc(stale);
    const res1 = runCli(['--doc', file]);
    expect(res1.status).toBe(0);
    expect(res1.stdout).toMatch(/Table of Contents/);
    expect(readFileSync(file, 'utf8')).toBe(doc);

    const res2 = runCli(['--doc', file]);
    expect(res2.status).toBe(0);
    expect(res2.stdout).toMatch(/up to date/i);
  }, 15_000);

  it('prints all tables and inline values to stdout with --stdout without modifying the file', () => {
    const stale = doc.replace('<!-- dig-curve -->', '<!-- dig-curve -->\n| stale |');
    const file = makeTempDoc(stale);
    const res = runCli(['--stdout', '--doc', file]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('<!-- toc -->');
    expect(res.stdout).toContain('- [1. Digging](#1-digging)');
    expect(res.stdout).toContain('<!-- /toc -->');
    expect(res.stdout).toContain('<!-- dig-curve -->');
    expect(res.stdout).toContain('<!-- combat-odds -->');
    expect(res.stdout).toContain('<!-- val:generator-version -->');
    expect(readFileSync(file, 'utf8')).toBe(stale);
  });

  it.each([
    ['missing marker', doc.replace('<!-- dig-curve -->\n', ''), /Missing table marker/],
    ['unknown marker', `${doc}\n<!-- unknown-table -->\n| A |\n`, /Unknown table marker/],
    ['duplicate marker', `${doc}\n<!-- dig-curve -->\n| A |\n`, /Duplicate table marker/],
    ['unknown val: marker', `${doc}\n<!-- val:unknown-val -->x<!-- /val -->\n`, /Unknown value marker/],
    ['unclosed val: marker', `${doc}\n<!-- val:generator-version -->29\n`, /Unclosed value marker/],
    [
      'unused val: generator',
      doc.replace(/<!-- val:generator-version -->[^<]*<!-- \/val -->/g, '29'),
      /Unused value generator/,
    ],
    ['unclosed toc marker', doc.replace('<!-- /toc -->\n', ''), /Unclosed TOC marker/],
    ['duplicate toc marker', `${doc}\n<!-- toc -->\n<!-- /toc -->\n`, /Duplicate TOC marker/],
  ])('exits non-zero on %s and leaves file untouched', (_label, badDoc, errPattern) => {
    const file = makeTempDoc(badDoc);
    const res = runCli(['--doc', file]);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(errPattern);
    expect(readFileSync(file, 'utf8')).toBe(badDoc);
  });
});
