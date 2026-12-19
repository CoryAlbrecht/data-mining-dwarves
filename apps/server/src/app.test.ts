import { describe, expect, it } from 'vitest';
import { BUG_SPAWN, bugChipCount, CRON_CHIP, DUPLEX_CHIP, encryptedBytes, getBug, LOOT, mineIdentity, minePath, mineId, type MineDef } from '@dmd/shared';
import type { MineIdMismatch } from './routes/levels.ts';
import { app } from './app.ts';

const mine = async (depth: number) => (await (await app.request(`/api${minePath(depth)}`)).json()) as MineDef;

describe('api', () => {
  it('serves deterministic levels', async () => {
    const a = await mine(3);
    const b = await mine(3);
    expect(a.blocks).toHaveLength(a.width * a.height);
    expect(a).toEqual(b);
  });

  it('rejects bad depths', async () => {
    expect((await app.request(`/api${minePath(0)}`)).status).toBe(400);
    expect((await app.request(`/api/levels/abc?g=${mineIdentity()}`)).status).toBe(400);
  });

  it('serves a Mine only to a request naming its own generator version and overrides hash', async () => {
    const ok = await app.request(`/api${minePath(1)}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toContain('immutable');
    const refusals = [
      ['/api/levels/1', null],
      [`/api${minePath(1, mineId('', 1))}`, '1'],
      [`/api${minePath(1, mineId('abc'))}`, mineId('abc')],
    ] as const;
    for (const [url, got] of refusals) {
      const res = await app.request(url);
      expect(res.status).toBe(409);
      expect(res.headers.get('cache-control')).toBeNull();
      const body = (await res.json()) as MineIdMismatch;
      expect(body).toMatchObject({ expected: mineIdentity(), got });
      expect(body.error).toContain(`"${mineIdentity()}"`);
    }
  });

  it('reports health and the Mine identity this server generates', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; mineId: string };
    expect(body).toMatchObject({ ok: true, mineId: mineIdentity() });
    // The reported identity is the one Mine requests must carry.
    expect((await app.request(`/api${minePath(1, body.mineId)}`)).status).toBe(200);
  });

  it('records and ranks leaderboard entries', async () => {
    const post = (body: object) =>
      app.request('/api/leaderboard', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect((await post({ playerName: 'Bytebeard', depth: 2, bytesMined: 10 })).status).toBe(201);
    expect((await post({ playerName: 'Bitburr', depth: 5, bytesMined: 3 })).status).toBe(201);
    expect((await post({ playerName: '', depth: 5, bytesMined: 3 })).status).toBe(400);
    const top = (await (await app.request('/api/leaderboard')).json()) as { playerName: string }[];
    expect(top[0]?.playerName).toBe('Bitburr');
  });
});

describe('mine layout', () => {

  it('keeps each port where it is when holes, rocks or loot are retuned, so saved Mines line up', async () => {
    // Recorded when the port got its own random stream (#6), updated when #279 inset ports from corners. Retuning must not move these.
    const before = [1,2,4,5,4,4,1,4,1,4,1,2,2,2,2,3,2,1,3,1,1,3,2,2,2,2,1,1,1,3,3,2,3,3,3,1,1,2,1,3];
    const now = await Promise.all(before.map(async (_, k) => (await mine(k + 1)).exit.x));
    expect(now).toEqual(before);
  });

  it('puts producing Devices on the sides, fork() uncovered in a bottom corner, and keeps rows clear', async () => {
    for (const depth of [1, 2, 4, 5, 13]) {
      const lvl = await mine(depth);
      const fork = lvl.devices.find((d) => d.model === 'fork')!;
      expect(fork).toMatchObject({ buried: false, w: 2, h: 2, y: lvl.height - 2 });
      expect(fork.x === 0 || fork.x === lvl.width - 2).toBe(true);
      for (const d of lvl.devices.filter((d) => d.model !== 'fork')) {
        expect(d.buried).toBe(true);
        expect(d.x === 0 || d.x + d.w === lvl.width).toBe(true); // flush to a side
        expect(d.y).toBeGreaterThanOrEqual(1); // top row clear
        expect(d.y + d.h).toBeLessThanOrEqual(lvl.height - 2); // bottom 2 rows clear
      }
      const kinds = lvl.devices.map((d) => d.model.split(':')[0]);
      expect(kinds).toEqual(expect.arrayContaining(['fork', 'cpu']));
      expect(kinds.length).toBeLessThanOrEqual(5);
    }
  });

  it('never overlaps Devices', async () => {
    for (const depth of [1, 3, 5, 13, 20]) {
      const lvl = await mine(depth);
      const owners = lvl.blocks.flatMap((b) => (b.kind === 'device' ? [b.device] : []));
      const cells = lvl.devices.reduce((a, d) => a + d.w * d.h, 0);
      expect(owners).toHaveLength(cells);
    }
  });

  it('empties the bottom row (apart from fork()) and has fewer holes near the top', async () => {
    let low = 0;
    let high = 0;
    for (let depth = 1; depth <= 12; depth++) {
      const lvl = await mine(depth);
      const row = (y: number) => lvl.blocks.slice(y * lvl.width, (y + 1) * lvl.width);
      expect(row(lvl.height - 1).every((b) => b.kind === 'empty' || b.kind === 'device')).toBe(true);
      low += row(lvl.height - 3).filter((b) => b.kind === 'empty').length;
      high += row(0).filter((b) => b.kind === 'empty').length;
    }
    expect(low).toBeGreaterThan(high);
  });

  it('puts easier rocks low and harder rocks high, and makes the port the hardest', async () => {
    const lvl = await mine(7);
    const rocks = lvl.blocks.flatMap((b, i) => (b.kind === 'rock' ? [{ level: b.level, y: Math.floor(i / lvl.width) }] : []));
    const avgY = (pred: (l: number) => boolean) => {
      const ys = rocks.filter((r) => pred(r.level)).map((r) => r.y);
      return ys.reduce((a, b) => a + b, 0) / ys.length;
    };
    const max = Math.max(...rocks.map((r) => r.level));
    const min = Math.min(...rocks.map((r) => r.level));
    expect(avgY((l) => l === max)).toBeLessThan(avgY((l) => l === min)); // smaller y = higher up
    // The port has the curve's hardest Level: no ordinary rock is harder. Encrypted ones may be.
    const ordinary = lvl.blocks.flatMap((b) => (b.kind === 'rock' && !b.encrypted ? [b.level] : []));
    expect(Math.max(...ordinary)).toBeLessThanOrEqual(lvl.exit.level);
  });

  it('puts the Entry under no Device and sizes the port by LAN', async () => {
    const one = await mine(1);
    const fork = one.devices.find((d) => d.model === 'fork')!;
    expect(one.entry < fork.x || one.entry >= fork.x + fork.w).toBe(true);
    expect(one.exit).toMatchObject({ kind: 'port', width: 2 });
    expect((await mine(4)).exit.kind).toBe('usb');
    expect((await mine(5)).exit.width).toBe(3);
  });
});

describe('bit-rock loot', () => {
  const chipLoot = (lvl: MineDef) =>
    lvl.blocks.flatMap((b) => (b.kind === 'rock' && b.loot.kind === 'chip' ? [b.loot] : []));

  it('holds about 41 chips per producing Device in each Mine of the first two LANs, Bugs included', async () => {
    let chips = 0;
    let devices = 0;
    for (let depth = 1; depth <= 12; depth++) {
      const lvl = await mine(depth);
      const producing = new Set(lvl.devices.filter((d) => d.model !== 'fork').map((d) => d.model));
      const bugLoot = lvl.blocks.flatMap((b) => (b.kind === 'rock' && b.bug ? [{ chip: b.bug.chip, count: bugChipCount(b.bug.level) }] : []));
      chips += [...chipLoot(lvl), ...bugLoot].reduce((a, l) => a + (producing.has(l.chip) ? l.count : 0), 0);
      devices += producing.size;
    }
    expect(chips / devices).toBeGreaterThanOrEqual(34);
    expect(chips / devices).toBeLessThanOrEqual(48);
  });

  it('hides 2 to 4 fork() chips in each Mine, one per ordinary bit-rock', async () => {
    for (let depth = 1; depth <= 12; depth++) {
      const lvl = await mine(depth);
      const forks = lvl.blocks.flatMap((b) => (b.kind === 'rock' && !b.encrypted && b.loot.kind === 'chip' && b.loot.chip === 'fork' ? [b.loot] : []));
      expect(forks.length).toBeGreaterThanOrEqual(2);
      expect(forks.length).toBeLessThanOrEqual(4);
      expect(forks.every((l) => l.count === 1)).toBe(true);
    }
  });

  it('gives duplex and cron chips one at a time', async () => {
    const specials = [];
    for (let depth = 1; depth <= 30; depth++) {
      specials.push(...chipLoot(await mine(depth)).filter((l) => l.chip === DUPLEX_CHIP || l.chip === CRON_CHIP));
    }
    expect(specials.length).toBeGreaterThan(0);
    expect(specials.every((l) => l.count === 1)).toBe(true);
  });
});

/** The chips worth finding in a Mine: its producing Devices, fork() and its Comm Port Technologies. */
const localChip = (lvl: MineDef, chip: string) =>
  lvl.devices.some((d) => d.model === chip) || chip.startsWith('comm:') || chip === 'fork';

describe('encrypted bit-rocks', () => {
  it('puts 8 in each Mine, harder ones higher up', async () => {
    for (const depth of [1, 2, 5, 13]) {
      const lvl = await mine(depth);
      const enc = lvl.blocks.flatMap((b, cell) => (b.kind === 'rock' && b.encrypted ? [{ level: b.level, row: Math.floor(cell / lvl.width) }] : []));
      expect(enc).toHaveLength(LOOT.encrypted.perMine);
      for (const a of enc) for (const b of enc) if (a.row < b.row) expect(a.level).toBeGreaterThanOrEqual(b.level);
    }
  });

  it('fills each with level + chipsAboveLevel local chips and 1.5 times the bytes of a bytes rock of its Level', async () => {
    const lvl = await mine(1);
    for (const b of lvl.blocks) {
      if (b.kind !== 'rock' || !b.encrypted) continue;
      if (b.loot.kind !== 'chip') throw new Error('an encrypted bit-rock holds chips');
      expect(b.loot.count).toBe(b.level + LOOT.encrypted.chipsAboveLevel);
      expect(localChip(lvl, b.loot.chip)).toBe(true);
      expect(b.loot.bytes).toBe(encryptedBytes(b.level, 1));
    }
  });
});

describe('Bugs', () => {
  it('hides 6 in ordinary bit-rocks of each Mine, at the rock Level capped at 9, each paying a local chip', async () => {
    for (const depth of [1, 2, 5, 13, 25, 60]) {
      const lvl = await mine(depth);
      expect(lvl.blocks.some((b) => b.kind === 'bug')).toBe(false);
      const hidden = lvl.blocks.flatMap((b) => (b.kind === 'rock' && b.bug ? [{ rock: b, bug: b.bug }] : []));
      expect(hidden).toHaveLength(BUG_SPAWN.perMine);
      for (const { rock, bug } of hidden) {
        expect(rock.encrypted).toBeFalsy();
        expect(bug.level).toBe(Math.min(9, rock.level));
        expect(getBug(bug.species).level).toBe(bug.level);
        expect(localChip(lvl, bug.chip)).toBe(true);
      }
    }
  });
});
