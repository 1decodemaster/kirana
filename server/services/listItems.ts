import type Database from 'better-sqlite3';
import {
  mergeAddIntoRow,
  newUuidV7,
  type AddListItemRequest,
  type PatchListItemRequest,
} from '@kirana/shared';
import { httpError } from '../plugins/errors.js';
import type { ActorContext } from './actor.js';
import { appendChange } from './changeLog.js';
import { categoryExists } from './categories.js';
import { toListItemDto, type ListItemRow } from './mappers.js';

interface ListRowWithHousehold extends ListItemRow {
  readonly household_id: string;
  readonly checked_at: number | null;
  readonly checked_by: string | null;
}

export function fetchRow(db: Database.Database, householdId: string, id: string): ListRowWithHousehold {
  const row = db
    .prepare(
      `SELECT li.id, li.store_id, li.item_id, i.name AS item_name, li.qty_value,
              li.unit_code, li.category_id, li.status, li.note, li.added_by,
              li.updated_at, li.sort_order, li.created_at, li.checked_at, li.checked_by,
              s.household_id
       FROM list_items li
       JOIN items i ON i.id = li.item_id
       JOIN stores s ON s.id = li.store_id
       WHERE li.id = ?`,
    )
    .get(id) as ListRowWithHousehold | undefined;
  if (row === undefined || row.household_id !== householdId) {
    throw httpError(404, 'NOT_FOUND', `List item ${id} not found`);
  }
  return row;
}

/** INV-2: status='bought' ⟺ checked_at IS NOT NULL; 'active' ⟹ checked_at NULL.
 *  'cleared' preserves the original check (rows stay for history, §6.7). */
function resolveCheckFields(
  db: Database.Database,
  row: ListRowWithHousehold,
  patch: PatchListItemRequest,
  actor: ActorContext,
  now: number,
): { status: string; checkedAt: number | null; checkedBy: string | null } {
  if (patch.status === undefined) {
    return { status: row.status, checkedAt: row.checked_at, checkedBy: row.checked_by };
  }
  if (patch.status === 'bought') {
    return { status: patch.status, checkedAt: now, checkedBy: actor.memberId };
  }
  if (patch.status === 'active') {
    return { status: patch.status, checkedAt: null, checkedBy: null };
  }
  const current = db.prepare('SELECT checked_at FROM list_items WHERE id = ?').get(row.id) as {
    checked_at: number | null;
  };
  return { status: patch.status, checkedAt: current.checked_at, checkedBy: row.checked_by };
}

