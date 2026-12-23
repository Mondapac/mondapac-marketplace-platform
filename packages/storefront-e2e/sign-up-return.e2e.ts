import { expect, test } from '@playwright/test';
import { BUYER_PASSWORD, confirmLinkToken } from './support/backend.mjs';

// Create account with a password (john, 23 Dec 2026): the buyer goes back to the page the account
// was created on. The mailed link opens in a new tab, as a mail program opens it, so the page has
// to survive outside the first tab.

test('confirming the email goes back to the page the account was created on', async ({
  page,
  context,
}) => {
  const email = `e2e-return-${Date.now().toString(36)}@buyers.example`;
  await page.goto('/search?q=rice');
  await page.getByRole('button', { name: 'Necessary only' }).click();
  await page.getByRole('banner').getByRole('button', { name: 'Log in' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Use password instead' }).click();
  await dialog.getByRole('button', { name: 'Create account' }).click();
  await dialog.getByLabel('Email').fill(email);
  await dialog.getByRole('textbox', { name: 'Password' }).fill(BUYER_PASSWORD);
  const since = Date.now() - 2000;
  await dialog.locator('form button[type=submit]').click();
  await expect(dialog.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  const token = await confirmLinkToken(email, since);
  // The worker sends the mail before it stores the link's hash (identity design 9): a link opened
  // too early answers "cannot be used", so a new tab tries again (at most 5 times, as each counts).
  for (let attempt = 1; ; attempt += 1) {
    const tab = await context.newPage();
    await tab.goto(`/account/confirm-email#${token}`);
    await tab.getByRole('textbox', { name: 'Password' }).fill(BUYER_PASSWORD);
    const answered = tab.waitForResponse((response) =>
      response.url().endsWith('/api/identity/customer/confirm-email'),
    );
    await tab.getByRole('button', { name: 'Confirm email' }).click();
    const status = (await answered).status();
    if (status === 400 && attempt < 5) {
      await tab.close();
      await page.waitForTimeout(1000);
      continue;
    }
    expect(status).toBe(200);
    await expect(tab).toHaveURL(/\/search\?q=rice$/);
    await expect(tab.getByRole('banner').getByRole('button', { name: 'Log out' })).toBeVisible();
    return;
  }
});
