# Data Mining Dwarves

A parody idle dig-and-merge game with roguelike touches. Theme: dwarves "data mining" for chips.
Puns are encouraged everywhere: chip names, Bugs, level themes, UI copy.

- Game rules: `docs/DESIGN.md`. Read it before changing a rule.
- Formulas and tunable numbers: `docs/FORMULAS.md`; the code for them lives in `packages/shared`.
- Coding rules (doc sync, where tunables go, generator determinism, signals, imports), for
  writing code and for review: `CODING_STANDARDS.md`.
- Root npm scripts and `scripts/` utilities: `docs/SCRIPTS.md` (plus dedicated docs for `campaign`, `pace-sim`, and Docker).
- Editing stock files in `config/` and keeping pre-commit checks green: `docs/CONFIG.md`.
- Monorepo using npm workspaces: `apps/client` (React+Vite PWA), `apps/server` (Hono), `packages/shared`.
- Keep all names, art and level designs original. The game shares genre mechanics with other idle
  mining games but must not copy their names, characters, art or look.
- In-game currency only. Never add a real-money purchase path.
- Verify with: `npm run typecheck && npm test && npm run build`. The pre-commit hook runs all
  three.
- Text-mode Themes (VT-100, …) use the font stack retro face → `DMD Unifont` (chunked,
  `scripts/build-unifont.py`) → Noto Emoji, set in each Theme's YAML. Any Unicode character is
  fine in their glyphs.
- Playtest with `?speed=N` in dev, or headless: `google-chrome --headless=new --virtual-time-budget=…`.

## Agent skills

### Planning & Execution Standards (Orchestrator Mode)

When operating in a planning phase or generating `implementation_plan.md`:

- **Assume a literal, low-reasoning executor:** Write self-contained, zero-ambiguity specifications. Do not leave design choices, error-handling semantics, or file locations to the executor's discretion.
- **Specify exact targets:** List every file to create or modify with exact paths, target function/class names, and line ranges or surrounding context anchors.
- **Define interfaces and types upfront:** Include exact function signatures, parameter types, return shapes, and schema definitions in the plan before implementation begins.
- **Enumerate edge cases explicitly:** State how null/empty inputs, error conditions, and boundary cases must behave rather than saying "handle edge cases appropriately."
- **Provide atomic, ordered steps:** Break changes into small, sequential steps where each step ends with a single concrete verification command (e.g., `pytest tests/test_foo.py -k test_bar`).
- **Pre-verify assumptions:** Read referenced files and existing tests during the planning pass so the executor never has to guess imports, helper names, or project conventions.

### Complexity & Escalation Guardrails

Before handing off a plan to execution, evaluate whether the task requires multi-step root-cause deduction, subtle concurrency/state debugging, or cross-module architectural refactoring:

- If the task is a **high-ambiguity investigation** (e.g., diagnosing an intermittent bug with unknown root cause) or requires **deep adversarial code review**, state at the top of your response/plan:
  `[RECOMMENDATION: Switch executor to Hydrogen Medium or run Neon Medium directly — high reasoning required during execution.]`
  and pause for confirmation before starting an execution loop that is likely to fail verification repeatedly.

### Workflow

Every change to tracked files goes worktree → branch → PR, reviewed and merged by a different
session. See `docs/agents/workflow.md` before changing any tracked file or touching a PR.
A vague "work on something" request with no target goes to `/next-work`.

### Issue tracker

GitHub Issues on the public repo `CoryAlbrecht/data-mining-dwarves`, managed with `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root, created when terms or decisions are first settled. See `docs/agents/domain.md`.
