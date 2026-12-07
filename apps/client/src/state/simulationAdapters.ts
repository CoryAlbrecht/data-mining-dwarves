import type { LevelDef } from '@dmd/shared';
import { api } from '../api/client.ts';

/**
 * What the Mine simulation takes from whoever runs it, instead of reading build or browser globals:
 * the live client (main.tsx) and the pace simulator (scripts/pace-sim.ts) each pass their own at
 * startup through `initSimulation`.
 */
export interface SimulationAdapters {
  /** Game seconds per real second for ordinary ticks. 1 except under the dev fast-forward `?speed=N`. */
  speed: number;
  /** Fetch Mine `depth`'s LevelDef. */
  fetchLevel: (depth: number) => Promise<LevelDef>;
  /**
   * A dev build: a failed Mine fetch is logged and a Mine identity mismatch is explained, rather
   * than fetching the new build and reloading onto it.
   */
  dev: boolean;
}

/** The live game's production adapters: what runs until `initSimulation` says otherwise. */
const defaults: SimulationAdapters = {
  speed: 1,
  fetchLevel: (depth) => api.level(depth),
  dev: false,
};

let current: SimulationAdapters = { ...defaults };

/** Start the simulation with `adapters`; any left out take their production default. */
export function initSimulation(adapters: Partial<SimulationAdapters>) {
  current = { ...defaults, ...adapters };
}

/** The adapters the simulation runs with now. */
export function simulationAdapters(): SimulationAdapters {
  return current;
}

/**
 * The dev fast-forward for playtesting and balancing, from a page's query string
 * (http://localhost:5173/?speed=20). Production builds always run at 1.
 */
export function speedFromQuery(search: string, dev: boolean): number {
  if (!dev) return 1;
  const speed = Number(new URLSearchParams(search).get('speed'));
  return speed > 0 ? speed : 1;
}
