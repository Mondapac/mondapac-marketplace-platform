import { expect, test } from '@playwright/test';
import { signInCode } from './support/backend.mjs';
import { addFromSearch } from './support/storefront.ts';

// Checkout step 1 for a guest (guest sign-up PR 2.1): the account is made in the page itself, with
// no dialog, and the cart of the browser goes with it. A reload while the buyer is in their mailbox
// opens the code step again and sends no second mail.

const LOAF = 'Sourdough loaf, 800 g';

test('a guest creates an account in the checkout page and keeps the cart', async ({ page }) => {
  const email = `e2e-guest-${Date.now().toString(36)}@buyers.example`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Necessary only' }).click();
  await addFromSearch(page, 'sourdough', LOAF);
  await page.goto('/cart');
  await page.locator('main').getByRole('button', { name: 'Checkout' }).first().click();
  await page.waitForURL('**/checkout');

  const account = page.getByRole('region', { name: 'Account' });
  await expect(account.getByRole('heading', { level: 2, name: 'Account' })).toBeVisible();
  let asked = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/identity/customer/email-code')) asked += 1;
  });
  const since = Date.now() - 2000;
  await account.getByLabel('Email').fill(email);
  await account.getByRole('button', { name: 'Continue' }).click();
  await expect(account.getByRole('group', { name: '6-digit code' })).toBeVisible();
  const code = await signInCode(email, since);

  await page.reload();
  await expect(account.getByRole('group', { name: '6-digit code' })).toBeVisible();
  await expect(account.getByText(email)).toBeVisible();
  // The worker sends the mail before it stores the code's hash: a code typed too early is refused,
  // so it is typed again (at most 3 times, as each counts).
  for (let attempt = 1; ; attempt += 1) {
    const answered = page.waitForResponse((response) =>
      response.url().endsWith('/api/identity/customer/email-code/verify'),
    );
    await account.getByRole('textbox', { name: 'Digit 1 of 6' }).fill(code);
    const response = await answered;
    if (response.status() === 400 && attempt < 3) {
      expect(await response.json()).toMatchObject({ code: 'code.invalid' });
      await expect(account.getByRole('alert')).toBeVisible();
      await page.waitForTimeout(1000);
      continue;
    }
    expect(response.status()).toBe(200);
    break;
  }

  await expect(account.getByRole('heading', { name: 'Welcome to Mondapac' })).toBeVisible();
  await expect(account.getByRole('checkbox')).not.toBeChecked();
  await account.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Delivery address' })).toBeFocused();
  expect(asked).toBe(1);
  await expect(page).toHaveURL(/\/checkout$/);
  // The summary is on the page once per layout; the visible one names the loaf.
  await expect(page.locator('main').getByText(LOAF).locator('visible=true').first()).toBeVisible();
  await expect(page.getByRole('banner').getByRole('button', { name: 'Log out' })).toBeVisible();
});
