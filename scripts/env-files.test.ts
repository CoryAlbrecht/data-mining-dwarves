// Every committed env file must still start the game: a tunable renamed or removed in code, or a
// malformed value, would otherwise break `npm run dev` with nothing in `npm test` noticing.
import { readdirSync, readFileSync } from 'node:fs';
import { parse } from '@dotenvx/dotenvx';
import { describe, expect, it } from 'vitest';
import { assertKnownOverrides } from '../packages/shared/src/index.ts';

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
