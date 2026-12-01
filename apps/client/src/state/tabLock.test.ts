import { signal } from '@preact/signals-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { claimGame, type TabChannel, type TabPhase } from './tabLock.ts';

const abortError = () => new DOMException('The lock request was aborted.', 'AbortError');

interface Holder {
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
}
interface Waiter extends Holder {
  callback: LockGrantedCallback<unknown>;
}

/** One browser's Web Locks for a single lock name: ifAvailable, signal and steal, as the spec has them. */
class FakeLocks {
  holder: Holder | undefined;
  queue: Waiter[] = [];
  /** Losses held back from a frozen holder, told when it thaws. */
  private frozenHolder: Holder | undefined;
  private heldBack: (() => void)[] = [];

  /** The running tab's page freezes: it hears of losing the lock only when it thaws. */
  freezeHolder() {
    this.frozenHolder = this.holder;
  }
  thaw() {
    this.frozenHolder = undefined;
    this.heldBack.splice(0).forEach((tell) => tell());
  }

  /** The running tab's page goes away: its lock is released. */
  closeHolder() {
    this.holder = undefined;
    this.next();
  }

  private grant(w: Waiter) {
    const holder: Holder = { resolve: w.resolve, reject: w.reject };
    this.holder = holder;
    Promise.resolve(w.callback({ name: 'dmd-game', mode: 'exclusive' } as Lock)).then(
      (v) => this.release(holder, () => w.resolve(v)),
      (e) => this.release(holder, () => w.reject(e)),
    );
  }
  private release(holder: Holder, settle: () => void) {
    if (this.holder !== holder) return; // stolen or closed: already settled
    this.holder = undefined;
    settle();
    this.next();
  }
  private next() {
    const w = this.queue.shift();
    if (w) this.grant(w);
  }

  manager(): Pick<LockManager, 'request'> {
    return {
      request: ((_name: string, options: LockOptions, callback: LockGrantedCallback<unknown>) =>
        new Promise<unknown>((resolve, reject) => {
          const w: Waiter = { resolve, reject, callback };
          if (options.steal) {
            const stolen = this.holder;
            if (stolen && stolen === this.frozenHolder) this.heldBack.push(() => stolen.reject(abortError()));
            else stolen?.reject(abortError());
            this.holder = undefined;
            this.grant(w);
          } else if (!this.holder && this.queue.length === 0) {
            this.grant(w);
          } else if (options.ifAvailable) {
            Promise.resolve(callback(null)).then(resolve, reject);
          } else {
            this.queue.push(w);
            options.signal?.addEventListener('abort', () => {
              const i = this.queue.indexOf(w);
              if (i < 0) return;
              this.queue.splice(i, 1);
              reject(abortError());
            });
          }
        })) as LockManager['request'],
    };
  }
}

type Listener = (e: { data: unknown }) => void;

/** A BroadcastChannel: each message reaches every other tab's endpoint, asynchronously. */
class FakeBus {
  private endpoints = new Map<TabChannel, Set<Listener>>();
  /** Tabs whose page is frozen: their messages wait until they thaw. */
  private frozen = new Map<TabChannel, (() => void)[]>();

  freeze(ch: TabChannel) {
    this.frozen.set(ch, []);
  }
  thaw(ch: TabChannel) {
    const missed = this.frozen.get(ch) ?? [];
    this.frozen.delete(ch);
    missed.forEach((hear) => hear());
  }

  channel(): TabChannel {
    const listeners = new Set<Listener>();
    const ch: TabChannel = {
      postMessage: (data) => {
        for (const [other, ls] of this.endpoints) {
          if (other === ch) continue;
          const hear = () => ls.forEach((l) => l({ data }));
          setTimeout(() => (this.frozen.has(other) ? this.frozen.get(other)!.push(hear) : hear()));
        }
      },
      addEventListener: (_t, l) => void listeners.add(l),
      removeEventListener: (_t, l) => void listeners.delete(l),
    };
    this.endpoints.set(ch, listeners);
    return ch;
  }
}

/** One browser tab: its phase and what the game did in it. */
function openTab(locks: FakeLocks, bus: FakeBus, options: { takeOverOnStart?: boolean } = {}) {
  const phase = signal<TabPhase>('starting');
  const stops: boolean[] = [];
  let reloads = 0;
  let started = false;
  const channel = bus.channel();
  let ids = 0;
  const claim = claimGame({
    locks: locks.manager(),
    channel,
    phase,
    stop: (save) => stops.push(save),
    reloadToTakeOver: () => (reloads += 1),
    takeOverOnStart: options.takeOverOnStart,
    newId: () => `${Math.random()}-${ids++}`,
  });
  void claim.granted.then(() => (started = true));
  return {
    claim,
    channel,
    phase: () => phase.value,
    stops,
    reloads: () => reloads,
    started: () => started,
  };
}

/** Deliver the channel messages sent so far (they arrive on the next timer turn). */
const settle = () => vi.advanceTimersByTimeAsync(1);

afterEach(() => {
  vi.useRealTimers();
});

