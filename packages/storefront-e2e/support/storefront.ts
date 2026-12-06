import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Buyer } from './backend.mjs';

/** Stripe's test cards (https://docs.stripe.com/testing): never a real card. */
export const CARDS = {
  visa: '4242424242424242',
  declined: '4000000000000002',
  threeDSecure: '4000002500003155',
} as const;

/** Logs the buyer in on the buyer site's own log-in page and waits for the account page. */
export async function logIn(page: Page, buyer: Buyer): Promise<void> {
  await page.goto('/account/sign-in');
  // The cookie banner: necessary cookies only, so no analytics script loads in the test.
  await page.getByRole('button', { name: 'Necessary only' }).click();
  // The emailed-code steps lead the log-in page; these tests use the password form.
  await page.getByRole('button', { name: 'Use password instead' }).click();
  await page.getByLabel('Email').fill(buyer.email);
  await page.getByRole('textbox', { name: 'Password' }).fill(buyer.password);
  const signedIn = page.waitForResponse(
    (response) => response.url().endsWith('/api/identity/customer/sign-in') && response.ok(),
  );
  await page.locator('main form button[type=submit]').click();
  await signedIn;
  // The account home ("You" hub): its profile block with Edit profile.
  await expect(page.getByRole('link', { name: 'Edit profile' })).toBeVisible();
}

/** Finds a product by search, as a buyer does, and adds one to the cart from its card. */
export async function addFromSearch(page: Page, query: string, product: string): Promise<void> {
  await page.goto(`/search?q=${encodeURIComponent(query)}`);
  const added = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/cart/items') &&
      response.request().method() === 'POST' &&
      response.ok(),
  );
  await page.getByRole('button', { name: `Add ${product} to cart` }).click();
  await added;
}

/** The money text the buyer site shows, e.g. "A$8.50", for an amount in minor units. */
export function aud(minor: number): string {
  return `A$${(minor / 100).toFixed(2)}`;
}

/** Opens checkout from the cart page and waits for the signed-in delivery step. */
export async function openCheckout(page: Page): Promise<void> {
  await page.goto('/cart');
  await page.locator('main').getByRole('button', { name: 'Checkout' }).first().click();
  await page.waitForURL('**/checkout');
  await expect(page.getByText('Delivery address')).toBeVisible();
}

/** Picks Pickup for every seller of the checkout (one radio group per seller). */
export async function choosePickup(page: Page): Promise<void> {
  const radios = page.locator('main input[type=radio][name^="method-"]');
  await expect(radios.first()).toBeVisible();
  const groups = new Set(
    await radios.evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).name)),
  );
  for (const group of groups) {
    await page.locator(`label:has(input[name="${group}"])`, { hasText: 'Pickup' }).click();
  }
}

/**
 * Waits for Stripe's card frame. The frame comes from js.stripe.com, a network the run does not
 * control: when Stripe.js or the Payment Element does not load, the page says "The payment fields
 * did not load. Try again." and offers that button (run 47608594483 of main waited 2 minutes on
 * the frame here and failed as a bare timeout). The test presses it as a buyer would, up to twice,
 * and notes each press on the test; a third failure fails by name, not as a timeout. Nothing the
 * test asserts afterwards is relaxed.
 */
async function waitForCardFields(page: Page): Promise<void> {
  const frame = page.locator('iframe[title="Secure payment input frame"]').first();
  const failed = page.getByText('The payment fields did not load. Try again.');
  for (let retries = 0; ; retries++) {
    const outcome = await Promise.race([
      frame.waitFor({ state: 'attached', timeout: 45_000 }).then(() => 'frame' as const),
      failed.waitFor({ state: 'visible', timeout: 45_000 }).then(() => 'failed' as const),
    ]).catch(() => 'timeout' as const);
    if (outcome === 'frame') return;
    if (retries === 2 || outcome === 'timeout') {
      throw new Error(
        `Stripe's card fields did not load (${outcome}, after ${retries} press(es) of Try again)`,
      );
    }
    test.info().annotations.push({
      type: 'stripe-card-fields-retry',
      description: `Stripe's fields did not load; pressed Try again (${retries + 1})`,
    });
    await page.getByRole('button', { name: 'Try again' }).click();
    await failed.waitFor({ state: 'hidden', timeout: 10_000 });
  }
}

/**
 * Types a test card into Stripe's Payment Element (its fields live in Stripe's own frame) and the
 * name on the card into the page.
 */
