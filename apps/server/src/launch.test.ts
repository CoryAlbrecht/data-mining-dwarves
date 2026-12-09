// The official launch: `dotenvx run -f <file> … -- node apps/server/src/index.ts`. Plain node runs
// the TypeScript through its built-in type stripping, imports through the @dmd/shared link included.
import { execFileSync, spawn, spawnSync, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const dotenvx = join(root, 'node_modules/.bin/dotenvx');

/** A port nothing is listening on right now. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer().listen(0, () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
    probe.on('error', reject);
  });
}

/** The environment of a shell with none of the settings under test, and not inside vitest. */
function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(DMD_|VITEST)/.test(key) || ['API_PORT', 'PORT', 'NODE_ENV', 'CLIENT_DIST', 'TLS_CERT_FILE', 'TLS_KEY_FILE'].includes(key)) delete env[key];
  }
  return env;
}

let child: ChildProcess | undefined;
let dir: string | undefined;

afterEach(() => {
  child?.kill();
  child = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

/** Starts the server through dotenvx with these env files. */
function start(files: string[]): ChildProcessWithoutNullStreams {
  const args = ['run', '--ignore=MISSING_ENV_FILE', ...files.flatMap((f) => ['-f', f]), '--', 'node', 'apps/server/src/index.ts'];
  const proc = spawn(dotenvx, args, { cwd: root, env: cleanEnv() });
  child = proc;
  return proc;
}

/** Launches the server with these env files and resolves with the port and startup line. */
function launch(files: string[]): Promise<{ port: number; line: string }> {
  const proc = start(files);
  return new Promise((resolve, reject) => {
    let out = '';
    const onData = (chunk: Buffer) => {
      out += String(chunk);
      const m = /(listening on https?:\/\/(?:\[[^\]]+\]|[^:]+):(\d+))/.exec(out);
      if (m) resolve({ port: Number(m[2]), line: m[1]! });
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', (code) => reject(new Error(`server exited (${code}) before listening:\n${out}`)));
  });
}

describe('launching through a dotenvx file list', () => {
  it('serves the game under plain node on the PORT an env file sets', async () => {
    dir = mkdtempSync(join(tmpdir(), 'dmd-launch-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>dwarves</title>');
    const expectedPort = await freePort();
    const envFile = join(dir, 'install.env');
    writeFileSync(envFile, `NODE_ENV=production\nPORT=${expectedPort}\nCLIENT_DIST=${dir}\n`);

    const { port, line } = await launch([join(dir, 'missing.env'), envFile]);
    expect(port).toBe(expectedPort);
    expect(line).not.toContain('localhost');
    const page = await fetch(`http://localhost:${port}/`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<title>dwarves</title>');
  }, 20_000);

  it('stops at startup, naming TLS_KEY_FILE, when only TLS_CERT_FILE is set', async () => {
    dir = mkdtempSync(join(tmpdir(), 'dmd-launch-'));
    const envFile = join(dir, 'install.env');
    writeFileSync(envFile, `PORT=${await freePort()}\nTLS_CERT_FILE=${join(dir, 'cert.pem')}\n`);

    const proc = start([envFile]);
    let out = '';
    proc.stdout.on('data', (chunk: Buffer) => (out += String(chunk)));
    proc.stderr.on('data', (chunk: Buffer) => (out += String(chunk)));
    const code = await new Promise<number | null>((resolve) => proc.on('exit', resolve));

    expect(code).not.toBe(0);
    expect(out).toContain('TLS_CERT_FILE is set but TLS_KEY_FILE is not');
    expect(out).not.toContain('listening on');
  }, 20_000);
});

describe('stopping', () => {
  it('exits 0 on SIGTERM to the dotenvx launch, which forwards it to the server', async () => {
    dir = mkdtempSync(join(tmpdir(), 'dmd-launch-'));
    const envFile = join(dir, 'install.env');
    writeFileSync(envFile, `PORT=${await freePort()}\n`);
    await launch([envFile]);

    const proc = child!;
    const exited = new Promise<number | null>((resolve) => proc.on('exit', resolve));
    proc.kill('SIGTERM');
    expect(await exited).toBe(0);
  }, 20_000);
});

/** Runs the health check through dotenvx with these env files, as the Docker HEALTHCHECK does. */
function healthcheck(files: string[]): { status: number | null; output: string } {
  const args = ['run', '--quiet', '--ignore=MISSING_ENV_FILE', ...files.flatMap((f) => ['-f', f]), '--', 'node', 'apps/server/src/healthcheck.ts'];
  const res = spawnSync(dotenvx, args, { cwd: root, env: cleanEnv(), encoding: 'utf8', timeout: 15_000 });
  return { status: res.status, output: res.stdout + res.stderr };
}

const hasOpenssl = spawnSync('openssl', ['version']).status === 0;

describe('the health check', () => {
  it('passes against a running server, finding its port in the same env files', async () => {
    dir = mkdtempSync(join(tmpdir(), 'dmd-health-'));
    const envFile = join(dir, 'install.env');
    writeFileSync(envFile, `PORT=${await freePort()}\n`);
    await launch([envFile]);

    const { status, output } = healthcheck([envFile]);
    expect(output).toContain('All systems mining.');
    expect(status).toBe(0);
  }, 30_000);

  it('fails when nothing listens on the port', async () => {
    dir = mkdtempSync(join(tmpdir(), 'dmd-health-'));
    const envFile = join(dir, 'install.env');
    writeFileSync(envFile, `PORT=${await freePort()}\n`);

    expect(healthcheck([envFile]).status).not.toBe(0);
  }, 30_000);

  it.skipIf(!hasOpenssl)('passes against a server on HTTPS with a self-signed certificate', async () => {
    dir = mkdtempSync(join(tmpdir(), 'dmd-health-'));
    const [cert, key] = [join(dir, 'cert.pem'), join(dir, 'key.pem')];
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-days', '1', '-keyout', key, '-out', cert], { stdio: 'ignore' });
    const envFile = join(dir, 'install.env');
    writeFileSync(envFile, `PORT=${await freePort()}\nTLS_CERT_FILE=${cert}\nTLS_KEY_FILE=${key}\n`);
    await launch([envFile]);

    const { status, output } = healthcheck([envFile]);
    expect(output).toContain('All systems mining.');
    expect(status).toBe(0);
  }, 30_000);
});
