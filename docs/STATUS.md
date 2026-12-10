# STATUS
Updated: 2026-12-10 — drag UI MERGED (PR #9 @ 7c4c9dc). Branding card
(splash + regenerated icons) on `feat/branding`, pushed, owner gate
waived, awaiting owner UAT + merge. Next: LXC deploy + device re-check,
then the Shop Mode de-restriction ADR.

## Merged this session (lane B — drag UI, post-1.0 batch item 1)
- Long-press drag-move on Home (ADR-0008): 350ms hold, category-section +
  store-card drop targets, edge auto-scroll, "Move to…" keyboard path,
  optimistic cache mirroring the server move branch (silent merge, Q1).
  Gate: 2 REQUEST_CHANGES rounds fixed (e2945c6, 2224fb8), round 3 APPROVE.
  verify 488 unit + e2e 160 green. Details: PHASE-5 lane-B entry.

## Released
- v1.0.0 @ 03fc830 on main; annotated tags `phase-5-complete` + `v1.0.0`.
- Device fix + LXC build fix pushed (0b95fff, 8b1f1f5) — deploy pending.

## In progress
- Branding card (`feat/branding`, pushed, PR open): brand splash on full
  loads + favicon/manifest icons regenerated from the text-free artwork;
  owner waived the reviewer gate ("skip review as the change would be
  minimal"). The :8080 UAT server serves it; awaiting owner UAT + merge.
- Local env note: a UAT server runs on :8080 from `data/uat.db`
  (VACUUM INTO snapshot; real `data/kirana.db` untouched — disposable).
  The `kirana` docker container (Nov-27 build, pre-move-branch) was
  stopped to reclaim the port; `docker start kirana` restores it (stop
  the UAT node process first). Log: /tmp/opencode/kirana-uat.log.
- Awaiting owner: LXC rebuild + device re-check (add pane + drag gesture
  on iPhone).

## Blocked
- none.

## Owner items (only human steps left)
- On the LXC: `git pull && docker compose up --build -d`, healthz check
  (v1.0.0 device fix + LXC build fix + the drag UI all ride this deploy).
- Re-check the add pane on iPhone 18 Pro Chrome iOS + iOS Safari after
  the deploy; record both lines in docs/progress/PHASE-5.md. Try the new
  drag gesture there too (hold-vs-scroll feel on real iOS).
- Delete data/kirana.db.pre-drill when satisfied.

## Next
- Post-1.0 batch item 2: Shop Mode de-restriction — §8.5 deviation ADR
  first (peek-ahead + not-purchasable escape; BACKLOG top), then lane B.
- P6 — Intelligence (§13), five independent increments, only after the
  device re-check. Nothing in P0–P5 calls an LLM; FEATURE_LLM stays off.

## Contract state
shared/contracts.ts @ v1.5 (ADR-0008, landed b167342). openapi.json
current. Schema hash pinned at 0003. Drag UI card was frontend-only.

## Migration lock
0004 applied (ADR-0007). Next free: 0005 — reserved for alias soft-delete
backlog (post-1.0).