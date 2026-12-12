---
name: review-pr
description: "Review, merge or fix one agent PR by number, following the PR lifecycle in docs/agents/workflow.md. Use when asked to review or fix a PR, or when /next-work hands off a PR."
---

Carry one PR through steps 2–5 of the **PR lifecycle** in `docs/agents/workflow.md`: pick this
session's **role** (reviewer or fixer), play it, and stop. The PR number is the argument; with
none, ask for it. Label meanings: `docs/agents/triage-labels.md`. While in the worktree, run each
git or `gh pr checkout` command as a Bash call of its own (**Worktrees** in
`docs/agents/workflow.md`).

## 1. Read the PR

```sh
gh pr view <n> --json number,title,state,baseRefName,headRefName,labels,assignees,closingIssuesReferences,commits,comments
```

Stop and say why when any of these holds:

- The PR is not open, or its base is not `main`.
- It is labelled `ready-for-human`: the human has the move.
- **Own work**: this session opened the PR or pushed to its branch. Every session shares one
  GitHub account, so GitHub can't tell you the author; check this session's own history.
- It has an assignee and `/next-work` did not just claim it for this session: another session
  holds it.

With no assignee, claim it (`gh pr edit <n> --add-assignee @me`) as your first write.

## 2. Pick the role

Choose **review** (step 3) or **fix** (step 5) by the rule in PR lifecycle step 5 of
`docs/agents/workflow.md`. "After the last verdict" means a commit whose `committedDate` is newer
than the verdict comment's `createdAt`.

## 3. Review

1. Work in your own worktree: `EnterWorktree`, then `gh pr checkout <n>`.
2. Review against the `main` the PR will merge into, not the one it was cut from. Run
   `git fetch origin main` and record `git rev-parse origin/main` as the **base commit**. If
   `git merge-base --is-ancestor origin/main HEAD` fails, the branch is behind:
   `git rebase origin/main`.
   - On a conflict, list the conflicting files (`git diff --name-only --diff-filter=U`), then
     `git rebase --abort`. The verdict is `changes requested`, naming those files; skip the
     checks and the review and go to step 7 of this list.
3. Run `npm ci` (after the rebase, so the deps match the rebased lockfile), then
   `npm run typecheck && npm test && npm run build` (and check CI status via `gh pr checks <n>`). Record each result.
4. Call the Skill tool with `code-review` on the rebased tree. Fixed point: `origin/main`. Spec
   source: the issues in `closingIssuesReferences`; the Acceptance axis checks every criterion of
   each. Pass it the step 3 results with the tree's `git rev-parse HEAD`, so the verify chain runs
   once per review. Report the findings and leave the code as it is: fixing is a later session's role.
   If the PR has an `Attachments needed:` comment, pass the downloaded uploads to `code-review`
   and judge each one (**Attachments** in `docs/agents/workflow.md`).
5. The **verdict** is `approve` when every check passed and all three axes approve; anything
   else is `changes requested`.
6. An `approve` verdict is made merge-ready before it is posted. `git fetch origin main` again;
   if `main` has moved past the base commit, rebase onto it as in step 2 (a conflict makes the
   verdict `changes requested`, naming the files), then rerun `npm ci` and the three checks (any
   failure makes the verdict `changes requested`). With all green, and only if the branch was
   rebased in step 2 or here, `git push --force-with-lease`. This is the only push a review
   makes. The base commit stays the one the review ran against; a rebase here reruns the checks
   on the new `origin/main` SHA but not `code-review`.
7. Post the verdict: write the body to a file in the scratchpad, then
   `gh pr comment <n> --body-file <file>`. The first line is exactly `Verdict: approve` or
   `Verdict: changes requested`. Below it: the PR's head SHA on GitHub (after any push in
   step 6), the base commit the review ran against, the `origin/main` SHA the checks were rerun
   on if step 6 rebased, each check's result (`skipped: rebase conflict` after a step 2
   conflict), and the findings per axis (Standards, Spec, Acceptance), each with the change it
   asks for. A rebase conflict at either step is a finding naming the conflicting files; after a
   step 2 conflict it is the only one.
8. Act on the verdict (**4. Act on the verdict** below).

## 4. Act on the verdict

**Approve**:

If the approval rests on an attachment this session made, hand it over as **Attachments** says,
then relabel, leave the worktree and stop, as in **Changes requested** below. Do not merge.

1. `gh pr merge <n> --squash` (the squash commit takes the PR title).
2. Delete the remote branch if GitHub's auto-delete left it: when
   `git ls-remote --exit-code --heads origin <branch>` finds it, `git push origin --delete <branch>`.
3. Leave the worktree (**Leaving a worktree** in `docs/agents/workflow.md`), its merged-branch
   case: one `ExitWorktree` call with `discard_changes: true`, then `git branch -D <headRefName>`.
4. In the main checkout (the first path in `git worktree list`), run `git pull --ff-only`: the
   only git write a session makes there. If `git pull --ff-only` aborts because the main checkout
   has unpushed local human commits (or has diverged from `origin/main`), leave the main checkout
   untouched (never rebase, merge, reset, or stash it) and report it to the user so they can sync
   `main` themselves. If the pull changed `package-lock.json`, make sure
   `npm ci` ran there, as the **Approved** step of the PR lifecycle in `docs/agents/workflow.md`
   says. Then delete the PR's `attachments/<issue>/` folder as **Attachments** says.

**Changes requested** (a failed check, a rebase conflict or review findings): hand the PR to the
human, leave the worktree (**Leaving a worktree** in `docs/agents/workflow.md`), and stop.

```sh
gh pr edit <n> --add-label ready-for-human --remove-label ready-for-agent --remove-assignee @me
```

## 5. Fix

1. Read the last verdict and every comment after it. The human's answers decide what changes;
   where an answer overrides a finding, follow the answer. A finding left with no answer and no
   clear fix goes back to the human: relabel as in step 4's **Changes requested** and stop.
2. Work in your own worktree: `EnterWorktree`, then `gh pr checkout <n>` and `npm ci`.
3. Make the changes and commit with Conventional Commit subjects (`docs/agents/workflow.md`):
   write each message to a file in the scratchpad, then `git commit -F <file>`. The pre-commit
   hook runs typecheck, test and build. Save any attachment the fix needs, new or retaken, as **Attachments** in `docs/agents/workflow.md` says.
4. `git push`, then post a PR comment listing what changed for each finding.
5. Hand the PR to the next reviewer, leave the worktree (**Leaving a worktree** in
   `docs/agents/workflow.md`), and stop:

   ```sh
   gh pr edit <n> --add-label ready-for-agent --remove-label ready-for-human --remove-assignee @me
   ```

   With attachments from step 3, hand them over as **Attachments** says and keep the PR with the
   human instead:

   ```sh
   gh pr edit <n> --add-label ready-for-human --remove-label ready-for-agent --remove-assignee @me
   ```

   This session has now pushed to the PR, so its next review comes from another session.
