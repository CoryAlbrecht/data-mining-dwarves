// Test helper: records what the shared logger receives, so tests can check log entries.
import { Writable } from 'node:stream';
import winston from 'winston';
import { logger } from './logger.ts';

export type LogEntry = { level: string; message: unknown; [field: string]: unknown };

/** Attaches an in-memory transport to the shared logger. Call `stop` when the test ends. */
export function captureLogs() {
  const entries: LogEntry[] = [];
  const stream = new Writable({
    objectMode: true,
    write(info: LogEntry, _encoding, done) {
      entries.push(info);
      done();
    },
  });
  const transport = new winston.transports.Stream({ stream, level: 'silly' });
  logger.add(transport);
  return {
    entries,
    /** Resolves once entries already logged have reached the transport. */
    settled: () => new Promise<void>((resolve) => setImmediate(resolve)),
    stop: () => {
      logger.remove(transport);
    },
  };
}
