/**
 * The config files the game runs on
 * (docs/adr/0007-themes-ladders-and-campaigns-are-install-config.md): for now the Device ladders
 * in use. The server reads them once at startup (`loadConfig`,
 * node/loadConfig.ts) and hands them to the client in `/dmd-env.js` (envScript.ts), as it does
 * Tunables. Every reader gets them from `currentConfig()`: in the client from that script, in
 * the server, scripts and tests from `installConfig`, called before anything plays.
 */
import type { DeviceLadder, LadderType } from './deviceLadders.ts';

/** The producing Device types the game draws a ladder for today (coprocessors join in #211). */
export const PRODUCING_KINDS = ['cpu', 'dram', 'storage', 'vram'] as const satisfies readonly LadderType[];

/** Every Device type the game draws a ladder for today: the producing ones and Comm. */
export const LADDERS_IN_USE = [...PRODUCING_KINDS, 'comm'] as const satisfies readonly LadderType[];

export type LadderInUse = (typeof LADDERS_IN_USE)[number];

/**
 * The ladder file each type uses, by its name without `.yaml`, until Themes pick theirs (#208).
 * Only these files reach the game and the Mine identity; every other ladder file is still checked.
 */
export const LADDER_FILE_IN_USE: Readonly<Record<LadderInUse, string>> = {
  cpu: 'CPUs',
  dram: 'DRAM',
  storage: 'Storage',
  vram: 'VRAM',
  comm: 'CommPorts',
};

export interface GameConfig {
  /** A short hash of every config file in use, names and contents: part of the Mine identity. */
  hash: string;
  /** The ladder in use for each type. */
  ladders: Readonly<Record<LadderInUse, DeviceLadder>>;
}

const g = globalThis as { __DMD_CONFIG__?: GameConfig };

/** The config the game runs on. Throws if none was installed. */
export function currentConfig(): GameConfig {
  if (!g.__DMD_CONFIG__) {
    throw new Error(
      'No game config: the client gets it from /dmd-env.js; a server, script or test calls installConfig(loadConfig(…)) first.',
    );
  }
  return g.__DMD_CONFIG__;
}

/** Make `config` the one `currentConfig()` returns, from now on. */
export function installConfig(config: GameConfig): void {
  g.__DMD_CONFIG__ = config;
}

/**
 * `derive(config)` for the current config, worked out once per config: a new `installConfig`
 * makes the next call work it out again.
 */
export function perConfig<T>(derive: (config: GameConfig) => T): () => T {
  let memo: { config: GameConfig; value: T } | undefined;
  return () => {
    const config = currentConfig();
    if (memo?.config !== config) memo = { config, value: derive(config) };
    return memo.value;
  };
}
