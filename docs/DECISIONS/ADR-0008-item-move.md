# ADR-0008 — Item move: across categories and stores via PATCH /list-items/:id

**Status:** Accepted (owner, 2026-12-09 — chat instruction "merge q1.
proceed"; acceptance = merge of the `contract:` PR carrying this ADR,
AGENTS §4.4).
**Date:** 2026-12-09
**Phase:** post-1.0 batch (owner-requested 2026-12-09, docs/BACKLOG.md)
**Refs:** PRD §4.6 (store lifecycle), §7.2 #13, §7.5, INV-9, §6.5/§6.7
(via ADR-0007); ADR-0005 (closed error set, reuse-with-message
precedent); ADR-0007 (one active row per `(store, item)`); AGENTS §4.1, §8.

## Context

Owner-requested upgrade: long-press drag to move a list item across
categories **and** stores, from the list; backend support accordingly.
Contract #13 today (`PATCH /list-items/:id` — "qty, unit, category, note,
status, sortOrder") edits within a store only. `list_items.store_id` is not
movable through any endpoint.

Three existing constraints shape the design:

1. **ADR-0007 invariant** — at most one `active` row per `(store, item)`;
   "a different store is a different row"; add-merge rules (quantities
   accumulate under equal units; explicit note/categoryId replaces). A
   cross-store move landing on an existing active target row would violate
   the invariant under a naive `UPDATE store_id`, so the contract must
   define merge (or refusal).
2. **Categories are household-scoped** (0001 DDL: `household_id`, NULL =
   global seed; per-store presentation order lives in
   `stores.category_order_json`). A row's `category_id` stays valid in any
   store; whether the target store's presentation order lists it is a
   client rendering concern, not a contract one.
3. **Deltas are store-scoped** — `change_log` rows carry `store_id`;
   `/board?since=` recomputes changed stores (`changedStoreIdsSince`);
   `/events` streams raw rows (§7.5, `payload_json` always `'{}'`). The P4
   BACKLOG tombstone gap ("refetch-on-unknown-id") applies directly to a
   moved row.

## Decisions

1. **Contract.** `patchListItemRequestSchema` gains optional `storeId`
   (uuid). Contract #13 amended to "qty, unit, category, note, status,
   sortOrder, store". Version v1.4 → v1.5. Response shape unchanged
   (`{listItem}`); no migration; no schema-hash change; §7.5
   `changeEventSchema` unchanged; no new error codes.

