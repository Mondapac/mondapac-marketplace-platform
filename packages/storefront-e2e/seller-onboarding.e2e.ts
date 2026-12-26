import { devices, expect, test, type Page } from '@playwright/test';
import { sellerAccount, signInCode } from './support/backend.mjs';

// Seller sign-up (ADR-0071 decision 6; seller sign-up journey PR 1.2): name and email on the buyer
// site, the mailed six digits on the seller panel, a password once, and the seller's application.
// The later steps of the application join this file with their own pull requests.

const PANEL = process.env.SELLER_URL ?? 'http://seller.localhost:3001';
const PASSWORD = 'river stone apple tea';

/** Name and email on /sell; answers the time before the mail, once the panel asks for the code. */
async function startOnSellPage(page: Page, email: string): Promise<number> {
  await page.goto('/sell');
  await page.getByRole('button', { name: 'Necessary only' }).click();
  await page.getByLabel('Your name').fill('Maryam Rahimi');
  await page.getByLabel('Email').fill(email);
  const since = Date.now() - 2000;
  await page.getByRole('button', { name: 'Create my seller account' }).click();
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
  // The one-time reference leaves the address bar.
  await expect(page).toHaveURL(`${PANEL}/sign-up/code`);
  await expect(page.getByText(email)).toBeVisible();
  return since;
}

/**
 * Types the code; the sixth digit sends it, as for a person. The worker sends the mail a moment
 * before it stores the code, and a code typed in that moment is refused without costing a try (all 5
 * still left): only then it is typed again, a second later, at most 5 times.
 */
async function typeCode(page: Page, code: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    await expect(page.getByRole('textbox', { name: 'Digit 1 of 6' })).toBeFocused();
    const answered = page.waitForResponse((r) => r.url().endsWith('/sign-up/code/verify'));
    await page.keyboard.type(code);
    const answer = await answered;
    if (answer.status() !== 400 || attempt === 5) return;
    const body = (await answer.json()) as { details?: { attemptsLeft?: number } };
    if (body.details?.attemptsLeft !== 5) return;
    await page.waitForTimeout(1000);
  }
}

async function choosePassword(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Choose a password' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Save and start' }).click();
  await expect(page).toHaveURL(new RegExp(`^${PANEL}/account-setup`));
}

const address = (tag: string) => `e2e-seller-${tag}-${Date.now().toString(36)}@sellers.example`;

test('a seller signs up on a computer', async ({ page }) => {
  const email = address('desktop');
  const since = await startOnSellPage(page, email);
  const code = await signInCode(email, since);

  // A wrong code first: the boxes empty and the page says how many tries are left.
  await typeCode(page, code === '000000' ? '000001' : '000000');
  await expect(page.getByRole('alert').getByText(/4 tries left/)).toBeVisible();
  await typeCode(page, code);
  await choosePassword(page);
});

test('the one-time reference does not come back when sign-up closes at the last step', async ({
  page,
}) => {
  const email = address('closed');
  const since = await startOnSellPage(page, email);
  await typeCode(page, await signInCode(email, since));
  await page.route('**/sign-up/code/password', (route) =>
    route.fulfill({ status: 403, json: { statusCode: 403, code: 'seller-sign-up.closed' } }),
  );
  await page.getByRole('textbox', { name: 'Password' }).fill(PASSWORD);
  // The page reads the Market's switch again, through the router.
  const refreshed = page.waitForResponse((r) => {
    const headers = r.request().headers();
    return (
      new URL(r.url()).pathname === '/sign-up/code' &&
      headers['rsc'] !== undefined &&
      headers['next-router-prefetch'] === undefined
    );
  });
  await page.getByRole('button', { name: 'Save and start' }).click();
  await refreshed;
  await expect(page.getByText(/until we open again/)).toBeVisible();
  // The router writes its own address back a moment after the answer: watched for a second.
  for (let look = 0; look < 10; look += 1) {
    expect(page.url()).toBe(`${PANEL}/sign-up/code`);
    await page.waitForTimeout(100);
  }
});

test('Back from "use another email" shows the code step again', async ({ page }) => {
  await startOnSellPage(page, address('back'));
  await page.getByRole('link', { name: 'Wrong address? Use another email' }).click();
  await expect(page).toHaveURL(`${PANEL}/sign-up`);
  await expect(page.getByRole('button', { name: 'Create my seller account' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
  await expect(page).toHaveURL(`${PANEL}/sign-up/code`);
});

test('an email with a seller account gets the same pages, and sign-in after the code', async ({
  page,
}) => {
  const { email } = sellerAccount('kedron');
  const since = await startOnSellPage(page, email);
  await typeCode(page, await signInCode(email, since));
  await expect(
    page.getByRole('heading', { name: 'You already have a seller account' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(`${PANEL}/sign-in`);
});

test.describe('on a phone', () => {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
  test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

  test('a seller signs up, and each step survives a page the phone dropped', async ({ page }) => {
    const email = address('phone');
    const since = await startOnSellPage(page, email);
    const code = await signInCode(email, since);

    // Back from the mail app: the browser had dropped the page and loads it again.
    await page.reload();
    await expect(page.getByText(email)).toBeVisible();
    await typeCode(page, code);
    await expect(page.getByRole('heading', { name: 'Choose a password' })).toBeVisible();
    await page.reload();
    await choosePassword(page);
  });
});
