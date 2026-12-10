/** The board's long-press drag-move controller (post-1.0 batch, ADR-0008):
 *  hold a row ~350ms, drag it onto a category section or another store
 *  card, release to PATCH the move. Pure decision logic lives in
 *  `itemDrag.ts`; the optimistic cache mirror in `api/cache.ts`. This hook
 *  owns the gesture plumbing — timers, per-press window listeners, the
 *  ghost position, drop-zone hit-testing and viewport-edge auto-scroll (a
 *  cross-store drag on a phone spans more than one screen).
 *
 *  Scroll/tap safety: nothing is intercepted before the hold fires.
 *  Movement past SLOP_PX before activation cancels drag-start (the user is
 *  scrolling); after activation a non-passive touchmove guard stops the
 *  page from scrolling under the drag. A tap (release before the hold) and
 *  a scroll both leave the row's checkbox untouched; a drop swallows the
 *  click that follows it. */

import { useEffect, useRef, useState } from 'react';
import type { ListItemDto, PatchListItemRequest } from '@kirana/shared';
import {
  HOLD_MS,
  SLOP_PX,
  movePatchForDrop,
  parseDropZone,
  type DragOrigin,
  type DropZone,
} from './itemDrag.js';

/** The click that immediately follows a drop must not toggle the checkbox —
 *  but ONLY that click. The old sticky `activatedRef` flag stranded after
 *  every drag (the post-drop click targets the capture root, never the row
 *  button, so nothing consumed the flag) and ate the next KEYBOARD
 *  activation of any checkbox. A time box from the drop instant keeps the
 *  suppression without the stranding: the drop-adjacent click arrives
 *  within milliseconds; a later keyboard Enter is never swallowed. */
const DROP_CLICK_WINDOW_MS = 500;

/** Viewport edge band (px) that triggers auto-scroll during a drag. */
const EDGE_PX = 56;
/** Auto-scroll step (px) per animation frame while in the edge band. */
const SCROLL_STEP_PX = 14;

export interface DraggingState {
  readonly item: ListItemDto;
  readonly storeId: string;
  /** Pointer position at activation — the ghost's initial spot. */
  readonly x: number;
  readonly y: number;
}

export interface UseItemDragOptions {
  /** Item count of a store — the best-effort end-of-store sortOrder for
   *  intra-store category moves (the dto carries no sort_order). */
  readonly storeItemCount: (storeId: string) => number;
  /** Live-region label of the drop target (§8.10 deck). */
  readonly targetLabel: (zone: DropZone) => string;
  /** A valid drop: fire the PATCH. The caller owns optimistic state and
   *  rollback (usePatchListItem does both). */
  readonly onDrop: (origin: DragOrigin, patch: PatchListItemRequest, zone: DropZone) => void;
}

export interface ItemDragController {
  /** The row being dragged right now (ghost + dimmed original). */
  readonly dragging: DraggingState | null;
  /** Polite live-region text (§8.8 equivalent for the gesture). */
  readonly live: string;
  /** Attach to the fixed ghost element; the hook writes its transform. */
  readonly ghostRef: React.RefObject<HTMLDivElement | null>;
  beginPotentialDrag(origin: DragOrigin, event: React.PointerEvent<HTMLElement>): void;
  /** Swallow the click that immediately follows a drop (time-boxed — a
   *  later keyboard activation is never eaten; see DROP_CLICK_WINDOW_MS). */
  readonly consumeDragClick: () => boolean;
  /** A drag is live right now (context-menu gate for long-press). */
  readonly isDragActive: () => boolean;
  /** Speak a message through the live region (the Move-to… menu path). */
  readonly announce: (message: string) => void;
}

interface GestureHandlers {
  readonly onMove: (event: PointerEvent) => void;
  readonly onUp: (event: PointerEvent) => void;
  readonly onCancel: (event: PointerEvent) => void;
  readonly preventScroll: (event: TouchEvent) => void;
  readonly onBlur: () => void;
}

interface PressState {
  readonly origin: DragOrigin;
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  /** Assigned right after construction (the closures reference `press`). */
  handlers: GestureHandlers | null;
  timer: number;
}

/** Detach everything a press attached. Module-level: no refs needed. */
function detachPress(press: PressState): void {
  if (press.timer !== 0) clearTimeout(press.timer);
  const handlers = press.handlers;
  if (handlers === null) return;
  window.removeEventListener('pointermove', handlers.onMove);
  window.removeEventListener('pointerup', handlers.onUp);
  window.removeEventListener('pointercancel', handlers.onCancel);
  document.removeEventListener('touchmove', handlers.preventScroll);
  window.removeEventListener('blur', handlers.onBlur);
}

