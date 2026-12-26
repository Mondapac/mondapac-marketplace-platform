// The pictures of the Seller guide. What `as`, `path`, `steps` and `part` mean: ../shoot.mjs and
// apps/docs/src/content/docs/developers/working/take-pictures.md.
const kedron = (name, path, steps) => ({
  name: `seller/${name}`,
  app: 'seller',
  as: 'kedron',
  path,
  ...(steps ? { steps } : {}),
});

/** Opens the first link of the page's list whose address starts with `start`. */
const openFirst = (start) => async (page) => {
  await page.locator(`main a[href^="${start}"]`).first().click();
  await page.waitForURL(`**${start}*`);
};

/** Opens the offer of the product with this name. */
const openOffer = (product) => async (page) => {
  await page.getByText(product, { exact: true }).first().click();
  await page.waitForURL('**/offers/*');
};

/** Scrolls until the words stand just under the bar of the panel. */
const toTop = (words) =>
  words.evaluate((element) => {
    element.style.scrollMarginTop = '140px';
    element.scrollIntoView({ block: 'start' });
  });

/** Takes the cursor out of the field, so that no picture shows a half-typed form. */
const leaveField = (page) => page.evaluate('document.activeElement?.blur()');

/** The samples may use the name of a real street. A picture shows an invented one. */
const hideStreet = (page) =>
  page.getByText('149 Moggill Road').evaluate((line) => {
    line.textContent = line.textContent.replace('149 Moggill Road', '1 Example Street');
  });

export const shots = [
  kedron('tasks', '/tasks'),
  kedron('orders-table', '/orders'),
  kedron('orders-board', '/orders?view=board'),
  kedron('order-details', '/orders?tab=preparing', openFirst('/orders/')),
  kedron('order-unavailable', '/orders?tab=preparing', async (page) => {
    await openFirst('/orders/')(page);
    await page.getByRole('button', { name: 'Mark unavailable' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('input').first().fill('1');
    await leaveField(page);
    await dialog
      .getByText(/refund/i)
      .last()
      .waitFor();
  }),
  kedron('packing-slip', '/orders?tab=preparing', async (page) => {
    await openFirst('/orders/')(page);
    await page.goto(`${page.url().split('?')[0]}/packing-slip`);
  }),
  kedron('counter', '/counter', async (page) => {
    await page.getByRole('button', { name: 'Start' }).click();
    await page.getByText('Checking for orders').waitFor({ state: 'hidden' });
  }),
  kedron('products', '/products'),
  kedron('product-new', '/products/new'),
  kedron('offers', '/offers', async (page) => {
    // The table is wider than the picture with every column on.
    await page.getByRole('button', { name: 'Columns' }).first().click();
    await page.getByRole('checkbox', { name: 'Submitted' }).uncheck();
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await page.getByText(/^Live \(/).click();
  }),
  kedron('offer', '/offers', async (page) => {
    await openOffer('Lamb cutlets, 500 g')(page);
    await toTop(page.getByRole('heading', { name: 'Sizes, prices and stock' }));
  }),
  kedron('prices', '/offers', async (page) => {
    await openOffer('Lamb cutlets, 500 g')(page);
    await page.getByRole('button', { name: 'Details' }).first().click();
    await toTop(page.getByRole('tab', { name: 'Price' }));
  }),
  kedron('stock', '/offers', async (page) => {
    await openOffer('Diced lamb')(page);
    await page.goto(`${page.url().split('?')[0]}/stock`);
  }),
  kedron('import', '/products/import'),
  kedron('discounts', '/discounts'),
  kedron('discount-new', '/discounts/new?type=SELLER_SALE', async (page) => {
    await page.getByLabel('Name').first().fill('Weekend lamb sale');
    await page.getByLabel('Percentage off (%)').fill('10');
    await page.getByRole('combobox', { name: 'Products' }).click();
    await page.getByRole('option', { name: /Lamb shoulder/ }).click();
    await page.keyboard.press('Escape');
    await leaveField(page);
  }),
  kedron('campaigns', '/campaigns'),
  kedron('invite-customers', '/invite-customers'),
  kedron('exclusive-perks', '/exclusive-perks'),
  kedron('refer-a-seller', '/refer-a-seller'),
  kedron('category-proposals', '/category-proposals', async (page) => {
    await page.getByLabel(/Platform category/).selectOption({ label: 'Meat' });
    await page.getByLabel('Shelf name').fill('Slow-cook cuts');
    await page.getByLabel(/Short description/).fill('For the oven and the slow cooker.');
    await leaveField(page);
  }),
  kedron('value-suggestions', '/value-suggestions'),
  kedron('customers', '/customers'),
  kedron('reviews', '/reviews'),
  kedron('performance', '/performance'),
  kedron('earnings', '/earnings'),
  kedron('payout-account', '/accounting/payout-account'),
  kedron('store-profile', '/settings/store-profile'),
  kedron('store-hours', '/settings/store-hours'),
  kedron('store-status', '/', async (page) => {
    await page.getByRole('button', { name: /Store status/ }).click();
  }),
  kedron('stock-locations', '/settings/stock-locations'),
  kedron('order-alerts', '/settings/order-alerts'),
  kedron('team', '/settings/team'),
  kedron('certificates', '/settings/certificates'),
  kedron('security', '/account/security'),
  kedron('sessions', '/account/sessions'),
  kedron('dashboard', '/'),
  // Last: it leaves drafts in the list of offers.
  kedron('quick-entry', '/offers', async (page) => {
    await page.getByRole('button', { name: 'Add offer' }).click();
    const dialog = page.getByRole('dialog');
    // A product that already has an offer cannot be ticked, so each run takes the first free ones.
    const free = dialog.locator('input[type="checkbox"]:enabled');
    await free.first().waitFor();
    for (const at of [0, 1, 2]) await free.nth(at).check();
    await dialog.getByRole('button', { name: /^Sell these/ }).click();
    await dialog.waitFor({ state: 'hidden' });
    const fields = page.locator('main table input');
    // Each row: the price, then the stock at each of the two locations.
    for (const [at, value] of ['4.50', '30', '10', '9.90', '12', '0'].entries()) {
      await fields.nth(at).fill(value);
    }
    await leaveField(page);
    await page.getByText('Stock for all sizes').scrollIntoViewIfNeeded();
    await page.mouse.move(800, 500);
    await page.mouse.wheel(0, 400);
  }),
  { name: 'seller/sign-up', app: 'seller', path: '/sign-up' },
  { name: 'seller/account-setup', app: 'seller', as: 'nundah', path: '/account-setup' },
  {
    name: 'seller/setup-business',
    app: 'seller',
    as: 'nundah',
    path: '/account-setup/business-details',
  },
  { name: 'seller/account-review', app: 'seller', as: 'nundah', path: '/account-setup/review' },
  { name: 'seller/get-ready', app: 'seller', as: 'taringa', path: '/', steps: hideStreet },
];
