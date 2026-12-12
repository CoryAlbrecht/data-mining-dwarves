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

function runCli(args: string[]) {
  return spawnSync(process.execPath, ['--import', 'tsx', CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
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
  });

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
});
