// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateMine, type MineDef } from '@dmd/shared';
import { fakeStorage } from './fakeStorage.ts';

const KEY = 'dmd-save-v5';

const server = vi.hoisted(() => ({
  serve: (_depth: number): Promise<MineDef> => Promise.reject(new Error('unexpected level fetch')),
  asked: [] as number[],
}));
vi.mock('../api/client.ts', () => ({
  api: {
    level: (depth: number) => {
      server.asked.push(depth);
      return server.serve(depth);
    },
  },
}));

// React's act() needs this flag outside a testing library.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Frozen literal JSON snapshot of a SAVE_FORMAT = 4 save, written without calling any live
 * fixture or generator. If a persisted field changes, this snapshot breaks unless SAVE_FORMAT is
 * bumped or backwards compatibility is preserved.
 */
const FROZEN_SAVE_V4 = `{
  "format": 4,
  "bytes": 420,
  "lifetimeBytes": 900,
  "dwarves": [
    {
      "id": 1,
      "level": 2,
      "depth": 1,
      "pos": 13,
      "target": 9,
      "path": [],
      "goal": null,
      "attacks": 1
    }
  ],
  "dwarvesBought": 0,
  "inventory": {
    "cpu:4004-cpu": 2
  },
  "forkLevel": 1,
  "forkDepth": 1,
  "levels": [
    {
      "depth": 1,
      "lan": 0,
      "lanIndex": 0,
      "themeId": "VT-100",
      "mine": {
        "name": "Mine 1",
        "seed": 1,
        "grid": "#PP#\\nerB.\\n..DD\\n.r..\\n..FF\\n#E##",
        "cells": {
          "0,0": { "level": 2, "loot": { "kind": "chip", "chip": "cpu:4004-cpu", "count": 2, "bytes": 40 } },
          "1,0": { "level": 1, "loot": { "kind": "bytes", "amount": 50 } },
          "2,0": { "level": 1, "loot": { "kind": "chip", "chip": "cpu:4004-cpu", "count": 1, "bytes": 15 }, "bug": { "type": "typo-locust", "level": 1, "chip": "cpu:4004-cpu" } },
          "1,2": { "level": 1, "loot": { "kind": "bytes", "amount": 50 } }
        },
        "devices": [
          { "id": "cpu:4004-cpu", "x": 2, "y": 1, "w": 2, "h": 1, "buriedLevel": 1 }
        ],
        "port": { "kind": "port", "tech": "comm:serial-300", "x": 1, "width": 2, "buriedLevel": 1 }
      },
      "blocks": [
        { "kind": "rock", "level": 2, "size": 240, "remaining": 240, "loot": { "kind": "chip", "chip": "cpu:4004-cpu", "count": 2, "bytes": 40 }, "encrypted": true, "bug": { "species": "typo-locust", "level": 1, "chip": "cpu:4004-cpu" } },
        { "kind": "rock", "level": 1, "size": 120, "remaining": 80, "loot": { "kind": "bytes", "amount": 50 } },
        { "kind": "item", "loot": { "kind": "bytes", "amount": 25 } },
        { "kind": "bug", "species": "typo-locust", "level": 1, "revealed": true, "stunned": false, "chip": "cpu:4004-cpu", "item": { "kind": "bytes", "amount": 15 } },
        { "kind": "empty" },
        { "kind": "empty" },
        { "kind": "device", "device": 1, "role": "collect", "label": -1 },
        { "kind": "device", "device": 1, "role": "label", "label": 0 },
        { "kind": "empty" },
        { "kind": "rock", "level": 1, "size": 120, "remaining": 120, "loot": { "kind": "bytes", "amount": 50 } },
        { "kind": "empty" },
        { "kind": "empty" },
        { "kind": "empty" },
        { "kind": "empty" },
        { "kind": "device", "device": 0, "role": "collect", "label": -1 },
        { "kind": "device", "device": 0, "role": "label", "label": 0 }
      ],
      "devices": [
        { "buried": false, "remaining": 0 },
        { "buried": false, "remaining": 0 }
      ],
      "exit": { "buried": true, "remaining": 10 },
      "buffers": [0, 12],
      "automated": [1],
      "deviceLevels": [1, 2],
      "port": { "tech": "comm:serial-300", "level": 1, "duplex": false, "passed": 0 }
    }
  ],
  "lastSimulatedAt": 1700000000000
}`;

