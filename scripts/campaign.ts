/**
 * Campaign CLI (`npm run campaign -- <command> ...`):
 *   campaign new <file> --theme <theme> --mines <N> [--procedural] [--fork-level <N>] [--next <id>] [--tunable <K=V>...] [--tunables <file>...] [--id <id>] [--title <title>] [--description <desc>]
 *   campaign add-lan <file> --theme <theme> --mines <N> [--procedural] [--fork-level <N>] [--next <id>] [--tunable <K=V>...] [--tunables <file>...]
 *   campaign add-mine <file> [--tunable <K=V>...] [--tunables <file>...]
 *   campaign render <file> [mine]
 *   campaign validate <file>
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { parse as parseEnv } from '@dotenvx/dotenvx';

function envKeyPart(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .toUpperCase();
}

function toOverrideName(rawKey: string): string {
  if (rawKey.startsWith('DMD_')) return rawKey;
  const parts = rawKey.split('.');
  if (parts.some((p) => !p)) throw new Error(`Invalid tunable key "${rawKey}": expected e.g. LAYOUT.holesLow or DMD_LAYOUT__HOLES_LOW`);
  return `DMD_${parts.map(envKeyPart).join('__')}`;
}

/** Extract `--tunable KEY=VALUE` and `--tunables <file>` flags from argv before importing `@dmd/shared`, which reads `process.env` on load. */
function applyTunableFlags(argv: readonly string[]): { rest: string[]; envOverrides: Record<string, string> } {
  const rest: string[] = [];
  const envOverrides: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--tunables' || arg.startsWith('--tunables=')) {
      const filePath = arg === '--tunables' ? argv[++i] : arg.slice('--tunables='.length);
      if (!filePath) throw new Error('Missing value after --tunables (expected <file>)');
      let content: string;
      try {
        content = readFileSync(resolve(filePath), 'utf8');
      } catch (err) {
        throw new Error(`Failed to read --tunables file "${filePath}": ${(err as Error).message}`);
      }
      const parsed = parseEnv(content, { override: true });
      for (const [key, val] of Object.entries(parsed)) {
        if (!key.startsWith('DMD_')) continue;
        envOverrides[key] = val;
        process.env[key] = val;
      }
      continue;
    }
    let spec: string | undefined;
    if (arg === '--tunable') {
      spec = argv[++i];
      if (spec === undefined) throw new Error('Missing value after --tunable (expected KEY=VALUE)');
    } else if (arg.startsWith('--tunable=')) {
      spec = arg.slice('--tunable='.length);
    } else {
      rest.push(arg);
      continue;
    }
    const eq = spec.indexOf('=');
    if (eq <= 0) throw new Error(`Invalid --tunable "${spec}": expected KEY=VALUE`);
    const envName = toOverrideName(spec.slice(0, eq));
    const val = spec.slice(eq + 1);
    envOverrides[envName] = val;
    process.env[envName] = val;
  }
  return { rest, envOverrides };
}

function usage(): string {
  return [
    'Usage:',
    '  npm run campaign -- new <file> --theme <theme> --mines <N> [--procedural] [--fork-level <N>] [--next <id>] [--tunable K=V ...] [--tunables <file> ...] [--id <id>] [--title <title>] [--description <desc>]',
    '  npm run campaign -- add-lan <file> --theme <theme> --mines <N> [--procedural] [--fork-level <N>] [--next <id>] [--tunable K=V ...] [--tunables <file> ...]',
    '  npm run campaign -- add-mine <file> [--tunable K=V ...] [--tunables <file> ...]',
    '  npm run campaign -- render <file> [mine]',
    '  npm run campaign -- validate <file>',
  ].join('\n');
}

const LAN_CLI_OPTIONS = {
  theme: { type: 'string' },
  mines: { type: 'string' },
  procedural: { type: 'boolean', default: false },
  'fork-level': { type: 'string' },
  next: { type: 'string' },
} as const;

interface LanSpec {
  theme: string;
  minesCount: number;
  procedural: boolean;
  forkLevel?: number;
  next?: string;
}

