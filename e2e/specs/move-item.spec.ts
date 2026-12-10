import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { newUuidV7 } from '@kirana/shared';
import { boardOf, costcoCard, COSTCO, removeMoveArtifacts } from './support.js';

/** Mirrors web/src/lib/itemDrag.ts HOLD_MS — the e2e package cannot import
 *  web code, and the hold is part of the gesture's contract. */
const HOLD_MS = 350;

const INDIAN = 'Indian Store';

interface Fixtures {
  readonly costcoId: string;
  readonly indianId: string;
  readonly produceId: string;
  readonly dairyId: string;
}

async function fixtures(request: APIRequestContext): Promise<Fixtures> {
  const board = await boardOf(request);
  const costco = board.stores.find((s) => s.name === COSTCO);
  const indian = board.stores.find((s) => s.name === INDIAN);
  const produce = board.categories.find((c) => c.name === 'Produce');
  const dairy = board.categories.find((c) => c.name === 'Dairy & Eggs');
  if (costco === undefined || indian === undefined || produce === undefined || dairy === undefined) {
    throw new Error('demo fixtures missing (stores or categories)');
  }
  return { costcoId: costco.id, indianId: indian.id, produceId: produce.id, dairyId: dairy.id };
}

/** Create the catalog item and add it to a store; returns the row id. The
 *  explicit categoryId keeps the fixture independent of seed defaults. */
async function addRow(
  request: APIRequestContext,
  storeId: string,
  name: string,
  opts: { qtyValue?: number; unitCode?: string; categoryId?: string },
): Promise<string> {
  const created = await request.post('/api/v1/items', {
    data: { name },
    headers: { 'x-requested-with': 'kirana' },
  });
  expect(created.ok(), `POST /items failed: ${created.status()}`).toBeTruthy();
  const { item } = (await created.json()) as { item: { id: string } };
  const res = await request.post(`/api/v1/stores/${storeId}/items`, {
    data: { clientId: newUuidV7(Date.now()), itemId: item.id, ...opts },
    headers: { 'x-requested-with': 'kirana' },
  });
  expect(res.ok(), `add row failed: ${res.status()} ${(await res.text()).slice(0, 200)}`).toBeTruthy();
  const { listItem } = (await res.json()) as { listItem: { id: string } };
  return listItem.id;
}

/** The controller auto-scrolls the page while a drag pointer rests within
 *  this band of the viewport edge (mirrors useItemDrag's EDGE_PX). A
 *  scripted drop must stay clear of it or it chases moving content. */
const AUTO_SCROLL_BAND_PX = 64;

/** Long-press drag via the mouse API (pointer events in both viewport
 *  projects): scroll so both endpoints fit the safe drop area, press, hold
 *  past activation, move in steps, release. The optional midDrag hook runs
 *  between the final move and the release — for asserting the
 *  drop-target highlight. */
async function dragRowTo(
  page: Page,
  row: Locator,
  target: Locator,
  midDrag?: () => Promise<void>,
): Promise<void> {
  const safeBottom = (page.viewportSize()?.height ?? 667) - AUTO_SCROLL_BAND_PX;
  const rowDocTop = await row.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
  const targetDocTop = await target.evaluate(
    (el) => el.getBoundingClientRect().top + window.scrollY,
  );
  // Scroll just enough to bring the zone's TOP into the safe area; the drop
  // point clamps inside the zone below (tall zones reach past the fold).
  // The controller auto-scrolls the page while the pointer rests near the
  // viewport edge, and a scripted drag must never enter that band.
  const scrollY = Math.max(0, targetDocTop - (safeBottom - 8));
  if (rowDocTop - scrollY < 8) {
    throw new Error(
      `row (doc ${Math.round(rowDocTop)}) and target (doc ${Math.round(targetDocTop)}) ` +
        `cannot both fit the ${safeBottom}px safe area`,
    );
  }
  await page.evaluate((top) => window.scrollTo(0, top), scrollY);
  const from = await row.boundingBox();
  const to = await target.boundingBox();
  if (from === null || to === null) throw new Error('drag endpoints not visible');
  // Drop point: the target's centre, clamped into the target box and the
  // safe area (tall zones reach below the fold).
  const dropX = to.x + to.width / 2;
  const lo = to.y + 4;
  const hi = Math.min(to.y + to.height - 4, safeBottom);
  if (lo > hi) {
    throw new Error(
      `target below the safe drop area (box ${to.y}..${to.y + to.height}, safe ≤ ${safeBottom})`,
    );
  }
  const dropY = Math.min(Math.max(to.y + to.height / 2, lo), hi);
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(HOLD_MS + 150);
  await page.mouse.move(dropX, dropY, { steps: 8 });
  if (midDrag !== undefined) await midDrag();
  await page.mouse.up();
}

