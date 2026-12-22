import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import {
  campaignMines,
  compileMine,
  currentConfig,
  exportCampaign,
  generateAuthoredMine,
  generateMine,
  ladder,
  lanLength,
  parseCampaign,
  stringifyCampaign,
  themeOfLan,
  toAuthoredMine,
  validateCampaign,
  type AuthoredMine,
  type Campaign,
} from './index.ts';
import { loadCampaignContext } from './node/loadConfig.ts';

const LAN1 = lanLength(0);
const LAN2 = lanLength(1);
const TWO_LANS = LAN1 + LAN2;

function cloneCampaign(c: Campaign): Campaign {
  return parseCampaign('test', parse(stringifyCampaign(c)));
}

function sampleAuthoredCampaign(): Campaign {
  const mines = Array.from({ length: TWO_LANS }, (_, i) => generateMine(i + 1));
  return exportCampaign(
    mines,
    {
      id: 'round-trip',
      title: 'Round Trip',
      description: 'Generated run exported as a Campaign.',
      version: 1,
    },
    currentConfig().themes,
  );
}

describe('Campaign format & round-trip', () => {
  it('exports a generated multi-LAN run to YAML, validates cleanly, and replays the exact same Mines', () => {
    const generated = Array.from({ length: TWO_LANS }, (_, i) => generateMine(i + 1));
    const campaign = exportCampaign(
      generated,
      {
        id: 'replay-test',
        title: 'Replay Test',
        description: 'Replays a 2-LAN generated run.',
        version: 1,
        availableFrom: '2026-12-01',
        availableUntil: '2027-01-01',
        end: true,
      },
      currentConfig().themes,
    );

    const yamlText = stringifyCampaign(campaign);
    const parsed = parseCampaign('replay-test.yaml', parse(yamlText), 'replay-test');
    expect(parsed).toEqual(campaign);

    const ctx = loadCampaignContext();
    const validation = validateCampaign('replay-test.yaml', parsed, ctx);
    expect(validation.errors).toEqual([]);
    expect(validation.warnings).toEqual([]);

    const replayed = campaignMines(parsed, Object.fromEntries(ctx.themes));
    expect(replayed).toEqual(generated);
  });

  it('replays a mixed Campaign (authored LAN followed by generated LAN)', () => {
    const lan1Theme = themeOfLan(0);
    const lan2Theme = themeOfLan(1);
    const authored = Array.from({ length: LAN1 }, (_, i) => toAuthoredMine(generateMine(i + 1), lan1Theme));
    const campaign: Campaign = {
      id: 'mixed',
      title: 'Mixed',
      description: 'Authored LAN 1 + generated LAN 2',
      version: 1,
      lans: [
        { theme: lan1Theme.id, mines: authored, forkLevel: 2 },
        { theme: lan2Theme.id, mines: LAN2 },
      ],
    };
    const replayed = campaignMines(campaign, currentConfig().themes);
    expect(replayed).toHaveLength(TWO_LANS);
    expect(replayed).toEqual(Array.from({ length: TWO_LANS }, (_, i) => generateMine(i + 1)));
  });

  it('round-trips generateAuthoredMine through compileMine identically over depths 1–20', () => {
    const { themes } = currentConfig();
    for (let depth = 1; depth <= 20; depth++) {
      const expected = generateMine(depth);
      const compiled = compileMine(generateAuthoredMine(depth), {
        depth,
        lan: expected.lan,
        lanIndex: expected.lanIndex,
        theme: themes[expected.theme.id]!,
      });
      expect(compiled).toEqual(expected);
    }
  });

  it('uses a Theme’s own ladder for mines: N LANs even when procedural.yaml uses another ladder', () => {
    const ctx = loadCampaignContext();
    const baseTheme = ctx.themes.get('VT-100')!;
    const baseCpuLadder = ctx.ladders.get(baseTheme.devices.cpu!.ladder)!;
    const firstDev = baseCpuLadder.devices[0]!;
    const customLadder = {
      ...baseCpuLadder,
      name: 'CPU-custom',
      devices: baseCpuLadder.devices.map((d) => ({ ...d, id: d.id.replace('cpu:', 'cpu-custom:') })),
    };
    const customTheme = {
      ...baseTheme,
      id: 'Custom',
      devices: { ...baseTheme.devices, cpu: { ladder: 'CPU-custom', tiers: [firstDev.tier, firstDev.tier] as [number, number] } },
    };
    const ladders = new Map(ctx.ladders);
    ladders.set('CPU-custom', customLadder);

    const campaign: Campaign = {
      id: 'custom-ladder',
      title: 'Custom Ladder',
      description: 'Uses a non-procedural CPU ladder.',
      version: 1,
      lans: [{ theme: 'Custom', mines: 1 }],
    };
    const [mine] = campaignMines(campaign, { ...Object.fromEntries(ctx.themes), Custom: customTheme }, ladders);
    expect(mine!.devices.some((d) => d.model === firstDev.id.replace('cpu:', 'cpu-custom:'))).toBe(true);
  });

  describe('digging tunables on authored LANs', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.resetModules();
    });

    it('still applies digging tunables when compiling an authored Mine', async () => {
      const mine = toAuthoredMine(generateMine(1), currentConfig().themes['VT-100']);
      const theme = currentConfig().themes['VT-100']!;

      vi.resetModules();
      vi.stubEnv('DMD_DIG_CURVE__ROCK_BASE', '100');
      const fresh = await import('./index.ts');
      const def = fresh.compileMine(mine, { depth: 1, lan: 0, lanIndex: 0, theme });

      const rock = def.blocks.find((b) => b.kind === 'rock');
      if (rock?.kind !== 'rock') throw new Error('expected a rock');
      expect(rock.size).toBe(fresh.rockSize(rock.level));
      expect(rock.size).toBeGreaterThan(20);

      const buried = def.devices.find((d) => d.buried)!;
      expect(buried.size).toBe(fresh.buriedDeviceSize(buried.level, buried.w, buried.h));
      expect(def.exit.size).toBe(fresh.portSize(def.exit.level, def.exit.width));
    });
  });
});

