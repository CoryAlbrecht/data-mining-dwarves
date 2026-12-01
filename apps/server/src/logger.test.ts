import { describe, expect, it, vi } from 'vitest';
import type winston from 'winston';
import { createLogger, LOG_LEVELS, type LoggerEnv } from './logger.ts';

// Winston's console transport writes through console._stdout, which vitest points away from
// process.stdout; spy there to see the lines a logger prints.
const stdout = (console as unknown as { _stdout: NodeJS.WritableStream })._stdout;

/** The lines `log` prints with a logger built from `env`. */
async function printed(env: LoggerEnv, log: (logger: winston.Logger) => void): Promise<string[]> {
  const write = vi.spyOn(stdout, 'write').mockImplementation(() => true);
  log(createLogger(env));
  await new Promise((resolve) => setImmediate(resolve));
  const lines = write.mock.calls.map(([chunk]) => String(chunk).trimEnd());
  write.mockRestore();
  return lines;
}

describe('createLogger', () => {
  it('prints JSON with a timestamp in production', async () => {
    const [line, ...rest] = await printed({ NODE_ENV: 'production' }, (l) => l.info('dug', { depth: 3 }));
    expect(rest).toEqual([]);
    const entry = JSON.parse(line ?? '') as Record<string, unknown>;
    expect(entry).toMatchObject({ level: 'info', message: 'dug', depth: 3 });
    expect(Number.isNaN(Date.parse(String(entry.timestamp)))).toBe(false);
  });

  it('prints readable text with its fields on one line outside production', async () => {
    const lines = await printed({ NODE_ENV: 'development' }, (l) => l.info('dug', { depth: 3 }));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('info');
    expect(lines[0]).toContain('dug {"depth":3}');
    expect(() => JSON.parse(lines[0] ?? '')).toThrow();
  });

  it('defaults to info: debug is dropped, info is printed', async () => {
    const lines = await printed({}, (l) => {
      l.debug('hidden');
      l.info('shown');
    });
    expect(lines.join('\n')).not.toContain('hidden');
    expect(lines.join('\n')).toContain('shown');
    expect(await printed({ LOG_LEVEL: '' }, (l) => l.info('blank means default'))).toHaveLength(1);
  });

  it('honours LOG_LEVEL', async () => {
    const debug = await printed({ LOG_LEVEL: 'debug' }, (l) => l.debug('deep'));
    expect(debug.join('\n')).toContain('deep');
    const quiet = await printed({ LOG_LEVEL: 'error' }, (l) => l.warn('skipped'));
    expect(quiet).toEqual([]);
  });

  it('stops on an unknown LOG_LEVEL, naming the variable and the allowed levels', () => {
    expect(() => createLogger({ LOG_LEVEL: 'verbos' })).toThrow(/LOG_LEVEL.*verbos/);
    expect(() => createLogger({ LOG_LEVEL: 'verbos' })).toThrow(LOG_LEVELS.join(', '));
  });

  it('stays quiet while tests run', async () => {
    expect(await printed({ NODE_ENV: 'test' }, (l) => l.error('shh'))).toEqual([]);
    expect(await printed({ VITEST: 'true' }, (l) => l.error('shh'))).toEqual([]);
  });
});
