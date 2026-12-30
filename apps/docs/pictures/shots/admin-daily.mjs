// The pictures of the Admin guide, daily work: get started, inbox, sales, fulfilment, catalogue,
// sellers and customers. What the fields mean: ../shoot.mjs and
// apps/docs/src/content/docs/developers/working/take-pictures.md.
const admin = (name, path, steps) => ({
  name: `admin/daily/${name}`,
  app: 'admin',
  as: 'admin',
  path,
  ...(steps ? { steps } : {}),
});

/** Opens the row or link with these words, which leads to an address with `part` in it. */
const openNamed = (words, part) => async (page) => {
  await page.locator(`main a[href*="${part}"]`).filter({ hasText: words }).first().click();
  await page.waitForURL((url) => url.pathname.includes(part));
};

/** Searches a list for these words and opens the first row that has them. */
const searchAndOpen = (words, part) => async (page) => {
  const main = page.locator('main');
  await main.getByRole('searchbox').first().fill(words);
  await page.keyboard.press('Enter');
  const row = main.locator('tbody tr').filter({ hasText: words });
  await main
    .locator('tbody tr')
    .filter({ hasNotText: words })
    .first()
    .waitFor({ state: 'detached' });
  await row.first().getByText(words).first().click();
  await page.waitForURL((url) => url.pathname.includes(part));
};

/** Searches a list and leaves the result open. */
const listOf = (words) => async (page) => {
  await page.locator('main').getByRole('searchbox').first().fill(words);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);
  await leaveField(page);
};

/** Opens the certificate of Moorooka Dairy that waits for a decision. */
const openCertificate = async (page) => {
  await page.locator('main tbody tr').filter({ hasText: 'Moorooka' }).getByRole('button').click();
  await page.getByRole('menuitem', { name: 'Open' }).click();
  await page.getByText('Submitted values').waitFor();
  await page.waitForTimeout(2500);
};

/** Opens the application that waits for a decision. */
const openApplication = async (page) => {
  await openNamed('Taringa', '/sellers/')(page);
  await page.getByText('Operating address').waitFor();
  await page.waitForTimeout(2500);
  await tidy(page);
};

/** Scrolls until the words stand just under the bar of the panel. */
const toTop = (words) =>
  words.evaluate((element) => {
    element.style.scrollMarginTop = '140px';
    element.scrollIntoView({ block: 'start' });
  });

/** Opens the order of this buyer from the list, in the tab with these words. */
const openOrderOf = (buyer, tab) => async (page) => {
  if (tab) await page.locator('main').getByText(tab).first().click();
  await page.waitForTimeout(2000);
  const row = page.locator('main tbody tr').filter({ hasText: buyer });
  await row.first().locator('a[href^="/orders/"]').first().click();
  await page.waitForURL('**/orders/*');
};

/** Selects a category in the tree and waits for its details. */
const openCategory = (name) => async (page) => {
  await page.locator('main').getByText(name, { exact: true }).first().click();
  await page.getByText('View products').first().waitFor();
};

/** Takes the cursor out of the field, so that no picture shows a half-typed form. */
const leaveField = (page) => page.evaluate('document.activeElement?.blur()');

/** Chooses the columns of a list, so that no column is cut off in the picture. */
const columns =
  ({ hide = [], show = [] }) =>
  async (page) => {
    await page.getByRole('button', { name: 'Columns' }).first().click();
    const dialog = page.getByRole('dialog');
    for (const name of hide) await dialog.getByRole('checkbox', { name }).uncheck();
    for (const name of show) await dialog.getByRole('checkbox', { name }).check();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await dialog.waitFor({ state: 'detached' });
  };

const hideColumns = (...hide) => columns({ hide });

/**
 * What stands in the samples but not in a real panel, or could belong to somebody: the name of a
 * street, a business number, the address of this machine, the test fleet's long reference, and the
 * time of a delivery that the script finished within a second.
 */
const tidy = (page) =>
  page.evaluate(() => {
    const { document, NodeFilter } = globalThis;
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const { currentNode: text } = texts;
      text.data = text.data
        .replace(/\d+ [A-Z][a-z]+ (Road|Street|Avenue|Terrace|Drive|Parade)/, '1 Example Street')
        .replace(/\b\d{2} \d{3} \d{3} \d{3}\b/, '12 345 678 901')
        .replace(/\b\d{11}\b/, '12345678901')
        .replace(/storefront\.localhost:\d+/, 'shop.example')
        .replace(/fake-[0-9a-f-]+/, 'TF-7K2M9Q')
        .replace(/^0 min$/, '42 min');
    }
  });

