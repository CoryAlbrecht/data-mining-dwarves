import { Hono } from 'hono';
import { MINE_ID, MINE_ID_PARAM } from '@dmd/shared';
import { generateLevel } from '../data/levels.ts';

/** Body of the refusal a Mine request gets when its identity is not this server's. */
export interface MineIdMismatch {
  error: string;
  expected: string;
  got: string | null;
}

export const levels = new Hono().get('/:depth', (c) => {
  const depth = Number(c.req.param('depth'));
  if (!Number.isInteger(depth) || depth < 1 || depth > 10_000) {
    return c.json({ error: 'depth must be an integer from 1 to 10000' }, 400);
  }
  // The URL names the generator version and overrides the client expects. Serving a Mine from
  // another set under that URL would let caches keep it as the client's, so refuse instead.
  const got = c.req.query(MINE_ID_PARAM) ?? null;
  if (got !== MINE_ID) {
    const body: MineIdMismatch = {
      error: `Mine identity ${got === null ? 'missing' : `"${got}"`}; this server generates "${MINE_ID}" (generator version and overrides hash). In dev, restart \`npm run dev\` so client and server load the same DMD_* overrides.`,
      expected: MINE_ID,
      got,
    };
    return c.json(body, 409);
  }
  // A Mine's URL carries its generator version and overrides, so it can be cached forever.
  c.header('Cache-Control', 'public, max-age=31536000, immutable');
  return c.json(generateLevel(depth));
});
