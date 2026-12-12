---
name: code-review
description: "Review the changes since a fixed point (commit, branch, tag, or merge-base) along three axes: Standards (does the code follow this repo's documented coding standards?), Spec (does the code match what the originating issue/spec asked for?) and Acceptance (is every acceptance criterion of the ticket met?). Runs the three reviews in parallel fresh sub-agents, reports them side by side, and gives a verdict that gates the commit. Use when the user wants to review a branch, a PR, work-in-progress changes, or asks to \"review since X\"."
---

Three-axis review of the diff between a fixed point and the work under review:

- **Standards**: does the code conform to this repo's documented coding standards?
- **Spec**: does the code faithfully implement the originating issue / spec?
- **Acceptance**: is each acceptance criterion of each ticket met, one by one?

Each axis runs as a **parallel sub-agent** so they don't pollute each other's context, then this skill aggregates their findings. Start every sub-agent with a fresh context window (never a fork): the author of a change never reviews it.

The issue tracker should have been provided to you. If not, tell the user to run `/setup-matt-pocock-skills`.

## Process

### 1. Pin the fixed point

Whatever the user said is the fixed point (a commit SHA, branch name, tag, `main`, `HEAD~5`, etc.). If they didn't specify one, ask for it.

Capture the diff command once: `git diff <fixed-point>...HEAD` (three-dot, so the comparison is against the merge-base). Also note the list of commits via `git log <fixed-point>..HEAD --oneline`.

**Uncommitted work** (the usual case, since review gates the commit): the fixed point is `HEAD`, the diff command is `git diff HEAD`, and `git status --short` lists new files the reviewers must read too. The spec source is then the ticket numbers the work is for.

Before going further, confirm the fixed point resolves (`git rev-parse <fixed-point>`) and the diff is non-empty. A bad ref or empty diff should fail here, not inside three parallel sub-agents.

### 2. Identify the spec source

Look for the originating spec, in this order:

1. Issue references in the commit messages (`#123`, `Closes #45`, GitLab `!67`, etc.): fetch the originating issue(s) once here via the tracker workflow and hold their full text to pass to both the Spec and Acceptance subagents, so offline/sandboxed subagents never attempt network calls and issues are not fetched twice.
2. A path the user passed as an argument.
3. A spec file under `docs/`, `specs/`, or `.scratch/` matching the branch name or feature.
4. If nothing is found, ask the user where the spec is. If they say there isn't one, the **Spec** sub-agent will skip and report "no spec available".

### 3. Identify the standards sources

Search the repo for every file that documents how code should be written. When `CODING_STANDARDS.md` or `CONTRIBUTING.md` exists, it must be on the list.

On top of whatever the repo documents, the Standards axis always carries the **smell baseline** below: a fixed set of Fowler code smells (_Refactoring_, ch.3) that applies even when a repo documents nothing. Two rules bind it:

- **The repo overrides.** A documented repo standard always wins; where it endorses something the baseline would flag, suppress the smell.
- **Always a judgement call.** Each smell is a labelled heuristic ("possible Feature Envy"), never a hard violation. Like any standard here, skip anything tooling already enforces.

Each smell reads *what it is* → *how to fix*; match it against the diff:

- **Mysterious Name**: a function, variable, or type whose name doesn't reveal what it does or holds. → rename it; if no honest name comes, the design's murky.
- **Duplicated Code**: the same logic shape appears in more than one hunk or file in the change. → extract the shared shape, call it from both.
- **Feature Envy**: a method that reaches into another object's data more than its own. → move the method onto the data it envies.
- **Data Clumps**: the same few fields or params keep travelling together (a type wanting to be born). → bundle them into one type, pass that.
- **Primitive Obsession**: a primitive or string standing in for a domain concept that deserves its own type. → give the concept its own small type.
- **Repeated Switches**: the same `switch`/`if`-cascade on the same type recurs across the change. → replace with polymorphism, or one map both sites share.
- **Shotgun Surgery**: one logical change forces scattered edits across many files in the diff. → gather what changes together into one module.
- **Divergent Change**: one file or module is edited for several unrelated reasons. → split so each module changes for one reason.
- **Speculative Generality**: abstraction, parameters, or hooks added for needs the spec doesn't have. → delete it; inline back until a real need shows.
- **Message Chains**: long `a.b().c().d()` navigation the caller shouldn't depend on. → hide the walk behind one method on the first object.
- **Middle Man**: a class or function that mostly just delegates onward. → cut it, call the real target direct.
- **Refused Bequest**: a subclass or implementer that ignores or overrides most of what it inherits. → drop the inheritance, use composition.

