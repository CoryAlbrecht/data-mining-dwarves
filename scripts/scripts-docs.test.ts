import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..');
const SCRIPTS_DOC = resolve(ROOT, 'docs/SCRIPTS.md');
const DOCS_DIR = dirname(SCRIPTS_DOC);
const SCRIPTS_DIR = resolve(ROOT, 'scripts');

function extractDocumentedNpmScripts(md: string): string[] {
  const start = md.search(/^## Root npm scripts\b/m);
  if (start === -1) return [];
  const rest = md.slice(start + 1);
  const nextH2 = rest.search(/^## /m);
  const section = nextH2 === -1 ? md.slice(start) : md.slice(start, start + 1 + nextH2);

  const names: string[] = [];
  for (const m of section.matchAll(/^### `([^`\s]+)`\s*$/gm)) {
    names.push(m[1]!);
  }

  const dedStart = section.search(/^### Dedicated documentation\b/m);
  if (dedStart !== -1) {
    const dedRest = section.slice(dedStart + 1);
    const nextH3 = dedRest.search(/^### /m);
    const dedSection = nextH3 === -1 ? section.slice(dedStart) : section.slice(dedStart, dedStart + 1 + nextH3);
    for (const m of dedSection.matchAll(/^\|\s*`([^`\s]+)`\s*\|/gm)) {
      names.push(m[1]!);
    }
  }

  return names;
}

function extractDocumentedScriptFiles(md: string): string[] {
  const files = new Set<string>();
  for (const m of md.matchAll(/`scripts\/([A-Za-z0-9_.-]+\.(?:ts|mjs|py))`/g)) {
    const file = m[1]!;
    if (!file.endsWith('.test.ts')) files.add(file);
  }
  return [...files].toSorted();
}

function extractLocalDocLinks(md: string): string[] {
  const links = new Set<string>();
  for (const m of md.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const raw = m[1]!;
    if (/^(?:https?:|mailto:|#)/.test(raw)) continue;
    const target = raw.split('#')[0]!;
    if (target) links.add(target);
  }
  return [...links];
}

describe('docs/SCRIPTS.md sync', () => {
  const md = readFileSync(SCRIPTS_DOC, 'utf8');

  it('documents every root package.json script 1:1 with no duplicates or stale entries', () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    const pkgScripts = Object.keys(pkg.scripts).toSorted();
    const documented = extractDocumentedNpmScripts(md);

    expect(new Set(documented).size, 'duplicate npm script entries in docs/SCRIPTS.md').toBe(documented.length);
    expect(documented.toSorted()).toEqual(pkgScripts);
  });

  it('documents every non-test .ts/.mjs/.py file in scripts/ 1:1 with no stale entries', () => {
    const diskFiles = readdirSync(SCRIPTS_DIR)
      .filter((f) => /\.(?:ts|mjs|py)$/.test(f) && !f.endsWith('.test.ts'))
      .toSorted();
    const documentedFiles = extractDocumentedScriptFiles(md);

    expect(documentedFiles).toEqual(diskFiles);
  });

  it('links only to existing local docs, including the three dedicated docs', () => {
    const links = extractLocalDocLinks(md);
    const resolved = new Set<string>();

    for (const link of links) {
      const abs = resolve(DOCS_DIR, link);
      expect(existsSync(abs), `broken link in docs/SCRIPTS.md: ${link} -> ${abs}`).toBe(true);
      resolved.add(abs);
    }

    expect(resolved.has(resolve(ROOT, 'docs/CAMPAIGNS.md'))).toBe(true);
    expect(resolved.has(resolve(ROOT, 'docs/PACE_SIM.md'))).toBe(true);
    expect(resolved.has(resolve(ROOT, 'docker/README.md'))).toBe(true);
    expect(existsSync(resolve(ROOT, 'docs/DOCKER.md'))).toBe(false);
  });
});

