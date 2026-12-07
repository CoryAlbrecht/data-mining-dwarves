export type PortEnv = { API_PORT?: string; PORT?: string };

/** Where the server listens when neither `API_PORT` nor `PORT` is set. */
export const DEFAULT_PORT = 8787;

/**
 * The port the server listens on. `PORT` is the documented setting (default 8787); `API_PORT`,
 * the name `npm run dev` and `serve:private` use, wins when set. A set but empty value counts as
 * unset; anything other than a whole number from 0 to 65535 throws.
 */
export function listenPort(env: PortEnv): number {
  const [name, value] = env.API_PORT ? ['API_PORT', env.API_PORT] : ['PORT', env.PORT];
  if (!value) return DEFAULT_PORT;
  const port = Number(value);
  if (!/^\d+$/.test(value) || port > 65535) {
    throw new Error(`${name} is "${value}"; it must be a whole number from 0 to 65535.`);
  }
  return port;
}
