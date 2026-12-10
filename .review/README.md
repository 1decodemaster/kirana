# Review gate — protocol

The `reviewer` subagent (`.opencode/agents/reviewer.md`) reviews each task card's
changeset at the worker's checkpoint. This folder is the review queue and archive; it is
committed to git so reviews survive across sessions.

## Layout

- `open/` — unresolved findings. Blocks the task card's PR from merging, and blocks new
  task-card work (see gate rules).
- `resolved/` — findings addressed (resolution log appended), plus APPROVE reports
  (an approval has nothing to resolve).
- `ignored/` — waived findings; waiver reason + who waived recorded in the file.

Files are named `<YYYY-MM-DD>_<head-shortsha>.md` — date + HEAD sha of the reviewed
range. Status changes are done by **moving** the file between folders in the resolution
commit. Findings are never edited or deleted; the resolution log is appended.

## Severity policy

| Severity | Default | Owner confirmation needed |
|---|---|---|
| MUST-FIX | Blocks the PR merge and the next task card. Fix in-session if small; otherwise leave the report in `open/` and pin an R-item at the top of `docs/STATUS.md` "Next". | Only on worker dispute — rebuttal note in the file; the owner arbitrates. |
| SHOULD-FIX | Worker fixes by default. To waive: move the file to `ignored/` with a reason AND record `waived-by: owner` in it, and surface it in `docs/STATUS.md`. | **Yes** — waiver needs the owner's tick; unanswered ⇒ treat as MUST-FIX. |
| NIT | Worker's discretion: fix if trivial, else move to `ignored/` with a reason. | No |
| QUESTION | Answer in the file's resolution log; no code change required. | No |

Verdict rule: REQUEST_CHANGES ⇔ at least one MUST-FIX finding.

## Gate rules (worker)

1. **Session start:** `ls .review/open/` — non-empty? Resolving or waiving those findings
   is the first work item, before any task card (AGENTS.md §11).
2. **Checkpoint:** if commits exist since the last reviewed range, delegate the `reviewer`
   subagent with the range (`<base>..<head>`), head short-sha, today's date, and the
   task-card id — the reviewer's shell is read-only git, so supply metadata upfront. Then
   process the verdict per the severity policy. Small must-fixes: fix, commit,
   re-delegate once on the extended range; large or persistent findings get parked in
   `open/`.
3. **Sequence record:** the last reviewed range lives in the newest report filename, plus
   a review-gate line in `docs/STATUS.md` (started at the first gate run); until then,
   `git log <last-reviewed-head>..HEAD` shows what is unreviewed.
4. **Persistence:** review report files are committed by the worker in its checkpoint
   commit.

## Reviewer report format

See `.opencode/agents/reviewer.md` ("Report" section) — the format is defined there so
the reviewer and this protocol cannot drift apart.