function parseLanOptions(
  command: 'new' | 'add-lan',
  values: {
    theme?: string;
    mines?: string;
    procedural?: boolean;
    'fork-level'?: string;
    next?: string;
  },
  themes: ReadonlyMap<string, unknown>,
): LanSpec {
  const theme = values.theme;
  if (!theme) throw new Error(`campaign ${command}: missing --theme <theme>`);
  if (!themes.has(theme)) {
    throw new Error(`campaign ${command}: unknown Theme "${theme}" (available: ${[...themes.keys()].join(', ')})`);
  }

  const rawMines = values.mines;
  const minesCount = rawMines !== undefined && rawMines.trim() !== '' ? Number(rawMines) : NaN;
  if (!Number.isInteger(minesCount) || minesCount < 1) {
    throw new Error(`campaign ${command}: --mines must be a whole number >= 1, not ${JSON.stringify(rawMines)}`);
  }

  let forkLevel: number | undefined;
  if (values['fork-level'] !== undefined) {
    const rawFork = values['fork-level'];
    const parsedFork = rawFork.trim() !== '' ? Number(rawFork) : NaN;
    if (!Number.isInteger(parsedFork) || parsedFork < 1) {
      throw new Error(`campaign ${command}: --fork-level must be a whole number >= 1, not ${JSON.stringify(rawFork)}`);
    }
    forkLevel = parsedFork;
  }

  let next: string | undefined;
  if (values.next !== undefined) {
    if (values.next.trim() === '') {
      throw new Error(`campaign ${command}: --next must be a non-empty Campaign id, not ${JSON.stringify(values.next)}`);
    }
    next = values.next;
  }

  return {
    theme,
    minesCount,
    procedural: Boolean(values.procedural),
    ...(forkLevel !== undefined ? { forkLevel } : {}),
    ...(next !== undefined ? { next } : {}),
  };
}

function knownCampaignIds(absFile: string, installed: ReadonlySet<string>): Set<string> {
  const campaigns = new Set(installed);
  const siblingDir = dirname(absFile);
  if (existsSync(siblingDir)) {
    for (const entry of readdirSync(siblingDir)) {
      if (entry.endsWith('.yaml')) campaigns.add(entry.slice(0, -'.yaml'.length));
    }
  }
  return campaigns;
}

function warnIfUnknownNext(next: string | undefined, absFile: string, installed: ReadonlySet<string>): void {
  if (next === undefined) return;
  const known = knownCampaignIds(absFile, installed);
  if (!known.has(next)) {
    console.warn(
      `WARN: next Campaign "${next}" was not found in installed Campaigns or ${dirname(absFile)}; campaign validate will report ERROR [unknown-id] until it exists`,
    );
  }
}