/** The sibling store card's header button — the cross-store drop target for
 *  the "drop on a collapsed/expanded sibling card" gesture. */
function storeHeader(page: Page, storeId: string): Locator {
  return page
    .locator(`section[data-dnd="store"][data-dnd-store="${storeId}"]`)
    .getByRole('button')
    .first();
}

test.beforeEach(() => {
  removeMoveArtifacts();
});

test.afterEach(() => {
  removeMoveArtifacts();
});

test('dragging a row onto another category moves it within the store', async ({ page, request }) => {
  const fx = await fixtures(request);
  await addRow(request, fx.costcoId, 'Move Test Alpha', {
    qtyValue: 2,
    unitCode: 'kg',
    categoryId: fx.produceId,
  });
  // An anchor row makes the Dairy section exist in the Costco card.
  await addRow(request, fx.costcoId, 'Move Test Anchor', {
    qtyValue: 1,
    unitCode: 'ea',
    categoryId: fx.dairyId,
  });

  await page.goto('/');
  const card = costcoCard(page);
  const row = card.getByRole('checkbox', { name: /^Move Test Alpha/ });
  await expect(row).toBeVisible();
  const dairyZone = card.locator(`[data-dnd="category"][data-dnd-category="${fx.dairyId}"]`);

  await dragRowTo(page, row, dairyZone, async () => {
    // Hit-test sanity: exactly one zone is highlighted, and it is the
    // category under the pointer.
    await expect(card.locator('[data-dnd-hover]')).toHaveCount(1);
    await expect(dairyZone).toHaveAttribute('data-dnd-hover', '');
  });

  await expect
    .poll(async () => {
      const fresh = await boardOf(request);
      return fresh.stores
        .find((s) => s.id === fx.costcoId)
        ?.items.find((i) => i.name === 'Move Test Alpha')?.categoryId;
    }, { timeout: 5000 })
    .toBe(fx.dairyId);

  // Persisted and rendered under the Dairy header after a reload; the drag
  // never toggled the checkbox.
  await page.reload();
  await expect(
    dairyZone.getByRole('checkbox', { name: /^Move Test Alpha/ }),
  ).toBeVisible();
  await expect(row).toHaveAttribute('aria-checked', 'false');
});

test('dragging a row onto another store card moves it and carries the category', async ({
  page,
  request,
}) => {
  const fx = await fixtures(request);
  await addRow(request, fx.costcoId, 'Move Test Beta', {
    qtyValue: 1,
    unitCode: 'l',
    categoryId: fx.produceId,
  });

  await page.goto('/');
  const card = costcoCard(page);
  const row = card.getByRole('checkbox', { name: /^Move Test Beta/ });
  await expect(row).toBeVisible();

  await dragRowTo(page, row, storeHeader(page, fx.indianId));

  await expect
    .poll(async () => {
      const fresh = await boardOf(request);
      const costco = fresh.stores.find((s) => s.id === fx.costcoId);
      const indian = fresh.stores.find((s) => s.id === fx.indianId);
      return {
        inCostco: costco?.items.some((i) => i.name === 'Move Test Beta') ?? false,
        // The category carries across stores (ADR-0008 decision 4).
        inIndianCategory:
          indian?.items.find((i) => i.name === 'Move Test Beta')?.categoryId ?? null,
      };
    }, { timeout: 5000 })
    .toEqual({ inCostco: false, inIndianCategory: fx.produceId });

  await page.reload();
  await expect(
    page
      .locator(`section[data-dnd="store"][data-dnd-store="${fx.indianId}"]`)
      .getByRole('checkbox', { name: /^Move Test Beta/ }),
  ).toBeVisible();
});

