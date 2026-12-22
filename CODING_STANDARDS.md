# Coding standards

Follow these while writing code; review checks them. Each rule is a judgement call that no
automated check makes for you; the mechanical ones live in tests, `scripts/check-standards.ts`
(enforcing explicit relative `.ts`/`.tsx` import extensions, banning `useState`/`useEffect` in
client game-logic modules, and banning inline `<script>`, `<style>`, `eval`, and `style="..."`
markup via `npm test`), and the pre-commit hook instead.

## Game rules and numbers

- **Tunables live in `packages/shared`.** Every game rule and tunable number (dig time, chip costs,
  device output, port capacity, spawn odds, loot shares, time caps) is a named constant or function
  there. The client and server import it. A bare number in `apps/` that changes how the game plays
  is a finding.
- **Ladder data lives in `config/devices/`.** Device models and Comm Port Technologies (names,
  puns, tiers, rates, Buffers, speeds, port labels) are YAML ladder files there, one ladder per
  file, never TypeScript: code reads them through `currentConfig()` and the model and technology
  lookups in `devices.ts` and `commPort.ts`, never by hard-coding an id or a tier's model. A new
  field gets its check in `deviceLadders.ts`, a refusal test, and a line in FORMULAS.md §7 or §8.
- **Docs move with the code.** A diff that changes a rule updates `docs/DESIGN.md`; a diff that
  changes a curve, constant or formula updates `docs/FORMULAS.md` (`npm run formulas` updates
  `docs/FORMULAS.md` in place; pass `--stdout` for print-only output). A diff that adds, removes,
  renames, or changes the CLI or behavior of a root `package.json` script or a file in `scripts/`
  updates `docs/SCRIPTS.md` (and any dedicated script doc such as `docs/CAMPAIGNS.md`,
  `docs/PACE_SIM.md`, or `docker/README.md`) in the same change (`scripts/scripts-docs.test.ts`
  checks script and file coverage). Both in the same change.
- **Mine generation stays deterministic per depth.** `packages/shared/src/mineGenerator.ts` draws
  every random choice from the depth's seeded streams, never from `Math.random`, the clock or saved
  state. A diff that changes what any depth generates bumps `GENERATOR_VERSION` in
  `packages/shared/src/layout.ts` and records the new hash in `FINGERPRINTS` in
  `packages/shared/src/mineGenerator.test.ts` (the fingerprint test fails until it does), because
  players' devices cache Mines forever. There is no script to update `FINGERPRINTS`: run
  `npx vitest run packages/shared/src/mineGenerator.test.ts -t "generates exactly"` and copy the
  `Received` hash into `FINGERPRINTS[GENERATOR_VERSION]`.
- **Stated Mine numbers are tested on generated Mines.** A number that DESIGN.md or a ticket
  states about what a generated Mine holds needs a test that runs `generateMine` over depths
  1–200 at least (a Mine's seed comes from its depth, so the sample is depths) and checks the
  Mines it returns. Testing only the formula that picks the number is a finding. A chip count
  covers every source: ordinary bit-rocks, encrypted bit-rocks and chips from Bugs. What the
  test asserts depends on the kind of number, as DESIGN.md's "Limits and feel targets" defines:
  - **Limit:** it holds in every sampled Mine, with bounds read from the tunables in
    `packages/shared`, not literal numbers.
  - **Feel target:** a guard on the sample's average or rate, with a loose band and a comment
    giving the measured value. A diff that retunes the default on purpose moves the band in the
    same change. `npm run mine-stats` reports it for playtesting. Feel-target tests live in
    `packages/shared/src/mineGenerator.feel.test.ts` and are run on demand via `npm run test:feel`
    (excluded from `npm test` and `.githooks/pre-commit`).

  These tests live in `packages/shared/src/mineGenerator.test.ts`, each named with the DESIGN.md
  wording it checks.
- **Words follow `GLOSSARY.md`.** Names in code, UI copy and docs use the glossary's terms (a Mine
  has no Level; a Level is a rank).

## Client

- **Game state lives in signals**, following the rules in `README.md`.
- **Nothing from elsewhere.** The client loads no fonts or other assets as `data:` or `blob:` URLs
  (small `data:` images excepted), and loads nothing from another origin (CDN, web fonts,
  analytics). The production CSP blocks all of these. A change that needs one revisits
  `docs/adr/0004-strict-same-origin-csp.md` in the same change.
