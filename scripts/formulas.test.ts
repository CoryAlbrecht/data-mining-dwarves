import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { rewriteFormulasDoc, tables, values } from './formulas.ts';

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
    const markers = lines.flatMap((line) => line.match(MARKER)?.[1] ?? []);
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

  it('prints all tables and inline values to stdout with --stdout without modifying the file', () => {
    const stale = doc.replace('<!-- dig-curve -->', '<!-- dig-curve -->\n| stale |');
    const file = makeTempDoc(stale);
    const res = runCli(['--stdout', '--doc', file]);
    expect(res.status).toBe(0);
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
  ])('exits non-zero on %s and leaves file untouched', (_label, badDoc, errPattern) => {
    const file = makeTempDoc(badDoc);
    const res = runCli(['--doc', file]);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(errPattern);
    expect(readFileSync(file, 'utf8')).toBe(badDoc);
  });
});
