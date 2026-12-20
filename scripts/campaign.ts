/**
 * Campaign CLI (`npm run campaign -- <command> ...`):
 *   campaign new <file> --theme <theme> --mines <N> [--tunable <K=V>...] [--tunables <file>...] [--id <id>] [--title <title>] [--description <desc>] [--procedural]
 *   campaign add-mine <file> [--tunable <K=V>...] [--tunables <file>...]
 *   campaign render <file> [mine]
 *   campaign validate <file>
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
    '  npm run campaign -- new <file> --theme <theme> --mines <N> [--tunable K=V ...] [--tunables <file> ...] [--id <id>] [--title <title>] [--description <desc>] [--procedural]',
    '  npm run campaign -- add-mine <file> [--tunable K=V ...] [--tunables <file> ...]',
    '  npm run campaign -- render <file> [mine]',
    '  npm run campaign -- validate <file>',
  ].join('\n');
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

  if (command === 'new') {
    const parsed = parseArgs({
      args,
      options: {
        theme: { type: 'string' },
        mines: { type: 'string' },
        id: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        procedural: { type: 'boolean', default: false },
      },
      allowPositionals: true,
    });
    const file = parsed.positionals[0];
    if (!file) throw new Error('campaign new: missing <file>\n' + usage());
    const theme = parsed.values.theme;
    if (!theme) throw new Error('campaign new: missing --theme <theme>');
    if (!ctx.themes.has(theme)) throw new Error(`campaign new: unknown Theme "${theme}" (available: ${[...ctx.themes.keys()].join(', ')})`);
    const minesCount = Number(parsed.values.mines);
    if (!Number.isInteger(minesCount) || minesCount < 1) {
      throw new Error(`campaign new: --mines must be a whole number >= 1, not ${JSON.stringify(parsed.values.mines)}`);
    }

    const id = parsed.values.id ?? basename(file, extname(file));
    const title = parsed.values.title ?? id;
    const description = parsed.values.description ?? `Campaign ${id} (${theme}, ${minesCount} Mines)`;

    const mines = parsed.values.procedural ?
      minesCount
    : shared.withConfig(
        { ...ctx.config, ladders: laddersFor(theme), themes: themesObj, lans: [{ theme, mines: minesCount }] },
        () => Array.from({ length: minesCount }, (_, i) => shared.generateAuthoredMine(i + 1)),
      );

    const campaign: ReturnType<typeof shared.parseCampaign> = {
      id,
      title,
      description,
      version: 1,
      lans: [{ theme, mines }],
    };
    const { errors } = shared.validateCampaign(file, campaign, { themes: ctx.themes, ladders: ctx.ladders });
    if (errors.length > 0) throw new Error(`${errors[0]!.where}: ${errors[0]!.message}`);

    const abs = resolve(file);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, shared.stringifyCampaign(campaign), 'utf8');
    console.log(`Created ${file} (${id}, ${minesCount} Mine${minesCount === 1 ? '' : 's'} in ${theme})`);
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
