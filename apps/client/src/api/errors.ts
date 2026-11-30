/**
 * The server refused a Mine because it generates Mines of another identity (generator version or
 * tunable overrides) than this client asked for: a new deploy, or in dev a client and server
 * started with different `DMD_*` overrides. The message is the server's, naming both identities.
 */
export class MineIdMismatchError extends Error {
  override name = 'MineIdMismatchError';
}

/** What to tell the player when a Mine can't be fetched because of `err`, or null if it isn't that. */
export function mineIdMismatchLine(err: unknown, dev: boolean): string | null {
  if (!(err instanceof MineIdMismatchError)) return null;
  return dev
    ? 'Blueprint mismatch: client and server load different DMD_* tunables. Restart `npm run dev`.'
    : 'The Mines were remodelled while you were away. Reload the page for the new blueprints.';
}
