# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

Edit the "Label in our tracker" column to match whatever vocabulary you actually use.

## Labels on a PR

On a PR the two ready labels say whose move it is (lifecycle in `workflow.md`):

- `ready-for-agent`: an agent acts next, reviewing or fixing it (`workflow.md`, PR lifecycle
  step 5).
- `ready-for-human`: a review asked for changes or hit a rebase conflict, or the PR waits for the
  human to upload its attachments (`workflow.md`, **Attachments**). Agents leave the PR alone
  until the human answers or uploads and relabels it `ready-for-agent`.

## Priority label

`high-priority` (no counterpart in mattpocock/skills) marks an item agents take before all
unlabelled work. `/next-work` picks every qualifying `high-priority` item before any other, and
keeps its usual order (PRs, specs, lone tickets, oldest first) inside each group.

- **Only the human sets it.** Agents, `/triage` included, add or remove it only when the human
  says so. The one exception: the session that opens a PR copies it from any issue the PR closes
  (`workflow.md`, PR lifecycle step 1).
- **On a spec, label the spec ticket.** Sub-issues are never picked on their own, so the label on
  a sub-issue has no effect.
- **Marking a ticket that already has an open PR**: label the PR too; `/next-work` reads the PR's
  own labels.
