# Architecture Review: DataMining

**Date:** 2026-12-03

---

## 1. Collapse the Mine simulation & targeting cluster

- **Strength:** `Strong`
- **Dependency category:** `in-process`, `ports & adapters`
- **Files:**
  - `apps/client/src/state/loop.ts` (`tick`, `advanceTo`, `startLoop`, `walkClock`, `strikeClock`, `SPEED`)
  - `apps/client/src/state/catchUp.ts` (`catchUp`, `digJobs`, `waiting`, `mergeAwaySummaries`)
  - `apps/client/src/state/targets.ts` (`validTarget`, `digKey`, `remainingOf`, `chooseTargets`)
  - `apps/client/src/state/actions.ts` (`dig`, `produceFor`, `idleBugs`, `ageFloaters`, `walkStep`, `reachGoal`, `drainTimers`)

**Problem:** Simulation clocks, targeting, and Strike execution are split across four modules, duplicating dig-job aggregation and leaking `import.meta.env` across a shallow `targets.ts`.

**Solution:** Consolidate `loop.ts`, `catchUp.ts`, `targets.ts`, and tick mechanics from `actions.ts` into one deep Simulation module with injected speed and level-fetch adapters.

```mermaid
flowchart TD
  subgraph Before
    L["loop.ts (walkClock, strikeClock)"] --> T["targets.ts (shallow)"]
    C["catchUp.ts (digJobs dup)"] --> T
    L --> A["actions.ts (1016 lines)"]
    C --> A
    T -. "leak: updateDwarf" .-> A
    L -. "env leak" .-> E["import.meta.env"]
    A -. "env leak" .-> E
  end
  subgraph After
    S["Simulation (deep module)\nInterface: tick, advanceTo, catchUp, startLoop\nInternal: chooseTargets, digJobs, clocks, dig, produceFor, idleBugs, drainTimers"]
    S -. "seam: speed + level adapter" .-> AD["Adapters"]
  end
```

**Wins:**
- Locality: clocks and ticks live together
- Delete shallow `targets.ts` wrapper
- One interface for live and `pace-sim`
- Eliminates duplicated `digJobs` aggregation

> **ADR-0005 note:** Preserves `update.ts` running its `onResume` check before `catchUp` executes.

---

## 2. Eliminate the keyboard-to-movement side-channel

- **Strength:** `Strong`
- **Dependency category:** `in-process`
- **Files:**
  - `apps/client/src/state/keyboard.ts` (`walkOneCell`, `walkHeldKey`, `handleKey`)
  - `apps/client/src/state/actions.ts` (`moveDwarf`, `stepInto`, `fight`, `fought`, `takeFought`)

**Problem:** `moveDwarf` returns `void`, forcing `keyboard.ts` to clear and poll a private `fought` Set via `takeFought` and diff `dwarves.value` to guess if a step occurred.

**Solution:** Return an explicit step outcome from `moveDwarf` and track Attack interruptions on Dwarf state rather than a destructive side-channel Set.

```mermaid
sequenceDiagram
  title Before: void return + destructive fought Set
  participant K as keyboard.ts
  participant A as actions.ts
  K->>A: takeFought(id) (clear stale)
  K->>A: moveDwarf(id, dir)
  Note over A: mutates private fought Set
  A-->>K: void
  K->>A: takeFought(id) (poll Attack)
  K->>K: diff dwarves.value pos/depth
```

```mermaid
sequenceDiagram
  title After: explicit outcome across the seam
  participant K as keyboard.ts
  participant M as Movement Module
  K->>M: moveDwarf(id, dir)
  Note over M: handles step, Merge, Attack
  M-->>K: 'moved' | 'mined' | 'fought' | 'merged' | 'blocked'
  Note over K: reacts directly to outcome
```

**Wins:**
- Interface replaces hidden side-channel
- Tests assert return values directly
- Deletes `takeFought` and pos diffing

---

## 3. Consolidate Mine generation into a deep MineGenerator

- **Strength:** `Strong`
- **Dependency category:** `in-process`
- **Files:**
  - `packages/shared/src/layout.ts` (~12 generator-only exports)
  - `packages/shared/src/loot.ts` (~8 generator-only exports)
  - `apps/server/src/data/levels.ts` (`generateLevel`, `placeEncrypted`, `placeDevice`)
  - `apps/server/src/data/mineCounts.ts` (42-line test/script helper)

**Problem:** About 20 generator-only helpers (`mineSeed`, `portSeed`, `bugSeed`, `encryptedSeed`, `evenPick`, `stepAcross`, `holeChance`, `rockLevels`, `lootKind`, `forkChipCount`, `encryptedChipCount`, `localChipPool`, etc.) leak through `@dmd/shared` while `generateLevel` sits in `apps/server/src/data/levels.ts` despite having zero server dependencies.

**Solution:** Move Mine generation into one deep `MineGenerator` module with `generateLevel(depth)` as its interface, keeping internal seeds, Rock curve and Encrypted curve placement, Device and port footprints, and Chip/Byte loot distribution private.

**Wins:**
- Interface shrinks by ~20 exports
- Locality: Mine generation in one place
- Scripts stop importing from server

---

## 4. Resolve the half-pure ViewContext seam in MineGrid

- **Strength:** `Worth exploring`
- **Dependency category:** `in-process`
- **Files:**
  - `apps/client/src/game/cellView.ts` (`ViewContext`, `cellView`, `deviceView`, `portView`)
  - `apps/client/src/game/labels.ts` (`FORK_MARK_LABEL`, `FORK_PRICE_LABEL`)
  - `apps/client/src/components/MineGrid.tsx` (`MineGrid`, `Cell`)

**Problem:** `ViewContext` forces callers and tests to assemble a 6-field bag for purity, while `cellView.ts` still reads 7 `LevelState` signals directly and hardcodes `labels.ts` indices (`FORK_MARK_LABEL`, `FORK_PRICE_LABEL`).

**Solution:** Either let a deep `MineView` module own all signal reads directly (removing `ViewContext`), or pass plain snapshots, and move `fork()` styling into `labels.ts`.

**Wins:**
- Removes `ViewContext` test boilerplate
- Granular signal reads per cell
- Stops label index leakage

---

## 5. Centralize Dialog & action availability rules

- **Strength:** `Worth exploring`
- **Dependency category:** `in-process`
- **Files:**
  - `apps/client/src/components/Dialog.tsx` (`DeviceDetails`, `PortDetails`)
  - `apps/client/src/components/DwarfToken.tsx` (pointer drag-and-drop state machine)
  - `apps/client/src/state/actions.ts` (`collect`, `sneakernet`, `upgradePort`)

**Problem:** `Dialog.tsx` re-implements and diverges from `actions.ts` eligibility rules (`buffered < 1` vs `ECONOMY.minCollect` `0.5`, plus duplicated `underExit` carrier checks) while UI interaction modules have zero tests.

**Solution:** Expose availability queries (`canCollect`, `canSneakernet`) from the state module so UI and commands share one rule, and test `Dialog.tsx` and `DwarfToken.tsx` through their interfaces.

**Wins:**
- Locality: collect threshold defined once
- Eliminates UI/action rule drift
- Covers untested interactive modules

---

## Top Recommendation

**1. Collapse the Mine simulation & targeting cluster**

`actions.ts`, `loop.ts`, and `cellView.ts` are the repo's highest-churn hot spots; consolidating simulation clocks, targeting, and Strike execution into one deep module yields the biggest gain in locality and test leverage.
