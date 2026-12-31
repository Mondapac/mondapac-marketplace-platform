import { expect, test } from '@playwright/test';
import { partsPastTheEdge } from './support/fit.ts';
import { addFromSearch } from './support/storefront.ts';

// The order summary stays inside its card (john, 31 Dec 2026: with several sellers its rows ran
// past the right edge and the prices were cut off). The cause was a long seller name on one line,
// so the names are made long here: one of many words, one that is a single word.

const NAMES = [
  'Northside Market Chermside and Family Butchers',
  'Supercalifragilisticfreshproducemarketgravatt',
];

test('the checkout summary of two sellers with long names fits its card', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Necessary only' }).click();
  await addFromSearch(page, 'sourdough', 'Sourdough loaf, 800 g');
  // Above this seller's minimum order, so checkout opens.
  await addFromSearch(page, 'brisket', 'Beef brisket, 1 kg');
  await page.goto('/cart');
  await page.locator('main').getByRole('button', { name: 'Checkout' }).first().click();
  await page.waitForURL('**/checkout');

  // From 1000px up: below it a guest's checkout has no summary column.
  for (const width of [1280, 1000]) {
    await page.setViewportSize({ width, height: 800 });
    const card = page.locator('main .cs').locator('visible=true');
    const names = card.locator('.sgh strong');
    await expect(names).toHaveCount(2);
    await names.evaluateAll((found, long) => {
      found.forEach((name, i) => (name.textContent = long[i]!));
    }, NAMES);
    for (const dir of ['ltr', 'rtl']) {
      await page.evaluate((value) => (document.documentElement.dir = value), dir);
      expect(await partsPastTheEdge(card), `${width}px, ${dir}`).toEqual([]);
    }
    await page.evaluate(() => (document.documentElement.dir = 'ltr'));
  }
});
