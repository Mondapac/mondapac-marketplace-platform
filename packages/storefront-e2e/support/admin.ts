import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { adminAccount, adminCode } from './backend.mjs';

// The admin panel side of the tests (scripts/e2e/start-stack.sh serves it on admin.localhost:3002):
// the loader's admin signs in once per test file with password and a two-step code, as in the
// panel, and each test opens pages in that signed-in context.

export const ADMIN_URL = process.env.ADMIN_URL ?? 'http://admin.localhost:3002';

/** Signs the loader's admin in on the panel's own pages; answers the signed-in context. */
export async function signedInAdmin(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext({
    baseURL: ADMIN_URL,
    locale: 'en-AU',
    timezoneId: 'Australia/Brisbane',
  });
  const page = await context.newPage();
  const { email, password } = adminAccount();
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await typeCode(page, page.getByRole('main'));
  await page.waitForURL((url) => url.pathname === '/');
  await page.close();
  return context;
}

/**
 * Types a fresh two-step code into the six digit boxes inside `scope`. The sixth digit sends it,
 * as for a person (no Verify click: a code is accepted once, so a second send would be refused).
 */
export async function typeCode(page: Page, scope: ReturnType<Page['getByRole']>): Promise<void> {
  const first = scope.getByRole('textbox', { name: 'Digit 1 of 6' });
  await expect(first).toBeVisible();
  const code = await adminCode();
  await first.click();
  await page.keyboard.type(code);
}

/**
 * Opens a panel page and collects what would mean a broken page: an uncaught error or a console
 * error while it loads, or the panel's error screen. Answers the page and the problems found.
 */
export async function openChecked(
  context: BrowserContext,
  path: string,
): Promise<{ page: Page; problems: string[] }> {
  const page = await context.newPage();
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  const response = await page.goto(path);
  if (response === null || response.status() >= 400) {
    problems.push(`HTTP ${response?.status() ?? 'no response'} for ${path}`);
  }
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  if (await page.getByText('This page could not be shown').isVisible()) {
    problems.push(`the error page for ${path}`);
  }
  return { page, problems };
}
