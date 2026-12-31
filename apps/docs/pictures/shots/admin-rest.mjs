// The pictures of the Admin guide, the parts from Analytics to Settings. What the fields mean:
// ../shoot.mjs and apps/docs/src/content/docs/developers/working/take-pictures.md. The samples they
// show are made by ../admin-samples.mjs.
const admin = (name, path, steps, part) => ({
  name: `admin/rest/${name}`,
  app: 'admin',
  as: 'admin',
  path,
  ...(steps ? { steps } : {}),
  ...(part ? { part } : {}),
});

/** Opens the first record of the page's list whose address starts with `start`. */
const openFirst = (start) => async (page) => {
  await page.locator(`main a[href^="${start}"]:not([href$="/new"])`).first().click();
  await page.waitForURL(`**${start}*`);
};

/** Opens the record with this name. */
const openNamed = (name) => async (page) => {
  await page.getByRole('link', { name }).first().click();
};

/** Waits until the categories have their names. */
const named = async (page) => {
  await page
    .getByText(/^Category: Category |^Category [0-9A-F]{8}$/)
    .first()
    .waitFor({ state: 'hidden' });
};

/** Hides columns, so that the ones the page explains fit in the picture. */
const without =
  (...columns) =>
  async (page) => {
    await page.getByRole('button', { name: 'Columns' }).first().click();
    for (const name of columns) await page.getByRole('checkbox', { name, exact: true }).uncheck();
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await leaveField(page);
  };

/** Scrolls until the part with this heading stands at the top, under the bar of the panel. */
const showing = (heading) => async (page) => {
  const part = page.locator('main').getByRole('heading', { name: heading, exact: true }).first();
  await part.waitFor();
  await part.evaluate((node) => {
    node.style.scrollMarginTop = '96px';
    node.scrollIntoView({ block: 'start' });
  });
};

/** Takes the cursor out of the field, so that no picture shows a half-typed form. */
const leaveField = (page) => page.evaluate('document.activeElement?.blur()');

export const shots = [
  admin('promotions', '/promotions', without('Created by', 'Funding')),
  admin('promotion-new', '/promotions/new?type=CART_CODE'),
  admin('coupons', '/coupons', without('Kind')),
  admin('buyer-referral', '/buyer-referral'),
  admin('seller-referral', '/seller-referral'),
  admin('campaigns', '/campaigns', without('Occasion')),
  admin('campaign', '/campaigns', async (page) => {
    await openNamed('Eid basket week')(page);
    await showing('Promotions')(page);
  }),
  admin('campaign-calendar', '/campaigns/calendar?year=2027'),
  admin('analytics-sales', '/analytics/sales'),
  admin('analytics-orders', '/analytics/orders'),
  admin('analytics-sellers', '/analytics/sellers'),
  admin('seller-map', '/analytics/seller-map'),
  admin('analytics-catalogue', '/analytics/catalogue'),
  admin('program', '/memberships/programs', openFirst('/memberships/programs/')),
  admin('plan', '/memberships/programs', async (page) => {
    await openFirst('/memberships/programs/')(page);
    await openNamed('Silver')(page);
    await page.getByRole('tab', { name: 'Review' }).click();
  }),
  admin('plans', '/memberships/plans'),
  admin('library', '/memberships/library'),
  admin('pages', '/content'),
  admin('page-edit', '/content', openFirst('/content/pages/')),
  admin('showcase', '/content/showcases', async (page) => {
    await openFirst('/content/showcases/')(page);
    await showing('Products')(page);
  }),
  admin('slider', '/content/sliders', async (page) => {
    await openFirst('/content/sliders/')(page);
    await named(page);
  }),
  admin('popups', '/content/popups', without('Attention')),
  admin('popup-edit', '/content/popups', openNamed('New bakeries')),
  admin('menus', '/content/menus/browse'),
  admin('mega-menu', '/content/mega-menus', async (page) => {
    await openFirst('/content/mega-menus/')(page);
    await named(page);
  }),
  admin('footer', '/content/footer', showing('Link columns')),
  admin('blog', '/content/blog'),
  admin('blog-post', '/content/blog', openNamed('How to slow-roast a lamb shoulder')),
  admin('blog-categories', '/content/blog/taxonomy'),
  admin('settings', '/settings'),
  admin('business-details', '/settings/business-details', async (page) => {
    // Invented details: a guide shows no real address.
    for (const [label, text] of [
      ['Legal name', 'EXAMPLE MARKETPLACE PTY LTD'],
      ['ABN', '12 345 678 901'],
      ['Street address', '1 Example Street'],
      ['Suburb or city', 'Brisbane City'],
    ]) {
      // Written past the form, so that it shows no unsaved change.
      await page.getByLabel(label).evaluate((field, value) => {
        field.value = value;
      }, text);
    }
  }),
  admin('service-areas', '/settings/service-areas'),
  admin('languages', '/settings/languages'),
  admin('seller-sign-up', '/settings/seller-sign-up'),
  admin('order-acceptance', '/settings/order-acceptance'),
  admin('order-alerts', '/settings/order-alerts'),
  admin('fleets', '/settings/fleets'),
  // Only the first card: the values of the others help a dishonest seller.
  admin('offer-review', '/settings/offer-review', undefined, 'main section >> nth=0'),
  admin('food-data', '/settings/food-data'),
  admin('buyer-sign-in', '/settings/buyer-sign-in'),
  admin('refund-limits', '/settings/refund-limits'),
  admin('free-delivery', '/settings/free-delivery/areas'),
  admin('account-deletion', '/settings/account-deletion'),
  admin('shopping-assistant', '/settings/assistant'),
  admin('seller-assistant', '/settings/seller-assistant'),
  admin('ai-gateway', '/settings/ai-gateway'),
  admin('ai-models', '/settings/ai-models'),
  admin('buyer-reviews', '/settings/reviews'),
  admin(
    'blocked-words',
    '/settings/blocked-words',
    async (page) => {
      // The list itself is full of words that nobody wants in a guide.
      await page.getByRole('button', { name: 'Categories' }).click();
    },
    'dialog[open]',
  ),
  admin('photo-studio', '/settings/photo-studio'),
  admin('appearance', '/settings/storefront/appearance', showing('Colours')),
  admin('seo', '/settings/storefront/seo'),
  admin('tax-rates', '/settings/tax/rates'),
  admin('approval-rules', '/settings/review-policy'),
  admin('admins', '/settings/admins'),
  admin('roles', '/settings/roles'),
  admin('security-alerts', '/security/alerts', async (page) => {
    // The main columns cannot be hidden: a narrow menu makes room for them.
    await page
      .getByRole('button', { name: /collapse/i })
      .first()
      .click();
    await leaveField(page);
  }),
  admin('on-call', '/security/on-call'),
  admin('activity', '/security/activity'),
];
