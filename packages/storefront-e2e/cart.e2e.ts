import { expect, test } from '@playwright/test';
import { cartLines, newBuyer } from './support/backend.mjs';
import { addFromSearch, aud, logIn } from './support/storefront.ts';

// Cart (ops test plan G-34, W-10): add, change the quantity, remove, and the totals the cart page
// shows from the API's own cart. The product and its price come from the loader's ci profile
// (scripts/ops-data/scenarios/AU: Paddington Bakehouse, sourdough loaf at A$8.50 including GST).

const LOAF = 'Sourdough loaf, 800 g';
const LOAF_PRICE = 850;

test('a buyer adds, changes and removes a cart line and the totals follow', async ({ page }) => {
  const buyer = await newBuyer('cart');
  await logIn(page, buyer);
  await addFromSearch(page, 'sourdough', LOAF);

  await page.goto('/cart');
  const main = page.locator('main');
  await expect(main.getByText(LOAF)).toBeVisible();
  await expect(main.getByText('Paddington Bakehouse')).toBeVisible();
  await expect(main.getByText('Items (1)')).toBeVisible();

  // Two loaves: the line and the total double, and the GST shown is the API's, inside the price.
  const changed = (method: string) =>
    page.waitForResponse(
      (response) =>
        response.url().includes('/api/cart/items/') &&
        response.request().method() === method &&
        response.ok(),
    );
  let saved = changed('PUT');
  await main.getByRole('button', { name: 'Increase quantity' }).click();
  await saved;
  await expect(main.getByText('Items (2)')).toBeVisible();
  await expect(main.getByText(aud(2 * LOAF_PRICE)).first()).toBeVisible();
  const lines = await cartLines(buyer.session);
  expect(lines).toHaveLength(1);
  expect(lines[0]?.quantity).toBe(2);
  expect(lines[0]?.unitPrice).toEqual({ amount: String(LOAF_PRICE), currency: 'AUD' });

  saved = changed('PUT');
  await main.getByRole('button', { name: 'Decrease quantity' }).click();
  await saved;
  await expect(main.getByText('Items (1)')).toBeVisible();

  // Removing the only line empties the cart, on the page and in the API.
  saved = changed('DELETE');
  await main.getByRole('button', { name: `Remove ${LOAF}` }).click();
  await saved;
  await expect(main.getByText(LOAF)).toHaveCount(0);
  expect(await cartLines(buyer.session)).toHaveLength(0);
});
