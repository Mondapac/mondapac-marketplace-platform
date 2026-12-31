import { expect, test, type Page } from '@playwright/test';
import {
  cartLines,
  newBuyer,
  onlyOrder,
  paidOrderByApi,
  offerLine,
  sellerCode,
} from './support/backend.mjs';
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
  await expect(main.getByText('Items (2)')).toBeVisible();
  await main.getByRole('button', { name: 'Checkout' }).first().click();
  await onCheckout(page);
  await expect(page.getByText('Delivery address')).toBeVisible();
  await expect(main.getByText('Items (2)').locator('visible=true').first()).toBeVisible();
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

test('a discount code is kept over a visit to the shop', async ({ page }) => {
  // Digits only: letters of the time can spell a certification word, which a code may not hold.
  const code = `KEEP${Date.now()}`;
  const end = await sellerCode('paddington', code, 1000);
  try {
    const buyer = await newBuyer('two-documents-code');
    await logIn(page, buyer);
    await addFromSearch(page, 'sourdough', LOAF);
    await openCheckout(page);
    const box = page.getByLabel('Discount code').locator('visible=true').first();
    await box.fill(code);
    await box.press('Enter');
    const remove = page.getByRole('button', { name: new RegExp(`Remove .*${code}`) });
    await expect(remove.locator('visible=true').first()).toBeVisible();
    await mark(page, 'checkout');
    await page.goBack();
    await onShop(page, '**/cart');
    await page.locator('main').getByRole('button', { name: 'Checkout' }).first().click();
    await onCheckout(page);
    await expect(remove.locator('visible=true').first()).toBeVisible();
    await expect(
      page.locator('main').getByText(`(${code})`).locator('visible=true').first(),
    ).toBeVisible();
  } finally {
    await end();
  }
});

test('a mailed code still on its way is asked for again after a visit to the shop', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Necessary only' }).click();
  await addFromSearch(page, 'sourdough', LOAF);
  await page.goto('/cart');
  await page.locator('main').getByRole('button', { name: 'Checkout' }).first().click();
  await onCheckout(page);
  const email = `e2e-two-documents-${Date.now().toString(36)}@buyers.example`;
  const account = page.getByRole('region', { name: 'Account' });
  await account.getByLabel('Email').fill(email);
  await account.getByRole('button', { name: 'Continue' }).click();
  await expect(account.getByRole('group', { name: '6-digit code' })).toBeVisible();

  await page.goBack();
  await onShop(page, '**/cart');
  await page.locator('main').getByRole('button', { name: 'Checkout' }).first().click();
  await onCheckout(page);
  await expect(account.getByRole('group', { name: '6-digit code' })).toBeVisible();
  await expect(account.getByText(email)).toBeVisible();
});

test('the way back from the bank leads to the shop in a new page', async ({ page }) => {
  const buyer = await newBuyer('two-documents-return');
  await paidOrderByApi(buyer, [await offerLine('paddington', LOAF)]);
  const { orderId, reference } = await onlyOrder(buyer.session);
  await logIn(page, buyer);
  await page.goto(`/checkout/success?order=${orderId}`);
  await expect(page.getByRole('status').filter({ hasText: reference })).toBeVisible();
  await mark(page, 'checkout');
  await page.getByRole('link', { name: 'Continue shopping' }).click();
  await onShop(page, /\/$/);
});

test("the assistant's link to checkout loads a new page", async ({ page }) => {
  // The assistant is off in this stack (no model): the test answers for it, in the API's own shape.
  await page.route('**/api/assistant/storefront**', (route) =>
    route.fulfill({
      json: {
        enabled: true,
        preview: false,
        guestsAllowed: true,
        welcomeText: null,
        retentionDays: { customer: 30, guest: 1 },
        quickPrompts: ['Take me to checkout'],
      },
    }),
  );
  await page.route('**/api/assistant/conversations/*/messages', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2);
    const events = [
      ['conversation', { id }],
      ['text', { text: 'Here it is.' }],
      ['card', { kind: 'page', page: 'checkout', categoryId: null }],
      ['done', {}],
    ] as const;
    return route.fulfill({
      contentType: 'text/event-stream',
      body: events
        .map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)
        .join(''),
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Necessary only' }).click();
  await addFromSearch(page, 'sourdough', LOAF);
  await page.keyboard.press('Escape');
  await mark(page, 'shop');
  await page
    .getByRole('button', { name: /assistant/i })
    .locator('visible=true')
    .first()
    .click();
  await page.getByRole('button', { name: 'Take me to checkout' }).click();
  await page.getByRole('button', { name: 'Go to checkout' }).click();
  await onCheckout(page);
});

test('an address the site does not have answers 404, and its cart leads to checkout', async ({
  page,
}) => {
  for (const address of ['/no-such-page', '/checkout/no-such-page']) {
    const answer = await page.goto(address);
    expect(answer?.status()).toBe(404);
    await expect(page.getByRole('banner')).toBeVisible();
    await expect(page.getByRole('contentinfo')).toBeVisible();
    await expect(page.locator('main').getByRole('heading', { level: 1 })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Necessary only' }).click();
  await addFromSearch(page, 'sourdough', LOAF);
  await page.goto('/no-such-page');
  await mark(page, 'shop');
  await openDrawer(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Checkout' }).click();
  await onCheckout(page);
});