const RECORD_PATHS = new Set([
  'inventory',
  'levels[].def.theme.inks',
  'levels[].def.theme.glyphs.bugs',
  'levels[].mine.cells',
]);

function uniqueSortedShapes(items: unknown[]): unknown[] {
  const byJson = new Map<string, unknown>();
  for (const item of items) byJson.set(JSON.stringify(item), item);
  return [...byJson.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v);
}

/**
 * Canonical structural shape of a persisted save: primitive types, deduplicated element shapes for
 * arrays, and `{ '<record>': [...] }` for dynamic key maps. Independent of numeric/string values.
 */
function shapeOf(value: unknown, path = ''): unknown {
  if (value === null) return 'null';
  if (typeof value !== 'object') return typeof value;
  if (Array.isArray(value)) {
    const elemPath = `${path}[]`;
    return ['array', ...uniqueSortedShapes(value.map((v) => shapeOf(v, elemPath)))];
  }
  const obj = value as Record<string, unknown>;
  if (RECORD_PATHS.has(path)) {
    const valPath = `${path}{}`;
    return { '<record>': uniqueSortedShapes(Object.values(obj).map((v) => shapeOf(v, valPath))) };
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const nextPath = path ? `${path}.${key}` : key;
    out[key] = shapeOf(obj[key], nextPath);
  }
  return out;
}

// Ordered by JSON.stringify(shape) to match uniqueSortedShapes().
const BLOCK_SHAPES = [
  {
    bug: { chip: 'string', level: 'number', species: 'string' },
    encrypted: 'boolean',
    kind: 'string',
    level: 'number',
    loot: { bytes: 'number', chip: 'string', count: 'number', kind: 'string' },
    remaining: 'number',
    size: 'number',
  },
  {
    chip: 'string',
    item: { amount: 'number', kind: 'string' },
    kind: 'string',
    level: 'number',
    revealed: 'boolean',
    species: 'string',
    stunned: 'boolean',
  },
  {
    device: 'number',
    kind: 'string',
    label: 'number',
    role: 'string',
  },
  {
    kind: 'string',
    level: 'number',
    loot: { amount: 'number', kind: 'string' },
    remaining: 'number',
    size: 'number',
  },
  {
    kind: 'string',
    level: 'number',
    loot: { chip: 'string', count: 'number', kind: 'string' },
    remaining: 'number',
    size: 'number',
  },
  {
    kind: 'string',
    loot: { amount: 'number', kind: 'string' },
  },
  {
    kind: 'string',
    loot: { bytes: 'number', chip: 'string', count: 'number', kind: 'string' },
  },
  { kind: 'string' },
];

const LOOT_SHAPES = [
  { amount: 'number', kind: 'string' },
  { chip: 'string', count: 'number', kind: 'string' },
  { bytes: 'number', chip: 'string', count: 'number', kind: 'string' },
];

function isShapeSubset(sub: unknown, sup: unknown): boolean {
  if (typeof sub !== 'object' || sub === null || typeof sup !== 'object' || sup === null) return sub === sup;
  if (Array.isArray(sub) || Array.isArray(sup)) return JSON.stringify(sub) === JSON.stringify(sup);
  const a = sub as Record<string, unknown>;
  const b = sup as Record<string, unknown>;
  return Object.entries(a).every(([k, v]) => {
    if (!(k in b)) return false;
    if (k === 'loot' || k === 'item') return LOOT_SHAPES.some((l) => isShapeSubset(v, l));
    return isShapeSubset(v, b[k]);
  });
}

