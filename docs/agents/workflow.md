# Agent workflow

Every change to a tracked file reaches `main` through a worktree, a branch and a PR that a
different session reviews and merges. Why agents merge their own PRs:
`docs/adr/0001-agents-merge-after-separate-session-review.md`.

## Worktrees

- A session that changes tracked files works in its own linked git worktree under
  `.worktrees/<name>` (git-ignored, inside the workspace so sandboxed commands and subagents can
  see it): `git worktree add .worktrees/<name> -b <branch>` (or `--detach` for a PR checkout),
  then runs `npm ci` right after creating it. The pre-commit hook needs those deps;
  `core.hooksPath=.githooks` already applies in every worktree. If your harness provides a native
  worktree tool or subagent worktree isolation (e.g., Claude Code's `EnterWorktree` or
  `isolation: "worktree"`), that is an equivalent shorthand.
- A read-only session (questions, grilling, a review that only comments) may stay in the main
  checkout. The main checkout belongs to the human: leave its files and its uncommitted work as
  they are. The one exception is `attachments/` (**Attachments**).
- Write multi-line commit messages to a file in your scratch directory and pass `git commit -F <file>`.

### Leaving a worktree

1. Confirm `git status --short` is empty.
2. Remove the worktree with `git worktree remove <path>` (e.g., `.worktrees/<name>`) and delete
   the local branch if still present: `git branch -D <branch>`.

