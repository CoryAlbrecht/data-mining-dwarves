import { computed, signal, type Signal } from '@preact/signals-react';

/**
 * Where the game stands in this tab:
 * - `starting`: asking whether another tab already runs it;
 * - `running`: this tab runs the game loop and writes the save;
 * - `waiting`: another tab runs it; this one never started, and starts by itself if that tab closes;
 * - `stopped`: this tab ran it and handed it to another tab.
 */
export type TabPhase = 'starting' | 'running' | 'waiting' | 'stopped';

/** This tab's phase. */
export const tabPhase = signal<TabPhase>('starting');

/** Another tab runs the game: this one shows only the way to bring it here. */
export const minedElsewhere = computed(() => tabPhase.value === 'waiting' || tabPhase.value === 'stopped');

/** The name of the browser-wide Web Lock held by the tab that runs the game, and of its channel. */
export const GAME_TAB = 'dmd-game';

/**
 * How long a take-over waits for the running tab to save and stop before taking the game anyway
 * (a frozen tab never answers). Not a game rule: only how patient one tab is with another.
 */
const HAND_OVER_MS = 2000;

/** Set in sessionStorage by a stopped tab's Take over, which reloads to take the game back. */
const TAKE_OVER_KEY = 'dmd-take-over';

type Message = { type: 'take-over'; id: string; sentAt: number } | { type: 'stopped'; id: string };
type Listener = (e: { data: unknown }) => void;

/** The parts of a BroadcastChannel this module uses. */
export interface TabChannel {
  postMessage(message: Message): void;
  addEventListener(type: 'message', listener: Listener): void;
  removeEventListener(type: 'message', listener: Listener): void;
}

export interface TabLockDeps {
  /** `navigator.locks`; missing outside a secure context, where every tab runs the game as before. */
  locks?: Pick<LockManager, 'request'>;
  /** A BroadcastChannel named GAME_TAB, shared by this origin's tabs, for the hand-over. */
  channel?: TabChannel;
  /**
   * Stop the game loop and saving. `save` says whether to write the save first: true when another
   * tab asked for the game, false when it was taken without asking (this tab may be stale).
   */
  stop: (save: boolean) => void;
  /** A stopped tab takes over by reloading (see `reloadToTakeOver`), then taking over as it starts. */
  reloadToTakeOver: () => void;
  /**
   * Take the game at once if another tab has it: this page load follows `reloadToTakeOver`, or is
   * a dev `?reset`, which must stop the running tab before it wipes.
   */
  takeOverOnStart?: boolean;
  /** For tests: the phase signal to drive (default `tabPhase`), the clock and the message ids. */
  phase?: Signal<TabPhase>;
  now?: () => number;
  newId?: () => string;
}

export interface GameClaim {
  /** Resolves once this tab holds the game lock and may load the save and start the loop. */
  granted: Promise<void>;
  /** Move the game to this tab (the "Take over" button). */
  takeOver(): void;
}

let active: GameClaim | undefined;

/** The "Take over" button: move the game to this tab. */
export function takeOver() {
  active?.takeOver();
}

/** A stopped tab's Take over: mark this tab, then reload it, to take the game as it starts. */
export function reloadToTakeOver(session: Pick<Storage, 'setItem'>, reload: () => void) {
  try {
    session.setItem(TAKE_OVER_KEY, '1');
  } catch {
    /* storage blocked: the reloaded tab offers Take over again */
  }
  reload();
}

/** Whether this page load came from `reloadToTakeOver`. Reading it clears the mark. */
export function reloadedToTakeOver(session: Pick<Storage, 'getItem' | 'removeItem'>): boolean {
  try {
    const marked = session.getItem(TAKE_OVER_KEY) !== null;
    session.removeItem(TAKE_OVER_KEY);
    return marked;
  } catch {
    return false;
  }
}

const readMessage = (e: { data: unknown }) => e.data as Message | undefined;

/**
 * Make sure only one tab runs the game. The running tab holds the GAME_TAB Web Lock for as long as
 * it lives. A tab that finds it held waits (queued for the lock, so it starts by itself when the
 * running tab closes) and offers "Take over": it asks the running tab over the channel to save and
 * stop, then steals the lock. Call once per page, before loading the save.
 */
export function claimGame(deps: TabLockDeps): GameClaim {
  const phase = deps.phase ?? tabPhase;
  const now = deps.now ?? Date.now;
  const { locks, channel } = deps;
  let grant!: () => void;
  const granted = new Promise<void>((resolve) => (grant = resolve));
  let holding = false;
  let queued: AbortController | undefined;
  let takingOver = false;

  const run = () => {
    phase.value = 'running';
    grant();
  };
  const stopHere = (save: boolean) => {
    phase.value = 'stopped';
    deps.stop(save);
  };

  // The lock callback: hold the lock until the page goes away or another tab steals it.
  const hold = (lock: Lock | null) => {
    if (!lock) return null;
    holding = true;
    run();
    return new Promise<never>(() => {});
  };
  // A held lock's request rejects when another tab steals it, a queued one when we abort it, and
  // the first one if Web Locks fail outright (then the tab runs as if they were missing).
  const onRequestEnded = (request: Promise<unknown>) =>
    request.catch(() => {
      holding = false;
      if (phase.peek() === 'starting') run();
      // Taken without the hand-over (this tab didn't answer in time): it may be stale, so no write.
      else if (phase.peek() === 'running') stopHere(false);
    });

  const askThenSteal = () => {
    takingOver = true;
    queued?.abort();
    queued = undefined;
    const id = (deps.newId ?? (() => crypto.randomUUID()))();
    let done = false;
    const steal = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      channel?.removeEventListener('message', onReply);
      void onRequestEnded(locks!.request(GAME_TAB, { steal: true }, hold));
    };
    const onReply: Listener = (e) => {
      const msg = readMessage(e);
      if (msg?.type === 'stopped' && msg.id === id) steal();
    };
    channel?.addEventListener('message', onReply);
    const timer = setTimeout(steal, channel ? HAND_OVER_MS : 0);
    channel?.postMessage({ type: 'take-over', id, sentAt: now() });
  };

  const claim: GameClaim = {
    granted,
    takeOver() {
      if (phase.peek() === 'waiting' && !takingOver) askThenSteal();
      else if (phase.peek() === 'stopped') deps.reloadToTakeOver();
    },
  };
  active = claim;

  if (!locks) {
    run();
    return claim;
  }

  // The running tab hands over when asked: save, stop, and answer. It keeps the lock until the
  // asking tab steals it, so no waiting tab can slip in between. A request heard too late to beat
  // the asker's timeout (this tab was frozen) means the lock is already gone or about to be: stop
  // without writing, or this stale tab would overwrite the save the new tab loaded.
  channel?.addEventListener('message', (e) => {
    const msg = readMessage(e);
    if (msg?.type !== 'take-over' || !holding) return;
    if (phase.peek() === 'running') stopHere(now() - msg.sentAt < HAND_OVER_MS / 2);
    channel.postMessage({ type: 'stopped', id: msg.id });
  });

  void onRequestEnded(
    locks.request(GAME_TAB, { ifAvailable: true }, (lock) => {
      if (lock) return hold(lock);
      phase.value = 'waiting';
      if (deps.takeOverOnStart) {
        askThenSteal();
      } else {
        queued = new AbortController();
        void onRequestEnded(locks.request(GAME_TAB, { signal: queued.signal }, hold));
      }
      return null;
    }),
  );
  return claim;
}
