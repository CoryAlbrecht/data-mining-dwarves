import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { identityHash, mineId } from '../layout.ts';
import { configDirs, loadConfig, loadInstall, STOCK_CONFIG_DIR } from './loadConfig.ts';

/** A fresh config directory per test, standing in for an Install's `/config`. */
let own: string;
beforeEach(() => {
  own = mkdtempSync(join(tmpdir(), 'dmd-config-'));
  mkdirSync(join(own, 'devices'));
  mkdirSync(join(own, 'themes'));
});
afterEach(() => rmSync(own, { recursive: true, force: true }));

/** Writes `text` as `devices/<name>.yaml` in the Install's directory, and returns its path. */
function put(name: string, text: string): string {
  const path = join(own, 'devices', `${name}.yaml`);
  writeFileSync(path, text);
  return path;
}

const load = () => loadConfig({ CONFIG_DIR: own });

/** Writes `text` as `<sub>/<file>` in the Install's directory, and returns its path. */
function putFile(sub: string, file: string, text: string): string {
  const path = join(own, sub, file);
  writeFileSync(path, text);
  return path;
}

/** A producing ladder file with `devices` (YAML list items) under the usual top fields. */
const ladderFile = (devices: string, top = 'type: cpu\nbaseFillRate: 1\nbaseBuffer: 300') => `${top}\ndevices:\n${devices}`;
const cpu = (id: string, tier: number, more = '') =>
  `  - id: ${id}\n    name: ${id} CPU\n    pun: A pun.\n    tier: ${tier}\n${more}`;

