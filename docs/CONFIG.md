# Config Editing & Pre-Commit Checklist

`.githooks/pre-commit` runs `npm run typecheck`, `npm test`, and `npm run build -w @dmd/client` before allowing a commit. Several test suites enforce consistency between stock files in `config/`, generated documentation, and deterministic Mine generation.

This guide lives in `docs/` rather than `config/` because `config/` is shipped in the runtime and Docker image (`CONFIG_DIR`), whereas this checklist is only for developers committing changes to stock config files.

## Quick reference

| Path | Follow-up steps | Enforcing test(s) |
| --- | --- | --- |
| `config/dev.local.env`, `config/*.local.env` | None (git-ignored) | Stripped by `scripts/vitest-setup.ts` |
| `config/.env` | Keep all tunables commented out; run `npm run tunables:env` after tunable changes | `scripts/env-files.test.ts` |
| `config/.env.development`, `config/presets/*.env` | Use valid `DMD_*` keys/values; update `presets.test.ts` if changing `dig-bent` / `dig-plain` | `scripts/env-files.test.ts`, `scripts/presets.test.ts` |
| `config/procedural.yaml`, `config/devices/*.yaml`, `config/themes/*` | Bump `GENERATOR_VERSION` + `FINGERPRINTS` if depths 1–200 change; run `npm run formulas`; check stock-config tests | `scripts/formulas.test.ts`, `packages/shared/src/node/loadConfig.test.ts`, `packages/shared/src/mineGenerator.test.ts`, `lans.test.ts`, `commPort.test.ts`, `mineView.test.ts` |
| `config/campaigns/*.yaml` | Run `npm run campaign -- validate <file>` | `scripts/campaign.test.ts`, `packages/shared/src/node/loadConfig.test.ts` |

---

## Personal local overrides (`config/dev.local.env`, `config/*.local.env`)

- Git-ignored and never committed.
- Ignored by `npm test` (stripped by `scripts/vitest-setup.ts`) and `npm run formulas`.
- No pre-commit steps needed.

## Committed env files (`config/.env`, `config/.env.development`, `config/presets/*.env`)

Enforced by `scripts/env-files.test.ts` and `scripts/presets.test.ts`:

- Every `DMD_*` variable must name a real tunable and parse cleanly (`assertKnownOverrides`).
- **`config/.env`** must keep **every tunable commented out** (production loads it directly, so committed defaults ship untouched) and keep its generated block between `BEGIN`/`END` markers in sync with code defaults. Run `npm run tunables:env` after adding, renaming, or retuning tunables in `packages/shared`. Never uncomment lines in `config/.env` for local playtesting; use `config/dev.local.env`.
- **`config/presets/dig-bent.env`** and **`config/presets/dig-plain.env`** have explicit dig-curve assertions in `scripts/presets.test.ts`; update those assertions if intentionally changing those presets.

## LANs, Device ladders, and Themes

Applies to `config/procedural.yaml`, `config/devices/*.yaml`, `config/themes/*.yaml`, `config/themes/*.css`, and `config/themes/fonts/*`.

### 1. Schema & cross-file validation

Enforced by `packages/shared/src/node/loadConfig.test.ts`:

- **Device ladders (`config/devices/*.yaml`):** valid `type`, no tier gaps, no duplicate ids within a file, matching `name`/`pun`/`type` across files for shared ids, required `speed` on `type: comm`, and no unknown fields.
- **Themes (`config/themes/*.yaml` + `<id>.css`):** filename must be a valid CSS class name, matching `<id>.css` must exist, every referenced font file must exist in `config/themes/fonts/`, every referenced ladder file must exist and match its Device type, tier ranges must stay within the ladder and not be backwards, every referenced ink must be a valid hex color in the palette, no empty glyphs/wear lists or unknown Bug species, and all Themes in use must agree on the ladder for each Device type.
- **`config/procedural.yaml`:** every named Theme must exist in `config/themes/` and have at least 1 Mine.

### 2. Bump `GENERATOR_VERSION` and update `FINGERPRINTS`

Enforced by `packages/shared/src/mineGenerator.test.ts`, required whenever a config change alters what any depth 1–200 generates (e.g., LAN lengths, Theme order/devices/tier ranges, ladder weights/ids). Do this **before** `npm run formulas` because `docs/FORMULAS.md` embeds `GENERATOR_VERSION`:

1. Bump `GENERATOR_VERSION` in `packages/shared/src/layout.ts`.
2. Run:
   ```sh
   npx vitest run packages/shared/src/mineGenerator.test.ts -t "generates exactly"
   ```
   **This run is expected to fail** (`Expected: undefined`)—Vitest prints the new SHA-256 hash under `Received`.
3. Copy the `Received` SHA-256 hash into `FINGERPRINTS[GENERATOR_VERSION]` in `packages/shared/src/mineGenerator.test.ts`.
4. Re-run the command from step 2 and confirm it passes.

### 3. Regenerate `docs/FORMULAS.md`

Enforced by `scripts/formulas.test.ts`:

- Run `npm run formulas` to rewrite marked tables and inline `<!-- val:... -->` values (e.g., `procedural-lans`, Device ladder tables, Theme Device mappings, `generator-version`) in place.
- If you add a new field to a Device ladder schema, also add its check in `packages/shared/src/deviceLadders.ts`, a refusal test in `packages/shared/src/node/loadConfig.test.ts`, and document it in [docs/FORMULAS.md](FORMULAS.md) §7 or §8 (see [CODING_STANDARDS.md](../CODING_STANDARDS.md)).

### 4. Check stock-config unit tests

- `packages/shared/src/lans.test.ts` asserts the stock LAN Theme sequence (`VT-100`, `CGA`, `EGA`, `VGA`, `classic`) and Mine 1–3 hardware expectations.
- `packages/shared/src/commPort.test.ts` asserts the stock count (13) and sample names of Comm Port Technologies.
- Feel-target bands live in `packages/shared/src/mineGenerator.feel.test.ts` (`npm run test:feel` / `npm run mine-stats`) and do not block `npm test` or commits.
- `apps/client/src/game/mineView.test.ts` checks specific `.tiny.tiny-cron` CSS rules in `config/themes/{CGA,EGA,VGA}.css`.

## Campaigns (`config/campaigns/*.yaml`)

- Validate any edited or new Campaign with `npm run campaign -- validate config/campaigns/<id>.yaml` (see [docs/CAMPAIGNS.md](CAMPAIGNS.md)).
- `scripts/campaign.test.ts` automatically validates and renders `config/campaigns/sample.yaml` under `npm test`, and `packages/shared/src/node/loadConfig.test.ts` loads all Campaigns in `config/campaigns/` and fails on structural errors.

## Full pre-commit verification

Run the same checks as `.githooks/pre-commit` (see [docs/SCRIPTS.md](SCRIPTS.md)):

```sh
npm run typecheck && npm test && npm run build
```