2. **Validation** — closed §7.1 set, reuse codes and distinguish by
   `message` (ADR-0005 precedent):
   - source row: existing `fetchRow` rules — 404 `NOT_FOUND` when unknown
     or in another household;
   - target store must exist in the actor's household and not be
     soft-deleted → else 404 `NOT_FOUND` (never leak existence across
     households);
   - target store `status` must be `'active'` → `'done'`/`'archived'`
     gets 403 `FORBIDDEN`, message "Store is done/archived — reopen it
     first". INV-9 (`done` ⟹ zero active rows) must not be violated by a
     drag, and silently reviving a completed trip or hiding the row in an
     archived store both lose the shopper's item. The add path is laxer
     here (`getActiveStore` checks existence/household/deleted only) —
     that gap is filed in BACKLOG, not mirrored;
   - target category: existing rule (400 `VALIDATION_FAILED`, "Unknown
     categoryId").

3. **Intra-store move** (no `storeId`, or `storeId` == current store):
   existing column updates (`category_id`, `sort_order`) — behavior
   unchanged, single `update` event as today.

4. **Cross-store move — simple path** (no active row for `(target store,
   item)`, or the row lands as bought/cleared — decision 6):
   - row updates: `store_id` = target; `category_id` = the request's
     `categoryId` when present — an explicit `null` clears the category,
     matching intra-store PATCH semantics (`listItems.ts` keeps on
     `undefined`, clears on `null`) — and the row's own carries over when
     the field is absent (household-scoped, valid in any store);
     `sort_order` = request `sortOrder` ?? `MAX(sort_order)+1` within the
     **target store** (same scope as the add path, catalog.ts `maxOrder`).
   - two `change_log` rows (store-scoped deltas): old store `op='delete'`
     for the row id — the row left that store's view, consumers drop it
     from cache; new store `op='update'` for the same id — consumers
     refetch that store (it is in `changedStoreIdsSince`, so
     `/board?since=` self-heals).
   - rows **landing** `bought`/`cleared` never merge (ADR-0007) — they land
     in the target store as-is and may coexist with an active row for the
     same item (the invariant governs active rows only). A bought/cleared
     source that lands **active** (reopened by the patch) follows decision
     5's merge rules — see Amendments (F1).

5. **Cross-store move — merge path** (landing status `'active'` — the source
   is active, **or a bought/cleared source this patch reopens** (F1
   amendment) — **and** an active row exists for `(target store, item)`):
   the move is an ADR-0007 add-merge with **incoming = the source row's
   (qty, unit, note, categoryId)**, request-explicit fields overriding what
   the source carries:
   - units equal (null counts as its own value, null == null) → target
     `qty` = Σ(source, target), null→0; both null stays null;
   - units differ → replace target qty+unit with the source's **only when**
     the source qty is non-null (same ambiguity rule as ADR-0007);
   - `note`: the source's note replaces the target's (as an explicit add
     carrying a note would); a request `note` overrides both;
   - `categoryId`: the request's `categoryId` when present (explicit `null`
     = clear, per decision 4's pinning), else the source row's category
     replaces the target's (the move carries it — the same "explicitly
     provided" rule as an add carrying a categoryId);
   - keep on target: `id`, `status`, `sort_order` (unless request
     explicit), `created_at`, `added_by`;
   - the source row is hard-deleted. Target update + source delete + both
     change_log rows run in **one transaction** (old store `delete`/source
     id; new store `update`/target id);
   - response is 200 `{listItem: surviving target row}` — ADR-0007
     precedent ("200 with the merged row"). The response `id` differs from
     the path `id` in this case; documented in the operation's openapi
     summary and `documentedErrors` (FORBIDDEN added).

6. **`status` in the same patch — the landing status governs** (F1
   amendment reconciled decisions 5–6, which disagreed on source- vs
   landing-status): when the row **lands** as `bought`/`cleared`
   (`patch.status ∈ {bought, cleared}`) the move **never merges** — it
   lands as-is (simple path), then the status transition applies via the
   existing `resolveCheckFields` (INV-2 unchanged). When the row **lands**
   `active` (`patch.status='active'` reopening a bought/cleared source, or
   no `status` in the patch) the merge rules of decision 5 apply — the
   ADR-0007 invariant is about the landing state, so a reopened source
   folds into the target's active row instead of minting a second one.

7. **`item_store_stats` is not bumped by a move.** A move is a list
   operation, not an add (§6.5 write-back / INV-8 untouched); the affinity
   signal keeps meaning "shopped here", owned by the add flow.

8. **Idempotency / offline:** PATCH carries no `clientId`, so a move is
   not replay-idempotent — but the existing offline replay policy (drops
   400/404/409/410 on replay, "server value wins", `web/src/lib/offline.ts`)
   yields the correct end state for both retry shapes: a retried **merge**
   answers 404 for the source id (the row was folded away — desired end
   state already holds) and is dropped; a retried **simple** move finds the
   row in the target store, so `storeId == current` → decision 3's
   intra-store path → 200 with no store change (harmless no-op). Lane B:
   do **not** add clientId dedupe for moves; note `applyListItemPatch`
   (`web/src/api/cache.ts`) cannot yet express cross-store moves or
   sort-order changes — a lane B work item.

9. **SSE / delta composition** (§7.5 unchanged): events are store-scoped,
   and PRD §7.5 already dictates the consumer rule — a `list_item` event
   with a visible `storeId` refetches that store's slice. The two-event
   scheme composes with it: old-store subscribers refetch and the row is
   gone from their slice; new-store subscribers refetch and it appears
   (`/board?since=` recomputes changed stores' full active+bought slices —
   `changedStoreIdsSince` includes both stores, so the delta self-heals
   even if an SSE frame is missed). The P4 tombstone gap stays open for
   **store** deletions only; moves close it for rows.

## Consequences

- **Q1 RESOLVED (owner, 2026-12-09):** the merge path's hard delete of the
  source row follows **ADR-0007's silent-merge precedent** — no §8.1
  confirm/undo affordance for the drag gesture (adds merge silently today;
  the merged result is visible in the surviving row immediately). Lane B
  designs no confirm/undo for merge-drops. (As raised: merges are not
  un-sum reversible — a units-differ replacement can drop the target's qty
  info; owner answered with the default-if-unanswered: silent merge.)
- Contract v1.5; openapi regenerated; this `contract:` PR (ADR + schema +
  tests) merges **before** dependent work (AGENTS §4.1; §10 merge order:
  contracts → backend → frontend → docs/E2E).
- Lane A (after merge): `patchListItem` gains the move branch —
  validation, merge math, two-event emission, transactional. Lane B:
  long-press drag with a keyboard-equivalent path (AGENTS §5, §8.8),
  cross-store/category drop targets; new UI copy goes to the §8.10 deck in
  the same PR.
- The Shop Mode restriction complaint is the other owner-requested item
  and gets its own ADR (§8.5 deviation) — out of scope here.
- No migration (0005 stays reserved for the alias soft-delete backlog), no
  schema-hash change, no new dependency, no new error code.

## Amendments

- **2026-12-09 — lane-A gate F1 (REQUEST_CHANGES on 134c099):** merge
  eligibility keys on the **landing** status (`patch.status ?? row.status`),
  not the source's. Decisions 5–6 previously disagreed on this; the old
  letter of decision 5 let a bought/cleared source reopened onto an occupied
  target land **active** beside the target's active row — two active rows
  per `(store, item)`, violating ADR-0007. A reopened source now folds into
  the survivor; a row landing bought/cleared never merges. The pre-existing
  **intra-store** sibling (plain `PATCH {status:'active'}` on a bought row
  duplicating an active row — frozen by decision 3's "behavior unchanged")
  is filed in BACKLOG for its own decision; it is not introduced by, or in
  scope of, this ADR.
- **2026-12-09 — lane-A gate Q1 (pinned, behavior stands):** explicit-null
  `qtyValue`/`unitCode` on the **merge** path follow `mergeAddIntoRow`
  semantics, which diverge from intra-store clear semantics: a null qty
  sums as 0 under equal units (the row's qty stands); a units-differ
  replacement can null both qty and unit. `categoryId`/`note` nulls were
  already pinned (clears / keeps, decisions 4–5).
