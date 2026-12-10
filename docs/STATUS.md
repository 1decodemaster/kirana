# STATUS
Updated: 2026-12-10 — lane B drag UI on `feat/board-move-ui` (67e24c0,
60c82a7, e2945c6, 2224fb8); gate CLEARED at round 3 (APPROVE 0/0/0/0,
reports in .review/resolved/). Next: owner PR + merge; then the Shop
Mode de-restriction ADR.

## This session (lane B — drag UI, post-1.0 batch item 1)
- Long-press drag-move on Home (ADR-0008 contract+server already merged):
  350ms hold, category-section + store-card drop targets (active stores
  only), edge auto-scroll, "Move to…" keyboard path, optimistic cache
  mirroring the server's move branch (silent merge, owner Q1).
- Gate round 1 (fixed e2945c6): F1 time-boxed the post-drop click
  suppression, F2 slop-cancel e2e, N1 active-only drop zones, N2 count.
- Gate round 2 (fixed 2224fb8): the time box alone swallowed taps within
  500ms of a drop — a fresh pointerdown now closes the window (canary
  verified failing pre-fix). Round 3: APPROVE 0/0/0/0.
- Q1 (owner, 2026-12-10): move-sheet keeps the reachability mirror —
  gap in BACKLOG. R-016 filed (eslint ignores miss nested
  playwright-report; lane C).
- New copy in the PRD §8.10 deck (same PR); BACKLOG: sortOrder-on-dto
  contract gap, keyboard grab-and-arrows alt, move-to-absent-category gap.
- `pnpm verify` 488 unit + full e2e 160 green (142 baseline + move-item
  9 x 2 viewports).

## Released
- v1.0.0 @ 03fc830 on main; annotated tags `phase-5-complete` + `v1.0.0`.
- Device fix + LXC build fix pushed (0b95fff, 8b1f1f5) — deploy pending.

## In progress
- Reviewer gate CLEARED: rounds 1–2 REQUEST_CHANGES (F1/F2/N1/N2 + Q1)
  addressed (e2945c6, 2224fb8) + owner Q1 answer; round 3 APPROVE
  0/0/0/0. Reports: .review/resolved/2026-12-09_60c82a7.md,
  2026-12-10_e2945c6.md, 2026-12-10_2224fb8.md (resolution logs
  appended; open/ empty). Previous: last reviewed b167342..8873087 (move
  branch APPROVE round 2). PR #8 MERGED (0e15860).
- Awaiting owner: LXC rebuild + device re-check (add pane on iPhone);
  PR + merge of `feat/board-move-ui`.

## Blocked
- none.

## Owner items (only human steps left)
- On the LXC: `git pull && docker compose up --build -d`, healthz check.
- Re-check the add pane on iPhone 18 Pro Chrome iOS + iOS Safari after
  the deploy; record both lines in docs/progress/PHASE-5.md.
- Delete data/kirana.db.pre-drill when satisfied.
- Merge the drag UI PR (`feat/board-move-ui`) once the gate clears
  (67e24c0 + 60c82a7 + e2945c6 + 2224fb8).

## Next
- Post-1.0 batch item 2: Shop Mode de-restriction — §8.5 deviation ADR
  first (peek-ahead + not-purchasable escape; BACKLOG top), then lane B.
- P6 — Intelligence (§13), five independent increments, only after the
  device re-check. Nothing in P0–P5 calls an LLM; FEATURE_LLM stays off.

## Contract state
shared/contracts.ts @ v1.5 (ADR-0008) — landed at b167342. openapi.json
current. Schema hash pinned at 0003. The drag UI card is frontend-only —
no contract change (sortOrder-on-dto is a BACKLOG idea, not contract).

## Migration lock
0004 applied (ADR-0007). Next free: 0005 — reserved for alias soft-delete
backlog (post-1.0).