export const shots = [
  { name: 'admin/daily/sign-in', app: 'admin', path: '/sign-in', steps: leaveField },
  admin('panel', '/orders', hideColumns('Items', 'Progress', 'Next deadline')),
  admin('profile', '/account/profile'),
  admin('dashboard', '/'),
  admin('list', '/catalog/products', listOf('Lamb')),
  admin('work-queue', '/work-queue'),
  admin('certificates', '/certificates'),
  admin('certificate', '/certificates', openCertificate),
  admin('certificate-checks', '/certificates', async (page) => {
    await openCertificate(page);
    await toTop(page.getByText('Checks', { exact: true }).first());
  }),
  admin('catalogue-requests', '/review'),
  admin('product-version', '/review', openNamed('Smoked beef', '/review/products/')),
  admin('offer-reviews', '/offer-reviews', async (page) => {
    await page.getByText(/^Edits \(/).click();
  }),
  admin('diet-reviews', '/diet-reviews'),
  admin('held-prices', '/price-holds', hideColumns('Price type')),
  admin(
    'system-requests',
    '/system-requests',
    columns({ hide: ['Subject', 'Applied'], show: ['Review due'] }),
  ),
  admin('seller-requests', '/sellers?tab=awaiting-review'),
  admin('seller-application', '/sellers?tab=awaiting-review', openApplication),
  admin('seller-decision', '/sellers?tab=awaiting-review', async (page) => {
    await openApplication(page);
    await toTop(page.getByRole('heading', { name: 'Decision' }).first());
  }),
  admin(
    'sellers',
    '/sellers',
    hideColumns('Service area', 'Business activity', 'GST check', 'Submitted', 'Last change'),
  ),
  admin('seller-overview', '/sellers', async (page) => {
    await openNamed('Kedron Family Butchers', '/sellers/')(page);
    await page.getByText('Seller health').first().waitFor();
    await page.waitForTimeout(2000);
    await tidy(page);
  }),
  admin('issuers', '/certificates/issuers', async (page) => {
    await page.locator('main').getByText('Active', { exact: true }).first().click();
    await openNamed('Sample', '/certificates/issuers/')(page);
  }),
  admin('certificate-types', '/certificates/types'),
  admin('orders', '/orders', async (page) => {
    await hideColumns('Items', 'Progress', 'Next deadline')(page);
    await page.locator('main').getByText(/^All/).first().click();
    await page.waitForTimeout(2000);
  }),
  admin('order', '/orders', openOrderOf('Fatima Haddad', /^Closed/)),
  admin('order-delivery', '/orders', async (page) => {
    await openOrderOf('Grace Murphy', /^Courier problems/)(page);
    await page.getByText('Carrier reference').waitFor();
    await toTop(page.getByText('Delivery needs a look').first());
    await page.waitForTimeout(1500);
    await tidy(page);
  }),
  admin('order-document', '/orders', async (page) => {
    await openOrderOf('Fatima Haddad', /^Closed/)(page);
    await page.goto(`${page.url().split('?')[0]}/document`);
    await page.waitForTimeout(2000);
  }),
  admin('refund-dialog', '/shipments', async (page) => {
    await page.getByText(/^Delivered \(/).click();
    await page.waitForTimeout(2000);
    await page.locator('main tbody a[href*="/orders/"]').first().click();
    await page.waitForURL('**/orders/*');
    await page.getByRole('button', { name: 'Refund…' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('input').first().fill('1');
    await dialog.getByLabel('Reason').selectOption({ label: 'Damaged' });
    await leaveField(page);
  }),
  admin('refunds', '/refunds'),
  admin('invoices', '/invoices'),
  admin('shipments', '/shipments', async (page) => {
    await hideColumns('Paid', /^Delivery$/, 'Carrier and tracking', /^Total/)(page);
    await page.getByText(/^All \(/).click();
    await page.waitForTimeout(2000);
  }),
  admin('fleet-board', '/shipments/fleet-board', async (page) => {
    await page.getByText('Last 7 days').click();
    await page.waitForTimeout(2000);
    await tidy(page);
  }),
  admin('pickups', '/pickups'),
  admin('deliveries', '/delivery-costs'),
  admin('courier-invoice-new', '/delivery-costs/invoices/new', async (page) => {
    await page.getByLabel('Courier').selectOption({ label: 'Test fleet' });
    await page.getByLabel('Invoice number').fill('TF-2026-1231');
    await page.getByLabel('Invoice date').fill('2026-12-30');
    await page.getByLabel(/^Invoice total/).fill('81.19');
    const file = { name: 'invoice-december.csv', mimeType: 'text/csv' };
    const buffer = Buffer.from('reference,type,amount\nTF-20931,delivery,13.20\n');
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles({ ...file, buffer });
    await leaveField(page);
  }),
  admin(
    'courier-invoice',
    '/delivery-costs?tab=invoices',
    openNamed('TF-2026-1230', '/delivery-costs/invoices/'),
  ),
  admin('products', '/catalog/products', async (page) => {
    await columns({ show: ['Offers', 'Scope'] })(page);
    await listOf('Beef')(page);
  }),
  admin('product-edit', '/catalog/products', searchAndOpen('Diced lamb', '/catalog/products/')),
  admin('import-products', '/catalog/products/import'),
  admin('categories', '/catalog/categories', openCategory('Lamb')),
  admin('category', '/catalog/categories', async (page) => {
    await openCategory('Lamb')(page);
    await page.locator('main').getByText('Edit category', { exact: true }).first().click();
    await page.waitForURL('**/catalog/categories/*');
  }),
  admin('attributes', '/catalog/attributes'),
  admin('attribute', '/catalog/attributes', openNamed('Pack size', '/catalog/attributes/')),
  admin('missing-details', '/catalog/attributes?tab=missing-details', async (page) => {
    const boxes = page.locator('main tbody tr').getByRole('checkbox');
    for (const row of [0, 1, 2]) await boxes.nth(row).check();
    await page.getByRole('button', { name: 'Bulk action' }).click();
  }),
  admin('attribute-sets', '/catalog/attribute-sets'),
  admin(
    'attribute-set',
    '/catalog/attribute-sets',
    openNamed('Grocery', '/catalog/attribute-sets/'),
  ),
  admin('variants', '/catalog/variants', async (page) => {
    await page.locator('main').getByText('Pack size', { exact: true }).first().click();
    await page.waitForTimeout(2000);
  }),
  admin('size-requests', '/catalog/variants?tab=waiting'),
  admin('brands', '/catalog/brands'),
  admin('brand', '/catalog/brands', openNamed('Spice Route', '/catalog/brands/')),
  admin('brands-unlinked', '/catalog/brands/unlinked', async (page) => {
    await page.locator('main tbody tr').first().getByRole('button').last().click();
  }),
  admin('tags', '/catalog/tags'),
  admin('tag-suggestions', '/catalog/tags/suggestions'),
  admin('activities', '/catalog/business-activities'),
  admin(
    'activity',
    '/catalog/business-activities',
    openNamed('Butcher', '/catalog/business-activities/'),
  ),
  admin('activity-requests', '/catalog/business-activities/requests'),
  admin('customers', '/customers', async (page) => {
    await page.getByText(/^Active \(/).click();
  }),
  admin('customer', '/customers', searchAndOpen('Alex', '/customers/')),
  admin('groups', '/customers/groups'),
  admin('group-new', '/customers/groups', async (page) => {
    await page.getByRole('button', { name: /New group/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill('One order, two weeks ago');
    await dialog.getByRole('radio', { name: /conditions/i }).check({ force: true });
    await dialog.getByLabel('Start from').selectOption({ label: 'Bought once' });
    await dialog.getByText('Conditions', { exact: true }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(3000);
    await leaveField(page);
  }),
  admin('deletion-requests', '/customers/deletion-requests'),
  admin('attributions', '/customers/attributions', async (page) => {
    await hideColumns('Decided at')(page);
    await page.getByText(/^All \(/).click();
    await page.waitForTimeout(2000);
  }),
  admin('reviews', '/reviews/moderation', hideColumns('Automatic checks')),
  admin('review', '/reviews/moderation', async (page) => {
    await page
      .locator('main tbody tr')
      .filter({ hasText: 'Not happy' })
      .getByRole('button')
      .last()
      .click();
    await page.getByRole('menuitem').first().click();
    await page.waitForTimeout(2000);
  }),
];
