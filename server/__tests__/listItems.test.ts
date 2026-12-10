import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  boardResponseSchema,
  errorResponseSchema,
  listItemMutationResponseSchema,
} from '@kirana/shared';
import { seedCategories } from '@kirana/db';
import {
  actor,
  buildTestApp,
  FakeClock,
  injectJson,
  seedCatalogItem,
  seededCategoryId,
  seedListItem,
  seedStore,
} from './helpers.js';

let app: FastifyInstance;
let clock: FakeClock;
let householdId: string;

beforeEach(async () => {
  app = await buildTestApp();
  clock = new FakeClock();
  householdId = actor(app).householdId;
});

afterAll(async () => {
  await app.close();
});

interface Fixture {
  readonly storeId: string;
  readonly listItemId: string;
  readonly categoryId: string;
}

async function fixture(status: 'active' | 'bought' = 'active'): Promise<Fixture> {
  seedCategories(app.db, clock.now());
  const categoryId = seededCategoryId(app, 'Produce');
  const storeId = seedStore(app, householdId, 'Costco', clock.now());
  const item = seedCatalogItem(app, householdId, 'Tomatoes', clock.now());
  const listItemId = seedListItem(app, {
    storeId,
    itemId: item,
    categoryId,
    qty: 2,
    unit: 'kg',
    status,
    createdAt: clock.now(),
  });
  return { storeId, listItemId, categoryId };
}

describe('PATCH /list-items/:id (§7.2 #13)', () => {
  it('patches qty, unit, note, category, and sortOrder', async () => {
    const { listItemId, categoryId } = await fixture();
    const dairy = seededCategoryId(app, 'Dairy & Eggs');
    const res = await injectJson(app, 'PATCH', `/api/v1/list-items/${listItemId}`, {
      payload: { qtyValue: 3, unitCode: 'ea', note: 'ripe ones', categoryId: dairy, sortOrder: 7 },
    });
    expect(res.statusCode).toBe(200);
    const body = listItemMutationResponseSchema.parse(res.json());
    expect(body.listItem).toMatchObject({
      id: listItemId,
      qtyValue: 3,
      unitCode: 'ea',
      note: 'ripe ones',
      categoryId: dairy,
      status: 'active',
    });
    expect(body.listItem.categoryId).not.toBe(categoryId);
  });

  it('rejects qty 0 and negatives (INV-3)', async () => {
    const { listItemId } = await fixture();
    for (const qtyValue of [0, -1]) {
      const res = await injectJson(app, 'PATCH', `/api/v1/list-items/${listItemId}`, {
        payload: { qtyValue },
      });
      expect(res.statusCode).toBe(400);
      expect((errorResponseSchema.parse(res.json()).error as { code: string }).code).toBe(
        'VALIDATION_FAILED',
      );
    }
  });

  it('rejects unknown ids and unknown categories', async () => {
    const res = await injectJson(app, 'PATCH', '/api/v1/list-items/00000000-0000-7000-8000-000000000009', {
      payload: { note: 'x' },
    });
    expect(res.statusCode).toBe(404);

    const { listItemId } = await fixture();
    const badCat = await injectJson(app, 'PATCH', `/api/v1/list-items/${listItemId}`, {
      payload: { categoryId: '00000000-0000-7000-8000-000000000008' },
    });
    expect(badCat.statusCode).toBe(400);
  });

  it('sets checked_at/checked_by when bought and clears them when active (INV-2)', async () => {
    const { listItemId } = await fixture();
    const bought = await injectJson(app, 'PATCH', `/api/v1/list-items/${listItemId}`, {
      payload: { status: 'bought' },
    });
    expect(listItemMutationResponseSchema.parse(bought.json()).listItem.status).toBe('bought');
    const rowAfter = app.db
      .prepare('SELECT checked_at, checked_by, status FROM list_items WHERE id = ?')
      .get(listItemId) as { checked_at: number | null; checked_by: string | null; status: string };
    expect(rowAfter.status).toBe('bought');
    expect(rowAfter.checked_at).not.toBeNull();
    expect(rowAfter.checked_by).not.toBeNull();

    const active = await injectJson(app, 'PATCH', `/api/v1/list-items/${listItemId}`, {
      payload: { status: 'active' },
    });
    expect(listItemMutationResponseSchema.parse(active.json()).listItem.status).toBe('active');
    const rowBack = app.db
      .prepare('SELECT checked_at, checked_by FROM list_items WHERE id = ?')
      .get(listItemId) as { checked_at: number | null; checked_by: string | null };
    expect(rowBack.checked_at).toBeNull();
    expect(rowBack.checked_by).toBeNull();
  });

  it('patches are visible on the board with fresh updatedAt', async () => {
    const { storeId, listItemId } = await fixture();
    const before = boardResponseSchema.parse((await injectJson(app, 'GET', '/api/v1/board')).json());
    const beforeRow = before.stores.find((s) => s.id === storeId)?.items.find((i) => i.id === listItemId);
    await injectJson(app, 'PATCH', `/api/v1/list-items/${listItemId}`, { payload: { qtyValue: 5 } });
    const after = boardResponseSchema.parse((await injectJson(app, 'GET', '/api/v1/board')).json());
    const afterRow = after.stores.find((s) => s.id === storeId)?.items.find((i) => i.id === listItemId);
    expect(afterRow?.qtyValue).toBe(5);
    expect(afterRow?.updatedAt).toBeGreaterThanOrEqual(beforeRow?.updatedAt ?? 0);
  });
});