export async function enterCard(page: Page, number: string): Promise<void> {
  await waitForCardFields(page);
  const frame = page.frameLocator('iframe[title="Secure payment input frame"]').first();
  await frame.locator('[name="number"]').fill(number);
  await frame.locator('[name="expiry"]').fill('12 / 34');
  await frame.locator('[name="cvc"]').fill('123');
  // Stripe guesses the billing country from the network (a CI runner is in the US, which asks a
  // ZIP code): the buyer's is the Market's, Australia, which asks no postcode.
  const country = frame.locator('[name="country"]');
  if (await country.isVisible()) await country.selectOption('AU');
  const postal = frame.locator('[name="postalCode"]');
  if (await postal.isVisible()) await postal.fill('4000');
  await fillCardName(page);
}

/**
 * Types the name on the card and waits until the field holds it (a fill that the page did not
 * take is typed again, within 20 s). Whether the page keeps the name afterwards is checked, not
 * repaired, in `pressPay`: the run of PR 1567 pressed Pay on an empty name and no payment request
 * was sent, and the page code never resets the name, so the loss must show by name if it is a bug.
 */
export async function fillCardName(page: Page, name = 'Eve Tester'): Promise<void> {
  const field = page.getByLabel('Name on card');
  await expect(async () => {
    if ((await field.inputValue()) !== name) await field.fill(name);
    await expect(field).toHaveValue(name, { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
}

/** The Pay button, e.g. "Pay A$8.50" (the summary shows it once per layout; the visible one). */
export function payButton(page: Page): Locator {
  return page
    .getByRole('button', { name: /^Pay A\$/ })
    .locator('visible=true')
    .first();
}

/** The amount of the Pay button in minor units: what the page says the buyer pays. */
export async function payAmount(page: Page): Promise<number> {
  const text = (await payButton(page).textContent()) ?? '';
  const match = /A\$([\d,]+)\.(\d{2})/.exec(text);
  const [, dollars, cents] = match ?? [];
  if (dollars === undefined || cents === undefined) {
    throw new Error(`No amount on the Pay button: ${text}`);
  }
  return Number(dollars.replaceAll(',', '')) * 100 + Number(cents);
}

/**
 * Answers Stripe's test 3D Secure page (its own frames, opened by the page's handleNextAction):
 * `Complete` approves the payment, `Fail` refuses it, as the bank's check would. Returns once the
 * page has closed.
 */
export async function answerThreeDSecure(page: Page, answer: 'Complete' | 'Fail'): Promise<void> {
  const deadline = Date.now() + 60_000;
  let clicked = false;
  while (Date.now() < deadline) {
    let open = false;
    for (const frame of page.frames()) {
      const button = frame.getByRole('button', { name: answer, exact: true });
      if ((await button.count().catch(() => 0)) === 0) continue;
      if (
        !(await button
          .first()
          .isVisible()
          .catch(() => false))
      )
        continue;
      open = true;
      // Stripe's test page can show the button before it listens: a click it missed leaves the
      // page open, so it is clicked again until the page closes.
      await button
        .first()
        .click({ timeout: 5_000 })
        .then(() => (clicked = true))
        .catch(() => undefined);
      await button
        .first()
        .waitFor({ state: 'hidden', timeout: 5_000 })
        .catch(() => undefined);
      break;
    }
    if (clicked && !open) return;
    await page.waitForTimeout(500);
  }
  throw new Error(
    clicked
      ? `Stripe's 3D Secure page stayed open after ${answer}`
      : `Stripe's 3D Secure page with ${answer} did not open`,
  );
}

/** Everything up to Pay: logged in, one product in the cart, Pickup, the card typed in. */
export async function readyToPay(
  page: Page,
  buyer: Buyer,
  card: string,
  product = { query: 'sourdough', name: 'Sourdough loaf, 800 g' },
): Promise<number> {
  await logIn(page, buyer);
  await addFromSearch(page, product.query, product.name);
  await openCheckout(page);
  await choosePickup(page);
  await enterCard(page, card);
  await expect(payButton(page)).toBeEnabled();
  return payAmount(page);
}

/**
 * Presses Pay and waits for the API's answer to `POST orders/pay` (through the site's relay).
 * Returns its status and code, so a refusal is named in the test's failure, not a timeout.
 */
export async function pressPay(page: Page): Promise<{ status: number; code: string | null }> {
  // A Pay pressed on an empty name is stopped by the page and sends nothing. The name typed in
  // enterCard must still be there: it is checked, not typed again, so a page that loses it after
  // the fact (a real bug for a buyer) fails here by name instead of as a timeout.
  const name = page.getByLabel('Name on card');
  if (await name.isVisible()) {
    await expect(name, 'the name on the card was lost before Pay').toHaveValue('Eve Tester', {
      timeout: 2_000,
    });
  }
  const answer = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/orders/pay') && response.request().method() === 'POST',
    { timeout: 60_000 },
  );
  await payButton(page).click();
  const response = await answer;
  const body: unknown = await response.json().catch(() => null);
  const code =
    typeof body === 'object' && body !== null && 'code' in body && typeof body.code === 'string'
      ? body.code
      : null;
  return { status: response.status(), code };
}
