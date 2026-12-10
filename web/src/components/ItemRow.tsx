import { MoreHorizontal } from 'lucide-react';
import type { ListItemDto } from '@kirana/shared';
import { itemAriaLabel, qtyText } from '../lib/format';
import { cn } from '../lib/utils';

export interface ItemRowDrag {
  /** This row is the one being dragged (dimmed; the ghost follows the pointer). */
  readonly dragging: boolean;
  /** Pointer-down on the row → the controller starts its hold timer. */
  readonly onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => void;
  /** Swallow the click that follows an activated drag (no toggle). */
  readonly consumeDragClick: () => boolean;
  /** A drag is live (suppresses the long-press context menu). */
  readonly isDragActive: () => boolean;
}

interface ItemRowProps {
  readonly item: ListItemDto;
  readonly categoryName: string | undefined;
  readonly onToggle: (item: ListItemDto) => void;
  readonly onMenu: (item: ListItemDto) => void;
  /** Long-press drag-move wiring (post-1.0 batch, ADR-0008); absent where
   *  moves are not offered (Shop Mode rows are not movable). */
  readonly drag?: ItemRowDrag;
}

/** §8.8: real checkbox button with aria-checked, icon + strikethrough for the
 *  checked state, 44px targets, visible focus. The row body doubles as the
 *  drag origin: a ~350ms hold picks the row up, a tap still toggles. */
export function ItemRow({ item, categoryName, onToggle, onMenu, drag }: ItemRowProps): React.JSX.Element {
  const bought = item.status === 'bought';
  return (
    <li className={cn('flex items-center gap-1 pr-1', drag !== undefined && 'select-none')}>
      <button
        type="button"
        role="checkbox"
        aria-checked={bought}
        aria-label={itemAriaLabel(item, categoryName)}
        onPointerDown={drag?.onPointerDown}
        onContextMenu={(event) => {
          // Android's long-press menu (and iOS's callout) would fight the
          // drag gesture; suppress it only while a drag is live.
          if (drag?.isDragActive() === true) event.preventDefault();
        }}
        onClick={() => {
          // A drop that ends on this row fires a click; it must not also
          // toggle the checkbox.
          if (drag?.consumeDragClick() === true) return;
          onToggle(item);
        }}
        className={cn(
          'flex min-h-11 flex-1 items-center gap-3 rounded-chip px-2 text-left',
          'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent',
          'hover:bg-bg',
          drag?.dragging === true && 'opacity-40',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'flex size-6 shrink-0 items-center justify-center rounded-chip border-2',
            bought ? 'border-bought bg-bought text-white' : 'border-muted/60',
          )}
        >
          {bought && (
            <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M3 8.5 6.5 12 13 4.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </span>
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-item',
            bought && 'text-bought line-through',
          )}
        >
          {item.name}
        </span>
        <span className={cn('shrink-0 text-muted', bought && 'text-bought')}>{qtyText(item)}</span>
      </button>
      <button
        type="button"
        aria-label={`More actions for ${item.name}`}
        onClick={() => onMenu(item)}
        className="flex size-11 shrink-0 items-center justify-center rounded-chip text-muted hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
      >
        <MoreHorizontal aria-hidden="true" className="size-5" />
      </button>
    </li>
  );
}