describe('claimGame', () => {
  it('Only the tab holding the lock runs the game', async () => {
    vi.useFakeTimers();
    const locks = new FakeLocks();
    const bus = new FakeBus();
    const a = openTab(locks, bus);
    await settle();
    const b = openTab(locks, bus);
    await settle();

    expect(a.phase()).toBe('running');
    expect(a.started()).toBe(true);
    expect(b.phase()).toBe('waiting');
    expect(b.started()).toBe(false);
  });

  it('Take over: the running tab saves and stops, then the new tab starts', async () => {
    vi.useFakeTimers();
    const locks = new FakeLocks();
    const bus = new FakeBus();
    const a = openTab(locks, bus);
    await settle();
    const b = openTab(locks, bus);
    await settle();

    b.claim.takeOver();
    await settle(); // the request reaches A
    expect(a.stops).toEqual([true]); // saved before B could load
    expect(a.phase()).toBe('stopped');
    await settle(); // A's answer reaches B, which steals the lock

    expect(b.phase()).toBe('running');
    expect(b.started()).toBe(true);
    expect(a.stops).toEqual([true]); // the steal stops nothing twice
    expect(a.phase()).toBe('stopped');
  });

  it('Take over in a tab that was stopped reloads it to take over afresh', async () => {
    vi.useFakeTimers();
    const locks = new FakeLocks();
    const bus = new FakeBus();
    const a = openTab(locks, bus);
    await settle();
    const b = openTab(locks, bus);
    await settle();
    b.claim.takeOver();
    await vi.advanceTimersByTimeAsync(10);

    a.claim.takeOver();
    expect(a.reloads()).toBe(1);

    // The reloaded page takes the game back from B the same way.
    const a2 = openTab(locks, bus, { takeOverOnStart: true });
    await vi.advanceTimersByTimeAsync(10);
    expect(b.stops).toEqual([true]);
    expect(b.phase()).toBe('stopped');
    expect(a2.phase()).toBe('running');
  });

  it('A take-over after a reload, with no tab running, starts at once', async () => {
    vi.useFakeTimers();
    const locks = new FakeLocks();
    const a = openTab(locks, new FakeBus(), { takeOverOnStart: true });
    await settle();
    expect(a.phase()).toBe('running');
  });

  it('Closing the running tab lets a waiting tab start by itself', async () => {
    vi.useFakeTimers();
    const locks = new FakeLocks();
    const bus = new FakeBus();
    const a = openTab(locks, bus);
    await settle();
    const b = openTab(locks, bus);
    const c = openTab(locks, bus);
    await settle();

    locks.closeHolder(); // A's page goes away
    await settle();
    expect(b.phase()).toBe('running');
    expect(c.phase()).toBe('waiting');
    expect(a.stops).toEqual([]);
  });

  it('Take over skips the queue: another waiting tab never slips in between', async () => {
    vi.useFakeTimers();
    const locks = new FakeLocks();
    const bus = new FakeBus();
    const a = openTab(locks, bus);
    await settle();
    const b = openTab(locks, bus);
    const c = openTab(locks, bus);
    await settle();

    c.claim.takeOver();
    await vi.advanceTimersByTimeAsync(10);
    expect(c.phase()).toBe('running');
    expect(b.phase()).toBe('waiting');
    expect(a.phase()).toBe('stopped');
  });

  it('A running tab that never answers is taken over without writing the save', async () => {
    vi.useFakeTimers();
    const locks = new FakeLocks();
    const bus = new FakeBus();
    const a = openTab(locks, bus);
    await settle();
    bus.freeze(a.channel);
    const b = openTab(locks, bus);
    await settle();

    b.claim.takeOver();
    await vi.advanceTimersByTimeAsync(1999);
    expect(b.phase()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1);
    expect(b.phase()).toBe('running');
    expect(a.stops).toEqual([false]); // stale: must not overwrite what B loaded
    expect(a.phase()).toBe('stopped');
  });

  it('A frozen tab that thaws to the late request before it hears the lock is gone stops without writing', async () => {
    vi.useFakeTimers();
    const locks = new FakeLocks();
    const bus = new FakeBus();
    const a = openTab(locks, bus);
    await settle();
    bus.freeze(a.channel);
    locks.freezeHolder();
    const b = openTab(locks, bus);
    await settle();

    b.claim.takeOver();
    await vi.advanceTimersByTimeAsync(2000);
    expect(b.phase()).toBe('running');
    expect(a.phase()).toBe('running'); // frozen: has heard nothing yet

    await vi.advanceTimersByTimeAsync(5000);
    bus.thaw(a.channel); // the take-over request first...
    expect(a.stops).toEqual([false]); // ...too old to answer with a save
    locks.thaw(); // ...then the stolen lock
    await settle();
    expect(a.stops).toEqual([false]);
    expect(a.phase()).toBe('stopped');
  });

  it('A second Take over click while one is under way does nothing', async () => {
    vi.useFakeTimers();
    const locks = new FakeLocks();
    const bus = new FakeBus();
    const a = openTab(locks, bus);
    await settle();
    const b = openTab(locks, bus);
    await settle();

    b.claim.takeOver();
    b.claim.takeOver();
    await vi.advanceTimersByTimeAsync(10);
    expect(b.phase()).toBe('running');
    expect(b.stops).toEqual([]);
    expect(a.stops).toEqual([true]);
  });

  it('Without Web Locks (an insecure context) the tab runs as before', async () => {
    const phase = signal<TabPhase>('starting');
    const claim = claimGame({ phase, stop: () => {}, reloadToTakeOver: () => {} });
    await claim.granted;
    expect(phase.value).toBe('running');
  });

  it('If Web Locks fail outright the tab runs as before', async () => {
    const phase = signal<TabPhase>('starting');
    const claim = claimGame({
      phase,
      locks: { request: (() => Promise.reject(new Error('SecurityError'))) as LockManager['request'] },
      stop: () => {},
      reloadToTakeOver: () => {},
    });
    await claim.granted;
    expect(phase.value).toBe('running');
  });
});