const LEVEL_THEME_SHAPE = {
  font: ['array', 'string'],
  glyphs: {
    bugs: { '<record>': ['string'] },
    collect: 'string',
    dwarf: ['array', 'string'],
    encrypted: ['array', 'string', { ch: 'string', ink: 'string' }],
    gapL: 'string',
    gapR: 'string',
    item: { bg: 'string', ch: 'string', ink: 'string' },
    portBuried: 'string',
    portOpen: 'string',
    rock: ['array', 'string'],
    spawn: 'string',
    upgrade: 'string',
    wall: { bl: 'string', br: 'string', h: 'string', tl: 'string', tr: 'string', v: 'string' },
  },
  id: 'string',
  inks: { '<record>': ['string'] },
  name: 'string',
};

/**
 * Recorded structural shapes keyed by SAVE_FORMAT.
 * If this guard fails after changing SaveFile, SavedLevel, MineDef, or LevelTheme:
 * bump SAVE_FORMAT in persistence.ts, record the new shape here, and update FROZEN_SAVE_V3.
 */
const SAVE_SHAPES: Record<number, unknown> = {
  3: {
    bytes: 'number',
    dwarves: [
      'array',
      {
        attacks: 'number',
        depth: 'number',
        goal: 'null',
        id: 'number',
        level: 'number',
        path: ['array'],
        pos: 'number',
        target: 'number',
      },
    ],
    dwarvesBought: 'number',
    forkDepth: 'number',
    forkLevel: 'number',
    format: 'number',
    inventory: { '<record>': ['number'] },
    lastSimulatedAt: 'number',
    levels: [
      'array',
      {
        automated: ['array', 'number'],
        blocks: ['array', ...BLOCK_SHAPES],
        buffers: ['array', 'number'],
        def: {
          blocks: ['array', ...BLOCK_SHAPES],
          depth: 'number',
          devices: [
            'array',
            {
              buried: 'boolean',
              h: 'number',
              id: 'number',
              level: 'number',
              model: 'string',
              size: 'number',
              startLevel: 'number',
              w: 'number',
              x: 'number',
              y: 'number',
            },
            {
              buried: 'boolean',
              h: 'number',
              id: 'number',
              level: 'number',
              model: 'string',
              size: 'number',
              w: 'number',
              x: 'number',
              y: 'number',
            },
          ],
          entry: 'number',
          exit: { kind: 'string', level: 'number', size: 'number', width: 'number', x: 'number' },
          height: 'number',
          lan: 'number',
          lanIndex: 'number',
          seed: 'number',
          theme: LEVEL_THEME_SHAPE,
          width: 'number',
        },
        depth: 'number',
        deviceLevels: ['array', 'number'],
        devices: ['array', { buried: 'boolean', remaining: 'number' }],
        exit: { buried: 'boolean', remaining: 'number' },
        port: { duplex: 'boolean', level: 'number', passed: 'number', tech: 'string' },
      },
    ],
    lifetimeBytes: 'number',
  },
  4: {
    bytes: 'number',
    dwarves: [
      'array',
      {
        attacks: 'number',
        depth: 'number',
        goal: 'null',
        id: 'number',
        level: 'number',
        path: ['array'],
        pos: 'number',
        target: 'number',
      },
    ],
    dwarvesBought: 'number',
    forkDepth: 'number',
    forkLevel: 'number',
    format: 'number',
    inventory: { '<record>': ['number'] },
    lastSimulatedAt: 'number',
    levels: [
      'array',
      {
        automated: ['array', 'number'],
        blocks: ['array', ...BLOCK_SHAPES],
        buffers: ['array', 'number'],
        depth: 'number',
        deviceLevels: ['array', 'number'],
        devices: ['array', { buried: 'boolean', remaining: 'number' }],
        exit: { buried: 'boolean', remaining: 'number' },
        lan: 'number',
        lanIndex: 'number',
        mine: {
          cells: {
            '<record>': [
              {
                bug: { chip: 'string', level: 'number', type: 'string' },
                level: 'number',
                loot: { bytes: 'number', chip: 'string', count: 'number', kind: 'string' },
              },
              { level: 'number', loot: { amount: 'number', kind: 'string' } },
              { level: 'number', loot: { chip: 'string', count: 'number', kind: 'string' } },
            ],
          },
          devices: [
            'array',
            { buriedLevel: 'number', h: 'number', id: 'string', w: 'number', x: 'number', y: 'number' },
          ],
          grid: 'string',
          name: 'string',
          port: { buriedLevel: 'number', kind: 'string', tech: 'string', width: 'number', x: 'number' },
          seed: 'number',
        },
        port: { duplex: 'boolean', level: 'number', passed: 'number', tech: 'string' },
        themeId: 'string',
      },
    ],
    lifetimeBytes: 'number',
  },
};

