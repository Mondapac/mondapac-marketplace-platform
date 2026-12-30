// The pictures of the Buyer guide and the guide of the buyer site. What `as`, `path`, `steps` and
// `part` mean: ../shoot.mjs and apps/docs/src/content/docs/developers/working/take-pictures.md.
// Run ../buyer-samples.mjs before: it makes the points, the club and the offers shown here.
const guest = (name, path, steps) => ({
  name: `buyer/${name}`,
  app: 'web',
  path,
  ...(steps ? { steps } : {}),
});
const alex = (name, path, steps) => ({ ...guest(name, path, steps), as: 'alex' });

/** Scrolls until the words stand just under the header of the site. */
const showing = (words) => async (page) => {
  await page
    .getByRole('main')
    .getByText(words)
    .first()
    .evaluate((element) => {
      element.style.scrollMarginTop = '180px';
      element.scrollIntoView({ block: 'start' });
    });
};

/** Opens the first product, store or order of the page whose words match. */
const open = (words) => async (page) => {
  const before = page.url();
  await page.getByRole('main').getByRole('link', { name: words }).first().click();
  await page.waitForURL((url) => url.href !== before);
};

/** The sample stores may stand in a real street. A picture shows an invented one. */
const hideStreets = (page) =>
  page.getByText(/^(412 Gympie Road|187 Given Terrace)$/).evaluateAll((lines) => {
    for (const line of lines) line.textContent = '1 Example Street';
  });

/** Opens the first order of the account that is in this tab and has these words. */
const openOrder = (words) => async (page) => {
  const card = page.getByRole('main').locator('li, article').filter({ hasText: words }).first();
  await card.locator('a[href^="/account/orders/"]').first().click();
  await page.waitForURL('**/account/orders/*');
};

export const shots = [
  guest('home', '/'),
  guest('log-in', '/account'),
  guest('search', '/search?q=lamb'),
  guest('category', '/c/meat'),
  guest('product', '/search?q=diced%20lamb', async (page) => {
    await open(/diced lamb/i)(page);
    await page.getByRole('button', { name: 'Add to cart' }).first().waitFor();
  }),
  guest('certificates', '/search?q=diced%20lamb', async (page) => {
    await open(/diced lamb/i)(page);
    await showing('Certificates')(page);
  }),
  guest('store', '/s/kedron'),
  alex('account', '/account'),
  alex('addresses', '/account/addresses'),
  alex('settings', '/account/settings'),
  alex('delete-account', '/account/delete'),
  alex('reviews', '/account/reviews'),
  alex('rewards', '/account/rewards', async (page) => {
    // The first time the account has no coupon: Alex adds the code of a sample offer.
    const none = page.getByText('You have no coupons ready to use');
    const code = page.getByPlaceholder('Enter a code');
    await code.waitFor();
    if (await none.isVisible()) {
      await code.fill('WELCOME10');
      await page.getByRole('main').getByRole('button', { name: 'Add', exact: true }).click();
      await none.waitFor({ state: 'hidden' });
    }
    await showing('Coupons and vouchers')(page);
  }),
  alex('points', '/account/rewards'),
  alex('store-credit', '/account/credit'),
  alex('club', '/account/club'),
  alex('invite', '/account/invite'),
  alex('order', '/account/orders', async (page) => {
    await openOrder('Kedron Family Butchers')(page);
    await hideStreets(page);
  }),
  alex('order-help', '/account/orders', async (page) => {
    await openOrder('Kedron Family Butchers')(page);
    await page.getByRole('main').getByText('Get help with this order').first().click();
    await showing('What went wrong?')(page);
  }),
  alex('pickup-code', '/account/orders', async (page) => {
    await openOrder('Ready')(page);
    await hideStreets(page);
    await showing('Pickup code')(page);
  }),
  alex('cart', '/cart'),
  // Chloe's cart has reached the smallest order of its stores. The card fields come from Stripe and
  // are not in the picture.
  { ...alex('checkout', '/checkout'), as: 'chloe' },
  alex('deliver-to', '/', async (page) => {
    await page.getByRole('banner').getByText('Deliver to').click();
    await page.getByRole('dialog').waitFor();
    // Without a map key a note about the map lies over the source of the outline.
    await page.getByText('Map provider and data to be chosen').evaluateAll((notes) => {
      for (const note of notes) note.style.visibility = 'hidden';
    });
  }),
];
