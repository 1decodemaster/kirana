# BACKLOG

Anything noticed while working that belongs to a later phase or is out of scope
for v1 (PRD §1.5). Do not implement ahead — write it here instead (AGENTS.md §3).

## Next deliverable — owner-requested fixes/upgrades (2026-12-09)

- [post-1.0] **Long-press drag to move list items across categories AND
  stores** (from the list screen), with backend support. Category-move is
  already contractable (`PATCH /list-items/{id}` takes `categoryId` +
  `sortOrder`), but **store-move is not**: `storeId` is absent from the patch
  schema, and a cross-store move must emit change_log for BOTH stores (the
  old store's subscribers must see the removal, not just an update). So this
  is a contract change → `contract:` PR + ADR (shared/) first, then lane A
  backend, then lane B UI, then lane D e2e. UI precedent: `ReorderList`
  pointer-drag — note its known auto-scroll gap (item below) applies to
  cross-category drags too. 44px targets, `prefers-reduced-motion`, and the
  keyboard path (move must be operable without drag) are mandatory.
- [post-1.0] **Shop Mode is too restrictive** — §8.5's strict "only the
  current category is expanded" forces buy order and leaves no escape when an
  item is not purchasable right now: the shopper cannot check it, cannot
  skip/defer it, and cannot see later aisles. This supersedes the `[P1.5?]`
  peek item below (tap-to-expand collapsed headers is the minimal fix for
  visibility, but the not-purchasable escape — skip or defer-with-reason —
  is the other half of the owner's ask). PRD §8.5 deviation → **ADR before
  code** (AGENTS.md §4.4). Any new microcopy goes to the §8.10 deck in the
  same PR. Lane B (+ D e2e); P1.5's "zero new tables" constraint still
  holds unless the ADR says otherwise.

## Older / noticed-while-working

- [post-1.0] "What's new" popup for first-time viewers of an update
  (owner idea, 2026-12-10): on load, compare the app version (from
  /healthz — already fetched for the About section) against a
  localStorage stamp (`kirana.whatsnew-seen`); on mismatch show the
  release's features once, dismissible — the coach-mark pattern
  (lib/coachmark.ts) generalized. Hand-curated bullets in a small
  bundled whatsNew.ts mirroring CHANGELOG.md; NOT cookies (they ride
  every request), no server state, no telemetry (§8), skipped when
  healthz is unreachable. New strings to the §8.10 deck in the same
  PR; Sheet focus-trap machinery or a coach-mark-style banner card.
  Note: the drag UI shipped inside v1.0.0 — the first popup needs a
  version bump (v1.1.0) to announce it. Size: S.
- [post-1.0] Move-to-sheet category scope (drag-UI gate Q1, owner
  2026-12-10): KEEP the reachability mirror — the sheet offers the
  categories present in the row's own store + Uncategorized + the other
  active stores, matching the drag drop-zones. Consequence: moving a row
  to a household category that has no rows in that store has no direct UI
  path (workaround: the add-sheet's category chips re-categorize an
  ACTIVE row via add-merge). If the family hits it, listing all household
  categories in the sheet is a one-line filter removal (Home.tsx
  moveItemActions).
- [post-1.0] Board drag-move lands rows at the END of the target category
  group, not at an exact insertion point: `listItemDto` carries no
  `sortOrder`, so the client cannot compute the §6.8 float midpoint between
  neighbours. Cross-store drops omit `sortOrder` (the server's end-of-store
  default, ADR-0008 decision 4); intra-store category moves send a
  best-effort `items.length + 1` (worst case: elsewhere in the SAME
  category). Exact drop positioning needs `sortOrder` on the dto — a
  contract v1.6 addition (`contract:` PR + ADR), worth it only if the
  family asks for between-rows drops.
- [post-1.0] Keyboard grab-and-arrows for board moves is not built: the row
  body is the §8.8 checkbox, which owns Space/Enter, so a grab gesture
  cannot hang off the row itself. The "Move to…" menu is the shipped
  keyboard-equivalent path (BACKLOG top: "move must be operable without
  drag"). In-place keyboard reordering would need a separate grab key or
  handle — decide with the owner if the menu path proves insufficient.
- [post-1.0] Pre-existing intra-store reopen duplicate: `PATCH
  {status:'active'}` on a bought row in a store that already has an active
  row for the same item mints a second active row (patchListItem never
  duplicate-checked; ADR-0008 decision 3 froze intra-store behavior, while
  the cross-store path was fixed by the lane-A gate F1 amendment — landing
  status governs). Needs its own decision: extend the merge rules to
  intra-store reopen, or refuse the reopen.
- [post-1.0] The add path does not enforce INV-9: `getActiveStore`
  (server/services/catalog.ts) checks existence/household/deleted only —
  adding an item to a `done`/`archived` store leaves active rows in a done
  store (§4.6 says "DONE→ACTIVE on any new item"; no server code flips it,
  and the move contract (ADR-0008) rejects non-active targets rather than
  mirroring the laxness). Decide: flip-on-add (and document) or reject on
  add too — then align both paths.
- [P3?] `item_aliases` has no `deleted_at` — alias removal is a hard row
  delete (UI confirms first). If soft-deleted aliases ever matter, claim
  migration 0005 for a `deleted_at` column + partial-index rethink.
- [P5] Nightly 03:00 backup (§12.4/NFR-11) is host cron / sidecar work, not
  in-process: `sqlite3 kirana.db ".backup …"` + gzip with the date-only name,
  or reuse POST /admin/backup. Needed before the P5 restore drill. The
  on-demand endpoint already prunes (14 daily + 8 weekly).
- [P3?] JSON import restores list rows as `active` — the §9.3 preview/commit
  model (contract #29) carries no list-row status, so a restore from
  `GET /export?format=json` loses bought/cleared states. If byte-exact
  restore ever matters, that is a contract v1.4 addition (status on import
  rows) + ADR. CSV round-trip has the same shape by design (no status column
  in §9.1; cleared rows are excluded from CSV export on purpose).
- [P3] `PUT /stores/:id/category-order` (contract #27) — drag-reorder UI ships
  in P3; `PATCH /stores/:id {categoryOrder}` already covers the API need.
- [P3] Server-side quick-parse defense: §6.3 is a sheet behavior, so a raw
  POST like `{"name": "milk 2 l"}` stores the whole string as the item name.
  If non-Kirana clients ever matter, parse-by-name server-side needs an ADR
  (it changes what the stored name is vs what the client asked for).
- [P4] `sessions` table is required by §7.6 ("in memory + a sessions table") but
  is not in the §5.2 DDL. Schema change after P0 → needs an ADR + migration when
  auth lands. Do not silently add it to `0001_init.sql`.
- [P4] `GET /board?since=` delta cannot express tombstones (a store deleted
  since the cursor is simply absent). The P4 SSE merge design must decide:
  refetch-on-unknown-id or a contract change for tombstones.
- [P4] PWA manifest + icons (`web/public/manifest.webmanifest`) — deferred from
  P0 shell on purpose; installability is a P4 gate.
- [P4] Server-side search divergence tail (ADR-0002 §7): GET /items hides an
  affinity-boosted edit-only match when the result page is full of tier
  matches; the client index finds it. If P3 management screens need exact
  parity, run the edit-tier scan unconditionally there.
- [P6] Nightly purge of `cleared` list rows older than 180 days (§6.7) — needs
  the real jobs worker; the P0 stub only logs.
- [P6] jobs worker: real polling implementation (P0 ships a stub that logs "no jobs").
- [chore] Web bundle exceeds the 500 kB chunk warning (lucide-react + react +
  router + vaul in one chunk); code-split per route when it matters (P4 perf pass).
- [P4] A failed background board refetch flips the whole screen to the §8.7
  error state even when cached data exists (react-query v5 sets status
  "error" on refetch failure regardless of data). Consider failureCount-gated
  error UI or networkMode tuning when the offline queue lands — with
  navigator.onLine=false queries pause instead of failing, so the rough edge
  is specifically the "browser online, WAN dead" case surfaced in the
  shop-mode offline e2e.
- [P1.5?] Shop Mode shows only the current category; peeking/checking ahead
  in a later aisle is intentionally impossible (strict §8.5 reading). If the
  family asks for it, tap-to-expand collapsed headers is the minimal change.
- [P5?] ReorderList pointer-drag has no auto-scroll near the viewport edge, so
  a list longer than one screen cannot be drag-reordered end to end (the
  keyboard path — Space grab, arrows, Space drop — works anywhere). Fine for
  the seeded data volume; revisit if a household's category list grows.