describe('PATCH /list-items/:id — cross-store move (ADR-0008, contract v1.5)', () => {
  interface MoveFixture {
    readonly sourceStore: string;
    readonly targetStore: string;
    readonly itemId: string;
    readonly sourceRowId: string;
    readonly categoryId: string;
  }

  interface MoveFixtureOpts {
    readonly sourceStatus?: 'active' | 'bought' | 'cleared';
    readonly qty?: number | null;
    readonly unit?: string | null;
    readonly note?: string | null;
  }

  async function moveFixture(opts: MoveFixtureOpts = {}): Promise<MoveFixture> {
    seedCategories(app.db, clock.now());
    const categoryId = seededCategoryId(app, 'Produce');
    const sourceStore = seedStore(app, householdId, 'Costco', clock.now());
    const targetStore = seedStore(app, householdId, 'ShopRite', clock.now());
    const itemId = seedCatalogItem(app, householdId, 'Tomatoes', clock.now());
    const sourceRowId = seedListItem(app, {
      storeId: sourceStore,
      itemId,
      categoryId,
      qty: opts.qty === undefined ? 2 : opts.qty,
      unit: opts.unit === undefined ? 'kg' : opts.unit,
      note: opts.note ?? null,
      status: opts.sourceStatus ?? 'active',
      createdAt: clock.now(),
    });
    return { sourceStore, targetStore, itemId, sourceRowId, categoryId };
  }

  function patchRow(id: string, payload: Record<string, unknown>) {
    return injectJson(app, 'PATCH', `/api/v1/list-items/${id}`, { payload });
  }

  function changeEvents(): Array<{ op: string; store_id: string; entity_id: string }> {
    return app.db
      .prepare(`SELECT op, store_id, entity_id FROM change_log WHERE entity = 'list_item' ORDER BY id`)
      .all() as Array<{ op: string; store_id: string; entity_id: string }>;
  }

  function countRow(id: string): number {
    return (app.db.prepare('SELECT COUNT(*) AS n FROM list_items WHERE id = ?').get(id) as { n: number }).n;
  }

  it('simple move: lands in target store, appends sort, emits delete@old + update@new', async () => {
    const f = await moveFixture();
    const otherItem = seedCatalogItem(app, householdId, 'Onions', clock.now());
    seedListItem(app, { storeId: f.targetStore, itemId: otherItem, qty: 1, unit: 'ea', createdAt: clock.now() });
    const statsBefore = (
      app.db.prepare('SELECT COUNT(*) AS n FROM item_store_stats WHERE item_id = ?').get(f.itemId) as { n: number }
    ).n;

    const res = await patchRow(f.sourceRowId, { storeId: f.targetStore });
    expect(res.statusCode).toBe(200);
    const body = listItemMutationResponseSchema.parse(res.json());
    expect(body.listItem.id).toBe(f.sourceRowId);

    // The board converges: gone from the source store's view, present in the target's.
    const board = boardResponseSchema.parse((await injectJson(app, 'GET', '/api/v1/board')).json());
    expect(
      board.stores.find((s) => s.id === f.sourceStore)?.items.some((i) => i.id === f.sourceRowId),
    ).toBe(false);
    expect(
      board.stores.find((s) => s.id === f.targetStore)?.items.some((i) => i.id === f.sourceRowId),
    ).toBe(true);

    // Decision 4: two store-scoped events — the old store sees a delete, the new store an update.
    expect(changeEvents()).toEqual([
      { op: 'delete', store_id: f.sourceStore, entity_id: f.sourceRowId },
      { op: 'update', store_id: f.targetStore, entity_id: f.sourceRowId },
    ]);

    // Decision 4: sort defaults to the target store's end (Onions holds 0).
    const row = app.db
      .prepare('SELECT store_id, sort_order FROM list_items WHERE id = ?')
      .get(f.sourceRowId) as { store_id: string; sort_order: number };
    expect(row.store_id).toBe(f.targetStore);
    expect(row.sort_order).toBe(1);

    // Decision 7: a move is not an add — item_store_stats untouched.
    const statsAfter = (
      app.db.prepare('SELECT COUNT(*) AS n FROM item_store_stats WHERE item_id = ?').get(f.itemId) as { n: number }
    ).n;
    expect(statsAfter).toBe(statsBefore);
  });

  it('explicit sortOrder/categoryId win over move defaults; explicit null clears category', async () => {
    const f = await moveFixture();
    const dairy = seededCategoryId(app, 'Dairy & Eggs');
    const moved = await patchRow(f.sourceRowId, { storeId: f.targetStore, sortOrder: 42, categoryId: dairy });
    expect(moved.statusCode).toBe(200);
    const row = app.db
      .prepare('SELECT sort_order, category_id FROM list_items WHERE id = ?')
      .get(f.sourceRowId) as { sort_order: number; category_id: string | null };
    expect(row.sort_order).toBe(42);
    expect(row.category_id).toBe(dairy);

    // Q2 pin (ADR-0008): an explicit null clears, matching intra-store PATCH semantics.
    const cleared = await patchRow(f.sourceRowId, { categoryId: null });
    expect(cleared.statusCode).toBe(200);
    const after = app.db
      .prepare('SELECT category_id FROM list_items WHERE id = ?')
      .get(f.sourceRowId) as { category_id: string | null };
    expect(after.category_id).toBeNull();
  });

  it('retry after a successful simple move converges with 200 (residual observation 1)', async () => {
    const f = await moveFixture();
    const first = await patchRow(f.sourceRowId, { storeId: f.targetStore });
    expect(first.statusCode).toBe(200);
    // Replay of the same patch: storeId == current → the intra-store no-op path.
    const retry = await patchRow(f.sourceRowId, { storeId: f.targetStore });
    expect(retry.statusCode).toBe(200);
    const row = app.db
      .prepare('SELECT store_id FROM list_items WHERE id = ?')
      .get(f.sourceRowId) as { store_id: string };
    expect(row.store_id).toBe(f.targetStore);
  });

  it('merge: same units sum qty; source note replaces; response carries the survivor', async () => {
    const f = await moveFixture({ note: 'from source' });
    const survivorId = seedListItem(app, {
      storeId: f.targetStore,
      itemId: f.itemId,
      qty: 1,
      unit: 'kg',
      note: 'old note',
      sortOrder: 3,
      createdAt: clock.now(),
    });
    const res = await patchRow(f.sourceRowId, { storeId: f.targetStore });
    expect(res.statusCode).toBe(200);
    const body = listItemMutationResponseSchema.parse(res.json());
    // Decision 5: the response carries the SURVIVING row — its id differs from the path id.
    expect(body.listItem.id).toBe(survivorId);
    expect(body.listItem.qtyValue).toBe(3); // 2 + 1 under equal units
    expect(body.listItem.unitCode).toBe('kg');
    expect(body.listItem.note).toBe('from source');
    // Decision 5: the survivor keeps its own sort_order and status.
    const row = app.db
      .prepare('SELECT sort_order, status FROM list_items WHERE id = ?')
      .get(survivorId) as { sort_order: number; status: string };
    expect(row.sort_order).toBe(3);
    expect(row.status).toBe('active');
    // The source row is hard-deleted; events point at the two stores involved.
    expect(countRow(f.sourceRowId)).toBe(0);
    expect(changeEvents()).toEqual([
      { op: 'delete', store_id: f.sourceStore, entity_id: f.sourceRowId },
      { op: 'update', store_id: f.targetStore, entity_id: survivorId },
    ]);
  });

  it('merge: source note null keeps the survivor note (add-merge semantics)', async () => {
    const f = await moveFixture(); // no note
    const survivorId = seedListItem(app, {
      storeId: f.targetStore,
      itemId: f.itemId,
      qty: 1,
      unit: 'kg',
      note: 'old note',
      createdAt: clock.now(),
    });
    const res = await patchRow(f.sourceRowId, { storeId: f.targetStore });
    const body = listItemMutationResponseSchema.parse(res.json());
    expect(body.listItem.id).toBe(survivorId);
    expect(body.listItem.note).toBe('old note');
  });

  it('merge: different units — source qty replaces target qty+unit', async () => {
    const f = await moveFixture(); // 2 kg
    seedListItem(app, { storeId: f.targetStore, itemId: f.itemId, qty: 5, unit: 'ea', createdAt: clock.now() });
    const res = await patchRow(f.sourceRowId, { storeId: f.targetStore });
    const body = listItemMutationResponseSchema.parse(res.json());
    expect(body.listItem.qtyValue).toBe(2);
    expect(body.listItem.unitCode).toBe('kg');
  });

  it('merge: different units and source qty null — survivor qty+unit unchanged', async () => {
    const f = await moveFixture({ qty: null }); // unit 'kg', no qty — ambiguous, changes nothing
    seedListItem(app, { storeId: f.targetStore, itemId: f.itemId, qty: 5, unit: 'ea', createdAt: clock.now() });
    const res = await patchRow(f.sourceRowId, { storeId: f.targetStore });
    const body = listItemMutationResponseSchema.parse(res.json());
    expect(body.listItem.qtyValue).toBe(5);
    expect(body.listItem.unitCode).toBe('ea');
  });

  it('merge: both qty null and units equal — stays null (both-null rule)', async () => {
    const f = await moveFixture({ qty: null, unit: null });
    seedListItem(app, { storeId: f.targetStore, itemId: f.itemId, qty: null, unit: null, createdAt: clock.now() });
    const res = await patchRow(f.sourceRowId, { storeId: f.targetStore });
    const body = listItemMutationResponseSchema.parse(res.json());
    expect(body.listItem.qtyValue).toBeNull();
    expect(body.listItem.unitCode).toBeNull();
  });

  it('merge: request-explicit qty overrides the source (residual observation 3)', async () => {
    const f = await moveFixture(); // source 2 kg
    seedListItem(app, { storeId: f.targetStore, itemId: f.itemId, qty: 1, unit: 'kg', createdAt: clock.now() });
    const res = await patchRow(f.sourceRowId, { storeId: f.targetStore, qtyValue: 7 });
    const body = listItemMutationResponseSchema.parse(res.json());
    expect(body.listItem.qtyValue).toBe(8); // 7 (request wins over the source's 2) + 1
  });

  it('bought source never merges — lands beside the survivor active row', async () => {
    const f = await moveFixture({ sourceStatus: 'bought' });
    const survivorId = seedListItem(app, {
      storeId: f.targetStore,
      itemId: f.itemId,
      qty: 1,
      unit: 'kg',
      createdAt: clock.now(),
    });
    const res = await patchRow(f.sourceRowId, { storeId: f.targetStore });
    expect(res.statusCode).toBe(200);
    const body = listItemMutationResponseSchema.parse(res.json());
    expect(body.listItem.id).toBe(f.sourceRowId); // simple path — the row itself
    const rows = app.db
      .prepare(`SELECT id, status, qty_value FROM list_items WHERE store_id = ? ORDER BY created_at, id`)
      .all(f.targetStore) as Array<{ id: string; status: string; qty_value: number | null }>;
    expect(rows).toHaveLength(2);
    const surv = rows.find((r) => r.id === survivorId);
    expect(surv?.qty_value).toBe(1); // survivor untouched
    expect(surv?.status).toBe('active');
  });

  it('status bought in a move patch forces the simple path + INV-2 check fields', async () => {
    const f = await moveFixture();
    seedListItem(app, { storeId: f.targetStore, itemId: f.itemId, qty: 1, unit: 'kg', createdAt: clock.now() });
    const res = await patchRow(f.sourceRowId, { storeId: f.targetStore, status: 'bought' });
    expect(res.statusCode).toBe(200);
    const body = listItemMutationResponseSchema.parse(res.json());
    expect(body.listItem.id).toBe(f.sourceRowId); // decision 6: no merge
    expect(body.listItem.status).toBe('bought');
    const row = app.db
      .prepare('SELECT status, checked_at, checked_by, store_id FROM list_items WHERE id = ?')
      .get(f.sourceRowId) as {
      status: string;
      checked_at: number | null;
      checked_by: string | null;
      store_id: string;
    };
    expect(row.store_id).toBe(f.targetStore);
    expect(row.status).toBe('bought');
    expect(row.checked_at).not.toBeNull(); // INV-2
    expect(row.checked_by).not.toBeNull();
    const actives = (
      app.db
        .prepare(`SELECT COUNT(*) AS n FROM list_items WHERE store_id = ? AND item_id = ? AND status = 'active'`)
        .get(f.targetStore, f.itemId) as { n: number }
    ).n;
    expect(actives).toBe(1); // the survivor's own active row — untouched
  });

  it('done/archived target → 403 FORBIDDEN; deleted or unknown store → 404 NOT_FOUND', async () => {
    const f = await moveFixture();
    app.db.prepare(`UPDATE stores SET status = 'done' WHERE id = ?`).run(f.targetStore);
    const done = await patchRow(f.sourceRowId, { storeId: f.targetStore });
    expect(done.statusCode).toBe(403);
    expect((errorResponseSchema.parse(done.json()).error as { code: string }).code).toBe('FORBIDDEN');

    app.db.prepare(`UPDATE stores SET status = 'archived' WHERE id = ?`).run(f.targetStore);
    const archived = await patchRow(f.sourceRowId, { storeId: f.targetStore });
    expect(archived.statusCode).toBe(403);

    app.db.prepare(`UPDATE stores SET status = 'active', deleted_at = ? WHERE id = ?`).run(
      clock.now(),
      f.targetStore,
    );
    const deleted = await patchRow(f.sourceRowId, { storeId: f.targetStore });
    expect(deleted.statusCode).toBe(404);

    const unknown = await patchRow(f.sourceRowId, { storeId: '00000000-0000-7000-8000-00000000000a' });
    expect(unknown.statusCode).toBe(404);
    expect((errorResponseSchema.parse(unknown.json()).error as { code: string }).code).toBe('NOT_FOUND');
  });

  it('storeId == current on a since-done store converges with 200 (residual observation 2)', async () => {
    const f = await moveFixture();
    app.db.prepare(`UPDATE stores SET status = 'done' WHERE id = ?`).run(f.sourceStore);
    const res = await patchRow(f.sourceRowId, { storeId: f.sourceStore });
    expect(res.statusCode).toBe(200);
    const row = app.db
      .prepare('SELECT store_id FROM list_items WHERE id = ?')
      .get(f.sourceRowId) as { store_id: string };
    expect(row.store_id).toBe(f.sourceStore);
  });

  it('reopen-move onto an occupied target merges — never a second active row (gate F1)', async () => {
    const f = await moveFixture({ sourceStatus: 'bought' });
    const survivorId = seedListItem(app, {
      storeId: f.targetStore,
      itemId: f.itemId,
      qty: 1,
      unit: 'kg',
      createdAt: clock.now(),
    });
    const res = await patchRow(f.sourceRowId, { storeId: f.targetStore, status: 'active' });
    expect(res.statusCode).toBe(200);
    const body = listItemMutationResponseSchema.parse(res.json());
    // Decision 6 (amended): the landing status governs — a reopened source
    // lands active and folds into the survivor instead of minting a second
    // active row (ADR-0007 invariant).
    expect(body.listItem.id).toBe(survivorId);
    expect(body.listItem.qtyValue).toBe(3); // 2 (source, folded) + 1
    expect(body.listItem.status).toBe('active');
    expect(countRow(f.sourceRowId)).toBe(0);
    const actives = (
      app.db
        .prepare(`SELECT COUNT(*) AS n FROM list_items WHERE store_id = ? AND item_id = ? AND status = 'active'`)
        .get(f.targetStore, f.itemId) as { n: number }
    ).n;
    expect(actives).toBe(1);
    expect(changeEvents()).toEqual([
      { op: 'delete', store_id: f.sourceStore, entity_id: f.sourceRowId },
      { op: 'update', store_id: f.targetStore, entity_id: survivorId },
    ]);
  });

  it('reopen-move with a cleared source also merges — one active row (gate F1 variant)', async () => {
    const f = await moveFixture({ sourceStatus: 'cleared' });
    const survivorId = seedListItem(app, {
      storeId: f.targetStore,
      itemId: f.itemId,
      qty: 1,
      unit: 'kg',
      createdAt: clock.now(),
    });
    const res = await patchRow(f.sourceRowId, { storeId: f.targetStore, status: 'active' });
    expect(res.statusCode).toBe(200);
    const body = listItemMutationResponseSchema.parse(res.json());
    expect(body.listItem.id).toBe(survivorId);
    expect(body.listItem.qtyValue).toBe(3); // 2 (source, folded) + 1
    expect(countRow(f.sourceRowId)).toBe(0);
    const actives = (
      app.db
        .prepare(`SELECT COUNT(*) AS n FROM list_items WHERE store_id = ? AND item_id = ? AND status = 'active'`)
        .get(f.targetStore, f.itemId) as { n: number }
    ).n;
    expect(actives).toBe(1);
  });

  it('merge: request-explicit unitCode overrides the source (residual observation 3, second half)', async () => {
    const f = await moveFixture(); // 2 kg
    seedListItem(app, { storeId: f.targetStore, itemId: f.itemId, qty: 1, unit: 'kg', createdAt: clock.now() });
    const res = await patchRow(f.sourceRowId, { storeId: f.targetStore, unitCode: 'ea' });
    const body = listItemMutationResponseSchema.parse(res.json());
    // The request unit overrides; the source qty (2) carries into the
    // differ-units replacement — the survivor's qty is NOT summed.
    expect(body.listItem.qtyValue).toBe(2);
    expect(body.listItem.unitCode).toBe('ea');
  });

  it('merge: source-null unit passes through as its own value (null ≠ survivor unit)', async () => {
    const f = await moveFixture({ qty: 2, unit: null });
    seedListItem(app, { storeId: f.targetStore, itemId: f.itemId, qty: 1, unit: 'kg', createdAt: clock.now() });
    const res = await patchRow(f.sourceRowId, { storeId: f.targetStore });
    const body = listItemMutationResponseSchema.parse(res.json());
    // (2, null) onto (1, 'kg'): null unit counts as its own value and the
    // source carries a qty → replacement (2, null), NOT the sum (3, 'kg').
    expect(body.listItem.qtyValue).toBe(2);
    expect(body.listItem.unitCode).toBeNull();
  });

  it('merge: categoryId — absent carries the source category, explicit null clears', async () => {
    const f = await moveFixture(); // source in Produce
    const dairy = seededCategoryId(app, 'Dairy & Eggs');
    seedListItem(app, {
      storeId: f.targetStore,
      itemId: f.itemId,
      categoryId: dairy,
      qty: 1,
      unit: 'kg',
      createdAt: clock.now(),
    });
    const carried = await patchRow(f.sourceRowId, { storeId: f.targetStore });
    let body = listItemMutationResponseSchema.parse(carried.json());
    expect(body.listItem.categoryId).toBe(f.categoryId); // the source's category replaces the survivor's
    const survivorId = body.listItem.id;

    // Explicit null clears (Q2 pin) on a second merge.
    const secondSource = seedListItem(app, {
      storeId: f.sourceStore,
      itemId: f.itemId,
      categoryId: f.categoryId,
      qty: 1,
      unit: 'kg',
      createdAt: clock.now(),
    });
    const cleared = await patchRow(secondSource, { storeId: f.targetStore, categoryId: null });
    body = listItemMutationResponseSchema.parse(cleared.json());
    expect(body.listItem.id).toBe(survivorId);
    expect(body.listItem.categoryId).toBeNull();
  });
});