describe('loadConfig', () => {
  it('reads the stock ladders, one in use per type', () => {
    const config = loadConfig();
    expect(Object.keys(config.ladders).sort()).toEqual(['comm', 'coprocessor', 'cpu', 'dram', 'storage', 'vram']);
    expect(config.ladders.cpu!.devices.length).toBeGreaterThan(0);
    expect(config.ladders.cpu!.name).toBe(config.themes[config.lans[0]!.theme]!.devices.cpu!.ladder);
    expect(config.ladders.cpu!.devices[0]).toMatchObject({
      id: expect.stringMatching(/^cpu:/),
      name: expect.any(String),
      pun: expect.any(String),
      tier: expect.any(Number),
    });
    expect(config.ladders.comm.devices.at(-1)).toMatchObject({ id: 'comm:gigabit', speed: '1 Gbps', label: 'GbE' });
  });

  it('reads CONFIG_DIR after the stock directory, and the stock one alone without it', () => {
    expect(configDirs({})).toEqual([STOCK_CONFIG_DIR]);
    expect(configDirs({ CONFIG_DIR: own })).toEqual([STOCK_CONFIG_DIR, own]);
    expect(configDirs({ CONFIG_DIR: STOCK_CONFIG_DIR })).toEqual([STOCK_CONFIG_DIR]);
  });

  it("lets an Install's file replace a stock ladder, and that changes the Mine identity", () => {
    const stock = loadConfig();
    const cpuLadderName = stock.ladders.cpu!.name;
    const first = stock.ladders.cpu!.devices[0]!;
    const maxTier = Math.max(...Object.values(stock.themes).map((t) => t.devices.cpu?.tiers[1] ?? 0));
    const devs = [
      cpu(first.id, first.tier, '    fillRate: 2\n')
        .replace(`${first.id} CPU`, first.name)
        .replace('A pun.', first.pun),
      ...Array.from({ length: maxTier + 1 }, (_, t) => cpu(`cpu:rock-${t}`, t).replace(`rock-${t} CPU`, `Rock ${t} CPU`)),
    ].join('');
    put(cpuLadderName, ladderFile(devs));
    const tuned = load();
    expect(tuned.ladders.cpu!.devices.map((d) => d.id).slice(0, 2)).toEqual([first.id, 'cpu:rock-0']);
    expect(tuned.ladders.dram).toEqual(stock.ladders.dram);
    expect(mineId(identityHash({}, tuned))).not.toBe(mineId(identityHash({}, stock)));
  });

  it('checks a ladder file no type uses, but leaves it out of the game and the Mine identity', () => {
    const stock = loadConfig();
    put('CPU-SPARC', ladderFile(cpu('cpu:sparc', 0)));
    const config = load();
    expect(config.hash).toBe(stock.hash);
    expect(config.ladders).toEqual(stock.ladders);
    put('CPU-SPARC', ladderFile(cpu('cpu:sparc', 0) + cpu('cpu:sparc', 1)));
    expect(load).toThrow('CPU-SPARC.yaml: device "cpu:sparc": duplicate id in this file');
  });

  it('accepts devices sharing a tier, an id listed in two ladders the same way, and a coprocessor ladder', () => {
    const firstCpu = loadConfig().ladders.cpu!.devices[0]!;
    const fillers = Array.from({ length: firstCpu.tier }, (_, t) => cpu(`cpu:filler-${t}`, t)).join('');
    const shared = cpu(firstCpu.id, firstCpu.tier)
      .replace(`${firstCpu.id} CPU`, firstCpu.name)
      .replace('A pun.', firstCpu.pun);
    put('CPU-x86', ladderFile(fillers + shared + cpu('cpu:a', firstCpu.tier, '    weight: 3\n')));
    put('Copros', ladderFile(cpu('fpu:8087', 0), 'type: coprocessor\nbaseFillRate: 1\nbaseBuffer: 300'));
    expect(load).not.toThrow();
  });

  describe('refuses, naming the file', () => {
    it('a gap in the tiers', () => {
      const path = put('CPU-x', ladderFile(cpu('a', 0) + cpu('b', 2)));
      expect(load).toThrow(`${path}: tiers skip from 0 to 2`);
    });

    it('a duplicate id within a file', () => {
      const path = put('CPU-x', ladderFile(cpu('a', 0) + cpu('a', 1)));
      expect(load).toThrow(`${path}: device "a": duplicate id in this file`);
    });

    it('a name or pun that disagrees with another file for the same id', () => {
      put('CPU-a', ladderFile(cpu('cpu:conflict', 0)));
      const second = put('CPU-b', ladderFile(cpu('cpu:conflict', 0).replace('cpu:conflict CPU', 'Other CPU')));
      expect(load).toThrow(`${second}: device "cpu:conflict" has name "Other CPU", but`);
      put('CPU-b', ladderFile(cpu('cpu:conflict', 0).replace('A pun.', 'Different pun.')));
      expect(load).toThrow(`${second}: device "cpu:conflict" has pun "Different pun.", but`);
    });

    it.each([
      ['type', 'baseFillRate: 1\nbaseBuffer: 300', cpu('a', 0), 'missing required field "type"'],
      ['baseFillRate', 'type: cpu\nbaseBuffer: 300', cpu('a', 0), 'missing required field "baseFillRate"'],
      ['baseBuffer', 'type: cpu\nbaseFillRate: 1', cpu('a', 0), 'missing required field "baseBuffer"'],
      ['a device id', undefined, '  - name: A\n    pun: p\n    tier: 0\n', 'device #1: missing required field "id"'],
      ['a device name', undefined, '  - id: a\n    pun: p\n    tier: 0\n', 'device "a": missing required field "name"'],
      ['a device pun', undefined, '  - id: a\n    name: A\n    tier: 0\n', 'device "a": missing required field "pun"'],
      ['a device tier', undefined, '  - id: a\n    name: A\n    pun: p\n', 'device "a": missing required field "tier"'],
    ])('a missing required field: %s', (_, top, devices, message) => {
      const path = put('CPU-x', ladderFile(devices, top));
      expect(load).toThrow(`${path}: ${message}`);
    });

    it('a missing speed on a Comm technology', () => {
      const path = put('Comm-x', 'type: comm\ndevices:\n  - id: c\n    name: C\n    pun: p\n    tier: 0\n');
      expect(load).toThrow(`${path}: device "c": missing required field "speed"`);
    });

    it('a missing devices list', () => {
      const path = put('CPU-x', 'type: cpu\nbaseFillRate: 1\nbaseBuffer: 300\n');
      expect(load).toThrow(`${path}: missing required field "devices"`);
    });

    it('an unknown type', () => {
      const path = put('GPU', ladderFile(cpu('a', 0), 'type: gpu\nbaseFillRate: 1\nbaseBuffer: 300'));
      expect(load).toThrow(`${path}: unknown type "gpu"`);
    });

    it('an unknown field, and a field of the wrong kind', () => {
      const path = put('CPU-x', ladderFile(cpu('a', 0, '    fillrate: 2\n')));
      expect(load).toThrow(`${path}: device "a": unknown field "fillrate"`);
      put('CPU-x', ladderFile(cpu('a', 0, '    weight: 0\n')));
      expect(load).toThrow(`${path}: device "a": "weight" must be a number above 0`);
      put('CPU-x', ladderFile(cpu('a', 0.5)));
      expect(load).toThrow(`${path}: device "a": "tier" must be a whole number`);
      put('CPU-x', ladderFile(cpu('a', 0, '    speed: 9 bps\n')));
      expect(load).toThrow(`${path}: device "a": unknown field "speed"`);
    });

    /** A Comm ladder file with one technology carrying `more` (YAML lines under the device). */
    const commFile = (more: string) => `type: comm\ndevices:\n  - id: c\n    name: C\n    pun: p\n    tier: 0\n    speed: 9 bps\n${more}`;

    it.each([
      ['fillRate: -1', 'CPU-x', ladderFile(cpu('a', 0, '    fillRate: -1\n')), 'device "a": "fillRate" must be a number above 0'],
      ['fillRate: 0', 'CPU-x', ladderFile(cpu('a', 0, '    fillRate: 0\n')), 'device "a": "fillRate" must be a number above 0'],
      ['buffer: 0', 'CPU-x', ladderFile(cpu('a', 0, '    buffer: 0\n')), 'device "a": "buffer" must be a number above 0'],
      ['buffer: lots', 'CPU-x', ladderFile(cpu('a', 0, '    buffer: lots\n')), 'device "a": "buffer" must be a number above 0'],
      ['baseFillRate: -1', 'CPU-x', ladderFile(cpu('a', 0), 'type: cpu\nbaseFillRate: -1\nbaseBuffer: 300'), '"baseFillRate" must be a number of at least 0'],
      ['capacity: 0', 'Comm-x', commFile('    capacity: 0\n'), 'device "c": "capacity" must be a whole number of at least 1'],
      ['capacity: 1.5', 'Comm-x', commFile('    capacity: 1.5\n'), 'device "c": "capacity" must be a whole number of at least 1'],
      ['bandwidth: 0', 'Comm-x', commFile('    bandwidth: 0\n'), 'device "c": "bandwidth" must be a number above 0'],
      ['label: ""', 'Comm-x', commFile('    label: ""\n'), 'device "c": "label" must be non-empty text'],
      ['speed: ""', 'Comm-x', commFile('').replace('speed: 9 bps', 'speed: ""'), 'device "c": "speed" must be non-empty text'],
    ])('a bad value: %s', (_, name, text, message) => {
      const path = put(name, text);
      expect(load).toThrow(`${path}: ${message}`);
    });

    it('a file that is not YAML', () => {
      const path = put('CPU-x', 'type: cpu\n  devices: [\n');
      expect(load).toThrow(`${path}: not valid YAML`);
    });

  });
});