/** Hit-test the viewport point against the board's registered zones. Only
 *  the topmost element counts, so a fixed overlay (the FAB) blocks drops
 *  underneath it instead of leaking through to the card below. */
function hitZone(x: number, y: number): DropZone | undefined {
  const top = document.elementFromPoint(x, y);
  return top === null ? undefined : parseDropZone(top);
}

export function useItemDrag(options: UseItemDragOptions): ItemDragController {
  const [dragging, setDragging] = useState<DraggingState | null>(null);
  const [live, setLive] = useState('');
  const ghostRef = useRef<HTMLDivElement | null>(null);

  const pressRef = useRef<PressState | null>(null);
  const activatedRef = useRef(false);
  const dropAtRef = useRef(0);
  const pointRef = useRef({ x: 0, y: 0 });
  const zoneElRef = useRef<HTMLElement | null>(null);
  const rafRef = useRef(0);
  // Options are read at drop time, never at press time: a board refetch
  // mid-drag must not leave the drop working from stale counts/labels.
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  const setGhostPosition = (x: number, y: number): void => {
    const el = ghostRef.current;
    if (el !== null) el.style.transform = `translate(${x}px, ${y}px)`;
  };

  const clearHover = (): void => {
    zoneElRef.current?.removeAttribute('data-dnd-hover');
    zoneElRef.current = null;
  };

  const updateHover = (x: number, y: number): void => {
    const top = document.elementFromPoint(x, y);
    const zoneEl = top?.closest<HTMLElement>('[data-dnd]') ?? null;
    if (zoneEl === zoneElRef.current) return;
    clearHover();
    if (zoneEl !== null) {
      zoneEl.setAttribute('data-dnd-hover', '');
      zoneElRef.current = zoneEl;
    }
  };

  const stopAutoScroll = (): void => {
    if (rafRef.current !== 0) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
  };

  const scrollFrame = (): void => {
    rafRef.current = 0;
    if (!activatedRef.current) return;
    const { x, y } = pointRef.current;
    let dy = 0;
    if (y < EDGE_PX) dy = -SCROLL_STEP_PX;
    else if (y > window.innerHeight - EDGE_PX) dy = SCROLL_STEP_PX;
    if (dy !== 0) {
      window.scrollBy(0, dy);
      // The page moved under a stationary pointer: re-hit-test the zones.
      updateHover(x, y);
    }
    rafRef.current = requestAnimationFrame(scrollFrame);
  };

  /** End the gesture: detach, un-highlight, and either commit or cancel. */
  const finishDrag = (press: PressState, cancelled: boolean): void => {
    // Opens the drop-click swallow window (see DROP_CLICK_WINDOW_MS).
    dropAtRef.current = Date.now();
    const { x, y } = pointRef.current;
    const zone = cancelled ? undefined : hitZone(x, y);
    clearHover();
    stopAutoScroll();
    detachPress(press);
    if (pressRef.current === press) pressRef.current = null;
    setDragging(null);
    if (cancelled || zone === undefined) {
      setLive('Move cancelled.');
      return;
    }
    const patch = movePatchForDrop(
      press.origin,
      zone,
      optionsRef.current.storeItemCount(press.origin.storeId),
    );
    if (patch === undefined) {
      // Dropped back on the row's own category — nothing changed.
      setLive('Move cancelled.');
      return;
    }
    setLive(`${press.origin.item.name} moved to ${optionsRef.current.targetLabel(zone)}.`);
    optionsRef.current.onDrop(press.origin, patch, zone);
  };

  const beginPotentialDrag = (origin: DragOrigin, event: React.PointerEvent<HTMLElement>): void => {
    if (event.button !== 0) return; // primary button only
    // One gesture at a time: a second finger (or a stuck gesture — the
    // platform guarantees up/cancel for touch, and a mouse shares one
    // pointerId, so a missed release self-heals on the next click) never
    // hijacks the live one.
    if (pressRef.current !== null) return;
    activatedRef.current = false; // fresh gesture state
    // A fresh pointerdown closes the PRIOR drop's click window: the
    // drop-adjacent click never has a pointerdown before it (it completes
    // the drag's own pointer sequence), but a real tap on another row does
    // — without this reset, drop-then-check-next-item within 500ms would
    // have its toggle eaten (gate round-2 F1).
    dropAtRef.current = 0;
    pointRef.current = { x: event.clientX, y: event.clientY };

    const press: PressState = {
      origin,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      handlers: null,
      timer: 0,
    };

    const activate = (): void => {
      press.timer = 0;
      activatedRef.current = true;
      // Capture at ACTIVATION, not at press: a plain tap (no activation)
      // must keep its click on the row's checkbox button. Capture on
      // documentElement — the row can unmount mid-drag (a refetch re-keys
      // it into another store's card) and would strand the pointerup; the
      // root never does. It also delivers the pointerup when the mouse is
      // released outside the window — without it a stuck gesture would
      // resolve at the NEXT click's position (an unintended move).
      try {
        document.documentElement.setPointerCapture(press.pointerId);
      } catch {
        // The pointer vanished before activation (released outside the
        // window within the hold — no pointerup reaches us without
        // capture): cancel the gesture instead of stranding it. No drag
        // ever happened, so a later click must NOT be swallowed — undo the
        // stamp finishDrag just laid.
        activatedRef.current = false;
        finishDrag(press, true);
        dropAtRef.current = 0;
        return;
      }
      setDragging({
        item: origin.item,
        storeId: origin.storeId,
        x: press.startX,
        y: press.startY,
      });
      setLive(`${origin.item.name} grabbed.`);
      setGhostPosition(press.startX, press.startY);
      // Stop page scrolling for the duration of the drag.
      const handlers = press.handlers;
      if (handlers !== null) {
        document.addEventListener('touchmove', handlers.preventScroll, { passive: false });
        window.addEventListener('blur', handlers.onBlur);
      }
      rafRef.current = requestAnimationFrame(scrollFrame);
    };

    const onMove = (moveEvent: PointerEvent): void => {
      if (moveEvent.pointerId !== press.pointerId) return;
      pointRef.current = { x: moveEvent.clientX, y: moveEvent.clientY };
      if (!activatedRef.current) {
        const dx = moveEvent.clientX - press.startX;
        const dy = moveEvent.clientY - press.startY;
        // Scrolling, not dragging: let the browser have the gesture.
        if (Math.hypot(dx, dy) > SLOP_PX) {
          detachPress(press);
          if (pressRef.current === press) pressRef.current = null;
        }
        return;
      }
      setGhostPosition(moveEvent.clientX, moveEvent.clientY);
      updateHover(moveEvent.clientX, moveEvent.clientY);
    };

    const onUp = (upEvent: PointerEvent): void => {
      if (upEvent.pointerId !== press.pointerId) return;
      pointRef.current = { x: upEvent.clientX, y: upEvent.clientY };
      if (activatedRef.current) finishDrag(press, false);
      else {
        detachPress(press);
        if (pressRef.current === press) pressRef.current = null;
      }
    };

    const onCancel = (cancelEvent: PointerEvent): void => {
      if (cancelEvent.pointerId !== press.pointerId) return;
      if (activatedRef.current) finishDrag(press, true);
      else {
        detachPress(press);
        if (pressRef.current === press) pressRef.current = null;
      }
    };

    const preventScroll = (touchEvent: TouchEvent): void => {
      touchEvent.preventDefault();
    };

    const onBlur = (): void => {
      if (activatedRef.current) finishDrag(press, true);
      else {
        detachPress(press);
        if (pressRef.current === press) pressRef.current = null;
      }
    };

    press.handlers = { onMove, onUp, onCancel, preventScroll, onBlur };
    press.timer = window.setTimeout(activate, HOLD_MS);
    pressRef.current = press;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  // Teardown on unmount: no timer, listener, or animation frame may outlive
  // the board. Self-contained so the empty-deps effect is stable.
  useEffect(
    () => () => {
      const press = pressRef.current;
      if (press !== null) detachPress(press);
      pressRef.current = null;
      if (rafRef.current !== 0) cancelAnimationFrame(rafRef.current);
      zoneElRef.current?.removeAttribute('data-dnd-hover');
      zoneElRef.current = null;
    },
    [],
  );

  const consumeDragClick = (): boolean => {
    const droppedAt = dropAtRef.current;
    if (droppedAt === 0) return false;
    dropAtRef.current = 0; // consume once, whether the window held or not
    return Date.now() - droppedAt <= DROP_CLICK_WINDOW_MS;
  };

  return {
    dragging,
    live,
    ghostRef,
    beginPotentialDrag,
    consumeDragClick,
    isDragActive: () => dragging !== null,
    announce: (message: string) => {
      setLive(message);
    },
  };
}