test('dragging onto another store’s category zone sets that category', async ({
  page,
  request,
}) => {
  const fx = await fixtures(request);
  await addRow(request, fx.costcoId, 'Move Test Gamma', {
    qtyValue: 1,
    unitCode: 'pack',
    categoryId: fx.produceId,
  });
  // Anchor row: the Dairy section exists in the Indian Store card.
  await addRow(request, fx.indianId, 'Move Test Anchor', {
    qtyValue: 1,
    unitCode: 'ea',
    categoryId: fx.dairyId,
  });

  await page.goto('/');
  const card = costcoCard(page);
  const row = card.getByRole('checkbox', { name: /^Move Test Gamma/ });
  await expect(row).toBeVisible();
  const indianDairy = page
    .locator(`section[data-dnd="store"][data-dnd-store="${fx.indianId}"]`)
    .locator(`[data-dnd="category"][data-dnd-category="${fx.dairyId}"]`);

  await dragRowTo(page, row, indianDairy);

  await expect
    .poll(async () => {
      const fresh = await boardOf(request);
      const costco = fresh.stores.find((s) => s.id === fx.costcoId);
      const indian = fresh.stores.find((s) => s.id === fx.indianId);
      return {
        inCostco: costco?.items.some((i) => i.name === 'Move Test Gamma') ?? false,
        inIndian:
          indian?.items.find((i) => i.name === 'Move Test Gamma')?.categoryId ?? null,
      };
    }, { timeout: 5000 })
    .toEqual({ inCostco: false, inIndian: fx.dairyId });
});

test('dropping onto a store that already has the item merges silently (owner Q1)', async ({
  page,
  request,
}) => {
  const fx = await fixtures(request);
  await addRow(request, fx.costcoId, 'Move Test Delta', {
    qtyValue: 2,
    unitCode: 'kg',
    categoryId: fx.produceId,
  });
  await addRow(request, fx.indianId, 'Move Test Delta', {
    qtyValue: 3,
    unitCode: 'kg',
    categoryId: fx.produceId,
  });

  await page.goto('/');
  const card = costcoCard(page);
  const row = card.getByRole('checkbox', { name: /^Move Test Delta/ });
  await expect(row).toBeVisible();

  await dragRowTo(page, row, storeHeader(page, fx.indianId));

  // Silent merge: no confirm/undo dialog intercepts the drop (ADR-0008 Q1).
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await expect
    .poll(async () => {
      const fresh = await boardOf(request);
      const costco = fresh.stores.find((s) => s.id === fx.costcoId);
      const indian = fresh.stores.find((s) => s.id === fx.indianId);
      return {
        costcoHas: costco?.items.some((i) => i.name === 'Move Test Delta') ?? false,
        // Equal units sum: 2 kg + 3 kg = 5 kg on the surviving row.
        indianQty:
          indian?.items
            .filter((i) => i.name === 'Move Test Delta')
            .map((i) => ({ qty: i.qtyValue, unit: i.unitCode })) ?? [],
      };
    }, { timeout: 5000 })
    .toEqual({ costcoHas: false, indianQty: [{ qty: 5, unit: 'kg' }] });
});

