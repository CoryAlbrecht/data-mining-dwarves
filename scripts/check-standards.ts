/**
 * Deterministic mechanical coding-standards checks:
 *  1. Relative imports in .ts/.tsx files carry explicit .ts/.tsx (or asset) extensions.
 *  2. Client game-logic modules (apps/client/src/{state,game,api}/) never use useState or useEffect.
 *  3. No inline <script>, <style>, eval(...), or HTML style="..." attributes (ADR 0004).
 *
 * Run via `npm test` (scripts/check-standards.test.ts) or directly: `npx tsx scripts/check-standards.ts`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export type RuleId = 'explicit-import-extension' | 'no-react-hooks-in-game-logic' | 'no-csp-violations';

export interface Finding {
  file: string;
  line: number;
  rule: RuleId;
  message: string;
}

export interface SourceFile {
  path: string;
  content: string;
}

const ALLOWED_RELATIVE_EXTS = ['.ts', '.tsx', '.css', '.json', '.svg', '.yaml', '.yml'];
const GAME_LOGIC_DIR = /^apps\/client\/src\/(?:state|game|api)\//;

function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

/**
 * Strip JS/TS comments (and optionally string/template literals) while preserving newlines
 * so character offsets map 1:1 to 1-based line numbers.
 */
function stripTs(source: string, stripStrings: boolean): string {
  const out: string[] = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i]!;
    const next = source[i + 1];
    // Line comment
    if (ch === '/' && next === '/') {
      out.push('  ');
      i += 2;
      while (i < n && source[i] !== '\n') {
        out.push(' ');
        i++;
      }
      continue;
    }
    // Block comment
    if (ch === '/' && next === '*') {
      out.push('  ');
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        out.push(source[i] === '\n' ? '\n' : ' ');
        i++;
      }
      if (i < n) {
        out.push('  ');
        i += 2;
      }
      continue;
    }
    // Single or double quoted string
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      out.push(stripStrings ? ' ' : ch);
      i++;
      while (i < n && source[i] !== quote) {
        if (source[i] === '\\' && i + 1 < n) {
          out.push(stripStrings ? (source[i + 1] === '\n' ? ' \n' : '  ') : source[i]! + source[i + 1]!);
          i += 2;
          continue;
        }
        out.push(stripStrings ? (source[i] === '\n' ? '\n' : ' ') : source[i]!);
        i++;
      }
      if (i < n) {
        out.push(stripStrings ? ' ' : quote);
        i++;
      }
      continue;
    }
    // Template literal
    if (ch === '`') {
      out.push(stripStrings ? ' ' : ch);
      i++;
      while (i < n && source[i] !== '`') {
        if (source[i] === '\\' && i + 1 < n) {
          out.push(stripStrings ? (source[i + 1] === '\n' ? ' \n' : '  ') : source[i]! + source[i + 1]!);
          i += 2;
          continue;
        }
        out.push(stripStrings ? (source[i] === '\n' ? '\n' : ' ') : source[i]!);
        i++;
      }
      if (i < n) {
        out.push(stripStrings ? ' ' : '`');
        i++;
      }
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join('');
}

/** Strip HTML comments while preserving newlines. */
function stripHtmlComments(source: string): string {
  return source.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
}