If the session entered its own worktree via a native worktree tool (such as Claude Code's
`EnterWorktree`), use its matching exit/remove action (passing `discard_changes: true` when the
branch's commits are already pushed or merged on GitHub), then run `git branch -D <branch>` if
`git branch --list <branch>` still lists it.

### Rebasing before the PR

`main` may have moved since the branch was cut, and a PR on a stale base reaches review as a
rebase conflict. Just before the first push, the author:

1. Runs `git fetch origin main` and `git rebase origin/main`.
2. Resolves any conflict in this session, which has the context, and finishes with
   `git rebase --continue`.
3. Reruns `npm run typecheck && npm test && npm run build`: a rebase skips the pre-commit hook.

Done when `git merge-base --is-ancestor origin/main HEAD` succeeds and all three checks pass. The
reviewer's own rebase (PR lifecycle step 2) stays the backstop for a `main` that moves after the
push.

## Branches

- Every change to tracked files (code, docs, `GLOSSARY.md`, hooks, skills) goes branch → PR →
  `main`, even when the human asks for a direct commit. The only route that skips a PR is the
  human running git themselves.
- **Lone ticket** (bug, chore, atomic feature): branch `<type>/<issue>-<slug>`, e.g.
  `fix/228-gradient-anchoring`. Take the type from the issue's labels: `bug` → `fix`,
  `enhancement` → `feat`, `documentation` → `docs`. With no matching label, pick one of
  `feat fix chore docs refactor test perf` and name the choice in the PR body.
- **Spec ticket**: the spec and all its sub-issues share one branch, `feat/<spec>-<slug>`, and one
  PR into `main` that closes the spec and every sub-issue. Parallel implementer subagents each
  work on a local branch `feat/<spec>-<slug>--<sub>`, merge it into the spec branch, and delete it
  at once. These sub-branches stay local: never pushed.
- PR titles and commit subjects are Conventional Commits, e.g.
  `fix(client): dig bar anchors to cell (#34)`. The scope is optional: a workspace (`client`,
  `server`, `shared`) or an area (`hooks`, `docs`, `skills`).

## PR lifecycle

The label on a PR says whose move it is (see `triage-labels.md`). A session has one role per PR:
the session that opened a PR or pushed to it never reviews it. A session that hands a PR on by
relabelling it also drops its claim (`--remove-assignee @me`), so the next session can take it.

1. **Author**: run `/code-review` on the branch as a self-check, rebase (**Rebasing before the
   PR**), push, open the PR with
   `Closes #n` in the body (one line per closed issue), and label it `ready-for-agent`, or
   `ready-for-human` when it has attachments (**Attachments**). Add `high-priority` too when any
   issue it closes carries it (for a spec PR, the spec ticket). The branch now lives at
   `origin`, so leave your worktree (**Leaving a worktree**), then stop.
   `/implement` and `/implement-spec` do all of this.
2. **Reviewer** (`/review-pr`, which holds the exact commands): check the PR out in your own
   worktree and rebase it locally onto `origin/main`, so the review sees the `main` the PR will
   merge into; a rebase conflict is the verdict on its own (step 4). On the rebased tree, run
   `npm run typecheck && npm test && npm run build` (and check CI status via `gh pr checks <n>`), run
   `/code-review`, and judge the PR's attachments, if any (**Attachments**). An approve verdict
   then makes the branch merge-ready: if `main` has moved again, rebase again and rerun the
   checks; push the branch if it was rebased at either point. Finally post a PR comment whose
   first line is exactly `Verdict: approve` or `Verdict: changes requested`, followed by the
   base commit the review ran against and the reasons. The verdict is a comment because GitHub
   refuses a review approval from the account that opened the PR, and every session shares one
   account.
3. **Approved**: `gh pr merge --squash` (the commit title is the PR title), delete the branch,
   leave your worktree (**Leaving a worktree**), and run `git pull --ff-only` in the main
   checkout. If `git pull --ff-only` aborts (e.g. due to unpushed local human commits), leave the
   main checkout untouched and report it. If the pull changed `package-lock.json`, make sure `npm ci` ran in the main checkout:
   the `post-merge` hook runs it and says so in the pull's output. If it did not run, or reports
   that `npm ci` failed, run `npm ci` there yourself. The merge needs no human step, unless the
   approval rests on the reviewer's own attachment (**Attachments**).
4. **Changes requested**: set the label to `ready-for-human` and stop. A rebase conflict counts as
   changes requested: the reviewer reports it and leaves it unresolved. The human
   answers in a PR comment or a conversation, then relabels `ready-for-agent`.
5. **Review or fix**: a session that picks up a `ready-for-agent` PR reads its history to choose a
   role. The **last verdict** is the latest PR comment whose first line is exactly
   `Verdict: approve` or `Verdict: changes requested`.
   - No verdict yet, or commits after the last verdict → review it (step 2).
   - Last verdict `Verdict: approve` with no commits after it: a merge was cut short → review it.
   - Last verdict `Verdict: changes requested` with no commits after it → fix it: address the
     verdict and the human's answer, push, and set `ready-for-agent`, or `ready-for-human` when
     the fix adds attachments (**Attachments**). The next review comes from another session.

## Attachments

An **attachment** is a file a PR needs as proof for Standards, Spec or Acceptance: a ticket's
criteria ask for it, it shows a visual change (a screenshot is the best Evidence, see `/pr`), or a
verdict asks for it. GitHub has no API for attachments, so only the human can upload one, in a
browser. Attachments go on PRs only: a ticket describes a screenshot in words.

- **Keep** each attachment in `attachments/<issue>/` in the main checkout (git-ignored; file-editing
  tools may create it), where `<issue>` is the issue number in the branch name: the lone
  ticket, or the spec on a spec branch. Make the files before `/code-review`, which hands the
  folder to its Spec and Acceptance subagents. They judge what each file shows; that it is not
  yet on GitHub is no FAIL, since only the review after the upload can check that.
- **Fresh name per file.** A new or retaken attachment gets a name not yet used in
  `attachments/<issue>/` or in any `Attachments needed:` comment on the PR, so no earlier file
  is overwritten. A retake takes the next `-vN` suffix: `bug-info-card.png` →
  `bug-info-card-v2.png` → `bug-info-card-v3.png`.
- **Hand over.** Open or relabel the PR `ready-for-human` and post a PR comment whose first line
  is exactly `Attachments needed:`. Put the same checklist at the top of the session's final
  message, and share or attach each file directly with the user if your harness supports it. The checklist gives,
  for each file, its absolute path, where it goes (e.g. "PR #71, new comment") and one line on
  what it proves, then ends:
  1. Upload the files.
  2. Relabel the PR `ready-for-agent`.
  3. Run `/review-pr <pr>` in a new session.
- **Review.** A reviewer reads the latest `Attachments needed:` comment, finds each upload's
  URL in the PR comments after it, and downloads the file into its scratchpad to judge it:
  `curl -L -H "Authorization: token $(gh auth token)" <url>`. A file that is missing or does not show what it should makes the verdict
  `changes requested`.
- **A reviewer's own attachment** that backs a verdict is handed over the same way. An approval
  that rests on one is posted but not merged: the PR goes `ready-for-human`, and after the
  relabel the next session reviews it again (PR lifecycle step 5).
- **Clean up.** The session that merges the PR deletes `attachments/<issue>/` once every listed
  file is on GitHub.

## Picking up work

A request to "work on something" with no target runs `/next-work`. It checks these queues in
order, oldest-created first within each, and takes the first item that qualifies:

1. open PRs labelled `ready-for-agent`;
2. spec tickets labelled `ready-for-agent`;
3. lone tickets labelled `ready-for-agent`.

Items labelled `high-priority` go first: `/next-work` runs the three queues over them, then over
the rest
(**Priority label** in `triage-labels.md`).

- An item qualifies when it has no assignee and no open blocker (see **Count open blockers** in
  `issue-tracker.md`). A sub-issue never qualifies on its own: it is built through its spec.
- **Claim** by assigning yourself (`--add-assignee @me`) as the session's first write.
- **Sub-issue claims.** A spec run claims its sub-issues one at a time: the orchestrator
  (`/implement-spec`) runs `gh issue edit <sub> --add-assignee @me` just before it starts that
  sub-issue's implementer subagent, as the sub-issue reaches the frontier. Implementer
  subagents leave all issue state to the orchestrator. Each claim lasts until the spec PR's
  `Closes #n` closes the sub-issue, through review, `changes requested` and fix-up. The one release: a spec run that stops before opening its PR removes its assignee from
  the spec and from every sub-issue it claimed. A dead session's claims stay for the human to
  clear. No hook enforces this, since a hook cannot tell a deliberate abandonment from a mistake.
- **Claim guard.** `/implement` refuses a ticket that has an assignee (other than this session's
  own `/next-work` claim) and a sub-issue whose spec has one. It gathers evidence, reports the
  claim as **live**, **likely stale** or **unclear**, and stops; it takes the claim over only
  when the human explicitly says so. `/next-work` skips assigned items without that check.
- **Hand off**: PR → review or fix (PR lifecycle step 5); spec ticket → `/implement-spec`; lone
  ticket → `/implement`.
- When nothing qualifies, say so and stop.

## Enforcement

**Policy (all harnesses — Claude Code, Antigravity, Gemini CLI, Codex):** GitHub branch
protection is not configured on `main`, so every agent session enforces these rules:

- Never edit tracked files in the main checkout (or anything under its `.git/` directory);
  git-ignored paths (such as `attachments/`) and paths outside the repo stay allowed.
- Never run `git commit`, `push`, `merge`, `rebase`, `reset`, `cherry-pick`, `revert`, `am`, or
  `pull` while the target branch is `main` in any worktree. The one allowed pull on `main` is
  `git pull --ff-only` from `origin` (with no later `--ff` or `--no-ff`, no rebase, and no source
  other than `origin` and `main`).
- Never `git push` to `main` (`main`, `HEAD:main`, `--all`, `--branches`, or `--mirror`),
  `git rebase <upstream> main`, force-move/rename/copy/delete `main` with `git branch` (`-f`,
  `-m`, `-M`, `-c`, `-C`, `-d`, `-D`), or `git update-ref` on `refs/heads/main` (or `HEAD` while
  on `main`).

### Harness adapters

- **Claude Code**: `.claude/settings.json` wires `PreToolUse` hooks
  (`scripts/block-main-checkout.ts`, `scripts/block-in-place-edit.ts`,
  `scripts/block-default-ports.ts`) and a `SessionEnd` hook
  (`scripts/serve-private.ts stop --from-hook`) to enforce the policy mechanically.
  `scripts/block-main-checkout.ts` follows `git -C <path>`, `--git-dir`, `--work-tree`, the
  `GIT_DIR` and `GIT_WORK_TREE` variables, and an earlier `cd`, as well as `/usr/bin/git` and
  `$( … )` / backtick substitutions. Accepted gaps: `git update-ref --stdin`; git run through a
  script, an alias or `eval`; and `git checkout -B main` or `git switch -C main`, which git itself
  refuses while `main` is checked out in the main checkout. In a Claude Code worktree session, run
  each `git` or `gh pr checkout` command as its own shell call without `&&`, `;`, or `|` chaining
  so Claude Code's permission parser can verify it stays in the worktree.
- **Antigravity, Gemini CLI, and Codex**: read the same canonical `AGENTS.md` (with
  `GEMINI.md -> AGENTS.md` for Gemini CLI), discover skills from `.agents/skills/`, use
  `.worktrees/<name>` for isolated worktrees, and share `.githooks/` (`pre-commit`, `post-merge`).