test('releasing on the row’s own category changes nothing', async ({ page, request }) => {
  const fx = await fixtures(request);
  await addRow(request, fx.costcoId, 'Move Test Epsilon', {
    qtyValue: 1,
    unitCode: 'ea',
    categoryId: fx.produceId,
  });
  const before = await boardOf(request);

  await page.goto('/');
  const card = costcoCard(page);
  const row = card.getByRole('checkbox', { name: /^Move Test Epsilon/ });
  await expect(row).toBeVisible();
  const ownZone = card.locator(`[data-dnd="category"][data-dnd-category="${fx.produceId}"]`);

  await dragRowTo(page, row, ownZone);

  // No PATCH fires for a no-op drop: the board is byte-identical, and the
  // click that follows the drop did not toggle the checkbox either.
  await page.waitForTimeout(300);
  expect(await boardOf(request)).toEqual(before);
  await expect(row).toHaveAttribute('aria-checked', 'false');

  // Gate F1 regression: the drop-click suppression is time-boxed, not
  // sticky — after the window passes, a KEYBOARD activation of the row
  // still toggles (the sticky-flag version swallowed it on every drag).
  // The cumulative waits (300+400ms, plus the board read between them)
  // outlive the 500ms drop-click window.
  await page.waitForTimeout(400);
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(row).toHaveAttribute('aria-checked', 'true');
});

test('a tap on another row inside the drop-click window still toggles', async ({
  page,
  request,
}) => {
  // Gate F1 round-2 regression: suppression is scoped to the drag's own
  // pointer sequence — a fresh pointerdown (a real tap on another row)
  // closes the prior drop's window. On the time-box-only version this
  // tap is swallowed and aria-checked never flips.
  const fx = await fixtures(request);
  await addRow(request, fx.costcoId, 'Move Test Iota', {
    qtyValue: 1,
    unitCode: 'ea',
    categoryId: fx.produceId,
  });
  await addRow(request, fx.costcoId, 'Move Test Anchor', {
    qtyValue: 1,
    unitCode: 'ea',
    categoryId: fx.produceId,
  });

  await page.goto('/');
  const card = costcoCard(page);
  const row = card.getByRole('checkbox', { name: /^Move Test Iota/ });
  await expect(row).toBeVisible();
  const ownZone = card.locator(`[data-dnd="category"][data-dnd-category="${fx.produceId}"]`);

  await dragRowTo(page, row, ownZone); // no-op drop on the row's own category

  // Immediately — inside the 500ms window — tap a DIFFERENT row.
  const anchor = card.getByRole('checkbox', { name: /^Move Test Anchor/ });
  await anchor.click();
  await expect(anchor).toHaveAttribute('aria-checked', 'true');
});

test('moving within the hold window cancels drag-start — scroll stays scroll', async ({
  page,
  request,
}) => {
  const fx = await fixtures(request);
  await addRow(request, fx.costcoId, 'Move Test Theta', {
    qtyValue: 1,
    unitCode: 'ea',
    categoryId: fx.produceId,
  });
  const before = await boardOf(request);

  await page.goto('/');
  const card = costcoCard(page);
  const row = card.getByRole('checkbox', { name: /^Move Test Theta/ });
  await expect(row).toBeVisible();
  const box = await row.boundingBox();
  if (box === null) throw new Error('row not visible');

  // Press, then move past the 10px slop INSIDE the hold window: the
  // drag-start must die (on touch the browser keeps the gesture — scroll).
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 15, box.y + box.height / 2 + 30, { steps: 3 });
  await page.waitForTimeout(HOLD_MS + 200);

  // No ghost, no highlighted zone — the gesture never activated.
  await expect(page.locator('div.fixed.left-0.top-0')).toHaveCount(0);
  await expect(page.locator('[data-dnd-hover]')).toHaveCount(0);

  // Release outside the row: no move, no accidental toggle, board intact.
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect(await boardOf(request)).toEqual(before);
  await expect(row).toHaveAttribute('aria-checked', 'false');
});