function checkRelativeImports(path: string, codeNoComments: string): Finding[] {
  const findings: Finding[] = [];
  const importRe = /(?:^|[\s;{}(),])(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\bfrom\s+|)['"](\.\.?\/[^'"]+)['"]|\bimport\s*\(\s*['"](\.\.?\/[^'"]+)['"]\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = importRe.exec(codeNoComments)) !== null) {
    const spec = m[1] ?? m[2];
    if (!spec) continue;
    const clean = spec.split(/[?#]/, 1)[0] ?? spec;
    if (!ALLOWED_RELATIVE_EXTS.some((ext) => clean.endsWith(ext))) {
      const offset = /^[\s;{}(),]/.test(m[0]) ? m.index + 1 : m.index;
      findings.push({
        file: path,
        line: lineAt(codeNoComments, offset),
        rule: 'explicit-import-extension',
        message: `Relative import "${spec}" must carry an explicit .ts/.tsx extension.`,
      });
    }
  }
  return findings;
}

function checkNoHooksInGameLogic(path: string, codeNoCommentsOrStrings: string): Finding[] {
  if (!GAME_LOGIC_DIR.test(path)) return [];
  const findings: Finding[] = [];
  const hookRe = /\b(useState|useEffect)\b/g;
  let m: RegExpExecArray | null;
  while ((m = hookRe.exec(codeNoCommentsOrStrings)) !== null) {
    findings.push({
      file: path,
      line: lineAt(codeNoCommentsOrStrings, m.index),
      rule: 'no-react-hooks-in-game-logic',
      message: `${m[1]} is forbidden in client game-logic modules (${path}); use signals instead.`,
    });
  }
  return findings;
}

function checkCsp(path: string, isHtml: boolean, codeNoComments: string, codeNoStrings: string): Finding[] {
  const findings: Finding[] = [];

  if (!isHtml) {
    const evalRe = /\beval\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = evalRe.exec(codeNoStrings)) !== null) {
      // Ignore property access like `obj.eval(...)`
      let j = m.index - 1;
      while (j >= 0 && /\s/.test(codeNoStrings[j]!)) j--;
      if (j >= 0 && codeNoStrings[j] === '.') continue;
      findings.push({
        file: path,
        line: lineAt(codeNoStrings, m.index),
        rule: 'no-csp-violations',
        message: 'eval() is forbidden under the strict same-origin CSP (ADR 0004).',
      });
    }
  }

  // Inline <script> (without src= or with non-empty body)
  const scriptRe = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = scriptRe.exec(codeNoComments)) !== null) {
    const attrs = m[1] ?? '';
    const body = m[2] ?? '';
    const hasSrc = /\bsrc\s*=/.test(attrs);
    if (!hasSrc || body.trim().length > 0) {
      findings.push({
        file: path,
        line: lineAt(codeNoComments, m.index),
        rule: 'no-csp-violations',
        message: 'Inline <script> is forbidden under the strict same-origin CSP (ADR 0004).',
      });
    }
  }

  // Inline <style>
  const styleTagRe = /<style(?:\s[^>]*)?>/gi;
  while ((m = styleTagRe.exec(codeNoComments)) !== null) {
    findings.push({
      file: path,
      line: lineAt(codeNoComments, m.index),
      rule: 'no-csp-violations',
      message: 'Inline <style> is forbidden under the strict same-origin CSP (ADR 0004).',
    });
  }

  // HTML style="..." or style='...' attributes (React style={...} and JS .style = '...' are allowed)
  const styleAttrRe = /<[a-zA-Z][^>]*?\sstyle\s*=\s*["']/g;
  while ((m = styleAttrRe.exec(codeNoComments)) !== null) {
    findings.push({
      file: path,
      line: lineAt(codeNoComments, m.index),
      rule: 'no-csp-violations',
      message: 'Inline HTML style="..." attribute is forbidden under the strict same-origin CSP (ADR 0004).',
    });
  }

  return findings;
}

/** Run all mechanical standards checks on a single source file. */
export function checkFile(file: SourceFile): Finding[] {
  const path = file.path.replace(/\\/g, '/');
  const isHtml = path.endsWith('.html');
  const isTs = path.endsWith('.ts') || path.endsWith('.tsx');
  if (!isHtml && !isTs) return [];

  if (isHtml) {
    const noComments = stripHtmlComments(file.content);
    return checkCsp(path, true, noComments, noComments);
  }

  const noComments = stripTs(file.content, false);
  const noStrings = stripTs(file.content, true);
  return [
    ...checkRelativeImports(path, noComments),
    ...checkNoHooksInGameLogic(path, noStrings),
    ...checkCsp(path, false, noStrings, noStrings),
  ];
}

/** Run all mechanical standards checks across a collection of source files. */
export function checkFiles(files: readonly SourceFile[]): Finding[] {
  return files.flatMap(checkFile);
}

/** Scan all tracked .ts, .tsx, and .html files in the repository. */
export function scanRepo(repoRoot = resolve(import.meta.dirname, '..')): Finding[] {
  const listed = spawnSync('git', ['ls-files', '--', '*.ts', '*.tsx', '*.html'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (listed.status !== 0) {
    throw new Error(`git ls-files failed: ${listed.stderr}`);
  }
  const files: SourceFile[] = [];
  for (const rel of listed.stdout.split('\n').filter(Boolean)) {
    const full = resolve(repoRoot, rel);
    if (!existsSync(full)) continue;
    files.push({ path: rel, content: readFileSync(full, 'utf8') });
  }
  return checkFiles(files).filter(
    // scripts/check-standards.test.ts contains intentional rule-violation fixtures in string literals.
    (f) => f.file !== 'scripts/check-standards.test.ts',
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const findings = scanRepo();
  if (findings.length > 0) {
    for (const f of findings) {
      console.error(`${f.file}:${f.line} [${f.rule}] ${f.message}`);
    }
    process.exit(1);
  }
}
