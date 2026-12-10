import { describe, expect, it } from 'vitest';
import type { BoardResponse, ListItemDto } from '@kirana/shared';
import {
  dropTargetLabel,
  movePatchForDrop,
  parseDropZone,
  zoneKey,
  type DragOrigin,
  type ZoneNode,
} from './itemDrag.js';

/** Fake DOM nesting: a node with attributes and a parent chain. */
function node(attrs: Record<string, string>, parent: ZoneNode | null = null): ZoneNode {
  return {
    getAttribute: (name) => attrs[name] ?? null,
    parentElement: parent,
  };
}

const categorySection = (storeId: string, categoryId: string | null, parent: ZoneNode | null = null): ZoneNode =>
  node(
    {
      'data-dnd': 'category',
      'data-dnd-store': storeId,
      'data-dnd-category': categoryId ?? '',
    },
    parent,
  );

const storeSection = (storeId: string): ZoneNode =>
  node({ 'data-dnd': 'store', 'data-dnd-store': storeId });

const row = (id: string, overrides: Partial<ListItemDto> = {}): ListItemDto => ({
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

describe('parseDropZone', () => {
  it('finds the category zone on the element itself', () => {
    const zone = categorySection('s1', 'c1');
    expect(parseDropZone(zone)).toEqual({ kind: 'category', storeId: 's1', categoryId: 'c1' });
  });

  it('walks up from a row inside the category section', () => {
    const section = categorySection('s1', 'c1');
    const li = node({}, section);
    const button = node({}, li);
    expect(parseDropZone(button)).toEqual({ kind: 'category', storeId: 's1', categoryId: 'c1' });
  });

  it('maps an empty data-dnd-category to the uncategorized (null) group', () => {
    expect(parseDropZone(categorySection('s1', null))).toEqual({
      kind: 'category',
      storeId: 's1',
      categoryId: null,
    });
  });

  it('falls through to the store card zone (header areas have no category section)', () => {
    const card = storeSection('s1');
    const header = node({}, card);
    expect(parseDropZone(header)).toEqual({ kind: 'store', storeId: 's1' });
  });

  it('prefers the nearest zone: a category section nested in a store card', () => {
    const card = storeSection('s1');
    const section = categorySection('s1', 'c1', card);
    expect(parseDropZone(section)).toEqual({ kind: 'category', storeId: 's1', categoryId: 'c1' });
  });

  it('returns undefined outside every zone', () => {
    expect(parseDropZone(node({}, null))).toBeUndefined();
    expect(parseDropZone(null)).toBeUndefined();
    expect(parseDropZone(undefined)).toBeUndefined();
  });

  it('ignores data-dnd attributes without a store id', () => {
    expect(parseDropZone(node({ 'data-dnd': 'category' }))).toBeUndefined();
  });
});

describe('zoneKey', () => {
  it('distinguishes store zones, categories, and uncategorized', () => {
    const storeZone = { kind: 'store', storeId: 's1' } as const;
    const catZone = { kind: 'category', storeId: 's1', categoryId: 'c1' } as const;
    const nullZone = { kind: 'category', storeId: 's1', categoryId: null } as const;
    const otherStore = { kind: 'category', storeId: 's2', categoryId: 'c1' } as const;
    expect(new Set([zoneKey(storeZone), zoneKey(catZone), zoneKey(nullZone), zoneKey(otherStore)]).size).toBe(4);
    expect(zoneKey(storeZone)).toBe(zoneKey(storeZone));
  });
});

describe('movePatchForDrop', () => {
  const origin: DragOrigin = { storeId: 's1', item: row('li1', { categoryId: 'c1' }) };

  it('no zone → no patch', () => {
    expect(movePatchForDrop(origin, undefined, 5)).toBeUndefined();
  });

  it('same store, same category → no patch (no-op drop)', () => {
    expect(movePatchForDrop(origin, { kind: 'category', storeId: 's1', categoryId: 'c1' }, 5)).toBeUndefined();
    expect(movePatchForDrop(origin, { kind: 'store', storeId: 's1' }, 5)).toBeUndefined();
  });

  it('same store, uncategorized row dropped on uncategorized → no patch', () => {
    const unc: DragOrigin = { storeId: 's1', item: row('li1', { categoryId: null }) };
    expect(
      movePatchForDrop(unc, { kind: 'category', storeId: 's1', categoryId: null }, 5),
    ).toBeUndefined();
  });

  it('same store, different category → categoryId + best-effort end-of-store sortOrder', () => {
    expect(movePatchForDrop(origin, { kind: 'category', storeId: 's1', categoryId: 'c2' }, 5)).toEqual({
      categoryId: 'c2',
      sortOrder: 6,
    });
  });

  it('cross-store onto a category → storeId + categoryId, no sortOrder (server end default)', () => {
    expect(
      movePatchForDrop(origin, { kind: 'category', storeId: 's2', categoryId: 'c2' }, 5),
    ).toEqual({ storeId: 's2', categoryId: 'c2' });
  });

  it('cross-store onto a store card keeps the category (carried by the server)', () => {
    expect(movePatchForDrop(origin, { kind: 'store', storeId: 's2' }, 5)).toEqual({ storeId: 's2' });
  });

  it('cross-store onto uncategorized clears the category explicitly', () => {
    expect(
      movePatchForDrop(origin, { kind: 'category', storeId: 's2', categoryId: null }, 5),
    ).toEqual({ storeId: 's2', categoryId: null });
  });
});

describe('dropTargetLabel', () => {
  const board = {
    revision: 1,
    household: { id: 'hh', name: 'Home' },
    me: { id: 'm1', displayName: 'Alex', color: '#4F46E5' },
    members: [],
    categories: [
      { id: 'c1', name: 'Produce', scope: 'grocery', icon: null, color: null, sortOrder: 0 },
    ],
    stores: [
      {
        id: 's2',
        name: 'Indian Store',
        iconKind: 'emoji',
        iconRef: null,
        status: 'active',
        categoryOrder: [],
        sortOrder: 0,
        counts: { total: 0, bought: 0 },
        items: [],
      },
    ],
    catalog: [],
  } satisfies BoardResponse;

  it('labels categories, the uncategorized group, and stores', () => {
    expect(dropTargetLabel(board, { kind: 'category', storeId: 's1', categoryId: 'c1' })).toBe('Produce');
    expect(dropTargetLabel(board, { kind: 'category', storeId: 's1', categoryId: null })).toBe('Uncategorized');
    expect(dropTargetLabel(board, { kind: 'store', storeId: 's2' })).toBe('Indian Store');
  });

  it('falls back gracefully without a board', () => {
    expect(dropTargetLabel(undefined, { kind: 'category', storeId: 's1', categoryId: 'c1' })).toBe('the category');
    expect(dropTargetLabel(undefined, { kind: 'store', storeId: 's2' })).toBe('the store');
  });
});