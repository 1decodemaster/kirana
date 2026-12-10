import type {
  AddListItemRequest,
  BoardResponse,
  ListItemDto,
  PatchListItemRequest,
  StoreDto,
  UnitCode,
  UpdateStoreRequest,
} from '@kirana/shared';
import { mergeAddIntoRow } from '@kirana/shared';

/** Recompute §6.6 counts from a store's items (active+bought only). */
export function recount(store: StoreDto): StoreDto {
  let bought = 0;
  for (const item of store.items) {
    if (item.status === 'bought') bought += 1;
  }
  return { ...store, counts: { total: store.items.length, bought } };
}

function mapStore(
  board: BoardResponse,
  storeId: string,
  fn: (store: StoreDto) => StoreDto,
): BoardResponse {
  return {
    ...board,
    stores: board.stores.map((store) => (store.id === storeId ? fn(store) : store)),
  };
}

export function findItem(
  board: BoardResponse | undefined,
  listItemId: string,
): { store: StoreDto; index: number } | undefined {
  if (board === undefined) return undefined;
  for (const store of board.stores) {
    const index = store.items.findIndex((item) => item.id === listItemId);
    if (index >= 0) return { store, index };
  }
  return undefined;
}

export function applyListItemPatch(
  board: BoardResponse,
  listItemId: string,
  patch: PatchListItemRequest,
): BoardResponse {
  const found = findItem(board, listItemId);
  if (found === undefined) return board;
  const row = found.store.items[found.index];
  if (row === undefined) return board;

  // ADR-0008 cross-store move: the row leaves the source store and lands in
  // the target — folded into the target's active row for the same item
  // (merge path) or inserted at the group's end (simple path). `storeId`
  // equal to the current store falls through to the intra-store path,
  // mirroring the server's retry-convergence rule (decision 3).
  if (patch.storeId !== undefined && patch.storeId !== found.store.id) {
    return applyCrossStoreMove(board, found.store, found.index, row, patch);
  }

  let items = found.store.items.map((item, i) =>
    i === found.index
      ? {
          ...item,
          ...(patch.qtyValue !== undefined ? { qtyValue: patch.qtyValue } : {}),
          ...(patch.unitCode !== undefined ? { unitCode: patch.unitCode } : {}),
          ...(patch.categoryId !== undefined ? { categoryId: patch.categoryId } : {}),
          ...(patch.note !== undefined ? { note: patch.note } : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
        }
      : item,
  );
  // A category change also repositions the row: the board groups by
  // consecutive categoryId, so the optimistic array must match §6.8 or the
  // row renders under the wrong header until the refetch lands.
  const categoryChanged = patch.categoryId !== undefined && patch.categoryId !== row.categoryId;
  if (categoryChanged) {
    const moved = items[found.index];
    if (moved !== undefined) {
      const rest = items.filter((_, i) => i !== found.index);
      rest.splice(groupInsertIndex(rest, moved), 0, moved);
      items = rest;
    }
  }
  return mapStore(board, found.store.id, (store) => recount({ ...store, items }));
}

/** The row's final position within `items` (the row itself excluded): after
 *  the last row of its category group. §6.8 ranks active before bought
 *  within a group, so an active moved row lands after the group's active
 *  rows; a bought moved row lands after the group entirely. A group new to
 *  the store appends at the end (uncategorized is genuinely last). The
 *  onSettled refetch replaces the approximation with the server's order. */
function groupInsertIndex(items: readonly ListItemDto[], moved: ListItemDto): number {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item === undefined || item.categoryId !== moved.categoryId) continue;
    if (moved.status === 'active' && item.status !== 'active') continue;
    return i + 1;
  }
  return items.length;
}

