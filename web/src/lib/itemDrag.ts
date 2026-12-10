/** Pure drop-target logic for the board's long-press drag-move (post-1.0
 *  batch, ADR-0008). No DOM, no React — unit-testable per §19. The gesture
 *  controller lives in `useItemDrag.ts`; the optimistic cache mirror in
 *  `api/cache.ts`. */

import type { BoardResponse, ListItemDto, PatchListItemRequest } from '@kirana/shared';

/** Long-press hold (ms) before a row drag starts. The hold is what keeps
 *  scroll and tap intact: release or movement before it fires is a tap or
 *  a scroll, never a drag. */
export const HOLD_MS = 350;

/** Pointer travel (px) before activation that cancels drag-start — the user
 *  is scrolling, not dragging. */
export const SLOP_PX = 10;

/** A registered drop zone on the board (the `data-dnd*` attributes
 *  StoreCard renders on store cards and category sections). */
export type DropZone =
  | { readonly kind: 'store'; readonly storeId: string }
  | { readonly kind: 'category'; readonly storeId: string; readonly categoryId: string | null };

export function zoneKey(zone: DropZone): string {
  return zone.kind === 'store'
    ? `store:${zone.storeId}`
    : `category:${zone.storeId}:${zone.categoryId ?? 'uncategorized'}`;
}

/** The part of a DOM node zone resolution needs — `Element` satisfies it
 *  structurally, and tests can fake the nesting without a DOM (§19). */
export interface ZoneNode {
  readonly getAttribute: (name: string) => string | null;
  readonly parentElement: ZoneNode | null;
}

/** The nearest drop zone at or above `el` — a row's own category section
 *  counts, and so does the store card around it. */
export function parseDropZone(el: ZoneNode | null | undefined): DropZone | undefined {
  for (let node = el ?? null; node !== null; node = node.parentElement) {
    const kind = node.getAttribute('data-dnd');
    if (kind === null) continue;
    const storeId = node.getAttribute('data-dnd-store');
    if (storeId === null) continue;
    if (kind === 'store') return { kind: 'store', storeId };
    if (kind === 'category') {
      const raw = node.getAttribute('data-dnd-category');
      return { kind: 'category', storeId, categoryId: raw === null || raw === '' ? null : raw };
    }
  }
  return undefined;
}

export interface DragOrigin {
  readonly storeId: string;
  readonly item: ListItemDto;
}

/** The PATCH body for a drop, or `undefined` when the drop changes nothing
 *  (released outside every zone, or back on the row's own category).
 *
 *  Positioning: drops land at the END of the target category group. The dto
 *  carries no sort_order (BACKLOG tracks the contract addition that would
 *  enable §6.8 midpoint inserts), so the client cannot compute a midpoint:
 *  - cross-store drops omit `sortOrder` — the server defaults to the target
 *    store's end (ADR-0008 decision 4), which is the group's end;
 *  - intra-store category moves send a best-effort end-of-store value: the
 *    row's stored sort_order would otherwise carry over and land it
 *    mid-group. Worst case the row lands elsewhere inside the SAME category
 *    — never the wrong category or store.
 *  Dropping on another store's card keeps the row's category (household-
 *  scoped, carries across stores per ADR-0008 decision 4); dropping on a
 *  category — in any store — sets it explicitly. */
export function movePatchForDrop(
  origin: DragOrigin,
  zone: DropZone | undefined,
  targetItemCount: number,
): PatchListItemRequest | undefined {
  if (zone === undefined) return undefined;
  const sameStore = zone.storeId === origin.storeId;
  const categoryId = zone.kind === 'category' ? zone.categoryId : origin.item.categoryId;
  if (sameStore && categoryId === origin.item.categoryId) return undefined;
  if (sameStore) return { categoryId, sortOrder: targetItemCount + 1 };
  return zone.kind === 'category'
    ? { storeId: zone.storeId, categoryId: zone.categoryId }
    : { storeId: zone.storeId };
}

/** Live-region label of a drop target: the category name, "Uncategorized",
 *  or the store name (§8.10 deck). */
export function dropTargetLabel(board: BoardResponse | undefined, zone: DropZone): string {
  if (zone.kind === 'category') {
    if (zone.categoryId === null) return 'Uncategorized';
    const name = board?.categories.find((c) => c.id === zone.categoryId)?.name;
    return name ?? 'the category';
  }
  return board?.stores.find((s) => s.id === zone.storeId)?.name ?? 'the store';
}