async function run(argv: readonly string[]): Promise<number> {
  const { rest, envOverrides } = applyTunableFlags(argv);
  const [command, ...args] = rest;
  if (!command || command === '--help' || command === '-h') {
    console.log(usage());
    return 0;
  }

  const shared = await import('../packages/shared/src/index.ts');
  const nodeCfg = await import('../packages/shared/src/node/loadConfig.ts');
  if (Object.keys(envOverrides).length > 0) shared.assertKnownOverrides(process.env);

  const ctx = nodeCfg.loadCampaignContext(process.env);
  shared.installConfig(ctx.config);
  const themesObj = Object.fromEntries(ctx.themes);
  const laddersFor = (themeName: string) => {
    const theme = ctx.themes.get(themeName);
    if (!theme) return ctx.config.ladders;
    const out: Record<string, unknown> = { ...ctx.config.ladders };
    for (const type of shared.LADDERS_IN_USE) {
      const use = theme.devices[type];
      if (!use) continue;
      const found = ctx.ladders.get(use.ladder);
      if (found) out[type] = found;
    }
    return out as typeof ctx.config.ladders;
  };

  const buildLan = (
    spec: LanSpec,
    existingPlans: readonly { theme: string; mines: number }[],
    startDepth: number,
  ): ReturnType<typeof shared.parseCampaign>['lans'][number] => {
    const allPlans = [...existingPlans, { theme: spec.theme, mines: spec.minesCount }];
    const mines = spec.procedural ?
      spec.minesCount
    : shared.withConfig(
        { ...ctx.config, ladders: laddersFor(spec.theme), themes: themesObj, lans: allPlans },
        () => Array.from({ length: spec.minesCount }, (_, i) => shared.generateAuthoredMine(startDepth + i)),
      );
    return {
      theme: spec.theme,
      mines,
      ...(spec.forkLevel !== undefined ? { forkLevel: spec.forkLevel } : {}),
      ...(spec.next !== undefined ? { next: spec.next } : {}),
    };
  };

  if (command === 'new') {
    const parsed = parseArgs({
      args,
      options: {
        ...LAN_CLI_OPTIONS,
        id: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
      },
      allowPositionals: true,
    });
    const file = parsed.positionals[0];
    if (!file || parsed.positionals.length > 1) throw new Error('campaign new: expected <file>\n' + usage());
    const spec = parseLanOptions('new', parsed.values, ctx.themes);

    const id = parsed.values.id ?? basename(file, extname(file));
    const title = parsed.values.title ?? id;
    const description = parsed.values.description ?? `Campaign ${id} (${spec.theme}, ${spec.minesCount} Mines)`;

    const campaign: ReturnType<typeof shared.parseCampaign> = {
      id,
      title,
      description,
      version: 1,
      lans: [buildLan(spec, [], 1)],
    };
    const { errors } = shared.validateCampaign(file, campaign, { themes: ctx.themes, ladders: ctx.ladders });
    if (errors.length > 0) throw new Error(`${errors[0]!.where}: ${errors[0]!.message}`);

    const abs = resolve(file);
    warnIfUnknownNext(spec.next, abs, ctx.campaigns);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, shared.stringifyCampaign(campaign), 'utf8');
    console.log(`Created ${file} (${id}, ${spec.minesCount} Mine${spec.minesCount === 1 ? '' : 's'} in ${spec.theme})`);
    return 0;
  }

  if (command === 'add-lan') {
    const parsed = parseArgs({
      args,
      options: { ...LAN_CLI_OPTIONS },
      allowPositionals: true,
    });
    const file = parsed.positionals[0];
    if (!file || parsed.positionals.length > 1) throw new Error('campaign add-lan: expected <file>\n' + usage());
    const spec = parseLanOptions('add-lan', parsed.values, ctx.themes);

    const abs = resolve(file);
    const { campaign, result } = nodeCfg.loadCampaignFile(abs, ctx);
    if (result.errors.length > 0) {
      for (const e of result.errors) console.error(`ERROR [${e.code}] ${e.where}: ${e.message}`);
      return 1;
    }

    const existingPlans = campaign.lans.map((l) => ({
      theme: l.theme,
      mines: typeof l.mines === 'number' ? l.mines : l.mines.length,
    }));
    const prevTotal = existingPlans.reduce((n, l) => n + l.mines, 0);
    campaign.lans.push(buildLan(spec, existingPlans, prevTotal + 1));

    const check = shared.validateCampaign(file, campaign, { themes: ctx.themes, ladders: ctx.ladders });
    if (check.errors.length > 0) throw new Error(`${check.errors[0]!.where}: ${check.errors[0]!.message}`);
    warnIfUnknownNext(spec.next, abs, ctx.campaigns);
    writeFileSync(abs, shared.stringifyCampaign(campaign), 'utf8');
    console.log(
      `Added LAN #${campaign.lans.length} to ${file} (${spec.minesCount} Mine${spec.minesCount === 1 ? '' : 's'} in ${spec.theme})`,
    );
    return 0;
  }

  if (command === 'add-mine') {
    const file = args[0];
    if (!file || args.length > 1) throw new Error('campaign add-mine: expected <file>\n' + usage());
    const abs = resolve(file);
    const { campaign, result } = nodeCfg.loadCampaignFile(abs, ctx);
    if (result.errors.length > 0) {
      for (const e of result.errors) console.error(`ERROR [${e.code}] ${e.where}: ${e.message}`);
      return 1;
    }
    const lastLan = campaign.lans.at(-1)!;
    const prevTotal = campaign.lans.reduce((n, l) => n + (typeof l.mines === 'number' ? l.mines : l.mines.length), 0);
    const nextDepth = prevTotal + 1;

    const updatedPlans = campaign.lans.map((l, idx) => {
      const count = typeof l.mines === 'number' ? l.mines : l.mines.length;
      return { theme: l.theme, mines: idx === campaign.lans.length - 1 ? count + 1 : count };
    });
    shared.withConfig(
      { ...ctx.config, ladders: laddersFor(lastLan.theme), themes: themesObj, lans: updatedPlans },
      () => {
        if (typeof lastLan.mines === 'number') {
          lastLan.mines += 1;
        } else {
          const prevMine = lastLan.mines.at(-1)!;
          if (prevMine.port.kind === 'usb') {
            prevMine.port = {
              kind: 'port',
              tech: shared.startTech(prevTotal),
              x: prevMine.port.x,
              width: prevMine.port.width,
              ...(prevMine.port.buriedLevel !== undefined ? { buriedLevel: prevMine.port.buriedLevel } : {}),
            };
          }
          lastLan.mines.push(shared.generateAuthoredMine(nextDepth));
        }
      },
    );

    const check = shared.validateCampaign(file, campaign, { themes: ctx.themes, ladders: ctx.ladders });
    if (check.errors.length > 0) throw new Error(`${check.errors[0]!.where}: ${check.errors[0]!.message}`);
    writeFileSync(abs, shared.stringifyCampaign(campaign), 'utf8');
    console.log(`Added Mine #${nextDepth} to ${file}`);
    return 0;
  }

  if (command === 'render') {
    const file = args[0];
    if (!file) throw new Error('campaign render: missing <file>\n' + usage());
    const abs = resolve(file);
    const { campaign, result } = nodeCfg.loadCampaignFile(abs, ctx);
    if (result.errors.length > 0) {
      for (const e of result.errors) console.error(`ERROR [${e.code}] ${e.where}: ${e.message}`);
      return 1;
    }

    const entries: { depth: number; theme: string; mine: ReturnType<typeof shared.toAuthoredMine> }[] = [];
    let depth = 1;
    for (const lan of campaign.lans) {
      if (typeof lan.mines === 'number') {
        for (let i = 0; i < lan.mines; i++) {
          const def = shared.campaignMine(campaign, depth, themesObj, ctx.ladders);
          entries.push({ depth, theme: lan.theme, mine: shared.toAuthoredMine(def, ctx.themes.get(lan.theme)) });
          depth++;
        }
      } else {
        for (const mine of lan.mines) {
          entries.push({ depth, theme: lan.theme, mine });
          depth++;
        }
      }
    }

    const pickArg = args[1];
    if (pickArg !== undefined) {
      const n = Number(pickArg);
      if (!Number.isInteger(n) || n < 1 || n > entries.length) {
        throw new Error(`campaign render: mine must be 1..${entries.length}, not ${JSON.stringify(pickArg)}`);
      }
      const entry = entries[n - 1]!;
      console.log(shared.renderMineAscii(entry.mine, { depth: entry.depth, theme: entry.theme }));
      return 0;
    }

    console.log(entries.map((e) => shared.renderMineAscii(e.mine, { depth: e.depth, theme: e.theme })).join('\n\n'));
    return 0;
  }

  if (command === 'validate') {
    const file = args[0];
    if (!file || args.length > 1) throw new Error('campaign validate: expected <file>\n' + usage());
    const abs = resolve(file);
    const { campaign, result } = nodeCfg.loadCampaignFile(abs, ctx);
    for (const w of result.warnings) console.warn(`WARN [${w.code}] ${w.where}: ${w.message}`);
    for (const e of result.errors) console.error(`ERROR [${e.code}] ${e.where}: ${e.message}`);
    const totalMines = campaign.lans.reduce((n, l) => n + (typeof l.mines === 'number' ? l.mines : l.mines.length), 0);
    if (result.errors.length > 0) {
      console.error(`FAILED: ${result.errors.length} error(s), ${result.warnings.length} warning(s)`);
      return 1;
    }
    console.log(`OK: ${campaign.id} (${totalMines} Mines, 0 errors, ${result.warnings.length} warnings)`);
    return 0;
  }

  throw new Error(`Unknown command "${command}"\n` + usage());
}

run(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    console.error((err as Error).message);
    process.exitCode = 1;
  },
);
