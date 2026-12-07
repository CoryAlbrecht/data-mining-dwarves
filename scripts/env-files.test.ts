// Every committed env file must still start the game: a tunable renamed or removed in code, or a
// malformed value, would otherwise break `npm run dev` with nothing in `npm test` noticing.
import { readdirSync, readFileSync } from 'node:fs';
import { parse } from '@dotenvx/dotenvx';
import { describe, expect, it } from 'vitest';
import { assertKnownOverrides, knownOverrideNames } from '../packages/shared/src/index.ts';
import { BEGIN, END, ENV_FILE, tunablesBlock, withBlock } from './tunables-env.ts';

const config = new URL('../config/', import.meta.url);
const presets = readdirSync(new URL('presets/', config))
  .filter((f) => f.endsWith('.env'))
  .map((f) => `presets/${f}`);
const files = ['.env', '.env.development', ...presets];

describe('committed env files', () => {
  it('include the presets', () => {
    expect(presets.length).toBeGreaterThan(0);
  });

  // Parsed with dotenvx, as `npm run dev` loads them; checked as the server checks at startup.
  it.each(files)('config/%s sets only real tunables, to values that parse', (file) => {
    const env = parse(readFileSync(new URL(file, config), 'utf8'));
    expect(() => assertKnownOverrides(env)).not.toThrow();
  });
});

describe('config/.env', () => {
  const text = readFileSync(ENV_FILE, 'utf8');

  // Production loads this file, so the committed copy ships the code's defaults.
  it('sets nothing: every tunable line is commented out', () => {
    expect(Object.keys(parse(text))).toEqual([]);
  });

  // `npm run tunables:env` rewrites only the generated block, so the settings above it survive.
  it('documents the server settings, commented out, above the generated block', () => {
    const settings = text.slice(0, text.indexOf(BEGIN));
    expect(settings).toMatch(/^# PORT=8787$/m);
    expect(settings).toMatch(/^# LOG_LEVEL=info$/m);
    expect(withBlock(text).slice(0, text.indexOf(BEGIN))).toBe(settings);
  });

  it('lists every tunable with its code default', () => {
    expect(text, 'config/.env is stale: run `npm run tunables:env`').toBe(withBlock(text));
  });

  it('names each tunable once', () => {
    const listed = [...tunablesBlock().matchAll(/^# (DMD_\w+)=/gm)].map((m) => m[1]);
    expect(listed.toSorted()).toEqual(knownOverrideNames().toSorted());
  });
});

describe('withBlock', () => {
  const block = `${BEGIN}\n# X\n${END}`;

  it('replaces the whole block, an uncommented line included, and keeps the text around it', () => {
    const old = block.replace('# X', 'DMD_CLOCK__TICK_MS=5');
    expect(withBlock(`head\n\n${old}\ntail\n`, block)).toBe(`head\n\n${block}\ntail\n`);
  });

  it('appends the block to a file without one', () => {
    expect(withBlock('head\n', block)).toBe(`head\n\n${block}\n`);
  });

  it('refuses a file with only one marker', () => {
    expect(() => withBlock(`${END}\n`, block)).toThrow(/markers/);
  });
});
