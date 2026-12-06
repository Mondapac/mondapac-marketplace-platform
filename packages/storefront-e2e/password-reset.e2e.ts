import { expect, test } from '@playwright/test';
import { newBuyer, resetLinkToken, signInStatus } from './support/backend.mjs';

// Forgot password on the buyer site, end to end (buyer sign-in redesign, phase 0): the form asks
// the API for a link and answers the same for an address with no account; the mailed link opens
// /account/reset-password, the new password is saved, every session of the account has ended, the
// old password no longer works and the new one does; the same link cannot be used twice.

const NEW_PASSWORD = 'E2e-Reset-Passw0rd-2026-new';

test('a buyer resets a forgotten password with the mailed link', async ({ page }) => {
  const buyer = await newBuyer('reset');
  // The buyer made by the API is signed in there: that session must end with the reset.
  expect((await buyer.session.request('GET', '/identity/customer/session')).status).toBe(200);

  await page.goto('/account');
  await page.getByRole('button', { name: 'Necessary only' }).click();
  // The emailed-code steps lead the log-in page; Forgot password? is on the password form.
  await page.getByRole('button', { name: 'Use password instead' }).click();
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Reset your password' })).toBeVisible();

  // An address with no account gets the same answer, and the API is asked each time.
  const unknownAsked = page.waitForResponse((response) =>
    response.url().endsWith('/api/identity/customer/password-reset-email'),
  );
  await page.getByLabel('Email').fill(`nobody-${Date.now().toString(36)}@buyers.example`);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  expect((await unknownAsked).status()).toBe(202);
  const sent = page.getByText('If an account uses that email');
  await expect(sent).toBeVisible();
  const unknownText = await page.locator('main').innerText();

  await page.getByRole('button', { name: 'Back to log in' }).click();
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  const since = Date.now() - 2000;
  const asked = page.waitForResponse((response) =>
    response.url().endsWith('/api/identity/customer/password-reset-email'),
  );
  await page.getByLabel('Email').fill(buyer.email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  expect((await asked).status()).toBe(202);
  await expect(sent).toBeVisible();
  expect(await page.locator('main').innerText()).toBe(unknownText);

  // The mailed link: the token is in the fragment, which the page removes from the address bar.
  const token = await resetLinkToken(buyer.email, since);
  await page.goto(`/account/reset-password#${token}`);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Choose a new password' }),
  ).toBeVisible();
  // The heading is already in the server-rendered page; the fragment is removed by an effect after
  // the page hydrates, and the form (with this field) is drawn only once the token is read. Wait for
  // the field before checking the address bar, or a slow runner checks before the effect has run.
  const newPassword = page.getByRole('textbox', { name: 'New password' });
  await expect(newPassword).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  await newPassword.fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Password changed' })).toBeVisible();

  // Every session of the account ended; the old password is refused, the new one works.
  expect((await buyer.session.request('GET', '/identity/customer/session')).status).toBe(401);
  expect(await signInStatus(buyer.email, buyer.password)).toBe(401);
  // Logged in on the page (the cookie banner was answered at the start, so not logIn()).
  await page.goto('/account');
  await page.getByRole('button', { name: 'Use password instead' }).click();
  await page.getByLabel('Email').fill(buyer.email);
  await page.getByRole('textbox', { name: 'Password' }).fill(NEW_PASSWORD);
  const signedIn = page.waitForResponse(
    (response) => response.url().endsWith('/api/identity/customer/sign-in') && response.ok(),
  );
  await page.locator('main form button[type=submit]').click();
  await signedIn;
  // The account home ("You" hub): its profile block with Edit profile.
  await expect(page.getByRole('link', { name: 'Edit profile' })).toBeVisible();

  // The link works once.
  await page.goto(`/account/reset-password#${token}`);
  await page.getByRole('textbox', { name: 'New password' }).fill(`${NEW_PASSWORD}-again`);
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'This link cannot be used' }),
  ).toBeVisible();
});
