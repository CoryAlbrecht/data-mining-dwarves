import { describe, expect, it } from 'vitest';
import { migrateLastSimulatedAt, migrateSavedLevel, migratePort, type StoredLevel } from './saveMigrations.ts';

describe('migratePort', () => {
  it('keeps a port saved before technology ids on the same technology', () => {
    const saved = [0, 1, 2, 3, 4, 5].map((tech) => migratePort({ tech, level: 3, duplex: true, passed: 2 }).tech);
    expect(saved).toEqual([
      'net:serial',
      'net:ethernet-1m',
      'net:token-ring-2m',
      'net:ethernet-10m',
      'net:fast-ethernet',
      'net:gigabit',
    ]);
  });

  it('keeps the rest of an old port as it was', () => {
    expect(migratePort({ tech: 1, level: 3, duplex: true, passed: 2 })).toEqual({
      tech: 'net:ethernet-1m',
      level: 3,
      duplex: true,
      passed: 2,
    });
  });

  it('leaves a port that already has a technology id alone', () => {
    const port = { tech: 'net:gigabit', level: 2, duplex: false, passed: 0 } as const;
    expect(migratePort(port)).toEqual(port);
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
      port: { tech: 'net:token-ring-2m', level: 4, duplex: false, passed: 1 },
    });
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