describe('DELETE /list-items/:id (§7.2 #14)', () => {
  it('hard-deletes the list row, returns an undo token, and keeps the catalog item', async () => {
    seedCategories(app.db, clock.now());
    const cat = seededCategoryId(app, 'Produce');
    const storeId = seedStore(app, householdId, 'Costco', clock.now());
    const item = seedCatalogItem(app, householdId, 'Tomatoes', clock.now());
    const listItemId = seedListItem(app, { storeId, itemId: item, categoryId: cat, createdAt: clock.now() });

    const res = await injectJson(app, 'DELETE', `/api/v1/list-items/${listItemId}`);
    expect(res.statusCode).toBe(200);
    const body = res.json() as { undoToken: string };
    expect(body.undoToken).toMatch(/^[0-9a-f-]{36}$/);

    expect(app.db.prepare('SELECT id FROM list_items WHERE id = ?').get(listItemId)).toBeUndefined();
    expect(app.db.prepare('SELECT id FROM items WHERE id = ?').get(item)).toBeDefined();

    const board = boardResponseSchema.parse((await injectJson(app, 'GET', '/api/v1/board')).json());
    expect(board.stores.find((s) => s.id === storeId)?.items).toEqual([]);

    const again = await injectJson(app, 'DELETE', `/api/v1/list-items/${listItemId}`);
    expect(again.statusCode).toBe(404);
  });
});