function applyCrossStoreMove(
  board: BoardResponse,
  source: StoreDto,
  sourceIndex: number,
  row: ListItemDto,
  patch: PatchListItemRequest,
): BoardResponse {
  const target = board.stores.find((s) => s.id === patch.storeId);
  // Unknown target (stale board): leave the cache alone — the refetch the
  // mutation settles into carries the server's truth.
  if (target === undefined) return board;
  const sourceItems = source.items.filter((_, i) => i !== sourceIndex);

  // Decision 6 as amended (lane-A gate F1): the LANDING status governs
  // merge eligibility — mirror the server exactly, or the optimistic view
  // flashes a second row the refetch would immediately collapse.
  const landingStatus = patch.status ?? row.status;
  const survivor =
    landingStatus === 'active'
      ? target.items.find((item) => item.itemId === row.itemId && item.status === 'active')
      : undefined;

  let targetItems: ListItemDto[];
  if (survivor !== undefined) {
    // Merge path: incoming = the source row's fields with request-explicit
    // overrides winning (the server's mergeListItemMove construction, same
    // shared rule — the cache must not reimplement it differently). The
    // survivor keeps its id and position; the source row is gone. Q1
    // (owner): silent — no confirm/undo affordance in front of this.
    const merged = mergeAddIntoRow(survivor, {
      clientId: row.id,
      itemId: row.itemId,
      qtyValue: patch.qtyValue !== undefined ? patch.qtyValue : (row.qtyValue ?? undefined),
      unitCode: patch.unitCode !== undefined ? patch.unitCode : row.unitCode,
      note: patch.note !== undefined ? patch.note : row.note,
      categoryId: patch.categoryId !== undefined ? patch.categoryId : row.categoryId,
      // mergeAddIntoRow reads only qty/unit/note/category. AddListItemRequest
      // types unitCode/categoryId add-path-narrow (enum / non-null uuid); the
      // move path passes the source row's values through — a source-null unit
      // is its own value and a null source category replaces the target's
      // (ADR-0008 decision 5, as pinned in the server's mergeListItemMove,
      // which confines the same cast to the same construction).
    } as AddListItemRequest);
    targetItems = target.items.map((item) => (item.id === survivor.id ? merged : item));
  } else {
    // Simple path: the row lands as-is at the target group's end (the
    // server defaults sortOrder to the target store's max + 1 when the
    // drop omitted it).
    const moved: ListItemDto = {
      ...row,
      ...(patch.qtyValue !== undefined ? { qtyValue: patch.qtyValue } : {}),
      ...(patch.unitCode !== undefined ? { unitCode: patch.unitCode } : {}),
      ...(patch.categoryId !== undefined ? { categoryId: patch.categoryId } : {}),
      ...(patch.note !== undefined ? { note: patch.note } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
    };
    targetItems = [...target.items];
    targetItems.splice(groupInsertIndex(targetItems, moved), 0, moved);
  }

  return {
    ...board,
    stores: board.stores.map((store) => {
      if (store.id === source.id) return recount({ ...store, items: sourceItems });
      if (store.id === target.id) return recount({ ...store, items: targetItems });
      return store;
    }),
  };
}

export function applyBulkCheck(
  board: BoardResponse,
  ids: readonly string[],
  checked: boolean,
): BoardResponse {
  const idSet = new Set(ids);
  return {
    ...board,
    stores: board.stores.map((store) =>
      recount({
        ...store,
        items: store.items.map((item) =>
          idSet.has(item.id) ? { ...item, status: checked ? 'bought' : 'active' } : item,
        ),
      }),
    ),
  };
}

export function boughtIdsInStore(board: BoardResponse | undefined, storeId: string): string[] {
  if (board === undefined) return [];
  const store = board.stores.find((s) => s.id === storeId);
  if (store === undefined) return [];
  return store.items.filter((item) => item.status === 'bought').map((item) => item.id);
}

export function applyClearBought(board: BoardResponse, storeId: string): BoardResponse {
  return mapStore(board, storeId, (store) =>
    recount({ ...store, items: store.items.filter((item) => item.status !== 'bought') }),
  );
}

export function applyListItemDelete(board: BoardResponse, listItemId: string): BoardResponse {
  const found = findItem(board, listItemId);
  if (found === undefined) return board;
  return mapStore(board, found.store.id, (store) =>
    recount({ ...store, items: store.items.filter((item) => item.id !== listItemId) }),
  );
}

/** Optimistic append for the add-item sheet: a placeholder row keyed by the
 * clientId; the onSettled board refetch replaces it with the real row. */
export function applyListItemAdd(
  board: BoardResponse,
  storeId: string,
  optimistic: {
    clientId: string;
    itemId?: string;
    name: string;
    qtyValue: number | null;
    unitCode: UnitCode | null;
    categoryId: string | null;
    note?: string | null;
  },
): BoardResponse {
  return mapStore(board, storeId, (store) => {
    // ADR-0007: the server folds the add into the store's existing active
    // row for the item — mirror that optimistically so the view never
    // flashes a second row. Match by itemId when the sheet adds a picked
    // suggestion; by name otherwise (free-text adds that resolve to an
    // existing item).
    const index = store.items.findIndex(
      (item) =>
        item.status === 'active' &&
        (optimistic.itemId !== undefined
          ? item.itemId === optimistic.itemId
          : item.name.toLowerCase() === optimistic.name.trim().toLowerCase()),
    );
    if (index >= 0) {
      const existing = store.items[index];
      if (existing !== undefined) {
        const merged = mergeAddIntoRow(existing, {
          clientId: optimistic.clientId,
          qtyValue: optimistic.qtyValue ?? undefined,
          unitCode: optimistic.unitCode ?? undefined,
          categoryId: optimistic.categoryId ?? undefined,
          note: optimistic.note,
        });
        const items = [...store.items];
        items[index] = merged;
        return recount({ ...store, items });
      }
    }
    const placeholder: ListItemDto = {
      id: `pending:${optimistic.clientId}`,
      itemId: 'pending',
      name: optimistic.name,
      qtyValue: optimistic.qtyValue,
      unitCode: optimistic.unitCode,
      categoryId: optimistic.categoryId,
      status: 'active',
      note: null,
      addedBy: null,
      updatedAt: 0,
    };
    return recount({ ...store, items: [...store.items, placeholder] });
  });
}

export function applyStorePatch(
  board: BoardResponse,
  storeId: string,
  patch: UpdateStoreRequest,
): BoardResponse {
  return mapStore(board, storeId, (store) => ({
    ...store,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.iconKind !== undefined ? { iconKind: patch.iconKind } : {}),
    ...(patch.iconRef !== undefined ? { iconRef: patch.iconRef } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.categoryOrder !== undefined ? { categoryOrder: patch.categoryOrder } : {}),
    ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
  }));
}

