/**
 * Writes the list of every tunable override, commented out, with its code default, into
 * config/.env between the BEGIN and END markers (docs/FORMULAS.md, "Overriding a tunable").
 *
 *   npm run tunables:env      rewrite the block in config/.env
 *
 * The whole block is rewritten: a line uncommented inside it is lost. Personal values belong in
 * config/*.local.env. scripts/env-files.test.ts fails when the committed block is stale.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { knownOverrideDefaults, OVERRIDE_PREFIX, registeredTunables } from '../packages/shared/src/index.ts';

export const BEGIN = '# --- BEGIN generated tunables (npm run tunables:env) ---';
export const END = '# --- END generated tunables ---';

export const ENV_FILE = new URL('../config/.env', import.meta.url);
const SHARED_SRC = new URL('../packages/shared/src/', import.meta.url);

/** Each tunable object's name → the shared source file that declares it, e.g. `digging.ts`. */
function sourceFiles(): Map<string, string> {
  const files = new Map<string, string>();
  for (const f of readdirSync(SHARED_SRC)) {
    if (!f.endsWith('.ts') || f.endsWith('.test.ts')) continue;
    // The constant's name is the tunable's name: tunables.test.ts enforces it.
    for (const m of readFileSync(new URL(f, SHARED_SRC), 'utf8').matchAll(/export const (\w+) = tunable\b/g)) {
      files.set(m[1]!, f);
    }
  }
  return files;
}

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The generated block, markers included: objects and their variables in alphabetical order. */
export function tunablesBlock(): string {
  const defaults = knownOverrideDefaults();
  const files = sourceFiles();
  const objects = [...new Set(registeredTunables().map(([name]) => name))].sort(byName);
  const lines = [BEGIN];
  for (const obj of objects) {
    const prefix = `${OVERRIDE_PREFIX}${obj}__`;
    const vars = defaults.filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => byName(a, b));
    if (!vars.length) continue;
    const file = files.get(obj);
    // Fail loudly rather than drop the file name: the env-files test then names the gap.
    if (!file) throw new Error(`${obj}: no \`export const ${obj} = tunable\` found in packages/shared/src`);
    lines.push('#', `# ${obj} (packages/shared/src/${file})`);
    for (const [k, v] of vars) lines.push(`# ${k}=${typeof v === 'number' ? String(v) : JSON.stringify(v)}`);
  }
  lines.push(END);
  return lines.join('\n');
}

/**
 * `text` with its generated block replaced by `block`, or with `block` appended when it has none.
 * Everything outside the markers stays as it is.
 */
export function withBlock(text: string, block: string = tunablesBlock()): string {
  const start = text.indexOf(BEGIN);
  const end = text.indexOf(END);
  if (start === -1 || end === -1 || end < start) {
    if (start !== -1 || end !== -1) throw new Error(`found only one of the tunables markers, or END before BEGIN`);
    return `${text.replace(/\n*$/, '\n\n')}${block}\n`;
  }
  return text.slice(0, start) + block + text.slice(end + END.length);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const before = readFileSync(ENV_FILE, 'utf8');
  const after = withBlock(before);
  if (after === before) console.log('config/.env: tunables list already up to date');
  else {
    writeFileSync(ENV_FILE, after);
    console.log('config/.env: tunables list rewritten');
  }
}
