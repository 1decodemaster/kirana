import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Plus } from 'lucide-react';
import type {
  AddListItemRequest,
  BoardResponse,
  ListItemDto,
  PatchListItemRequest,
  StoreDto,
} from '@kirana/shared';
import {
  useAddListItem,
  useBoard,
  useBulkCheck,
  useClearBought,
  useCreateItem,
  useCreateStore,
  useDeleteListItem,
  useDeleteStore,
  usePatchListItem,
  useStoreAction,
  useUpdateStore,
} from '../api/queries';
import { findItem } from '../api/cache';
import { StoreCard } from '../components/StoreCard';
import { ConfirmSheet } from '../components/Sheet';
import { MenuSheet } from '../components/MenuSheet';
import { StoreFormSheet, type StoreFormValues } from '../components/StoreFormSheet';
import { AddItemSheet } from '../components/AddItemSheet';
import { UndoToast } from '../components/UndoToast';
import { dismissAddCoachMark, isAddCoachMarkDismissed } from '../lib/coachmark';
import { dropTargetLabel } from '../lib/itemDrag';
import { useItemDrag } from '../lib/useItemDrag';
import { qtyText } from '../lib/format';
import { cn } from '../lib/utils';

const EXPANDED_KEY = 'kirana.expanded-stores';
const ARCHIVED_OPEN_KEY = 'kirana.archived-open';

interface UndoState {
  readonly message: string;
  readonly undo: () => void;
}

interface SheetState {
  readonly kind:
    | 'add-store'
    | 'rename-store'
    | 'item-menu'
    | 'store-menu'
    | 'delete-item'
    | 'delete-store'
    | 'pick-store'
    | 'add-item'
    | 'move-item';
  readonly storeId?: string;
  readonly itemId?: string;
}

type Banner = { readonly message: string } | null;

function readExpandedMap(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(EXPANDED_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const entries = Object.entries(parsed).filter(
      (entry): entry is [string, boolean] => typeof entry[1] === 'boolean',
    );
    return Object.fromEntries(entries);
  } catch {
    return {};
  }
}

function readArchivedOpen(): boolean {
  return localStorage.getItem(ARCHIVED_OPEN_KEY) === '1';
}