describe('Campaign validator', () => {
  const ctx = loadCampaignContext();

  function firstMine(c: Campaign): AuthoredMine {
    return (c.lans[0]!.mines as AuthoredMine[])[0]!;
  }

  describe('structural faults (errors)', () => {
    it('flags bad-grid-size when grid rows or columns are wrong or contain bad characters', () => {
      const c = cloneCampaign(sampleAuthoredCampaign());
      firstMine(c).grid = '####\n....\n#E##';
      const res = validateCampaign('bad.yaml', c, ctx);
      expect(res.errors.some((e) => e.code === 'bad-grid-size')).toBe(true);

      const c2 = cloneCampaign(sampleAuthoredCampaign());
      const lines = firstMine(c2).grid.split('\n');
      lines[2] = 'X' + lines[2]!.slice(1);
      firstMine(c2).grid = lines.join('\n');
      const res2 = validateCampaign('bad-char.yaml', c2, ctx);
      expect(res2.errors.some((e) => e.code === 'bad-grid-size')).toBe(true);
    });

    it('flags unknown-id for unknown Theme, Device, Comm Port Technology, Bug species, and chip', () => {
      const cTheme = cloneCampaign(sampleAuthoredCampaign());
      cTheme.lans[0]!.theme = 'CGA-missing';
      expect(validateCampaign('t.yaml', cTheme, ctx).errors.some((e) => e.code === 'unknown-id')).toBe(true);

      const cDev = cloneCampaign(sampleAuthoredCampaign());
      firstMine(cDev).devices[0]!.id = 'cpu:nonexistent';
      expect(validateCampaign('d.yaml', cDev, ctx).errors.some((e) => e.code === 'unknown-id')).toBe(true);

      const cPort = cloneCampaign(sampleAuthoredCampaign());
      const p = firstMine(cPort).port;
      if (p.kind === 'port') p.tech = 'comm:carrier-pigeon';
      expect(validateCampaign('p.yaml', cPort, ctx).errors.some((e) => e.code === 'unknown-id')).toBe(true);

      const cBug = cloneCampaign(sampleAuthoredCampaign());
      const bugEntry = Object.values(firstMine(cBug).cells).find((cell) => cell.bug)!;
      bugEntry.bug!.type = 'syntax-spider' as 'typo-locust';
      expect(validateCampaign('b.yaml', cBug, ctx).errors.some((e) => e.code === 'unknown-id')).toBe(true);

      const cChip = cloneCampaign(sampleAuthoredCampaign());
      const anyCell = Object.values(firstMine(cChip).cells)[0]!;
      anyCell.loot = { kind: 'chip', chip: 'cpu:bogus', count: 1 };
      expect(validateCampaign('c.yaml', cChip, ctx).errors.some((e) => e.code === 'unknown-id')).toBe(true);

      const cNext = cloneCampaign(sampleAuthoredCampaign());
      cNext.lans[0]!.next = 'does-not-exist';
      expect(validateCampaign('n.yaml', cNext, ctx).errors.some((e) => e.code === 'unknown-id')).toBe(true);
    });

    it('flags no-entry when bottom wall has no E or more than one E', () => {
      const c = cloneCampaign(sampleAuthoredCampaign());
      const lines = firstMine(c).grid.split('\n');
      lines[lines.length - 1] = '########';
      firstMine(c).grid = lines.join('\n');
      expect(validateCampaign('no-entry.yaml', c, ctx).errors.some((e) => e.code === 'no-entry')).toBe(true);

      const c2 = cloneCampaign(sampleAuthoredCampaign());
      const lines2 = firstMine(c2).grid.split('\n');
      lines2[lines2.length - 1] = 'E######E';
      firstMine(c2).grid = lines2.join('\n');
      expect(validateCampaign('two-entries.yaml', c2, ctx).errors.some((e) => e.code === 'no-entry')).toBe(true);
    });

    it('flags unreachable-port when Devices/fork() wall off the port or top wall P mismatches port', () => {
      const c = cloneCampaign(sampleAuthoredCampaign());
      const m = firstMine(c);
      // Put an 8×1 solid row of Devices across row 1 so the port in row 0 is completely cut off.
      const lines = m.grid.split('\n');
      for (let x = 0; x < 8; x++) delete m.cells[`${x},1`];
      lines[2] = 'DDDDDDDD';
      m.grid = lines.join('\n');
      m.devices = [{ id: ladder('cpu')[0]!.id, x: 0, y: 1, w: 8, h: 1 }];
      const res = validateCampaign('blocked.yaml', c, ctx);
      expect(res.errors.some((e) => e.code === 'unreachable-port')).toBe(true);

      const c2 = cloneCampaign(sampleAuthoredCampaign());
      const lines2 = firstMine(c2).grid.split('\n');
      lines2[0] = '########';
      firstMine(c2).grid = lines2.join('\n');
      expect(validateCampaign('no-p.yaml', c2, ctx).errors.some((e) => e.code === 'unreachable-port')).toBe(true);
    });

    it('flags device-overlap when a Device overlaps another Device, fork(), or non-D cells', () => {
      const c = cloneCampaign(sampleAuthoredCampaign());
      const m = firstMine(c);
      m.devices.push({ ...m.devices[0]!, id: ladder('cpu')[0]!.id });
      expect(validateCampaign('overlap.yaml', c, ctx).errors.some((e) => e.code === 'device-overlap')).toBe(true);

      const c2 = cloneCampaign(sampleAuthoredCampaign());
      firstMine(c2).devices[0]!.x = 1; // shifted onto non-D cells and leaves D uncovered
      expect(validateCampaign('mismatch-d.yaml', c2, ctx).errors.some((e) => e.code === 'device-overlap')).toBe(true);
    });

    it('flags missing-usb-port on a LAN last Mine and unexpected-usb-port on an earlier Mine', () => {
      const c = cloneCampaign(sampleAuthoredCampaign());
      const lan1Mines = c.lans[0]!.mines as AuthoredMine[];
      lan1Mines[lan1Mines.length - 1]!.port = { kind: 'port', tech: 'comm:serial-300', x: 0, width: 2 };
      expect(validateCampaign('no-usb.yaml', c, ctx).errors.some((e) => e.code === 'missing-usb-port')).toBe(true);

      const c2 = cloneCampaign(sampleAuthoredCampaign());
      const lan1 = c2.lans[0]!.mines as AuthoredMine[];
      lan1[0]!.port = { kind: 'usb', x: lan1[0]!.port.x, width: lan1[0]!.port.width };
      expect(validateCampaign('early-usb.yaml', c2, ctx).errors.some((e) => e.code === 'unexpected-usb-port')).toBe(true);
    });

    it('flags cell-mismatch when cells disagrees with r/e/B in grid', () => {
      const c = cloneCampaign(sampleAuthoredCampaign());
      const m = firstMine(c);
      const firstKey = Object.keys(m.cells)[0]!;
      delete m.cells[firstKey];
      expect(validateCampaign('missing-cell.yaml', c, ctx).errors.some((e) => e.code === 'cell-mismatch')).toBe(true);

      const c2 = cloneCampaign(sampleAuthoredCampaign());
      const m2 = firstMine(c2);
      const bugKey = Object.entries(m2.cells).find(([, v]) => v.bug)![0];
      delete m2.cells[bugKey]!.bug;
      expect(validateCampaign('missing-bug.yaml', c2, ctx).errors.some((e) => e.code === 'cell-mismatch')).toBe(true);
    });
  });

  describe('style problems (warnings)', () => {
    it('warns device-outside-tier-range for a Device or Comm port outside the Theme tier range', () => {
      const c = cloneCampaign(sampleAuthoredCampaign());
      const vt = themeOfLan(0);
      const cpuTiers = vt.devices.cpu!.tiers;
      const outCpu = ctx.ladders
        .get(vt.devices.cpu!.ladder)!
        .devices.find((d) => d.tier < cpuTiers[0] || d.tier > cpuTiers[1])!;
      const commTiers = vt.devices.comm.tiers;
      const outComm = ctx.ladders
        .get(vt.devices.comm.ladder)!
        .devices.find((d) => d.tier < commTiers[0] || d.tier > commTiers[1])!;
      firstMine(c).devices[0]!.id = outCpu.id;
      const p = firstMine(c).port;
      if (p.kind === 'port') p.tech = outComm.id;
      const res = validateCampaign('tiers.yaml', c, ctx);
      expect(res.errors).toEqual([]);
      expect(res.warnings.filter((w) => w.code === 'device-outside-tier-range')).toHaveLength(2);
    });

    it('accepts a Device id shared across two ladders without warning when its tier on the Theme ladder is in range', () => {
      const c = cloneCampaign(sampleAuthoredCampaign());
      const first = firstMine(c);
      const vt = themeOfLan(0);
      const themeCpuLadder = ctx.ladders.get(vt.devices.cpu!.ladder)!;
      const devId = first.devices[0]!.id;
      const sharedDev = themeCpuLadder.devices.find((d) => d.id === devId)!;
      const otherLadder = {
        ...themeCpuLadder,
        name: 'CPUs-other',
        devices: [{ ...sharedDev, tier: vt.devices.cpu!.tiers[1] + 5 }],
      };
      const ladders = new Map(ctx.ladders);
      ladders.set('CPUs-other', otherLadder);
      const res = validateCampaign('shared-id.yaml', c, { themes: ctx.themes, ladders });
      expect(res.errors).toEqual([]);
      expect(res.warnings.filter((w) => w.code === 'device-outside-tier-range')).toEqual([]);
    });

    it('warns device-not-flush when a producing Device is not flush to a side wall', () => {
      const c = cloneCampaign(sampleAuthoredCampaign());
      const m = firstMine(c);
      const lines = m.grid.split('\n');
      // Build a 2×2 Device at x=3, y=5 (not flush to left=0 or right=6)
      for (let cy = 5; cy <= 6; cy++) {
        for (let cx = 3; cx <= 4; cx++) {
          delete m.cells[`${cx},${cy}`];
        }
        lines[cy + 1] = lines[cy + 1]!.slice(0, 3) + 'DD' + lines[cy + 1]!.slice(5);
      }
      // Clear any previous D cells on old device 0 and reuse device 0 at (3,5)
      const old = m.devices[0]!;
      for (let cy = old.y; cy < old.y + old.h; cy++) {
        let row = lines[cy + 1]!.split('');
        for (let cx = old.x; cx < old.x + old.w; cx++) row[cx] = '.';
        lines[cy + 1] = row.join('');
      }
      m.devices[0] = { id: old.id, x: 3, y: 5, w: 2, h: 2 };
      m.grid = lines.join('\n');

      const res = validateCampaign('not-flush.yaml', c, ctx);
      expect(res.errors).toEqual([]);
      expect(res.warnings.some((w) => w.code === 'device-not-flush')).toBe(true);
    });

    it('warns rock-level-off-curve when an ordinary rock Level is far off the Rock curve', () => {
      const c = cloneCampaign(sampleAuthoredCampaign());
      const m = firstMine(c);
      const lines = m.grid.split('\n');
      const ordinaryKey = Object.keys(m.cells).find((k) => {
        const [x, y] = k.split(',').map(Number);
        return lines[y! + 1]![x!] === 'r';
      })!;
      m.cells[ordinaryKey]!.level = 25;
      const res = validateCampaign('off-curve.yaml', c, ctx);
      expect(res.errors).toEqual([]);
      expect(res.warnings.some((w) => w.code === 'rock-level-off-curve')).toBe(true);
    });
  });
});