/** Optimistic reorder of the board's store list to match the committed
 *  order; every store's sortOrder is renumbered to match its position. */
export function applyStoreOrder(board: BoardResponse, orderedIds: readonly string[]): BoardResponse {
  const position = new Map(orderedIds.map((id, index) => [id, index]));
  const reordered = [...board.stores].sort(
    (a, b) => (position.get(a.id) ?? Infinity) - (position.get(b.id) ?? Infinity),
  );
  return {
    ...board,
    stores: reordered.map((store, index) => ({
      ...store,
      sortOrder: position.get(store.id) === undefined ? store.sortOrder : index * 10,
    })),
  };
}

/** Optimistic category sortOrder renumber after a drag commit; the board's
 *  categories array keeps its shape (consumers sort by sortOrder). */
export function applyCategorySortOrder(
  board: BoardResponse,
  orderedIds: readonly string[],
): BoardResponse {
  const sortOrder = new Map(orderedIds.map((id, index) => [id, index * 10]));
  return {
    ...board,
    categories: board.categories.map((c) =>
      sortOrder.has(c.id) ? { ...c, sortOrder: sortOrder.get(c.id) ?? c.sortOrder } : c,
    ),
  };
}

export function applyStoreDelete(board: BoardResponse, storeId: string): BoardResponse {
  return { ...board, stores: board.stores.filter((store) => store.id !== storeId) };
}

export function applyStoreUpsert(board: BoardResponse, store: StoreDto): BoardResponse {
  const exists = board.stores.some((s) => s.id === store.id);
  return {
    ...board,
    stores: exists
      ? board.stores.map((s) => (s.id === store.id ? store : s))
      : [...board.stores, store],
  };
}
