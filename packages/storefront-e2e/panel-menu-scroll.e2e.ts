import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { openChecked, signedInAdmin } from './support/admin.ts';
import { boxesTheMenuStretches } from './support/menu-scroll.ts';

// The side menu of the panels has one scrollbar, its list's own (john, 30 Dec 2026: two bars side by
// side at Accounting > Overview). Both panels draw it with the same kit parts (AppShell, Sidebar),
// so the admin panel stands for both. The window is short, so the list always overflows, and the
// scrollbars take up space as on Windows: Playwright hides them unless told not to.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

let admin: BrowserContext;
test.beforeAll(async ({ browser }) => {
  admin = await signedInAdmin(browser);
});
test.afterAll(async () => {
  await admin?.close();
});

/** Only the list scrolls, in both reading directions. */
async function expectOneScroller(page: Page) {
  for (const dir of ['ltr', 'rtl']) {
    await page.evaluate((value) => (document.documentElement.dir = value), dir);
    const { list, around } = await boxesTheMenuStretches(page);
    expect(list, `the list overflows the short window (${dir})`).toBeGreaterThan(0);
    expect(around, `boxes the menu stretches (${dir})`).toEqual([]);
  }
  await page.evaluate(() => (document.documentElement.dir = 'ltr'));
}

test('the menu has one scrollbar, with every group open and as an icon rail', async () => {
  const { page, problems } = await openChecked(admin, '/');
  await page.setViewportSize({ width: 1280, height: 400 });
  const menu = page.getByRole('navigation', { name: 'Admin' });

  const closed = menu.locator('button[aria-expanded="false"]');
  while ((await closed.count()) > 0) {
    const left = await closed.count();
    await closed.first().click();
    await expect(closed).toHaveCount(left - 1);
  }
  await expectOneScroller(page);

  // On the rail every name is a text for screen readers only, the kind that once left the list.
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await page.mouse.move(900, 300);
  await expect(page.locator('aside [data-rail="true"]')).toBeVisible();
  await expectOneScroller(page);

  expect(problems).toEqual([]);
  await page.close();
});
