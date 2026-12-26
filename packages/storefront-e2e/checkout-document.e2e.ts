import { expect, test, type Page } from '@playwright/test';
import { cartLines, newBuyer } from './support/backend.mjs';
import { addFromSearch, choosePickup, logIn, openCheckout } from './support/storefront.ts';

// Checkout is a document of its own (guest sign-up PR 4.1a, apps/web/app/(checkout)): whatever a
// shop page ran is gone when the card fields load, on every way in and out, and what the buyer had
// chosen is still there. A value on `window` stands for "whatever ran": it lives as long as its
// document. The card page itself is `checkout-card.e2e.ts`.

const LOAF = 'Sourdough loaf, 800 g';

type Marked = Window & { ranHere?: string };
const mark = (page: Page, where: 'shop' | 'checkout') =>
  page.evaluate((value) => {
    (window as Marked).ranHere = value;
  }, where);
const ran = (page: Page) => page.evaluate(() => (window as Marked).ranHere ?? null);

/** On checkout, in a document the shop never ran in. Leaves checkout's own mark. */
async function onCheckout(page: Page): Promise<void> {
  await page.waitForURL('**/checkout');
  await expect(page.locator('main').getByText(LOAF).locator('visible=true').first()).toBeVisible();
  expect(await ran(page), 'a shop document reached checkout').not.toBe('shop');
  await mark(page, 'checkout');
}

/** On a shop page, in a document checkout never ran in. Leaves the shop's own mark. */
async function onShop(page: Page, url: string | RegExp): Promise<void> {
  await page.waitForURL(url);
  await expect(page.getByRole('contentinfo')).toBeVisible();
  expect(await ran(page), 'the checkout document reached the shop').not.toBe('checkout');
  await mark(page, 'shop');
}

const openDrawer = (page: Page) =>
  page.getByRole('banner').getByRole('button', { name: /^Cart/ }).locator('visible=true').click();

test('every way into and out of checkout loads a new page', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Necessary only' }).click();
  await addFromSearch(page, 'sourdough', LOAF);
  await mark(page, 'shop');

  // Inside the shop the cart is no new page: the mark stays, so its loss below means something.
  await openDrawer(page);
  await page.getByRole('dialog').getByRole('button', { name: 'View cart' }).click();
  await page.waitForURL('**/cart');
  expect(await ran(page)).toBe('shop');

  // The cart page's button, then Back and Forward.
  await page.locator('main').getByRole('button', { name: 'Checkout' }).first().click();
  await onCheckout(page);
  await page.goBack();
  await onShop(page, '**/cart');
  await page.goForward();
  await onCheckout(page);

  // A link of checkout, and the cart drawer of any page.
  await page.getByRole('banner').locator('a[href="/"]').locator('visible=true').first().click();
  await onShop(page, /\/$/);
  await openDrawer(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Checkout' }).click();
  await onCheckout(page);
});

test('a quantity changed just before Checkout is in checkout and in the cart', async ({ page }) => {
  const buyer = await newBuyer('two-documents');
  await logIn(page, buyer);
  await addFromSearch(page, 'sourdough', LOAF);
  await page.goto('/cart');
  const main = page.locator('main');
  await expect(main.getByText('Items (1)')).toBeVisible();
  // No wait for the API in between, as a quick buyer.
  await main.getByRole('button', { name: 'Increase quantity' }).click();
  await main.getByRole('button', { name: 'Checkout' }).first().click();
  await onCheckout(page);
  await expect(page.getByText('Delivery address')).toBeVisible();
  await expect
    .poll(async () => (await cartLines(buyer.session)).map((line) => line.quantity))
    .toEqual([2]);
  await page.goBack();
  await expect(main.getByText('Items (2)')).toBeVisible();
});

test('the choices of checkout are kept over a visit to the shop', async ({ page }) => {
  const buyer = await newBuyer('two-documents-kept');
  await logIn(page, buyer);
  await addFromSearch(page, 'sourdough', LOAF);
  await openCheckout(page);
  await choosePickup(page);
  const pickup = page.locator('label:has(input[name^="method-"])', { hasText: 'Pickup' });
  await expect(pickup.first().locator('input')).toBeChecked();
  await mark(page, 'checkout');

  await page.goBack();
  await onShop(page, '**/cart');
  await page.locator('main').getByRole('button', { name: 'Checkout' }).first().click();
  await onCheckout(page);
  // From a store page, with the way back that checkout's link to it asks for.
  await page.goto('/s/paddington?from=checkout');
  await mark(page, 'shop');
  await page.getByRole('link', { name: 'Back to checkout' }).click();
  await onCheckout(page);
  // Signed in from the first paint: the Account step's form never shows.
  await expect(page.getByRole('region', { name: 'Account' }).getByLabel('Email')).toHaveCount(0);
  await expect(pickup.first().locator('input')).toBeChecked();
});

test('an address the site does not have answers 404 with the shop around it', async ({ page }) => {
  for (const address of ['/no-such-page', '/checkout/no-such-page']) {
    const answer = await page.goto(address);
    expect(answer?.status()).toBe(404);
    await expect(page.getByRole('banner')).toBeVisible();
    await expect(page.getByRole('contentinfo')).toBeVisible();
    await expect(page.locator('main').getByRole('heading', { level: 1 })).toBeVisible();
  }
});
