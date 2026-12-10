import { pickOnTier, type DeviceLadder } from './deviceLadders.ts';
import { perConfig, type GameConfig } from './gameConfig.ts';
import { tunable } from './tunables.ts';

/**
 * The Device models in use. Every device model has a chip of the same id; chips work like cards:
 * spend enough of them and that model's level goes up, so it produces more bytes.
 *
 * Each producing kind has a Device ladder of models by tier, read from its ladder file in
 * `config/devices/` (deviceLadders.ts, gameConfig.ts). Which tier a Mine shows is decided per
 * kind in lans.ts (CPUs change only between LANs; RAM and storage creep up Mine by Mine).
 */
export type DeviceKind = 'cpu' | 'dram' | 'storage' | 'vram' | 'forge';

export interface DeviceModel {
  /** Also the id of the chips that upgrade it. */
  id: string;
  kind: DeviceKind;
  name: string;
  pun: string;
  /** Rung on this kind's ladder in use (0 = oldest). */
  tier: number;
  /** Odds of being picked among the models on the same tier. */
  weight: number;
  /** Bytes per second at device Level 1 (0 for devices that don't produce, like the forge). */
  fillRate: number;
  /** Buffer cap in bytes at device Level 1 (0 for the forge). */
  buffer: number;
}

export type ProducingKind = Exclude<DeviceKind, 'forge'>;

/** The producing kinds, in the order the game lists them. */
export const PRODUCING_KINDS = ['cpu', 'dram', 'storage', 'vram'] as const satisfies readonly ProducingKind[];

export const FORGE_ID = 'fork';

export const FORGE: DeviceModel = {
  id: FORGE_ID,
  kind: 'forge',
  name: 'fork()',
  pun: 'Spawns child processes. The children are dwarves.',
  tier: 0,
  weight: 1,
  fillRate: 0,
  buffer: 0,
};

/**
 * A ladder file's devices as models of `kind`: a device's own `fillRate` and `buffer` win, else
 * the ladder's base doubles each tier (docs/FORMULAS.md §7).
 */
function modelsOf(kind: ProducingKind, ladder: DeviceLadder): DeviceModel[] {
  return ladder.devices.map((d) => ({
    id: d.id,
    kind,
    name: d.name,
    pun: d.pun,
    tier: d.tier,
    weight: d.weight,
    fillRate: d.fillRate ?? ladder.baseFillRate * 2 ** d.tier,
    buffer: d.buffer ?? ladder.baseBuffer * 2 ** d.tier,
  }));
}

/** Every model of the ladders in use, fork() first, then each kind's ladder oldest tier first. */
const modelIndex = perConfig((config: GameConfig) => {
  const byKind = new Map<ProducingKind, DeviceModel[]>(
    PRODUCING_KINDS.map((kind) => [kind, modelsOf(kind, config.ladders[kind]).sort((a, b) => a.tier - b.tier)]),
  );
  const models = [FORGE, ...PRODUCING_KINDS.flatMap((k) => byKind.get(k)!)];
  return { models, byId: new Map(models.map((m) => [m.id, m])), byKind };
});

/** Every Device model of the ladders in use, fork() included. */
export function deviceModels(): readonly DeviceModel[] {
  return modelIndex().models;
}

export function getDeviceModel(id: string): DeviceModel {
  const m = modelIndex().byId.get(id);
  if (!m) throw new Error(`Unknown device model ${id}`);
  return m;
}

/** All models of a kind, oldest tier first (models that share a tier in their file's order). */
export function ladder(kind: ProducingKind): readonly DeviceModel[] {
  return modelIndex().byKind.get(kind)!;
}

/** The highest tier on `kind`'s ladder. */
export function topTier(kind: ProducingKind): number {
  return ladder(kind).at(-1)!.tier;
}

/**
 * The model of `kind` at `tier`, clamped to the ladder. When several models share that tier,
 * `roll` (uniform 0–1) picks one in proportion to their weights.
 */
export function modelAt(kind: ProducingKind, tier: number, roll = 0): DeviceModel {
  return pickOnTier(ladder(kind), tier, roll);
}

// ── Economy curves ────────────────────────────────────────────────────────────
export const ECONOMY = tunable('ECONOMY', {
  /** Chips to go from level L to L+1: ceil(chipBase · chipGrowth^(L−1)). */
  chipBase: 2,
  chipGrowth: 1.5,
  /** Fill rate and Buffer cap multiplier per device level. */
  outputGrowth: 1.5,
  /** Collecting does nothing below this many bytes in the Buffer. */
  minCollect: 0.5,
  /** Dwarf n (0-based count already bought) costs round(dwarfBase · dwarfGrowth^n) bytes. */
  dwarfBase: 50,
  dwarfGrowth: 1.25,
} as const);

export function chipsToUpgrade(level: number): number {
  return Math.ceil(ECONOMY.chipBase * ECONOMY.chipGrowth ** (level - 1));
}

/** Bytes per second `model` makes at `level`. */
export function deviceRate(model: DeviceModel, level: number): number {
  return model.fillRate * ECONOMY.outputGrowth ** (level - 1);
}

/** The most bytes `model`'s Buffer holds at `level`. */
export function bufferCap(model: DeviceModel, level: number): number {
  return model.buffer * ECONOMY.outputGrowth ** (level - 1);
}

export function dwarfPrice(alreadyBought: number): number {
  return Math.round(ECONOMY.dwarfBase * ECONOMY.dwarfGrowth ** alreadyBought);
}
