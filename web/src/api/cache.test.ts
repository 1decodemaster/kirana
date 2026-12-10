import { describe, expect, it } from 'vitest';
import type { BoardResponse, CategoryDto, ListItemDto, StoreDto } from '@kirana/shared';
import {
  applyCategorySortOrder,
  applyListItemAdd,
  applyListItemPatch,
  applyStoreOrder,
  applyStorePatch,
} from './cache.js';

const category = (id: string, sortOrder: number): CategoryDto => ({
  id,
  name: `Cat ${id}`,
  scope: 'grocery',
  icon: null,
  color: null,
  sortOrder,
});

const store = (id: string, overrides: Partial<StoreDto> = {}): StoreDto => ({
  id,
  name: `Store ${id}`,
  iconKind: 'emoji',
  iconRef: null,
  status: 'active',
  categoryOrder: [],
  sortOrder: 0,
  counts: { total: 0, bought: 0 },
  items: [],
  ...overrides,
});

const board = (stores: StoreDto[], categories: CategoryDto[] = []): BoardResponse => ({
  revision: 1,
  household: { id: 'hh', name: 'Home' },
  me: { id: 'm1', displayName: 'Alex', color: '#4F46E5' },
  members: [],
  categories,
  stores,
  catalog: [],
});

describe('applyStorePatch', () => {
  it('applies only the provided fields', () => {
    const b = board([store('s1', { name: 'Old' }), store('s2')]);
    const next = applyStorePatch(b, 's1', { name: 'New', sortOrder: 5 });
    expect(next.stores[0]?.name).toBe('New');
    expect(next.stores[0]?.sortOrder).toBe(5);
    expect(next.stores[0]?.status).toBe('active');
    expect(next.stores[1]?.name).toBe('Store s2');
  });
});

describe('applyStoreOrder', () => {
  it('reorders stores and renumbers sortOrder', () => {
    const b = board([store('s1'), store('s2'), store('s3')]);
    const next = applyStoreOrder(b, ['s3', 's1', 's2']);
    expect(next.stores.map((s) => s.id)).toEqual(['s3', 's1', 's2']);
    expect(next.stores.map((s) => s.sortOrder)).toEqual([0, 10, 20]);
  });

  it('appends stores missing from the ordered list', () => {
    const b = board([store('s1'), store('s2')]);
    const next = applyStoreOrder(b, ['s2']);
    expect(next.stores.map((s) => s.id)).toEqual(['s2', 's1']);
    expect(next.stores[1]?.sortOrder).toBe(0);
  });
});

describe('applyCategorySortOrder', () => {
  it('renumbers the ordered categories and leaves the rest alone', () => {
    const b = board([], [category('c1', 0), category('c2', 10), category('c3', 20)]);
    const next = applyCategorySortOrder(b, ['c3', 'c1']);
    expect(next.categories.find((c) => c.id === 'c3')?.sortOrder).toBe(0);
    expect(next.categories.find((c) => c.id === 'c1')?.sortOrder).toBe(10);
    expect(next.categories.find((c) => c.id === 'c2')?.sortOrder).toBe(10);
  });
});