let host: HTMLElement | undefined;
let root: Root | undefined;

async function bootApp(store: Map<string, string>) {
  vi.resetModules();
  vi.stubGlobal('localStorage', fakeStorage(store));
  const persistence = await import('./persistence.ts');
  const world = await import('./world.ts');
  const { App } = await import('../App.tsx');
  await persistence.initPersistence();

  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(React.createElement(App)));
  return { persistence, world, host };
}

beforeEach(() => {
  server.asked = [];
  server.serve = () => Promise.reject(new Error('unexpected level fetch'));
});

afterEach(() => {
  if (root) {
    const r = root;
    act(() => r.unmount());
    root = undefined;
  }
  host?.remove();
  host = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('frozen SAVE_FORMAT snapshot', () => {
  it('restores a literal SAVE_FORMAT=4 JSON snapshot and renders the Mine with Theme variables without throwing', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1700000001000);
    const store = new Map([[KEY, FROZEN_SAVE_V4]]);
    const { world, host: el } = await bootApp(store);

    expect(server.asked).toEqual([]);
    expect(world.levels.value).toHaveLength(1);
    expect(world.bytes.value).toBe(420);
    expect(world.inventory.value).toEqual({ 'cpu:4004-cpu': 2 });

    const section = el.querySelector<HTMLElement>('section.level.theme-VT-100');
    expect(section).not.toBeNull();
    expect(section!.style.getPropertyValue('--ink-normal')).toBe('#5dff7a');
    expect(section!.style.getPropertyValue('--font')).toContain("'VT323'");
    expect(section!.style.getPropertyValue('--font-face')).toBe("'VT323'");
    expect(el.querySelectorAll('.cell')).toHaveLength(16);
  });

  it('falls back cleanly and renders Mine 1 when a format=4 save carries a pre-#209 MineDef shape', async () => {
    server.serve = async (depth) => generateMine(depth);
    const parsed = JSON.parse(FROZEN_SAVE_V4) as Record<string, unknown>;
    const level = (parsed.levels as Record<string, unknown>[])[0]!;
    delete level.mine;
    delete level.themeId;
    level.def = generateMine(1);

    const store = new Map([[KEY, JSON.stringify(parsed)]]);
    const { persistence, world, host: el } = await bootApp(store);

    expect(server.asked).toEqual([1]);
    expect(world.levels.value).toHaveLength(1);
    expect(world.message.value).toBe(persistence.FRESH_START_NOTICE);
    const section = el.querySelector<HTMLElement>('section.level.theme-VT-100');
    expect(section).not.toBeNull();
    expect(section!.style.getPropertyValue('--ink-normal')).toBe('#5dff7a');
  });
});