export function Home(): React.JSX.Element {
  const navigate = useNavigate();
  const board = useBoard();
  const patchItem = usePatchListItem();
  const bulkCheck = useBulkCheck();
  const clearBought = useClearBought();
  const deleteListItem = useDeleteListItem();
  const createStore = useCreateStore();
  const updateStore = useUpdateStore();
  const doneStore = useStoreAction('done');
  const reopenStore = useStoreAction('reopen');
  const deleteStore = useDeleteStore();
  const addListItem = useAddListItem();
  const createItem = useCreateItem();

  const [expandedMap, setExpandedMap] = useReducer(
    (map: Record<string, boolean>, action: { id: string; expanded: boolean }): Record<string, boolean> => {
      const next = { ...map, [action.id]: action.expanded };
      localStorage.setItem(EXPANDED_KEY, JSON.stringify(next));
      return next;
    },
    undefined,
    readExpandedMap,
  );
  const [archivedOpen, setArchivedOpen] = useReducer(
    (_open: boolean, next: boolean): boolean => {
      localStorage.setItem(ARCHIVED_OPEN_KEY, next ? '1' : '0');
      return next;
    },
    undefined,
    readArchivedOpen,
  );

  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [undo, setUndo] = useState<UndoState | null>(null);
  // The + FAB slides off the right edge at the bottom of the page so it never
  // covers the Archived section (user-reported overlap).
  const [fabHidden, setFabHidden] = useState(false);
  // §8.9 step 6: the coach-mark shows until the first add on an empty board.
  const [coachDismissed, setCoachDismissed] = useState(() => isAddCoachMarkDismissed(window.localStorage));

  useEffect(() => {
    let raf = 0;
    const evaluate = (): void => {
      const doc = document.documentElement;
      const maxScroll = doc.scrollHeight - window.innerHeight;
      setFabHidden(maxScroll > 0 && window.scrollY >= maxScroll - 24);
    };
    const onScroll = (): void => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(evaluate);
    };
    evaluate();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);

  const onMutationError = useCallback((error: unknown): void => {
    setBanner({
      message: error instanceof Error ? error.message : 'Something went wrong. Try again.',
    });
  }, []);

  const addItem = useCallback(
    (input: { storeId: string; body: AddListItemRequest; displayName: string }) => {
      addListItem.mutate(input, {
        onError: onMutationError,
        // §8.9 step 6: the `+` coach-mark is dismissed forever after the
        // first successful add.
        onSuccess: () => {
          dismissAddCoachMark(window.localStorage);
          setCoachDismissed(true);
        },
      });
    },
    [addListItem, onMutationError],
  );

  // Long-press drag-move (ADR-0008): the controller reads the board through
  // a ref so the options stay stable across the early returns below and a
  // mid-drag refetch never leaves a drop working from stale counts.
  const dragBoardRef = useRef<BoardResponse | undefined>(undefined);
  const drag = useItemDrag({
    storeItemCount: (storeId) =>
      dragBoardRef.current?.stores.find((s) => s.id === storeId)?.items.length ?? 0,
    targetLabel: (zone) => dropTargetLabel(dragBoardRef.current, zone),
    onDrop: (origin, patch) => {
      patchItem.mutate({ id: origin.item.id, patch }, { onError: onMutationError });
    },
  });
  useEffect(() => {
    dragBoardRef.current = board.data;
  });

  if (board.isPending) {
    return (
      <div className="p-4">
        <SkeletonHeader />
        <div className="mt-4 flex flex-col gap-3" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-card bg-border/60" />
          ))}
        </div>
      </div>
    );
  }

  if (board.isError || board.data === undefined) {
    return (
      <div className="p-4">
        <h1 className="text-store font-semibold">Home</h1>
        <div role="alert" className="mt-4 rounded-card border border-border bg-surface p-4">
          <p className="text-item">
            {board.error instanceof Error ? board.error.message : 'Could not load the board.'}
          </p>
          <button
            type="button"
            onClick={() => void board.refetch()}
            className="mt-3 min-h-11 rounded-chip bg-accent px-4 font-semibold text-accent-fg hover:bg-accent/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const data = board.data;
  const categoriesById = new Map(data.categories.map((c) => [c.id, c]));
  const activeStores = data.stores.filter((s) => s.status === 'active');
  const doneOrArchived = data.stores.filter((s) => s.status !== 'active');
  const emptyBoard = data.stores.length === 0;

  const isExpanded = (store: StoreDto): boolean => {
    const explicit = expandedMap[store.id];
    if (explicit !== undefined) return explicit;
    // §8.3: fully-bought stores auto-collapse; everything else starts open.
    const active = store.counts.total - store.counts.bought;
    return active > 0 || store.counts.total === 0;
  };

  const toggleItem = (item: ListItemDto): void => {
    patchItem.mutate(
      { id: item.id, patch: { status: item.status === 'bought' ? 'active' : 'bought' } },
      { onError: onMutationError },
    );
  };

  const toggleStore = (storeId: string): void => {
    const store = data.stores.find((s) => s.id === storeId);
    if (store === undefined) return;
    setExpandedMap({ id: storeId, expanded: !isExpanded(store) });
  };

  const sheetStore = sheet?.storeId !== undefined ? data.stores.find((s) => s.id === sheet.storeId) : undefined;
  const sheetItem =
    sheet?.itemId !== undefined
      ? data.stores.flatMap((s) => s.items).find((i) => i.id === sheet.itemId)
      : undefined;

  const archiveStore = (storeId: string): void => {
    updateStore.mutate({ id: storeId, patch: { status: 'archived' } }, { onError: onMutationError });
  };

  const storeMenuActions =
    sheetStore === undefined
      ? []
      : ([
          {
            label: 'Shop here',
            onSelect: () => navigate(`/store/${sheetStore.id}`),
          },
          {
            label: 'Rename…',
            onSelect: () => setSheet({ kind: 'rename-store', storeId: sheetStore.id }),
          },
          ...(sheetStore.status !== 'active'
            ? [
                {
                  label: 'Restore',
                  onSelect: () => reopenStore.mutate(sheetStore.id, { onError: onMutationError }),
                },
              ]
            : []),
          ...(sheetStore.status !== 'archived'
            ? [
                {
                  label: 'Archive',
                  disabled: sheetStore.counts.total - sheetStore.counts.bought > 0,
                  onSelect: () => archiveStore(sheetStore.id),
                },
              ]
            : []),
          {
            label: 'Delete store…',
            destructive: true,
            onSelect: () => setSheet({ kind: 'delete-store', storeId: sheetStore.id }),
          },
        ] as const);

  // "Move to…" (ADR-0008): the drag-free equivalent. The row's checkbox owns
  // Space/Enter (§8.8), so a grab-and-arrows gesture can't hang off the row
  // itself — the menu is the keyboard-operable path (BACKLOG: "move must be
  // operable without drag") and the escape hatch when a drag isn't handy.
  // Targets mirror what the drag can reach: the categories present in the
  // row's own store, Uncategorized, and the other active stores (the row's
  // category carries across stores, ADR-0008 decision 4).
  const moveItemId = sheet?.kind === 'move-item' ? sheet.itemId : undefined;
  const moveItem =
    moveItemId === undefined
      ? undefined
      : (() => {
          const found = findItem(data, moveItemId);
          if (found === undefined) return undefined;
          const originRow = found.store.items[found.index];
          if (originRow === undefined) return undefined;
          const move = (patch: PatchListItemRequest, targetLabel: string): void => {
            drag.announce(`${originRow.name} moved to ${targetLabel}.`);
            patchItem.mutate({ id: originRow.id, patch }, { onError: onMutationError });
          };
          return { originRow, store: found.store, move };
        })();

  const moveItemActions =
    moveItem === undefined
      ? []
      : ([
          ...data.categories
            .filter((c) => moveItem.store.items.some((item) => item.categoryId === c.id))
            .map((c) => ({
              label: `${c.icon ?? ''} ${c.name}`.trim(),
              disabled: moveItem.originRow.categoryId === c.id,
              onSelect: () =>
                moveItem.move(
                  { categoryId: c.id, sortOrder: moveItem.store.items.length + 1 },
                  c.name,
                ),
            })),
          {
            label: 'Uncategorized',
            disabled: moveItem.originRow.categoryId === null,
            onSelect: () =>
              moveItem.move(
                { categoryId: null, sortOrder: moveItem.store.items.length + 1 },
                'Uncategorized',
              ),
          },
          ...data.stores
            .filter((s) => s.status === 'active' && s.id !== moveItem.store.id)
            .map((s) => ({
              label: `Move to ${s.iconRef ?? '🏬'} ${s.name}`,
              onSelect: () => moveItem.move({ storeId: s.id }, s.name),
            })),
        ] as const);

  return (
    <div className="p-4">
      <header className="flex items-center justify-between">
        <h1 className="text-store font-semibold">{data.household.name}</h1>
        <ul className="flex -space-x-1.5" aria-label={`${data.household.name} members`}>
          {data.members.map((member) => (
            <li key={member.id}>
              <span
                title={member.displayName}
                className="flex size-8 items-center justify-center rounded-pill border-2 border-surface text-tab font-semibold text-white"
                style={{ backgroundColor: member.color }}
              >
                {member.displayName.charAt(0).toUpperCase()}
                <span className="sr-only">{member.displayName}</span>
              </span>
            </li>
          ))}
        </ul>
      </header>

      {banner !== null && (
        <div
          role="alert"
          className="mt-3 flex items-center gap-2 rounded-card border border-danger/40 bg-danger/10 px-3 py-2"
        >
          <p className="flex-1 text-item">{banner.message}</p>
          <button
            type="button"
            onClick={() => setBanner(null)}
            aria-label="Dismiss message"
            className="flex size-11 items-center justify-center rounded-chip text-muted hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
          >
            ✕
          </button>
        </div>
      )}

      {emptyBoard ? (
        <div className="mt-6 rounded-card border border-border bg-surface p-6 text-center">
          <p className="text-item">No stores yet. Add the places you shop.</p>
          <button
            type="button"
            onClick={() => setSheet({ kind: 'add-store' })}
            className="mt-4 min-h-11 w-full rounded-chip bg-accent px-4 font-semibold text-accent-fg hover:bg-accent/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Add your first store
          </button>
        </div>
      ) : (
        <>
          <div className="mt-4 flex flex-col gap-3">
            {activeStores.map((store) => (
              <StoreCard
                key={store.id}
                store={store}
                categoriesById={categoriesById}
                expanded={isExpanded(store)}
                onToggleExpanded={toggleStore}
                onToggleItem={toggleItem}
                onItemMenu={(item) => setSheet({ kind: 'item-menu', itemId: item.id })}
                onClearBought={(storeId) =>
                  clearBought.mutate(storeId, {
                    onSuccess: (result, _storeId, context) => {
                      if (result.cleared > 0) {
                        const undoIds = context?.undoIds ?? [];
                        setUndo({
                          message: `Cleared ${result.cleared} items`,
                          undo: () => {
                            bulkCheck.mutate(
                              { ids: undoIds, checked: true },
                              { onError: onMutationError },
                            );
                          },
                        });
                      }
                    },
                    onError: onMutationError,
                  })
                }
                onDone={(storeId) => doneStore.mutate(storeId, { onError: onMutationError })}
                onArchive={(storeId) => doneStore.mutate(storeId, { onError: onMutationError })}
                onStoreMenu={(storeId) => setSheet({ kind: 'store-menu', storeId })}
                pending={doneStore.isPending && doneStore.variables === store.id}
                drag={drag}
              />
            ))}
          </div>

          {doneOrArchived.length > 0 && (
            <section className="mt-4" aria-label="Archived">
              <button
                type="button"
                aria-expanded={archivedOpen}
                onClick={() => setArchivedOpen(!archivedOpen)}
                className="flex min-h-11 w-full items-center justify-between rounded-chip px-3 text-store font-semibold text-muted hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
              >
                <span>Archived ({doneOrArchived.length})</span>
                <span aria-hidden="true">{archivedOpen ? '▾' : '▸'}</span>
              </button>
              {archivedOpen && (
                <div className="mt-2 flex flex-col gap-3">
                  {doneOrArchived.map((store) => (
                    <StoreCard
                      key={store.id}
                      store={store}
                      categoriesById={categoriesById}
                      expanded={false}
                      onToggleExpanded={toggleStore}
                      onToggleItem={toggleItem}
                      onItemMenu={(item) => setSheet({ kind: 'item-menu', itemId: item.id })}
                      onClearBought={(storeId) =>
                        clearBought.mutate(storeId, { onError: onMutationError })
                      }
                      onDone={(storeId) => doneStore.mutate(storeId, { onError: onMutationError })}
                      onArchive={(storeId) => doneStore.mutate(storeId, { onError: onMutationError })}
                      onStoreMenu={(storeId) => setSheet({ kind: 'store-menu', storeId })}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {!coachDismissed &&
        data.stores.every((store) => store.counts.total === 0) &&
        data.stores.length > 0 && (
          <div
            role="status"
            className="fixed bottom-36 right-4 z-30 max-w-48 rounded-card border border-border bg-surface px-3 py-2 text-item shadow-lg lg:bottom-24 lg:left-64 lg:right-auto"
          >
            Tap + to add your first item
          </div>
        )}

      <button
        type="button"
        aria-label="Add item"
        onClick={() => {
          // §8.3: with more than one active store, ask which one first.
          if (activeStores.length > 1) {
            setSheet({ kind: 'pick-store' });
          } else if (activeStores.length === 1) {
            const only = activeStores[0];
            if (only !== undefined) setSheet({ kind: 'add-item', storeId: only.id });
          } else {
            setSheet({ kind: 'add-store' });
          }
        }}
        className={cn(
          'fixed bottom-20 right-4 z-30 flex size-14 items-center justify-center rounded-pill bg-accent text-accent-fg shadow-lg hover:bg-accent/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:bottom-8 lg:left-64 lg:right-auto',
          // §8.2 motion: 150ms ease-out; prefers-reduced-motion zeroes it.
          'transition-[transform,opacity,visibility] duration-150 ease-out',
          fabHidden
            ? 'pointer-events-none invisible translate-x-[calc(100%+1rem)] opacity-0 lg:translate-x-0'
            : 'translate-x-0',
        )}
      >
        <Plus aria-hidden="true" className="size-7" />
      </button>

      <StoreFormSheet
        open={sheet?.kind === 'add-store'}
        onClose={() => setSheet(null)}
        title="Add store"
        submitLabel="Add store"
        pending={createStore.isPending}
        onSubmit={(values: StoreFormValues) => {
          createStore.mutate(
            { name: values.name, iconKind: 'emoji', iconRef: values.iconRef },
            {
              onSuccess: () => setSheet(null),
              onError: onMutationError,
            },
          );
        }}
      />

      <StoreFormSheet
        open={sheet?.kind === 'rename-store' && sheetStore !== undefined}
        onClose={() => setSheet(null)}
        title="Rename store"
        submitLabel="Save"
        initial={
          sheetStore !== undefined ? { name: sheetStore.name, iconRef: sheetStore.iconRef } : undefined
        }
        pending={updateStore.isPending}
        onSubmit={(values: StoreFormValues) => {
          if (sheet?.storeId === undefined) return;
          updateStore.mutate(
            {
              id: sheet.storeId,
              patch: { name: values.name, iconKind: 'emoji', iconRef: values.iconRef },
            },
            { onSuccess: () => setSheet(null), onError: onMutationError },
          );
        }}
      />

      <MenuSheet
        open={sheet?.kind === 'pick-store'}
        onClose={() => setSheet(null)}
        title="Add to which store?"
        actions={activeStores.map((store) => ({
          label: `${store.iconRef ?? '🏬'} ${store.name}`,
          onSelect: () => setSheet({ kind: 'add-item', storeId: store.id }),
        }))}
      />

      {sheet?.kind === 'add-item' && sheetStore !== undefined && (
        <AddItemSheet
          open
          onClose={() => setSheet(null)}
          store={sheetStore}
          board={data}
          categories={data.categories}
          pending={addListItem.isPending || createItem.isPending}
          onAdd={addItem}
          onCreateItem={(input) => createItem.mutateAsync(input)}
          onError={onMutationError}
        />
      )}

      <MenuSheet
        open={sheet?.kind === 'item-menu' && sheetItem !== undefined}
        onClose={() => setSheet(null)}
        title={sheetItem?.name ?? 'Item'}
        actions={[
          {
            label: 'Move to…',
            onSelect: () => setSheet({ kind: 'move-item', itemId: sheet?.itemId }),
          },
          {
            label: 'Remove from list…',
            destructive: true,
            onSelect: () => setSheet({ kind: 'delete-item', itemId: sheet?.itemId }),
          },
        ]}
      />

      <MenuSheet
        open={sheet?.kind === 'move-item' && moveItem !== undefined}
        onClose={() => setSheet(null)}
        title={moveItem === undefined ? 'Move' : `Move ${moveItem.originRow.name}`}
        actions={[...moveItemActions]}
      />

      <ConfirmSheet
        open={sheet?.kind === 'delete-item' && sheetItem !== undefined}
        onClose={() => setSheet(null)}
        title="Remove item"
        message={`Remove ${sheetItem?.name ?? 'this item'} from this list?`}
        confirmLabel="Remove"
        destructive
        onConfirm={() => {
          const item = sheetItem;
          if (sheet?.itemId === undefined || item === undefined) return;
          deleteListItem.mutate(item.id, {
            onSuccess: (result) => {
              setSheet(null);
              const undoToken = result.undoToken;
              setUndo({
                message: `Removed ${item.name}`,
                undo: () => {
                  const storeId = findItemStoreId(data, item.id);
                  if (storeId === undefined) return;
                  addListItem.mutate(
                    {
                      storeId,
                      body: { clientId: undoToken, itemId: item.itemId },
                      displayName: item.name,
                    },
                    { onError: onMutationError },
                  );
                },
              });
            },
            onError: onMutationError,
          });
        }}
      />

      <MenuSheet
        open={sheet?.kind === 'store-menu' && sheetStore !== undefined}
        onClose={() => setSheet(null)}
        title={sheetStore?.name ?? 'Store'}
        actions={[...storeMenuActions]}
      />

      <ConfirmSheet
        open={sheet?.kind === 'delete-store' && sheetStore !== undefined}
        onClose={() => setSheet(null)}
        title="Delete store"
        message={`Remove ${sheetStore?.name ?? 'this store'}? Its history stays in backups.`}
        confirmLabel="Remove"
        destructive
        onConfirm={() => {
          if (sheet?.storeId === undefined) return;
          deleteStore.mutate(sheet.storeId, {
            onSuccess: () => setSheet(null),
            onError: onMutationError,
          });
        }}
      />

      {drag.dragging !== null && (
        // The drag ghost: a fixed chip at the pointer (§8.10 has no deck
        // entry — it shows the row's own name/qty, aria-hidden because the
        // live region below carries the state). Positioned by the hook via
        // ghostRef; the inline transform is only the initial spot.
        <div
          ref={drag.ghostRef}
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-50"
          style={{ transform: `translate(${drag.dragging.x}px, ${drag.dragging.y}px)` }}
        >
          <div className="-translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-chip border border-accent bg-surface px-3 py-2 text-item font-medium shadow-lg">
            {drag.dragging.item.name}
            {qtyText(drag.dragging.item) !== '' && (
              <span className="ml-2 text-muted">{qtyText(drag.dragging.item)}</span>
            )}
          </div>
        </div>
      )}

      <p aria-live="polite" role="status" className="sr-only">
        {drag.live}
      </p>

      {undo !== null && (
        <UndoToast
          message={undo.message}
          onUndo={() => {
            undo.undo();
            setUndo(null);
          }}
          onExpire={() => setUndo(null)}
        />
      )}
    </div>
  );
}

function findItemStoreId(board: BoardResponse, listItemId: string): string | undefined {
  for (const store of board.stores) {
    if (store.items.some((item) => item.id === listItemId)) return store.id;
  }
  return undefined;
}

function SkeletonHeader(): React.JSX.Element {
  return (
    <div className="flex items-center justify-between" aria-hidden="true">
      <div className="h-6 w-24 animate-pulse rounded-chip bg-border/60" />
      <div className="h-8 w-16 animate-pulse rounded-pill bg-border/60" />
    </div>
  );
}