describe('applyListItemAdd (ADR-0007 optimistic accumulation)', () => {
  const listItem = (
    id: string,
    overrides: Partial<BoardResponse['stores'][number]['items'][number]> = {},
  ): BoardResponse['stores'][number]['items'][number] => ({
    id,
    itemId: `item-${id}`,
    name: `Item ${id}`,
    qtyValue: null,
    unitCode: null,
    categoryId: null,
    status: 'active',
    note: null,
    addedBy: null,
    updatedAt: 1,
    ...overrides,
  });

  const addInput = {
    clientId: 'client-1',
    name: 'Milk',
    qtyValue: 1,
    unitCode: 'l' as const,
    categoryId: null,
  };

  it('an add matching an active row (by itemId) folds into it instead of appending', () => {
    const b = board([store('s1', { items: [listItem('li1', { name: 'Milk', qtyValue: 2, unitCode: 'l' })] })]);
    const next = applyListItemAdd(b, 's1', { ...addInput, itemId: 'item-li1' });
    expect(next.stores[0]?.items).toHaveLength(1);
    expect(next.stores[0]?.items[0]).toMatchObject({ id: 'li1', qtyValue: 3, unitCode: 'l' });
    expect(next.stores[0]?.counts.total).toBe(1);
  });

  it('falls back to a name match when the add carries no itemId', () => {
    const b = board([store('s1', { items: [listItem('li1', { name: 'Milk', qtyValue: 2, unitCode: 'l' })] })]);
    const next = applyListItemAdd(b, 's1', addInput);
    expect(next.stores[0]?.items).toHaveLength(1);
    expect(next.stores[0]?.items[0]).toMatchObject({ id: 'li1', qtyValue: 3 });
  });

  it('no matching active row appends the pending placeholder', () => {
    const b = board([store('s1', { items: [listItem('li1', { name: 'Atta', qtyValue: 5, unitCode: 'kg' })] })]);
    const next = applyListItemAdd(b, 's1', addInput);
    expect(next.stores[0]?.items).toHaveLength(2);
    expect(next.stores[0]?.items[1]?.id).toBe('pending:client-1');
  });

  it('a bought row never absorbs the optimistic add', () => {
    const b = board([store('s1', { items: [listItem('li1', { name: 'Milk', qtyValue: 2, unitCode: 'l', status: 'bought' })] })]);
    const next = applyListItemAdd(b, 's1', addInput);
    expect(next.stores[0]?.items).toHaveLength(2);
    expect(next.stores[0]?.items[1]?.id).toBe('pending:client-1');
  });
});

