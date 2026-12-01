import winston from 'winston';

/** The levels `LOG_LEVEL` may name: winston's npm levels, most severe first. */
export const LOG_LEVELS = Object.keys(winston.config.npm.levels);

export type LoggerEnv = { NODE_ENV?: string; LOG_LEVEL?: string; VITEST?: string };

const { colorize, combine, json, printf, timestamp } = winston.format;

/** One line per entry: `level: message {fields}`, then the stack on the lines below, if any. */
const text = printf(({ level, message, stack, ...fields }) => {
  const extra = Object.keys(fields).length > 0 ? ` ${JSON.stringify(fields)}` : '';
  return `${level}: ${String(message)}${extra}${typeof stack === 'string' ? `\n${stack}` : ''}`;
});

/**
 * Builds the server's logger from an environment: readable colored text unless `NODE_ENV` is
 * `production`, where it writes JSON with a timestamp. The level comes from `LOG_LEVEL`
 * (default `info`); an unknown level throws. Output goes to stdout only, and stays quiet while
 * tests run. The format sits on the console transport, so other transports get the raw entries.
 */
export function createLogger(env: LoggerEnv): winston.Logger {
  const level = env.LOG_LEVEL || 'info'; // set but empty (`LOG_LEVEL=` in an env file) counts as unset
  if (!LOG_LEVELS.includes(level)) {
    throw new Error(`LOG_LEVEL is "${level}"; it must be one of: ${LOG_LEVELS.join(', ')}.`);
  }
  const stdout = new winston.transports.Console({
    format: env.NODE_ENV === 'production' ? combine(timestamp(), json()) : combine(colorize(), text),
    stderrLevels: [],
    silent: env.NODE_ENV === 'test' || env.VITEST !== undefined,
  });
  return winston.createLogger({ level, levels: winston.config.npm.levels, transports: [stdout] });
}

/** The one logger the server writes through, built from the real environment. */
export const logger = createLogger(process.env);
