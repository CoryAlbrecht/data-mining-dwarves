import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { parseCampaign } from '../packages/shared/src/campaigns.ts';
import { STOCK_CONFIG_DIR } from '../packages/shared/src/node/loadConfig.ts';

const ROOT = resolve(import.meta.dirname, '..');
const CLI = resolve(import.meta.dirname, 'campaign.ts');

function runCli(args: string[], env?: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, ['--import', 'tsx', CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    ...(env ? { env: { ...process.env, ...env } } : {}),
  });
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dmd-campaign-cli-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('campaign CLI', () => {
  it('validates and renders the stock config/campaigns/sample.yaml', () => {
    const sample = join(STOCK_CONFIG_DIR, 'campaigns', 'sample.yaml');
    const val = runCli(['validate', sample]);
    expect(val.status).toBe(0);
    expect(val.stdout).toContain('OK: sample (4 Mines, 0 errors, 0 warnings)');

    const ren = runCli(['render', sample, '1']);
    expect(ren.status).toBe(0);
    expect(ren.stdout).toContain('Mine 1');
    expect(ren.stdout).toContain('[VT-100]');
  }, 15_000);

  it('supports new (with --tunable), add-mine, render, and validate end to end', () => {
    const file = join(dir, 'custom.yaml');
    const created = runCli([
      'new',
      file,
      '--theme',
      'VT-100',
      '--mines',
      '2',
      '--tunable',
      'BUG_SPAWN.perMine=2',
    ]);
    expect(created.status).toBe(0);
    expect(created.stdout).toContain('Created');

    let parsed = parseCampaign(file, parse(readFileSync(file, 'utf8')));
    expect(parsed.lans).toHaveLength(1);
    const minesBefore = parsed.lans[0]!.mines as ReturnType<typeof parseCampaign>['lans'][0]['mines'];
    expect(Array.isArray(minesBefore)).toBe(true);
    if (Array.isArray(minesBefore)) {
      expect(minesBefore).toHaveLength(2);
      expect(minesBefore[0]!.port.kind).toBe('port');
      expect(minesBefore[1]!.port.kind).toBe('usb');
      const bugsInMine1 = Object.values(minesBefore[0]!.cells).filter((c) => c.bug);
      expect(bugsInMine1).toHaveLength(2);
    }

    const added = runCli(['add-mine', file]);
    expect(added.status).toBe(0);
    parsed = parseCampaign(file, parse(readFileSync(file, 'utf8')));
    if (Array.isArray(parsed.lans[0]!.mines)) {
      expect(parsed.lans[0]!.mines).toHaveLength(3);
      expect(parsed.lans[0]!.mines[1]!.port.kind).toBe('port');
      expect(parsed.lans[0]!.mines[2]!.port.kind).toBe('usb');
    }

    const ren = runCli(['render', file]);
    expect(ren.status).toBe(0);
    expect(ren.stdout).toContain('Mine 1');
    expect(ren.stdout).toContain('Mine 3');

    const val = runCli(['validate', file]);
    expect(val.status).toBe(0);
    expect(val.stdout).toContain('OK: custom (3 Mines, 0 errors, 0 warnings)');
  }, 15_000);

  it('exits non-zero on campaign validate when structural errors or filename/id mismatches exist', () => {
    const file = join(dir, 'bad.yaml');
    execFileSync(process.execPath, ['--import', 'tsx', CLI, 'new', file, '--theme', 'VT-100', '--mines', '2'], {
      cwd: ROOT,
    });
    const text = readFileSync(file, 'utf8').replace('#####E##', '########');
    writeFileSync(file, text);

    const val = runCli(['validate', file]);
    expect(val.status).toBe(1);
    expect(val.stderr).toContain('ERROR [no-entry]');
    expect(val.stderr).toContain('FAILED:');

    const mismatch = join(dir, 'other-name.yaml');
    writeFileSync(mismatch, text.replace('########', '#####E##'));
    const valMismatch = runCli(['validate', mismatch]);
    expect(valMismatch.status).toBe(1);
    expect(valMismatch.stderr).toContain('must match file name "other-name"');
  });

  it('supports --tunables <file> and --tunables=<file> on new and add-mine with comments and non-DMD keys', () => {
    const envFile1 = join(dir, 'tunables1.env');
    writeFileSync(
      envFile1,
      [
        '# Full-line comment',
        '',
        'PORT=8787',
        'LOG_LEVEL=debug',
        'TLS_CERT_FILE=/tmp/cert.pem',
        'DMD_BUG_SPAWN__PER_MINE=2 # inline comment',
        'DMD_LAYOUT__HOLES_LOW="0.4"',
        '',
      ].join('\n'),
    );

    const file = join(dir, 'from-env.yaml');
    const created = runCli(['new', file, '--theme', 'VT-100', '--mines', '1', '--tunables', envFile1]);
    expect(created.status).toBe(0);

    let parsed = parseCampaign(file, parse(readFileSync(file, 'utf8')));
    const mines1 = parsed.lans[0]!.mines;
    expect(Array.isArray(mines1)).toBe(true);
    if (Array.isArray(mines1)) {
      const bugs1 = Object.values(mines1[0]!.cells).filter((c) => c.bug);
      expect(bugs1).toHaveLength(2);
    }

    const envFile2 = join(dir, 'tunables2.env');
    writeFileSync(envFile2, 'DMD_BUG_SPAWN__PER_MINE=3\n');
    const added = runCli(['add-mine', file, `--tunables=${envFile2}`]);
    expect(added.status).toBe(0);

    parsed = parseCampaign(file, parse(readFileSync(file, 'utf8')));
    const mines2 = parsed.lans[0]!.mines;
    expect(Array.isArray(mines2)).toBe(true);
    if (Array.isArray(mines2)) {
      expect(mines2).toHaveLength(2);
      const bugs2 = Object.values(mines2[1]!.cells).filter((c) => c.bug);
      expect(bugs2).toHaveLength(3);
    }
  }, 15_000);

  it('applies --tunables and --tunable in left-to-right CLI order, overriding inherited process.env', () => {
    const envSets0 = join(dir, 'sets0.env');
    writeFileSync(envSets0, 'DMD_BUG_SPAWN__PER_MINE=0\n');
    const envSets2 = join(dir, 'sets2.env');
    writeFileSync(envSets2, 'DMD_BUG_SPAWN__PER_MINE=2\n');
    const inherited = { DMD_BUG_SPAWN__PER_MINE: '1' };

    const bugCount = (yamlPath: string) => {
      const parsed = parseCampaign(yamlPath, parse(readFileSync(yamlPath, 'utf8')));
      const mines = parsed.lans[0]!.mines;
      if (!Array.isArray(mines)) throw new Error('expected authored mines');
      return Object.values(mines[0]!.cells).filter((c) => c.bug).length;
    };

    const fileA = join(dir, 'case-a.yaml');
    const resA = runCli(
      ['new', fileA, '--theme', 'VT-100', '--mines', '1', '--tunables', envSets0, '--tunables', envSets2],
      inherited,
    );
    expect(resA.status).toBe(0);
    expect(bugCount(fileA)).toBe(2);

    const fileB = join(dir, 'case-b.yaml');
    const resB = runCli(
      ['new', fileB, '--theme', 'VT-100', '--mines', '1', '--tunables', envSets2, '--tunable', 'BUG_SPAWN.perMine=0'],
      inherited,
    );
    expect(resB.status).toBe(0);
    expect(bugCount(fileB)).toBe(0);

    const fileC = join(dir, 'case-c.yaml');
    const resC = runCli(
      ['new', fileC, '--theme', 'VT-100', '--mines', '1', '--tunable', 'BUG_SPAWN.perMine=0', '--tunables', envSets2],
      inherited,
    );
    expect(resC.status).toBe(0);
    expect(bugCount(fileC)).toBe(2);
  }, 15_000);

  it('exits non-zero on --tunables errors (missing value, missing file, unknown DMD_ key, invalid value)', () => {
    const file = join(dir, 'err.yaml');

    const trailing = runCli(['new', file, '--theme', 'VT-100', '--mines', '1', '--tunables']);
    expect(trailing.status).toBe(1);
    expect(trailing.stderr).toContain('Missing value after --tunables');

    const emptyEq = runCli(['new', file, '--theme', 'VT-100', '--mines', '1', '--tunables=']);
    expect(emptyEq.status).toBe(1);
    expect(emptyEq.stderr).toContain('Missing value after --tunables');

    const missingFile = runCli([
      'new',
      file,
      '--theme',
      'VT-100',
      '--mines',
      '1',
      '--tunables',
      join(dir, 'does-not-exist.env'),
    ]);
    expect(missingFile.status).toBe(1);
    expect(missingFile.stderr).toContain('Failed to read --tunables file');

    const unknownKeyFile = join(dir, 'unknown.env');
    writeFileSync(unknownKeyFile, 'DMD_NOPE=1\n');
    const unknownKey = runCli(['new', file, '--theme', 'VT-100', '--mines', '1', '--tunables', unknownKeyFile]);
    expect(unknownKey.status).toBe(1);
    expect(unknownKey.stderr).toContain('names no tunable');

    const invalidValFile = join(dir, 'invalid.env');
    writeFileSync(invalidValFile, 'DMD_BUG_SPAWN__PER_MINE=notanumber\n');
    const invalidVal = runCli(['new', file, '--theme', 'VT-100', '--mines', '1', '--tunables', invalidValFile]);
    expect(invalidVal.status).toBe(1);
    expect(invalidVal.stderr).toContain('expected a number');
  });

  it('mentions --tunables <file> in --help usage output', () => {
    const help = runCli(['--help']);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('--tunables <file>');
  });
});