/** The stock VT-100 Theme's YAML, to change for a test. */
const VT100 = readFileSync(join(STOCK_CONFIG_DIR, 'themes', 'VT-100.yaml'), 'utf8');

/** Writes `text` as Theme `id`'s YAML (and, unless `css` is false, a CSS file) in the Install's directory. */
function putTheme(id: string, text: string, css: string | false = `.theme-${id} {}`): string {
  if (css !== false) putFile('themes', `${id}.css`, css);
  return putFile('themes', `${id}.yaml`, text);
}

/** The stock VT-100 YAML with `from` replaced by `to`; throws if `from` is not in it. */
function vt100(from: string, to: string): string {
  if (!VT100.includes(from)) throw new Error(`not in VT-100.yaml: ${from}`);
  return VT100.replace(from, to);
}

describe('loadConfig: Themes and LANs', () => {
  it('reads the Themes config/procedural.yaml uses, the LANs, and the CSS and fonts the page loads', () => {
    const { config, themes } = loadInstall();
    expect(Object.keys(config.themes)).toEqual(['VT-100', 'CGA', 'EGA', 'VGA', 'classic']);
    expect(config.lans.length).toBeGreaterThan(0);
    expect(config.lans[0]!.theme).toBe('VT-100');
    for (const lan of config.lans) {
      expect(Number.isInteger(lan.mines) && lan.mines > 0).toBe(true);
    }
    const vt = config.themes['VT-100']!;
    expect(vt).toMatchObject({ name: 'VT-100', font: ['VT323', 'DMD Unifont', 'Noto Emoji'], inks: { normal: '#5dff7a' } });
    expect(vt.glyphs.rock).toEqual(['▓', '▒', '░']);
    expect(config.themes.CGA!.glyphs.rock).toEqual([
      { ch: '▓', ink: 'brown' },
      { ch: '▒', ink: 'brown' },
      { ch: '░', ink: 'brown' },
    ]);
    expect(config.themes.CGA!.glyphs.encrypted).toEqual([
      { ch: '╬', ink: 'magenta' },
      { ch: '┼', ink: 'magenta' },
      { ch: '·', ink: 'magenta' },
    ]);
    expect(vt.devices.vram).toEqual({ ladder: 'VRAM', tiers: [0, 0], firstMine: 2 });
    expect(vt.palettes).toBeUndefined();
    expect(config.themes.VGA!.palettes).toHaveLength(7);
    expect(config.themes.classic!.palettes).toHaveLength(3);
    expect(themes.css).toContain('.theme-VT-100');
    expect(themes.css).toContain('.theme-CGA');
    expect(themes.css).toContain('.theme-classic');
    expect(themes.css).toContain('.theme-EGA');
    expect(themes.css).toContain('.theme-VGA');
    expect([...themes.fonts.keys()]).toEqual(
      [...vt.fonts, ...config.themes.CGA!.fonts, ...config.themes.EGA!.fonts, ...config.themes.VGA!.fonts].map((f) => f.file),
    );
  });

  it("lets an Install's Theme or its CSS replace the stock one, and either changes the Mine identity", () => {
    const stock = loadConfig();
    putTheme('VT-100', vt100('  - Legacy Code Caverns\n', ''), false);
    const renamed = load();
    expect(renamed.themes['VT-100']!.mineNames).toEqual(['C:\\> The Shallow Cache', 'The BASIC Basement']);
    expect(renamed.hash).not.toBe(stock.hash);
    rmSync(join(own, 'themes', 'VT-100.yaml'));
    putFile('themes', 'VT-100.css', '.theme-VT-100 { color: red; }');
    const { config, themes } = loadInstall({ CONFIG_DIR: own });
    expect(themes.css).toContain('color: red');
    expect(config.hash).not.toBe(stock.hash);
  });

  it('checks a Theme no LAN uses, but leaves it out of the game and the Mine identity', () => {
    const stock = loadConfig();
    putTheme('Amber', vt100('name: VT-100', 'name: Amber'));
    const config = load();
    expect(config.hash).toBe(stock.hash);
    expect(Object.keys(config.themes)).toEqual(['VT-100', 'CGA', 'EGA', 'VGA', 'classic']);
    putTheme('Amber', vt100('  item: "¤"\n', ''));
    expect(load).toThrow('Amber.yaml: glyphs: missing glyph "item"');
  });

  it('accepts a glyph with an ink and a background, a Bug glyph, strings, and a LAN list of its own', () => {
    putTheme('VT-100', vt100('  item: "¤"', '  item: { ch: "¤", ink: bold, bg: normal }\n  bugs: { typo-locust: "?" }') + 'strings: { title: Hi }\n', false);
    putFile('.', 'procedural.yaml', 'lans:\n  - { theme: VT-100, mines: 2 }\n');
    const config = load();
    expect(config.themes['VT-100']!.glyphs.item).toEqual({ ch: '¤', ink: 'bold', bg: 'normal' });
    expect(config.themes['VT-100']!.glyphs.bugs).toEqual({ 'typo-locust': '?' });
    expect(config.lans).toEqual([{ theme: 'VT-100', mines: 2 }]);
    expect(Object.keys(config.themes)).toEqual(['VT-100']);
  });

  describe('refuses, naming the file', () => {
    it('an unknown ink, in a glyph or in a palette', () => {
      const path = putTheme('VT-100', vt100('  item: "¤"', '  item: { ch: "¤", ink: amber }'), false);
      expect(load).toThrow(`${path}: glyphs: item: unknown ink "amber"`);
      putTheme('VT-100', vt100('  item: "¤"', '  item: { ch: "¤", bg: amber }'), false);
      expect(load).toThrow(`${path}: glyphs: item: unknown ink "amber"`);
      putTheme('VT-100', vt100('mineNames:', 'palettes:\n  - { amber: "#ffb000" }\nmineNames:'), false);
      expect(load).toThrow(`${path}: palette #1: unknown ink "amber"`);
    });

    it('an ink that is not a hex colour', () => {
      const path = putTheme('VT-100', vt100('  bold: "#b8ffc6"', '  bold: "red; background: url(x)"'), false);
      expect(load).toThrow(`${path}: inks: ink "bold" must be a hex colour`);
    });

    it('a ladder file of the wrong type', () => {
      const replaced = VT100.replace(/cpu: \{ ladder: [^,]+,/, 'cpu: { ladder: DRAM,');
      expect(replaced).not.toBe(VT100);
      const path = putTheme('VT-100', replaced, false);
      expect(load).toThrow(`${path}: devices.cpu: ladder "DRAM" is a dram ladder, not cpu`);
    });

    it('a ladder file that does not exist', () => {
      const replaced = VT100.replace(/cpu: \{ ladder: [^,]+,/, 'cpu: { ladder: CPU-x86,');
      expect(replaced).not.toBe(VT100);
      const path = putTheme('VT-100', replaced, false);
      expect(load).toThrow(`${path}: devices.cpu: no ladder file "CPU-x86.yaml"`);
    });

    it('a tier range outside its ladder, or backwards', () => {
      const path = putTheme('VT-100', vt100('dram: { ladder: DRAM, tiers: [0, 5] }', 'dram: { ladder: DRAM, tiers: [0, 12] }'), false);
      expect(load).toThrow(`${path}: devices.dram: tiers [0, 12] are outside ladder "DRAM", whose tiers run 0–11`);
      putTheme('VT-100', vt100('dram: { ladder: DRAM, tiers: [0, 5] }', 'dram: { ladder: DRAM, tiers: [3, 0] }'), false);
      expect(load).toThrow(`${path}: devices.dram: "tiers" must be [from, to]`);
    });

    it.each([
      ['a wear glyph list', '  rock: ["▓", "▒", "░"] # untouched → nearly dug out\n', 'glyphs: missing glyph "rock"'],
      ['a dwarf frame list', '  dwarf: ["☺", "☻", "☺", "☼"] # [0] idle; mining cycles through all\n', 'glyphs: missing glyph "dwarf"'],
      ['a Wall piece', ' tl: "╔",', 'glyphs: missing glyph "wall.tl"'],
      ['a port end', '  gapL: "╡"\n', 'glyphs: missing glyph "gapL"'],
      ['the collect mark', '  collect: "⇩"\n', 'glyphs: missing glyph "collect"'],
    ])('a missing glyph: %s', (_, from, message) => {
      const path = putTheme('VT-100', vt100(from, ''), false);
      expect(load).toThrow(`${path}: ${message}`);
    });

    it('an empty glyph, an empty wear list, and a glyph for a Bug that does not exist', () => {
      const path = putTheme('VT-100', vt100('  item: "¤"', '  item: ""'), false);
      expect(load).toThrow(`${path}: glyphs: item: a glyph must not be empty`);
      putTheme('VT-100', vt100('  encrypted: ["╬", "┼", "·"]', '  encrypted: []'), false);
      expect(load).toThrow(`${path}: glyphs: "encrypted" must be a list of at least one glyph`);
      putTheme('VT-100', vt100('  item: "¤"', '  item: "¤"\n  bugs: { feature: "!" }'), false);
      expect(load).toThrow(`${path}: glyphs: bugs: unknown Bug "feature"`);
    });

    it('a missing Comm ladder, an unknown Device type and an unknown field', () => {
      const path = putTheme('VT-100', vt100('  comm: { ladder: CommPorts, tiers: [0, 5] }\n', ''), false);
      expect(load).toThrow(`${path}: devices: missing required field "comm"`);
      putTheme('VT-100', vt100('  cpu:', '  gpu: { ladder: DRAM, tiers: [0, 0] }\n  cpu:'), false);
      expect(load).toThrow(`${path}: devices: unknown field "gpu"`);
      putTheme('VT-100', `${VT100}colour: green\n`, false);
      expect(load).toThrow(`${path}: unknown field "colour"`);
    });

    it('a Theme without its CSS, or naming a font file it does not ship', () => {
      const path = putTheme('Amber', vt100('name: VT-100', 'name: Amber'), false);
      expect(load).toThrow(`${path}: no Amber.css beside it`);
      putTheme('Amber', vt100('vt323-latin-400-normal.woff2', 'amber.woff2'));
      expect(load).toThrow(`${path}: font "amber.woff2" is not in themes/fonts/`);
      putTheme('Amber', vt100('vt323-latin-400-normal.woff2', '../../secret.woff2'));
      expect(load).toThrow(`${path}: font #1: "file" must be a .woff2, .woff, .ttf or .otf file name with no folder`);
    });

    it('a Theme file name that is no CSS class name', () => {
      const path = putTheme('8-bit', vt100('name: VT-100', 'name: 8-bit'));
      expect(load).toThrow(`${path}: a Theme's file name must be letters, digits, _ and -, starting with a letter`);
    });

    it('a LAN list naming a Theme that does not exist, or no Mines', () => {
      const path = putFile('.', 'procedural.yaml', 'lans:\n  - { theme: NoSuchTheme, mines: 4 }\n');
      expect(load).toThrow(`${path}: LAN #1: no Theme "NoSuchTheme" in config/themes`);
      putFile('.', 'procedural.yaml', 'lans:\n  - { theme: VT-100, mines: 0 }\n');
      expect(load).toThrow(`${path}: LAN #1: "mines" must be a whole number of at least 1`);
    });

    it('two Themes in use that use different ladders for one type', () => {
      const stock = loadConfig();
      const stockCpuLadder = stock.ladders.cpu!.name;
      const classicMaxTier = stock.themes.classic!.devices.cpu!.tiers[1];
      put('CPU-x86', ladderFile(Array.from({ length: classicMaxTier + 1 }, (_, t) => cpu(`cpu:x-${t}`, t)).join('')));
      const classic = readFileSync(join(STOCK_CONFIG_DIR, 'themes', 'classic.yaml'), 'utf8');
      const path = putTheme('classic', classic.replace(/cpu:\s*\{\s*ladder:\s*[^,]+/, 'cpu: { ladder: CPU-x86'), false);
      expect(load).toThrow(`${path}: devices.cpu uses ladder "CPU-x86", but Theme VT-100 uses "${stockCpuLadder}"`);
    });
  });

  describe('campaigns', () => {
    it('loads valid Campaigns (including style warnings) and refuses Campaigns with structural errors', () => {
      mkdirSync(join(own, 'campaigns'), { recursive: true });
      const sample = readFileSync(join(STOCK_CONFIG_DIR, 'campaigns', 'sample.yaml'), 'utf8');
      // Style warning (off-curve rock Level 25) still loads without throwing.
      const withWarning = sample.replace(/level: \d+,/, 'level: 25,');
      expect(withWarning).not.toBe(sample);
      putFile('campaigns', 'sample.yaml', withWarning);
      expect(load).not.toThrow();

      // Structural error (id mismatch or missing entry) throws naming the file.
      const badId = putFile('campaigns', 'wrong-id.yaml', sample);
      expect(load).toThrow(`${badId}: "id" ("sample") must match file name "wrong-id"`);

      rmSync(badId);
      const badGrid = putFile('campaigns', 'broken.yaml', sample.replace('id: sample', 'id: broken').replace('#####E##', '########'));
      expect(load).toThrow(`${badGrid}: LAN #1: Mine #1: bottom wall must have exactly one Entry (E)`);
    });
  });
});
