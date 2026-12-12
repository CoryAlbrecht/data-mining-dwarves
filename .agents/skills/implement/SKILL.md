---
name: implement
description: "Implement a piece of work based on a spec or set of tickets."
disable-model-invocation: true
---

Implement the work described by the user in the spec or tickets, on its own branch, and hand it off as a PR. The rules behind each step live in `docs/agents/workflow.md`.

1. **Ticket.** If the user passes a ticket reference, fetch it from the issue tracker and state its title before starting. If the reference is ambiguous, ask. Then read its assignees and its spec, if any (`gh api 'repos/{owner}/{repo}/issues/<n>' --jq '{assignees: [.assignees[].login], spec: (.parent_issue_url // "" | split("/") | last)}'`), and the spec's assignees the same way. If the ticket has an assignee and `/next-work` did not just claim it for this session, or its spec has one, run **Claim guard** below instead of the remaining steps.

2. **Worktree.** Create an isolated git worktree (skip this if the session already runs in a linked worktree) as **Worktrees** in `docs/agents/workflow.md` says, then run `npm ci` in it.

3. **Branch.** Rename the worktree's branch with `git branch -m <type>/<issue>-<slug>`, choosing the type as **Lone ticket** in `docs/agents/workflow.md` says. If no label decided the type, remember your choice for the PR body. The slug is a few kebab-case words from the title.

4. **Build.** Invoke the `tdd` skill where possible, at pre-agreed seams. Run typechecking regularly, single test files regularly, and the full test suite once at the end.

5. **Self-check.** Save any attachment the PR needs first (**Attachments** in `docs/agents/workflow.md`). Invoke the `code-review` skill on the uncommitted work. Commit only when every reviewer approves; until then, fix the findings and re-review.

6. **Commit.** Commit with a Conventional Commits subject naming the issue (form and scopes: **Branches** in `docs/agents/workflow.md`). Write the message to a file in your scratch directory and commit with `git commit -F <file>` (**Worktrees** in `docs/agents/workflow.md`).

7. **Rebase.** Rebase onto `origin/main` and rerun the checks, as **Rebasing before the PR** in `docs/agents/workflow.md` says.

8. **PR.** Push the branch with `git push -u origin HEAD`. Write the body using the `pr` skill; it carries `Closes #<issue>` (one line per closed issue) and, if step 3 picked the type, which type and why. Open it with `gh pr create`, the title in the same Conventional Commits form, then `gh pr edit <n> --add-label ready-for-agent`, adding `high-priority` too when the issue carries it. With attachments, label it `ready-for-human` in place of `ready-for-agent` and hand them over as **Attachments** says.

9. **Clean up.** The branch now lives at `origin`, so leave the worktree as **Leaving a worktree** in `docs/agents/workflow.md` says. (If the session was already in a worktree at step 2, leave that worktree as it was.)

10. **Hand off.** Report the PR link (after the attachments checklist, if any) and stop. A different session reviews and merges it (`/review-pr`); this session's part ends at the PR.

## Claim guard

An assigned ticket, or a sub-issue whose spec is assigned, belongs to another run (**Claim guard** in `docs/agents/workflow.md`). Gather each piece of evidence below, then report and stop. `<spec>` is the spec number, or the ticket's own number when it has no spec.

- **Sessions asked**: If your harness supports listing and messaging active local sessions, ask every local session whether it is working on spec #<spec> or ticket #<n> (send without waiting; report any replies that arrive before you stop, and name every session asked). If your harness has no session-messaging capability, note that and rely on the remaining three sources.
- **Worktrees**: `git worktree list`, looking for a branch matching `*/<spec>-*` (this covers the sub-branches `feat/<spec>-*--<n>`).
- **Branch and PR**: `git ls-remote --heads origin '*/<spec>-*'`, whether an open PR closes the spec or the ticket (`gh pr list --search '"Closes #<spec>" in:body' --json number,title,headRefName`, then the same with `#<n>`), and the time of each matching branch's latest commit (`git fetch origin <branch>`, then `git log -1 --format=%cI FETCH_HEAD`).
- **Issue timeline**: when the assignee was set and the latest comment, on the ticket and on its spec: `gh api --paginate 'repos/{owner}/{repo}/issues/<n>/timeline' --jq '.[] | select(.event == "assigned" or .event == "commented") | {event, created_at, who: (.assignee.login // .user.login)}'`.

Give exactly one verdict:

- **live**: a session says it holds the work, or a matching worktree exists, or a matching commit, assignment or comment is under a day old;
- **likely stale**: no session claims it, no matching worktree, and every timestamp found is over a day old;
- **unclear**: anything else.

Report the four evidence sources and the verdict, then stop whatever the verdict. Take the claim over (`gh issue edit <n> --add-assignee @me`, then step 2) only when the human explicitly tells you to.