test('the Move to… menu moves a row with the keyboard only (no drag)', async ({
  page,
  request,
}) => {
  const fx = await fixtures(request);
  await addRow(request, fx.costcoId, 'Move Test Zeta', {
    qtyValue: 1,
    unitCode: 'pack',
    categoryId: fx.produceId,
  });
  // Anchor row: the Dairy category is present in the Costco card, so the
  // move sheet lists it.
  await addRow(request, fx.costcoId, 'Move Test Anchor', {
    qtyValue: 1,
    unitCode: 'ea',
    categoryId: fx.dairyId,
  });

  await page.goto('/');
  const card = costcoCard(page);

  // Keyboard-only path (§8.8 equivalent of the drag): focus the row's menu,
  // Enter, then Enter through the sheet's actions.
  await card.getByRole('button', { name: 'More actions for Move Test Zeta' }).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Move to…' }).focus();
  await page.keyboard.press('Enter');

  // Category move within the store.
  await expect(dialog.getByRole('heading', { name: 'Move Move Test Zeta' })).toBeVisible();
  await dialog.getByRole('button', { name: /Dairy & Eggs/ }).focus();
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => {
      const fresh = await boardOf(request);
      return fresh.stores
        .find((s) => s.id === fx.costcoId)
        ?.items.find((i) => i.name === 'Move Test Zeta')?.categoryId;
    }, { timeout: 5000 })
    .toBe(fx.dairyId);

  // Cross-store move: the move sheet's "Move to {store}" action carries the
  // category (now Dairy) across.
  await card.getByRole('button', { name: 'More actions for Move Test Zeta' }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Move to…' }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('heading', { name: 'Move Move Test Zeta' })).toBeVisible();
  await dialog.getByRole('button', { name: `Move to 🛒 ${INDIAN}` }).focus();
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => {
      const fresh = await boardOf(request);
      const indian = fresh.stores.find((s) => s.id === fx.indianId);
      return (
        indian?.items.find((i) => i.name === 'Move Test Zeta')?.categoryId ?? null
      );
    }, { timeout: 5000 })
    .toBe(fx.dairyId);
});

test('a drag-move on browser A reaches browser B over the SSE stream (§7.5)', async ({
  browser,
  request,
}) => {
  const fx = await fixtures(request);
  await addRow(request, fx.costcoId, 'Move Test Eta', {
    qtyValue: 1,
    unitCode: 'ea',
    categoryId: fx.produceId,
  });

  const contextA = await browser.newContext({ viewport: { width: 375, height: 667 } });
  const contextB = await browser.newContext({ viewport: { width: 375, height: 667 } });
  try {
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    await pageA.goto('/');
    await pageB.goto('/');
    const rowA = costcoCard(pageA).getByRole('checkbox', { name: /^Move Test Eta/ });
    await expect(rowA).toBeVisible();

    const indianB = pageB
      .locator(`section[data-dnd="store"][data-dnd-store="${fx.indianId}"]`);
    await expect(
      indianB.getByRole('checkbox', { name: /^Move Test Eta/ }),
    ).toHaveCount(0);

    await dragRowTo(pageA, rowA, storeHeader(pageA, fx.indianId));

    // The move emits two store-scoped events (old delete / new update); B's
    // consumer rule refetches both slices — the row leaves Costco and
    // appears in Indian Store without a manual refresh.
    await expect
      .poll(async () => await indianB.getByRole('checkbox', { name: /^Move Test Eta/ }).count(), {
        timeout: 3000,
      })
      .toBe(1);
    await expect
      .poll(async () => await costcoCard(pageB).getByRole('checkbox', { name: /^Move Test Eta/ }).count(), {
        timeout: 3000,
      })
      .toBe(0);
  } finally {
    await contextA.close();
    await contextB.close();
  }
});