### 4. Spawn all three sub-agents in parallel

Issue the three sub-agent calls together, in the foreground, and aggregate the reports they return.

**Standards sub-agent prompt** should include:

- The full diff command and commit list.
- The list of standards-source files you found in step 3, **plus the smell baseline from step 3** pasted in full (the sub-agent has no other access to it).
- The brief: "Report, per file/hunk where relevant, (a) every place the diff violates a documented standard: cite the standard (file + the rule); and (b) any baseline smell you spot: name it and quote the hunk. Distinguish hard violations from judgement calls: documented-standard breaches can be hard, but baseline smells are always judgement calls, and a documented repo standard overrides the baseline. Skip anything tooling enforces. Under 400 words."

**Attachments**: if the work has an attachments folder (**Attachments** in `docs/agents/workflow.md`), or a reviewer has downloaded a PR's uploads into its scratchpad, give the Spec and Acceptance sub-agents the absolute path of every such file.

**Spec sub-agent prompt** should include:

- The diff command and commit list.
- The path or fetched text of the spec from step 2.
- The attachment paths, if any.
- The brief: "Report: (a) requirements the spec asked for that are missing or partial; (b) behaviour in the diff that wasn't asked for (scope creep); (c) requirements that look implemented but where the implementation looks wrong. Quote the spec line for each finding. Under 400 words."

**Acceptance sub-agent prompt** should include:

- The diff command and commit list (or the list of new files).
- The full fetched text of each originating ticket/issue from step 2 (do not tell the subagent to fetch them itself).
- The attachment paths, if any, with this line: "Read each attachment and judge what it shows. Whether it is uploaded to GitHub is outside this review: a criterion that asks for it to be attached passes when the file shows what the criterion asks."
- The check results, if the caller supplied them: each verify command's result and the head SHA they ran on.
- The brief: "For every acceptance criterion of every ticket, give PASS or FAIL with the evidence (file and line, a test name, or a command you ran and its output). When check results are supplied and their head SHA matches `git rev-parse HEAD`, cite them as evidence and run only what a criterion needs beyond them; otherwise run the repo's verify commands. A criterion you can't check from here is FAIL with the reason. Under 400 words."

Every sub-agent ends its report with one line: `VERDICT: APPROVE` or `VERDICT: CHANGES NEEDED`.

If the spec is missing, skip the Spec and Acceptance sub-agents and note this in the final report.

### 5. Aggregate

Present the three reports under `## Standards`, `## Spec` and `## Acceptance` headings, verbatim or lightly cleaned. Do **not** merge or rerank findings, because the axes are deliberately separate (see _Why separate axes_).

End with a one-line summary: total findings per axis, and the worst issue _within each axis_ (if any). Don't pick a single winner across axes: that's the reranking the separation exists to prevent.

The review **passes** only when all three verdicts are `APPROVE`. Otherwise fix the findings (or record why one doesn't apply, for the user to see), and re-run the reviewers that asked for changes, fresh again.

## Why separate axes

A change can pass one axis and fail another:

- Code that follows every standard but implements the wrong thing → **Standards pass, Spec fail.**
- Code that does exactly what the issue asked but breaks the project's conventions → **Spec pass, Standards fail.**
- Code that matches the spec's intent but skips a written acceptance criterion → **Spec pass, Acceptance fail.**

Reporting them separately stops one axis from masking another.