describe('structural save-shape guard', () => {
  it('matches SAVE_SHAPES[SAVE_FORMAT] for a save written by persistence.ts', async () => {
    const base = generateMine(1);
    const canonicalBlocks: MineDef['blocks'] = [
      { kind: 'empty' },
      { kind: 'item', loot: { kind: 'bytes', amount: 10 } },
      { kind: 'item', loot: { kind: 'chip', chip: 'cpu:4004-cpu', count: 1, bytes: 5 } },
      { kind: 'rock', level: 1, size: 120, remaining: 120, loot: { kind: 'bytes', amount: 50 } },
      { kind: 'rock', level: 1, size: 120, remaining: 120, loot: { kind: 'chip', chip: 'cpu:4004-cpu', count: 1 } },
      {
        kind: 'rock',
        level: 2,
        size: 200,
        remaining: 150,
        loot: { kind: 'chip', chip: 'cpu:4004-cpu', count: 2, bytes: 20 },
        encrypted: true,
        bug: { species: 'typo-locust', level: 1, chip: 'cpu:4004-cpu' },
      },
      {
        kind: 'bug',
        species: 'typo-locust',
        level: 1,
        revealed: true,
        stunned: false,
        chip: 'cpu:4004-cpu',
        item: { kind: 'bytes', amount: 15 },
      },
    ];
    let nextCanonical = 0;
    const populated: MineDef = {
      ...base,
      devices: base.devices.map((d, i) => (i === 1 ? { ...d, startLevel: 1 } : d)),
      blocks: base.blocks.map((b) => {
        if (b.kind === 'device') return b;
        return canonicalBlocks[nextCanonical++] ?? { kind: 'empty' };
      }),
      theme: {
        ...base.theme,
        glyphs: {
          ...base.theme.glyphs,
          encrypted: [{ ch: '╬', ink: 'bold' }, '┼', '·'],
          item: { ch: '¤', ink: 'bold', bg: 'normal' },
          bugs: { 'typo-locust': '?' },
        },
      },
    };
    server.serve = async () => populated;

    const store = new Map<string, string>();
    vi.resetModules();
    vi.stubGlobal('localStorage', fakeStorage(store));
    const persistence = await import('./persistence.ts');
    const world = await import('./world.ts');
    await persistence.initPersistence();

    world.inventory.value = { 'cpu:4004-cpu': 3 };
    world.dwarves.value = [
      { id: 1, level: 1, depth: 1, pos: 0, target: 3, path: [], goal: null, attacks: 1 },
    ];
    world.levels.value[0]!.automated.value = [1];

    persistence.stopSaving(true);
    const written = JSON.parse(store.get(KEY)!) as Record<string, unknown>;
    expect(shapeOf(written)).toEqual(SAVE_SHAPES[persistence.SAVE_FORMAT]);

    // Every block shape emitted by generateMine(1) must also be covered by BLOCK_SHAPES (catches
    // new/renamed Block fields in mineGenerator without depending on which optional combinations
    // a given balance tuning happens to roll).
    const generatedBlockShapes = (shapeOf(base.blocks) as unknown[]).slice(1) as Record<string, unknown>[];
    for (const s of generatedBlockShapes) {
      expect(BLOCK_SHAPES.some((known) => isShapeSubset(s, known))).toBe(true);
    }
  });

  it('remains unchanged across numeric balance changes while catching structural changes', () => {
    const original = JSON.parse(FROZEN_SAVE_V4) as Record<string, unknown>;
    const rebalanced = JSON.parse(FROZEN_SAVE_V4) as Record<string, unknown>;
    rebalanced.bytes = 999999;
    rebalanced.lastSimulatedAt = 1800000000000;
    const lvl = (rebalanced.levels as Record<string, unknown>[])[0]!;
    const mine = lvl.mine as Record<string, unknown>;
    mine.seed = 42;
    (mine.port as Record<string, unknown>).buriedLevel = 5;

    expect(shapeOf(rebalanced)).toEqual(shapeOf(original));

    // Removing or renaming a persisted field (e.g. mine/themeId -> def) changes the shape.
    const broken = JSON.parse(FROZEN_SAVE_V4) as Record<string, unknown>;
    const brokenLvl = (broken.levels as Record<string, unknown>[])[0]!;
    delete brokenLvl.mine;
    delete brokenLvl.themeId;

    expect(shapeOf(broken)).not.toEqual(shapeOf(original));
  });
});