export function patchListItem(
  db: Database.Database,
  actor: ActorContext,
  id: string,
  patch: PatchListItemRequest,
  now: number,
) {
  const row = fetchRow(db, actor.householdId, id);

  if (
    patch.categoryId !== undefined &&
    patch.categoryId !== null &&
    !categoryExists(db, patch.categoryId)
  ) {
    throw httpError(400, 'VALIDATION_FAILED', 'Unknown categoryId');
  }

  // ADR-0008: cross-store move. Only when storeId differs from the row's
  // current store — storeId == current (or absent) falls through to the
  // intra-store path below, deliberately exempt from the target-store
  // checks, so a retried simple move into a since-done store converges
  // with a 200 instead of a 403 the offline replay policy (drops only
  // 400/404/409/410) would never discard.
  if (patch.storeId !== undefined && patch.storeId !== row.store_id) {
    const targetStoreId = patch.storeId;
    const target = db
      .prepare(
        `SELECT status FROM stores
         WHERE id = ? AND household_id = ? AND deleted_at IS NULL`,
      )
      .get(targetStoreId, actor.householdId) as { status: string } | undefined;
    if (target === undefined) {
      throw httpError(404, 'NOT_FOUND', `Store ${targetStoreId} not found`);
    }
    if (target.status !== 'active') {
      throw httpError(403, 'FORBIDDEN', 'Store is done/archived — reopen it first');
    }
    // Decision 6 (as amended by the lane-A gate F1): the LANDING status
    // governs — a bought/cleared source reopened onto an occupied target
    // lands active and must merge (the ADR-0007 invariant is about the
    // landing state); a row landing bought/cleared never merges.
    const mergeEligible = (patch.status ?? row.status) === 'active';
    if (mergeEligible) {
      const survivor = db
        .prepare(
          `SELECT id, qty_value, unit_code, category_id, note, sort_order
           FROM list_items
           WHERE store_id = ? AND item_id = ? AND status = 'active'
           ORDER BY sort_order, created_at, id LIMIT 1`,
        )
        .get(targetStoreId, row.item_id) as SurvivorRow | undefined;
      if (survivor !== undefined) {
        return mergeListItemMove(db, actor, row, patch, survivor, targetStoreId, now);
      }
    }
    return simpleListItemMove(db, actor, row, patch, targetStoreId, now);
  }

  const check = resolveCheckFields(db, row, patch, actor, now);

  db.prepare(
    `UPDATE list_items SET qty_value = ?, unit_code = ?, category_id = ?, note = ?,
            status = ?, checked_at = ?, checked_by = ?, sort_order = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.qtyValue === undefined ? row.qty_value : patch.qtyValue,
    patch.unitCode === undefined ? row.unit_code : patch.unitCode,
    patch.categoryId === undefined ? row.category_id : patch.categoryId,
    patch.note === undefined ? row.note : patch.note,
    check.status,
    check.checkedAt,
    check.checkedBy,
    patch.sortOrder === undefined ? row.sort_order : patch.sortOrder,
    now,
    id,
  );

  appendChange(
    db,
    { entity: 'list_item', entityId: id, op: 'update', storeId: row.store_id, actorId: actor.memberId },
    now,
  );
  return { listItem: toListItemDto(fetchRow(db, actor.householdId, id)) };
}

interface SurvivorRow {
  readonly id: string;
  readonly qty_value: number | null;
  readonly unit_code: string | null;
  readonly category_id: string | null;
  readonly note: string | null;
  readonly sort_order: number;
}

/** ADR-0008 decision 4: the row lands as-is — the target store has no
 * active row for this item, or the source (or this patch's landing status)
 * is bought/cleared and never merges. One transaction: the row move plus
 * the old store's `delete` and the new store's `update`, so both stores'
 * deltas converge (§7.5 consumer rule; changedStoreIdsSince includes both).
 * Sort defaults to the target store's end — same scope as the add path
 * (catalog.ts maxOrder). */
function simpleListItemMove(
  db: Database.Database,
  actor: ActorContext,
  row: ListRowWithHousehold,
  patch: PatchListItemRequest,
  targetStoreId: string,
  now: number,
) {
  const check = resolveCheckFields(db, row, patch, actor, now);
  let sortOrder = patch.sortOrder !== undefined ? patch.sortOrder : row.sort_order;
  if (patch.sortOrder === undefined) {
    const m = db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM list_items WHERE store_id = ?')
      .get(targetStoreId) as { m: number };
    sortOrder = m.m + 1;
  }
  db.transaction(() => {
    db.prepare(
      `UPDATE list_items SET store_id = ?, qty_value = ?, unit_code = ?, category_id = ?, note = ?,
              status = ?, checked_at = ?, checked_by = ?, sort_order = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      targetStoreId,
      patch.qtyValue === undefined ? row.qty_value : patch.qtyValue,
      patch.unitCode === undefined ? row.unit_code : patch.unitCode,
      // Q2 pin (ADR-0008): present — explicit null included — replaces;
      // absent carries the row's own category across (household-scoped,
      // valid in any store).
      patch.categoryId === undefined ? row.category_id : patch.categoryId,
      patch.note === undefined ? row.note : patch.note,
      check.status,
      check.checkedAt,
      check.checkedBy,
      sortOrder,
      now,
      row.id,
    );
    appendChange(
      db,
      { entity: 'list_item', entityId: row.id, op: 'delete', storeId: row.store_id, actorId: actor.memberId },
      now,
    );
    appendChange(
      db,
      { entity: 'list_item', entityId: row.id, op: 'update', storeId: targetStoreId, actorId: actor.memberId },
      now,
    );
  })();
  return { listItem: toListItemDto(fetchRow(db, actor.householdId, row.id)) };
}

/** ADR-0008 decision 5: the move lands on an existing ACTIVE row for the
 * same item in the target store → ADR-0007's add-merge, delegated to the
 * shared `mergeAddIntoRow` (the single source of the rule — the move path
 * must not reimplement it). Incoming = the source row's qty/unit/note/
 * category with request-explicit fields overriding what the source
 * carries; a source-null qty maps to "not carried" so both-null-stays-null
 * holds, while a source-null unit passes through (null counts as its own
 * value, ADR-0007). The source row is hard-deleted; survivor update +
 * delete + both change_log rows run in one transaction. The response
 * carries the surviving row — its id may differ from the path id (ADR-0007
 * merge precedent). Q1 (owner 2026-12-09): silent, no confirm/undo.
 * item_store_stats untouched (decision 7: a move is not an add). */