describe('applyListItemPatch — moves (ADR-0008)', () => {
  const row = (
    id: string,
    overrides: Partial<ListItemDto> = {},
  ): ListItemDto => ({
    id,
    itemId: `item-${id}`,
    name: `Item ${id}`,
    qtyValue: null,
    unitCode: null,
    categoryId: null,
    status: 'active',
    note: null,
    addedBy: null,
    updatedAt: 1,
    ...overrides,
  });

  const ids = (board: BoardResponse, storeId: string): string[] =>
    board.stores.find((s) => s.id === storeId)?.items.map((i) => i.id) ?? [];

  it('cross-store simple move: the row leaves the source and lands in the target', () => {
    const b = board([
      store('s1', { items: [row('li1', { itemId: 'milk' }), row('li2')] }),
      store('s2', { items: [row('li3', { itemId: 'other' })] }),
    ]);
    const next = applyListItemPatch(b, 'li1', { storeId: 's2' });
    expect(ids(next, 's1')).toEqual(['li2']);
    expect(ids(next, 's2')).toEqual(['li3', 'li1']);
    expect(next.stores[0]?.counts).toEqual({ total: 1, bought: 0 });
    expect(next.stores[1]?.counts).toEqual({ total: 2, bought: 0 });
  });

  it('cross-store move inserts after the target group, active rows before bought', () => {
    // §6.8: groups are contiguous, active before bought within a group — an
    // active moved row lands after the group's active rows, before its
    // bought rows.
    const b = board([
      store('s1', { items: [row('li1', { itemId: 'milk', categoryId: 'c1' })] }),
      store('s2', {
        items: [
          row('a', { itemId: 'x', categoryId: 'c1' }),
          row('c', { itemId: 'z', categoryId: 'c1', status: 'bought' }),
          row('b', { itemId: 'y', categoryId: 'c9' }),
        ],
      }),
    ]);
    const next = applyListItemPatch(b, 'li1', { storeId: 's2' });
    expect(ids(next, 's2')).toEqual(['a', 'li1', 'c', 'b']);
  });

  it('merge path: equal units sum, the survivor keeps its id and position, source is gone', () => {
    const b = board([
      store('s1', { items: [row('li1', { itemId: 'milk', qtyValue: 2, unitCode: 'l' })] }),
      store('s2', {
        items: [row('surv', { itemId: 'milk', qtyValue: 3, unitCode: 'l' }), row('other', { itemId: 'x' })],
      }),
    ]);
    const next = applyListItemPatch(b, 'li1', { storeId: 's2' });
    expect(ids(next, 's1')).toEqual([]);
    expect(ids(next, 's2')).toEqual(['surv', 'other']);
    expect(next.stores[1]?.items[0]).toMatchObject({ id: 'surv', qtyValue: 5, unitCode: 'l' });
    expect(next.stores[1]?.counts).toEqual({ total: 2, bought: 0 });
    expect(next.stores[0]?.counts).toEqual({ total: 0, bought: 0 });
  });

  it('merge path: differing units replace the target qty+unit when the source carries a qty', () => {
    const b = board([
      store('s1', { items: [row('li1', { itemId: 'milk', qtyValue: 1, unitCode: 'kg' })] }),
      store('s2', { items: [row('surr', { itemId: 'milk', qtyValue: 2, unitCode: 'l' })] }),
    ]);
    const next = applyListItemPatch(b, 'li1', { storeId: 's2' });
    expect(next.stores[1]?.items[0]).toMatchObject({ id: 'surr', qtyValue: 1, unitCode: 'kg' });
  });

  it('a source-null qty is "not carried": both-null stays null', () => {
    const b = board([
      store('s1', { items: [row('li1', { itemId: 'milk' })] }),
      store('s2', { items: [row('surr', { itemId: 'milk', qtyValue: 3, unitCode: 'l' })] }),
    ]);
    const next = applyListItemPatch(b, 'li1', { storeId: 's2' });
    expect(next.stores[1]?.items[0]).toMatchObject({ id: 'surr', qtyValue: 3, unitCode: 'l' });
  });

  it('a landing bought/cleared row never merges — it lands beside the target row', () => {
    // Decision 6 as amended: the LANDING status governs.
    const b = board([
      store('s1', { items: [row('li1', { itemId: 'milk', status: 'bought' })] }),
      store('s2', { items: [row('surr', { itemId: 'milk', qtyValue: 3, unitCode: 'l' })] }),
    ]);
    const next = applyListItemPatch(b, 'li1', { storeId: 's2' });
    expect(ids(next, 's2')).toEqual(['surr', 'li1']);
    expect(next.stores[1]?.items[1]).toMatchObject({ id: 'li1', status: 'bought' });
    expect(next.stores[1]?.items[0]).toMatchObject({ qtyValue: 3 });
  });

  it('storeId == current store is an intra-store no-op for the store (fields still apply)', () => {
    const b = board([store('s1', { items: [row('li1', { categoryId: 'c1' })] })]);
    const next = applyListItemPatch(b, 'li1', { storeId: 's1', note: 'x' });
    expect(ids(next, 's1')).toEqual(['li1']);
    expect(next.stores[0]?.items[0]?.note).toBe('x');
  });

  it('an unknown target store leaves the board alone (the refetch carries truth)', () => {
    const b = board([store('s1', { items: [row('li1')] })]);
    const next = applyListItemPatch(b, 'li1', { storeId: 'ghost' });
    expect(next).toEqual(b);
  });

  it('intra-store category change repositions the row into the target group', () => {
    const b = board([
      store('s1', {
        items: [
          row('a', { itemId: 'x', categoryId: 'c1' }),
          row('li1', { itemId: 'milk', categoryId: 'c1' }),
          row('b', { itemId: 'y', categoryId: 'c2' }),
        ],
      }),
    ]);
    const next = applyListItemPatch(b, 'li1', { categoryId: 'c2' });
    expect(ids(next, 's1')).toEqual(['a', 'b', 'li1']);
    expect(next.stores[0]?.items[2]?.categoryId).toBe('c2');
  });

  it('intra-store category change to an unseen category appends (refetch fixes the group order)', () => {
    const b = board([
      store('s1', { items: [row('li1', { itemId: 'milk', categoryId: 'c1' })] }),
    ]);
    const next = applyListItemPatch(b, 'li1', { categoryId: 'c9' });
    expect(ids(next, 's1')).toEqual(['li1']);
    expect(next.stores[0]?.items[0]?.categoryId).toBe('c9');
  });

  it('intra-store category move to uncategorized appends at the end (null group is last)', () => {
    const b = board([
      store('s1', {
        items: [
          row('a', { itemId: 'x', categoryId: null }),
          row('li1', { itemId: 'milk', categoryId: 'c1' }),
        ],
      }),
    ]);
    const next = applyListItemPatch(b, 'li1', { categoryId: null });
    expect(ids(next, 's1')).toEqual(['a', 'li1']);
  });

  it('a non-move patch still applies fields in place', () => {
    const b = board([store('s1', { items: [row('li1', { qtyValue: 2 })] })]);
    const next = applyListItemPatch(b, 'li1', { qtyValue: 4, status: 'bought' });
    expect(next.stores[0]?.items[0]).toMatchObject({ id: 'li1', qtyValue: 4, status: 'bought' });
    expect(next.stores[0]?.counts).toEqual({ total: 1, bought: 1 });
  });
});
