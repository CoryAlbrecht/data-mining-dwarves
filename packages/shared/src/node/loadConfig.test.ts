import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { identityHash, mineId } from '../layout.ts';
import { configDirs, loadConfig, STOCK_CONFIG_DIR } from './loadConfig.ts';

/** A fresh config directory per test, standing in for an Install's `/config`. */
let own: string;
beforeEach(() => {
  own = mkdtempSync(join(tmpdir(), 'dmd-config-'));
  mkdirSync(join(own, 'devices'));
});
afterEach(() => rmSync(own, { recursive: true, force: true }));

/** Writes `text` as `devices/<name>.yaml` in the Install's directory, and returns its path. */
function put(name: string, text: string): string {
  const path = join(own, 'devices', `${name}.yaml`);
  writeFileSync(path, text);
  return path;
}

const load = () => loadConfig({ CONFIG_DIR: own });

/** A producing ladder file with `devices` (YAML list items) under the usual top fields. */
const ladderFile = (devices: string, top = 'type: cpu\nbaseFillRate: 1\nbaseBuffer: 300') => `${top}\ndevices:\n${devices}`;
const cpu = (id: string, tier: number, more = '') =>
  `  - id: ${id}\n    name: ${id} CPU\n    pun: A pun.\n    tier: ${tier}\n${more}`;

describe('loadConfig', () => {
  it('reads the stock ladders, one in use per type', () => {
    const config = loadConfig();
    expect(Object.keys(config.ladders).sort()).toEqual(['comm', 'cpu', 'dram', 'storage', 'vram']);
    expect(config.ladders.cpu.devices[0]).toEqual({ id: 'cpu:4004-cpu', name: '4004 CPU', pun: '4 bits of pure ambition.', tier: 0, weight: 1 });
    expect(config.ladders.comm.devices.at(-1)).toMatchObject({ id: 'comm:gigabit', speed: '1 Gbps', label: 'GbE' });
  });

  it('reads CONFIG_DIR after the stock directory, and the stock one alone without it', () => {
    expect(configDirs({})).toEqual([STOCK_CONFIG_DIR]);
    expect(configDirs({ CONFIG_DIR: own })).toEqual([STOCK_CONFIG_DIR, own]);
    expect(configDirs({ CONFIG_DIR: STOCK_CONFIG_DIR })).toEqual([STOCK_CONFIG_DIR]);
  });

  it("lets an Install's file replace a stock ladder, and that changes the Mine identity", () => {
    const stock = loadConfig();
    put('CPUs', ladderFile(cpu('cpu:4004-cpu', 0, '    fillRate: 2\n') + cpu('cpu:rock', 1).replace('rock CPU', 'Rock CPU')));
    const tuned = load();
    expect(tuned.ladders.cpu.devices.map((d) => d.id)).toEqual(['cpu:4004-cpu', 'cpu:rock']);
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
    put('CPU-x86', ladderFile(cpu('cpu:4004-cpu', 0).replace('cpu:4004-cpu CPU', '4004 CPU').replace('A pun.', '4 bits of pure ambition.') + cpu('cpu:a', 0, '    weight: 3\n')));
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
      const path = put('CPU-x', ladderFile(cpu('cpu:4004-cpu', 0)));
      expect(load).toThrow(`${path}: device "cpu:4004-cpu" has name "cpu:4004-cpu CPU", but ${join(STOCK_CONFIG_DIR, 'devices', 'CPUs.yaml')} gives it "4004 CPU"`);
      put('CPU-x', ladderFile(cpu('cpu:4004-cpu', 0).replace('cpu:4004-cpu CPU', '4004 CPU')));
      expect(load).toThrow(`${path}: device "cpu:4004-cpu" has pun "A pun.", but`);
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

    it('a ladder in use of the wrong type', () => {
      const path = put('CPUs', ladderFile(cpu('d', 0), 'type: dram\nbaseFillRate: 1\nbaseBuffer: 300'));
      expect(load).toThrow(`${path}: is the cpu ladder in use, but has type dram`);
    });
  });
});
