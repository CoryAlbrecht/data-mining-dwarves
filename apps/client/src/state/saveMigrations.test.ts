import { describe, expect, it } from 'vitest';
import { commPortTier, type Block, type LevelDef, type Loot } from '@dmd/shared';
import {
  migrateInventory,
  migrateLastSimulatedAt,
  migratePort,
  migrateSavedLevel,
  type StoredBlock,
  type StoredLevel,
} from './saveMigrations.ts';

describe('migratePort', () => {
  it('keeps a port saved before technology ids on the same technology, now a Comm Port Technology', () => {
    const saved = [0, 1, 2, 3, 4, 5].map((tech) => migratePort({ tech, level: 3, duplex: true, passed: 2 }).tech);
    expect(saved).toEqual([
      'comm:serial-300',
      'comm:ethernet-1m',
      'comm:token-ring-2m',
      'comm:ethernet-10m',
      'comm:fast-ethernet',
      'comm:gigabit',
    ]);
  });

  it('keeps the rest of an old port as it was', () => {
    expect(migratePort({ tech: 1, level: 3, duplex: true, passed: 2 })).toEqual({
      tech: 'comm:ethernet-1m',
      level: 3,
      duplex: true,
      passed: 2,
    });
  });

  it('turns an old Serial port into 300 bps Serial (tier 0), keeping its Level', () => {
    expect(migratePort({ tech: 'net:serial', level: 6, duplex: false, passed: 1 })).toEqual({
      tech: 'comm:serial-300',
      level: 6,
      duplex: false,
      passed: 1,
    });
  });

  it('moves each old network technology to its new tier, keeping its Level', () => {
    const old = ['net:ethernet-1m', 'net:token-ring-2m', 'net:ethernet-10m', 'net:fast-ethernet', 'net:gigabit'] as const;
    const migrated = old.map((tech) => migratePort({ tech, level: 4, duplex: false, passed: 0 }));
    expect(migrated.map((p) => commPortTier(p.tech))).toEqual([8, 9, 10, 11, 12]);
    expect(migrated.map((p) => p.level)).toEqual([4, 4, 4, 4, 4]);
  });

  it('leaves a port that already has a Comm Port Technology alone', () => {
    const port = { tech: 'comm:serial-2400', level: 2, duplex: false, passed: 0 } as const;
    expect(migratePort(port)).toEqual(port);
  });
});

describe('migrateInventory', () => {
  it('turns held old port technology chips into their Comm Port Technology chips', () => {
    expect(migrateInventory({ 'net:serial': 5, 'net:gigabit': 2, 'cpu:4004-cpu': 3, duplex: 1 })).toEqual({
      'comm:serial-300': 5,
      'comm:gigabit': 2,
      'cpu:4004-cpu': 3,
      duplex: 1,
    });
  });

  it('adds an old chip to the same new chip already held', () => {
    expect(migrateInventory({ 'comm:serial-300': 1, 'net:serial': 2 })).toEqual({ 'comm:serial-300': 3 });
  });
});

describe('migrateSavedLevel', () => {
  it('loads a Mine saved before technology ids with its port on the same technology', () => {
    const old: StoredLevel = {
      depth: 3,
      blocks: [],
      devices: [],
      exit: { buried: false, remaining: 0 },
      buffers: [],
      automated: [2],
      port: { tech: 2, level: 4, duplex: false, passed: 1 },
    };
    expect(migrateSavedLevel(old)).toEqual({
      ...old,
      port: { tech: 'comm:token-ring-2m', level: 4, duplex: false, passed: 1 },
    });
  });

  it('turns old port technology chips in its cells and its LevelDef into Comm Port Technology chips', () => {
    const chip = (id: string): Loot => ({ kind: 'chip', chip: id, count: 2 });
    const oldBlocks: StoredBlock[] = [
      { kind: 'item', loot: chip('net:serial') },
      { kind: 'rock', level: 1, size: 120, remaining: 120, loot: chip('net:ethernet-1m'), bug: { species: 'endianness-crab', level: 3, chip: 'net:serial' } },
      { kind: 'bug', species: 'endianness-crab', level: 3, revealed: true, stunned: false, chip: 'net:gigabit', item: chip('net:serial') },
      { kind: 'item', loot: chip('cpu:4004-cpu') },
    ];
    const newBlocks: Block[] = [
      { kind: 'item', loot: chip('comm:serial-300') },
      { kind: 'rock', level: 1, size: 120, remaining: 120, loot: chip('comm:ethernet-1m'), bug: { species: 'endianness-crab', level: 3, chip: 'comm:serial-300' } },
      { kind: 'bug', species: 'endianness-crab', level: 3, revealed: true, stunned: false, chip: 'comm:gigabit', item: chip('comm:serial-300') },
      { kind: 'item', loot: chip('cpu:4004-cpu') },
    ];
    const def = { depth: 1, blocks: oldBlocks } as unknown as LevelDef;
    const restored = migrateSavedLevel({
      depth: 1,
      def,
      blocks: oldBlocks,
      devices: [],
      exit: { buried: true, remaining: 10 },
      buffers: [],
      automated: [],
      port: { tech: 'net:serial', level: 2, duplex: false, passed: 0 },
    });
    expect(restored.blocks).toEqual(newBlocks);
    expect(restored.def?.blocks).toEqual(newBlocks);
    expect(restored.port).toEqual({ tech: 'comm:serial-300', level: 2, duplex: false, passed: 0 });
  });
});

describe('migrateSavedLevel: Bugs', () => {
  const saved = (depth: number): StoredLevel => ({
    depth,
    blocks: [
      { kind: 'empty' },
      { kind: 'monster', monster: 'troll', hp: 9, loot: { kind: 'chip', chip: 'fork', count: 3 } },
      { kind: 'monster', monster: 'bug', hp: 4 },
    ],
    devices: [],
    exit: { buried: true, remaining: 10 },
    buffers: [],
    automated: [],
    port: { tech: 'net:serial', level: 1, duplex: false, passed: 0 },
  });

  it("turns each foe in a save from before Bugs into a revealed, stunned Bug at the Mine's rock median Level", () => {
    // Depth 1's rock median is 3: a Level 3 Bug, the Endianness Crab or the Bit-Rot Weevil.
    expect(migrateSavedLevel(saved(1), () => 0).blocks).toEqual([
      { kind: 'empty' },
      { kind: 'bug', species: 'endianness-crab', level: 3, revealed: true, stunned: true, chip: 'fork' },
      { kind: 'bug', species: 'endianness-crab', level: 3, revealed: true, stunned: true },
    ]);
    expect(migrateSavedLevel(saved(1), () => 0.7).blocks[2]).toMatchObject({ species: 'bit-rot-weevil' });
  });

  it('rounds the median and caps the Level at 9', () => {
    // Depth 13's median is 3.625; depth 60's is past 12.
    expect(migrateSavedLevel(saved(13), () => 0).blocks[1]).toMatchObject({ level: 4, species: 'cache-miss-mole' });
    expect(migrateSavedLevel(saved(60), () => 0.9).blocks[1]).toMatchObject({ level: 9, species: 'infinite-loop-beetle' });
  });
});

describe('migrateLastSimulatedAt', () => {
  it('uses lastSimulatedAt, then an older save\'s savedAt, then now', () => {
    expect(migrateLastSimulatedAt({ lastSimulatedAt: 5, savedAt: 3 }, 9)).toBe(5);
    expect(migrateLastSimulatedAt({ savedAt: 3 }, 9)).toBe(3);
    expect(migrateLastSimulatedAt({}, 9)).toBe(9);
  });
});