function mergeListItemMove(
  db: Database.Database,
  actor: ActorContext,
  row: ListRowWithHousehold,
  patch: PatchListItemRequest,
  survivor: SurvivorRow,
  targetStoreId: string,
  now: number,
) {
  const merged = mergeAddIntoRow(
    {
      qtyValue: survivor.qty_value,
      unitCode: survivor.unit_code,
      categoryId: survivor.category_id,
      note: survivor.note,
    },
    // mergeAddIntoRow reads only qty/unit/note/category. The request type
    // also demands clientId (never read here — the source row's own uuid
    // stands in; moves are atomic, not queue-replayed) and types
    // unitCode/categoryId add-path-narrow (enum / non-null); DB-sourced
    // values passed the same boundaries on write, and the runtime
    // undefined/null distinctions this function keys on are preserved
    // above. The cast is confined to this construction.
    {
      clientId: row.id,
      itemId: row.item_id,
      qtyValue: patch.qtyValue !== undefined ? patch.qtyValue : (row.qty_value ?? undefined),
      unitCode: patch.unitCode !== undefined ? patch.unitCode : row.unit_code,
      note: patch.note !== undefined ? patch.note : row.note,
      categoryId: patch.categoryId !== undefined ? patch.categoryId : row.category_id,
    } as AddListItemRequest,
  );
  const sortOrder = patch.sortOrder !== undefined ? patch.sortOrder : survivor.sort_order;

  db.transaction(() => {
    db.prepare(
      `UPDATE list_items SET qty_value = ?, unit_code = ?, category_id = ?, note = ?, sort_order = ?, updated_at = ?
       WHERE id = ?`,
    ).run(merged.qtyValue, merged.unitCode, merged.categoryId, merged.note, sortOrder, now, survivor.id);
    db.prepare(`DELETE FROM list_items WHERE id = ?`).run(row.id);
    appendChange(
      db,
      { entity: 'list_item', entityId: row.id, op: 'delete', storeId: row.store_id, actorId: actor.memberId },
      now,
    );
    appendChange(
      db,
      { entity: 'list_item', entityId: survivor.id, op: 'update', storeId: targetStoreId, actorId: actor.memberId },
      now,
    );
  })();
  return { listItem: toListItemDto(fetchRow(db, actor.householdId, survivor.id)) };
}

/** Hard delete of the list row (§7.2 #14). The catalog item is untouched.
 *  undoToken doubles as the clientId for the P2 re-add (idempotent replay). */
export function deleteListItem(db: Database.Database, actor: ActorContext, id: string, now: number) {
  const row = fetchRow(db, actor.householdId, id);
  db.prepare('DELETE FROM list_items WHERE id = ?').run(id);
  appendChange(
    db,
    { entity: 'list_item', entityId: id, op: 'delete', storeId: row.store_id, actorId: actor.memberId },
    now,
  );
  return { undoToken: newUuidV7(now) };
}

export function bulkCheck(
  db: Database.Database,
  actor: ActorContext,
  ids: readonly string[],
  checked: boolean,
  now: number,
) {
  const placeholders = ids.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT li.id, li.store_id, li.status, s.household_id
       FROM list_items li JOIN stores s ON s.id = li.store_id
       WHERE li.id IN (${placeholders})`,
    )
    .all(...ids) as Array<{ id: string; store_id: string; status: string; household_id: string }>;

  const found = new Set(rows.map((r) => r.id));
  const missing = ids.filter((id) => !found.has(id) || rows.find((r) => r.id === id)?.household_id !== actor.householdId);
  if (missing.length > 0) {
    throw httpError(404, 'NOT_FOUND', 'One or more list items not found');
  }

  const target = checked ? 'bought' : 'active';
  const update = db.prepare(
    `UPDATE list_items SET status = ?, checked_at = ?, checked_by = ?, updated_at = ? WHERE id = ?`,
  );
  const log = db.prepare(
    `INSERT INTO change_log (entity, entity_id, op, store_id, payload_json, actor_id, created_at)
     VALUES ('list_item', ?, 'update', ?, '{}', ?, ?)`,
  );

  let updated = 0;
  db.transaction(() => {
    for (const row of rows) {
      if (row.status === target) continue;
      // Undo path: cleared rows return to bought via checked=true (G1.4).
      update.run(
        target,
        checked ? now : null,
        checked ? actor.memberId : null,
        now,
        row.id,
      );
      log.run(row.id, row.store_id, actor.memberId, now);
      updated += 1;
    }
  })();

  return { updated };
}
