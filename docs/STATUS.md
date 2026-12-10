# STATUS
Updated: 2026-12-09 — v1.0.0 shipped; device fix + LXC build fix pushed
(0b95fff, 8b1f1f5). Next: owner deploys + device re-check, then the
owner-requested fixes batch, then P6 (§13).

## Released
- v1.0.0 @ 03fc830 on main; annotated tags `phase-5-complete` + `v1.0.0`
  pushed. PRs #3 (P3+P4) and #4 (P5) fast-forward-merged, CI green.
- P5 evidence: docs/progress/PHASE-5.md (gates G5.1–G5.6 all green).

## Latest changes (pushed, deploy pending)
- Add-item pane: `repositionInputs={false}` (vaul) + `touch-none` on the
  overlay — fixes iOS Chrome keyboard bug (Item field off-screen, 1-inch
  drag dismisses). Root cause: PHASE-5.md entry 2026-11-26, lane B.
- pnpm pin 12.3.4 → 12.23.0 — fixes `pnpm deploy` EPERM inside the
  unprivileged LXC (pnpm#14722/#14771). Root cause: PHASE-5.md lane C.
- Both verified locally (437 unit/integration + 142 e2e; docker build +
  healthz smoke). LXC rebuild pending owner.

## This release
- Perf: board p95 11.8ms real HTTP; worst endpoint 30.7ms; 202KB gzip
  bundle; client search ~2ms @ 5k items; toggle feedback ~4ms; cold start
  803ms; RSS 153MB; DB projected 45.7MB @ 10y (§6.7 purge is a P6 job).
- Ops: restore drill executed (§12.5), README is the operator guide,
  backup cron documented, CHANGELOG, DEVICE-CHECKLIST.
- Demo container: restore-drilled, healthy; pre-drill DB kept at
  data/kirana.db.pre-drill until the owner deletes it.

## In progress
- Awaiting owner: LXC rebuild + device re-check (see Latest changes).
- Reviewer gate: 0 open · waivers none · last reviewed 90b5fbe..e19b46d
  (contract v1.5 APPROVE round 2; reports .review/resolved/). PRs await
  merge: chore/reviewer-gate; contract: item-move (ADR-0008, Q1 pending).

## Blocked
- none.

## Owner items (only human steps left)
- On the LXC: `git pull && docker compose up --build -d`, healthz check.
- Re-check the add pane on iPhone 18 Pro Chrome iOS + iOS Safari after
  the deploy; record both lines in docs/progress/PHASE-5.md.
- Delete data/kirana.db.pre-drill when satisfied.

## Next
- Post-1.0 fixes/upgrades batch (owner-requested 2026-12-09, first priority
  after device re-check): (1) drag item-move — contract v1.5 + ADR-0008
  PR'd, lane A/B follow merge (Q1 pending owner); (2) Shop Mode
  de-restriction — §8.5 deviation + ADR. Scope: docs/BACKLOG.md top.
- P6 — Intelligence (§13), five independent increments, only after the
  device re-check. Nothing in P0–P5 calls an LLM; FEATURE_LLM stays off.

## Contract state
shared/contracts.ts @ v1.5 in flight (ADR-0008 contract PR — v1.4/ADR-0005
until merge). openapi.json current. Schema hash pinned at 0003.

## Migration lock
0004 applied (ADR-0007). Next free: 0005 — reserved for alias soft-delete
backlog (post-1.0).

(End of file)
