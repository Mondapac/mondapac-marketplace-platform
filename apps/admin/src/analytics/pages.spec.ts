import { navSections, navTrail, visibleNavItems } from '@mondapac/ui';
import { describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { adminNav } from '../nav.ts';
import { adminPaletteEntries } from '../palette.ts';
import {
  ANALYTICS_PAGES,
  analyticsNavItems,
  highlightPages,
  maySeeAnalyticsPage,
} from './pages.ts';

const MONEY = 'commission-payouts.settlement.view';
const ORDERS = 'ordering.order.view';
const all = ANALYTICS_PAGES.map((page) => ({ ...page, ready: true }));
const label = (key: string): string =>
  key
    .split('.')
    .reduce<unknown>((at, name) => (at as Record<string, unknown>)[name], messages) as string;
/** The pages a session would see once every page is built. */
const pagesOf = (...keys: string[]) =>
  visibleNavItems({ items: analyticsNavItems(all) }, new Set(keys)).map((item) => item.id);

describe('the Analytics pages', () => {
  it('lists the ten pages in menu order, each with a name for the menu and for the palette', () => {
    const items = analyticsNavItems(all);
    expect(items.map((item) => label(item.labelKey))).toEqual([
      'Sales',
      'Orders',
      'Delivery costs',
      'Sellers',
      'Seller map',
      'Catalogue',
      'Customers',
      'Marketing',
      'Finance',
      'Tax',
    ]);
    const names = items.map((item) => label(item.paletteLabelKey ?? ''));
    expect(names[0]).toBe('Sales analytics');
    expect(new Set(names).size).toBe(10);
    expect(names.every((name) => name.endsWith(' analytics'))).toBe(true);
  });

  it('keeps a page that is not built out of the menu and the palette, whatever the keys', () => {
    const everyKey = ANALYTICS_PAGES.flatMap((page) =>
      Object.values(page.cards).flatMap((rule) => (typeof rule === 'string' ? [rule] : rule.allOf)),
    );
    const built = ANALYTICS_PAGES.filter((page) => page.ready).map(
      (page) => `/analytics/${page.id}`,
    );
    const inMenu = visibleNavItems(adminNav, new Set(everyKey))
      .map((item) => item.href)
      .filter((href) => href.startsWith('/analytics'));
    const inPalette = adminPaletteEntries(everyKey, label)
      .map((entry) => entry.href)
      .filter((href) => href.startsWith('/analytics'));
    expect(built).toContain('/analytics/sales');
    expect(inMenu).toEqual(built);
    expect(inPalette).toEqual(built);
  });

  it('opens a page with the key of any one of its cards', () => {
    expect(pagesOf()).toEqual([]);
    expect(pagesOf(MONEY)).toEqual(['analytics-sales', 'analytics-sellers', 'analytics-finance']);
    expect(pagesOf(ORDERS)).toEqual([
      'analytics-sales',
      'analytics-orders',
      'analytics-sellers',
      'analytics-customers',
    ]);
    expect(pagesOf('reporting.delivery-report.view')).toEqual(['analytics-delivery-costs']);
    expect(pagesOf('catalog.product.view')).toEqual(['analytics-catalogue']);
    expect(pagesOf('certification.seller-certificate.view')).toEqual(['analytics-catalogue']);
    expect(pagesOf('reviews.settings.view')).toEqual(['analytics-customers']);
    expect(pagesOf('sellers.seller.view')).toEqual(['analytics-sellers']);
    expect(pagesOf('reporting.tax-report.view')).toEqual(['analytics-tax']);
    // The names of the sellers and the files open nothing alone.
    expect(pagesOf('reporting.tax-report-sellers.view', 'reporting.tax-report.export')).toEqual([]);
  });

  it('does not open a page with half of the keys a card needs together', () => {
    expect(pagesOf('promotions.promotion.manage')).toEqual([]);
    expect(pagesOf('commission-payouts.dispute.view')).toEqual([]);
    expect(pagesOf('settings.monthly-revenue-target.view')).toEqual([]);
    expect(pagesOf('identity.seller-access.view')).toEqual([]);
    expect(pagesOf('sellers.seller.view')).not.toContain('analytics-seller-map');
    expect(pagesOf('sellers.seller.view', 'identity.seller-access.view')).toEqual([
      'analytics-sellers',
      'analytics-seller-map',
    ]);
    expect(pagesOf(MONEY, 'promotions.promotion.manage')).toContain('analytics-marketing');
    expect(pagesOf(ORDERS, 'commission-payouts.dispute.view')).toContain('analytics-finance');
  });

  it('asks a page on the server the same question as the menu', () => {
    const keys = [
      ...new Set(
        ANALYTICS_PAGES.flatMap((page) =>
          Object.values(page.cards).flatMap((rule) =>
            typeof rule === 'string' ? [rule] : rule.allOf,
          ),
        ),
      ),
    ];
    for (const held of [[], ...keys.map((key) => [key]), [MONEY, ORDERS], keys]) {
      const menu = pagesOf(...held);
      for (const page of ANALYTICS_PAGES) {
        expect(maySeeAnalyticsPage(page.id, held), `${page.id} with ${held.join(' ')}`).toBe(
          menu.includes(`analytics-${page.id}`),
        );
      }
    }
  });
});

describe('the pages of the dashboard highlights', () => {
  const PROMOTIONS = 'promotions.promotion.manage';
  const DISPUTES = 'commission-payouts.dispute.view';
  const ids = (...keys: string[]) => highlightPages(keys).map((page) => page.id);

  // The rules of the API's `highlight-*` sections (dashboard/application/admin-kpi-sections.ts).
  it.each([
    ['sales', [MONEY]],
    ['orders', [ORDERS]],
    ['delivery-costs', ['reporting.delivery-report.view']],
    ['sellers', [ORDERS]],
    ['catalogue', ['catalog.product.view']],
    ['customers', [ORDERS]],
    ['marketing', [MONEY, PROMOTIONS]],
    ['finance', [DISPUTES, ORDERS]],
    ['tax', ['reporting.tax-report.view']],
  ])('shows %s with the keys of its figure and with none of them missing', (id, keys) => {
    expect(ids(...keys)).toContain(id);
    for (const missing of keys) {
      expect(ids(...keys.filter((key) => key !== missing))).not.toContain(id);
    }
  });

  it('leaves out a page that opens for another card than the one of its figure', () => {
    // These keys open Catalogue, Customers, Sellers and Finance, but not the highlighted figure.
    expect(ids('certification.seller-certificate.view')).toEqual([]);
    expect(ids('reviews.settings.view')).toEqual([]);
    expect(ids('sellers.seller.view')).toEqual([]);
    expect(ids(MONEY)).toEqual(['sales']);
    expect(ids(ORDERS)).toEqual(['orders', 'sellers', 'customers']);
  });

  it('names a card the page has', () => {
    const highlighted = ANALYTICS_PAGES.filter((page) => page.highlight !== undefined);
    for (const page of highlighted) expect(page.cards).toHaveProperty(page.highlight!);
    expect(
      ANALYTICS_PAGES.filter((page) => !highlighted.includes(page)).map(({ id }) => id),
    ).toEqual(['seller-map']);
  });
});

describe('the Analytics group of the menu', () => {
  it('comes right after Inbox and keeps its header over a single page', () => {
    const groups = (adminNav.groups ?? []).map((group) => group.id);
    expect(groups.indexOf('analytics')).toBe(groups.indexOf('inbox') + 1);
    const items = visibleNavItems(adminNav, new Set([MONEY]));
    const sections = navSections(adminNav.groups, items).map((section) =>
      section.kind === 'group' ? section.group.id : section.item.id,
    );
    expect(sections).toContain('analytics');
    expect(
      navTrail(items, 'analytics-sales', 'Sales', label, adminNav.groups).map((c) => c.label),
    ).toContain('Analytics');
  });

  it('is absent without a key of any of its pages', () => {
    const items = visibleNavItems(adminNav, new Set(['storefront.page.read']));
    expect(items.some((item) => item.group === 'analytics')).toBe(false);
  });
});
