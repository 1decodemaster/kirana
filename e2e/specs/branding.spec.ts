import { expect, test } from '@playwright/test';

/** Brand splash + icons (owner request, 2026-12-10): the static splash
 *  covers the pre-JS paint on every full load and clears itself once the
 *  bundle mounts; the favicon / apple-touch links point at the regenerated
 *  brand icons (the stall artwork, not the old monogram). */

test('the brand splash shows on a full load and clears itself', async ({ page }) => {
  await page.goto('/', { waitUntil: 'commit' });
  const splash = page.locator('#splash');
  await expect(splash).toBeVisible();
  // main.tsx fades it ~0.8s after the bundle runs, then removes the node.
  await expect(splash).toBeHidden({ timeout: 5000 });
});

test('favicon and apple-touch-icon link the brand icons', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('link[rel="icon"][href="/icons/icon-32.png"]')).toHaveCount(1);
  await expect(page.locator('link[rel="icon"][href="/icons/icon-192.png"]')).toHaveCount(1);
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    'href',
    '/icons/icon-192.png',
  );
});