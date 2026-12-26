import { expect, test } from '@playwright/test';

// A sign-in sent before the page's script runs (a slow phone, a blocked script) is a plain form send.
// It must be a POST: as a GET the password would land in the address, the history and the logs.
// The buyer site draws its sign-in form with the script, so only the panel can show this.
test.use({ javaScriptEnabled: false });

test('a seller sign-in without the script keeps the password out of the address', async ({
  page,
}) => {
  await page.goto('http://seller.localhost:3001/sign-in');
  await page.locator('input[type="email"]').fill('nobody@example.com');
  await page.locator('input[type="password"]').fill('not-a-real-password');
  const sent = page.waitForRequest((request) => request.isNavigationRequest());
  await page.locator('form button[type="submit"]').click();
  const request = await sent;
  expect(request.method()).toBe('POST');
  expect(request.url()).not.toMatch(/password|nobody/u);
  await expect(page.locator('input[type="password"]')).toHaveValue('');
  expect(page.url()).toBe('http://seller.localhost:3001/sign-in');
});
