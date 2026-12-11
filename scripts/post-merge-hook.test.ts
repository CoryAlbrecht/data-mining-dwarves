import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { gitFreeEnv } from './block-main-checkout.ts';

const HOOKS = resolve(import.meta.dirname, '../.githooks');

/**
 * The environment the git calls run in: no GIT_* variables leak in (the pre-commit hook runs these
 * tests with GIT_INDEX_FILE and friends set), and `npm` on PATH is a stand-in that records its
 * arguments and exits with NPM_EXIT.
 */
function sandboxEnv(bin: string, log: string, npmExit = 0): NodeJS.ProcessEnv {
  return {
    ...gitFreeEnv(),
    PATH: `${bin}:${process.env.PATH}`,
    NPM_LOG: log,
    NPM_EXIT: String(npmExit),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
}

describe('the post-merge hook', () => {
  let origin: string;
  let clone: string;
  let bin: string;
  let log: string;

  const git = (cwd: string, args: string[], npmExit = 0) => {
    const r = spawnSync('git', args, { cwd, env: sandboxEnv(bin, log, npmExit), encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
    return r;
  };
  const commit = (file: string, text: string) => {
    writeFileSync(join(origin, file), text);
    git(origin, ['add', file]);
    git(origin, ['commit', '-q', '-m', `change ${file}`]);
  };
  const npmCalls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);

  beforeEach(() => {
    const root = mkdtempSync(join(tmpdir(), 'post-merge-'));
    origin = join(root, 'origin');
    clone = join(root, 'clone');
    bin = join(root, 'bin');
    log = join(root, 'npm.log');
    mkdirSync(origin);
    mkdirSync(bin);
    writeFileSync(join(bin, 'npm'), '#!/bin/sh\necho "$*" >> "$NPM_LOG"\nexit "$NPM_EXIT"\n');
    chmodSync(join(bin, 'npm'), 0o755);
    git(origin, ['init', '-q', '-b', 'main']);
    commit('package-lock.json', '{"v":1}\n');
    commit('README.md', 'one\n');
    git(root, ['clone', '-q', origin, clone]);
    git(clone, ['config', 'core.hooksPath', HOOKS]);
  });

  it('is executable', () => {
    expect(statSync(join(HOOKS, 'post-merge')).mode & 0o111).not.toBe(0);
  });

  it('runs npm ci when a pull changes package-lock.json', () => {
    commit('package-lock.json', '{"v":2}\n');
    const r = git(clone, ['pull', '--ff-only']);
    expect(npmCalls()).toEqual(['ci']);
    expect(r.stdout + r.stderr).toMatch(/package-lock\.json changed/);
  });

  it('leaves the install alone when a pull does not touch package-lock.json', () => {
    commit('README.md', 'two\n');
    git(clone, ['pull', '--ff-only']);
    expect(npmCalls()).toEqual([]);
  });

  it('says so clearly when npm ci fails, and that the merge itself stands', () => {
    commit('package-lock.json', '{"v":3}\n');
    const r = git(clone, ['pull', '--ff-only'], 1);
    expect(npmCalls()).toEqual(['ci']);
    expect(r.stderr).toMatch(/npm ci failed/);
    expect(r.stderr).toMatch(/merge itself is done/);
  });
});