describe('POST /list-items/bulk-check (§7.2 #15)', () => {
  async function threeItems(): Promise<{ storeId: string; ids: string[] }> {
    seedCategories(app.db, clock.now());
    const cat = seededCategoryId(app, 'Produce');
    const storeId = seedStore(app, householdId, 'Costco', clock.now());
    const ids: string[] = [];
    for (const name of ['Tomatoes', 'Onions', 'Paneer']) {
      const item = seedCatalogItem(app, householdId, name, clock.now());
      ids.push(seedListItem(app, { storeId, itemId: item, categoryId: cat, createdAt: clock.now() }));
    }
    return { storeId, ids };
  }

  it('checks and unchecks in bulk, counting only changed rows', async () => {
    const { storeId, ids } = await threeItems();
    const check = await injectJson(app, 'POST', '/api/v1/list-items/bulk-check', {
      payload: { ids, checked: true },
    });
    expect(check.statusCode).toBe(200);
    expect((check.json() as { updated: number }).updated).toBe(3);

    const board = boardResponseSchema.parse((await injectJson(app, 'GET', '/api/v1/board')).json());
    const store = board.stores.find((s) => s.id === storeId);
    expect(store?.counts).toEqual({ total: 3, bought: 3 });
    expect(store?.items.every((i) => i.status === 'bought')).toBe(true);

    // Re-checking bought rows changes nothing.
    const repeat = await injectJson(app, 'POST', '/api/v1/list-items/bulk-check', {
      payload: { ids, checked: true },
    });
    expect((repeat.json() as { updated: number }).updated).toBe(0);

    const uncheck = await injectJson(app, 'POST', '/api/v1/list-items/bulk-check', {
      payload: { ids: ids.slice(0, 2), checked: false },
    });
    expect((uncheck.json() as { updated: number }).updated).toBe(2);
  });

  it('fails atomically when any id is unknown', async () => {
    const { ids } = await threeItems();
    const res = await injectJson(app, 'POST', '/api/v1/list-items/bulk-check', {
      payload: { ids: [...ids, '00000000-0000-7000-8000-000000000007'], checked: true },
    });
    expect(res.statusCode).toBe(404);
    const row = app.db.prepare('SELECT status FROM list_items WHERE id = ?').get(ids[0]) as {
      status: string;
    };
    expect(row.status).toBe('active');
  });

  it('rejects an empty ids array', async () => {
    const res = await injectJson(app, 'POST', '/api/v1/list-items/bulk-check', {
      payload: { ids: [], checked: true },
    });
    expect(res.statusCode).toBe(400);
  });
});
