import { navSections, visibleNavItems } from '@mondapac/ui';
import { describe, expect, it } from 'vitest';
import { adminNav } from './nav.ts';

const ids = (keys: string[]) => visibleNavItems(adminNav, new Set(keys)).map((item) => item.id);

describe('admin nav: Deliveries', () => {
  it('shows for the list key or the invoice key; the report key opens Analytics instead', () => {
    expect(ids(['ordering.order.view'])).toContain('delivery-costs');
    expect(ids(['reporting.delivery-report.view'])).toEqual(['home', 'analytics-delivery-costs']);
    expect(ids(['shipping.courier-invoice.view'])).toEqual(['home', 'delivery-costs']);
  });
});

describe('admin nav: CMS', () => {
  it('shows Pages for storefront.page.read, with Menus beside it', () => {
    expect(ids(['storefront.page.read'])).toEqual(['home', 'content', 'menus']);
    expect(adminNav.items.find((entry) => entry.id === 'content')).toMatchObject({
      icon: 'file',
      href: '/content',
      labelKey: 'nav.content',
      group: 'cms',
    });
    expect(adminNav.items.find((entry) => entry.id === 'menus')).toMatchObject({
      href: '/content/menus',
      labelKey: 'nav.menus',
      group: 'cms',
    });
  });

  it('shows Sliders alone for storefront.slide.read: Slides was retired when its slides moved', () => {
    expect(ids(['storefront.slide.read'])).toEqual(['home', 'sliders']);
    expect(adminNav.items.find((entry) => entry.id === 'slides')).toBeUndefined();
  });

  it('is hidden without the read keys', () => {
    expect(ids([])).toEqual(['home']);
    expect(ids(['storefront.slide.edit', 'storefront.slide.publish'])).toEqual(['home']);
  });

  it('shows Mega menus for storefront.mega-menu.read alone, below Menus', () => {
    // Settings too: the key opens Settings › Storefront › Mega menu.
    expect(ids(['storefront.mega-menu.read'])).toEqual(['home', 'mega-menus', 'settings']);
    expect(adminNav.items.find((entry) => entry.id === 'mega-menus')).toMatchObject({
      href: '/content/mega-menus',
      labelKey: 'nav.mega-menus',
      group: 'cms',
    });
  });

  it('shows Footer for storefront.footer.read alone, below Menus', () => {
    expect(ids(['storefront.footer.read'])).toEqual(['home', 'footer']);
    expect(adminNav.items.find((entry) => entry.id === 'footer')).toMatchObject({
      icon: 'layout',
      href: '/content/footer',
      labelKey: 'nav.footer',
      group: 'cms',
    });
  });

  it('holds Pages, Blog, Sliders, Popups, Showcases, Menus, Footer and Translations in this order', () => {
    expect(adminNav.items.filter((item) => item.group === 'cms').map((item) => item.id)).toEqual([
      'content',
      'blog',
      'sliders',
      'popups',
      'showcases',
      'menus',
      'mega-menus',
      'footer',
      'translations',
    ]);
  });
});

describe('admin nav: Inbox', () => {
  it('is the first group, holding every queue that waits on an admin, in this order', () => {
    expect((adminNav.groups ?? [])[0]).toEqual({
      id: 'inbox',
      labelKey: 'nav.group.inbox',
      icon: 'inbox',
      // Smaller links, so each full name and its count stay on one line (john, 30 Nov 2026).
      compact: true,
    });
    expect(adminNav.items.filter((item) => item.group === 'inbox').map((item) => item.id)).toEqual([
      'work-queue',
      'seller-requests',
      'tax-checks',
      'certificates',
      'review-queue',
      'offer-reviews',
      'diet-reviews',
      'price-holds',
      'system-requests',
    ]);
  });

  it('shows GST checks only with the keys of the tax details and of the sellers list', () => {
    const tax = 'sellers.tax-registration.view';
    expect(ids([tax, 'sellers.seller.view'])).toContain('tax-checks');
    expect(ids([tax])).not.toContain('tax-checks');
    expect(ids(['sellers.seller.view'])).not.toContain('tax-checks');
  });

  it('opens Seller requests on the review tab of the sellers list, for sellers.seller.view', () => {
    expect(ids(['sellers.seller.view']).slice(0, 5)).toEqual([
      'home',
      'work-queue',
      'seller-requests',
      'analytics-sellers',
      'sellers',
    ]);
    expect(adminNav.items.find((item) => item.id === 'seller-requests')).toMatchObject({
      href: '/sellers?tab=awaiting-review',
      labelKey: 'nav.seller-requests',
    });
  });
});

describe('admin nav: Blog', () => {
  it('is there for blog.post.read, in the CMS group, beside Pages', () => {
    expect(ids(['blog.post.read'])).toContain('blog');
    const item = adminNav.items.find((entry) => entry.id === 'blog');
    expect(item).toMatchObject({
      icon: 'file',
      href: '/content/blog',
      labelKey: 'nav.blog',
      group: 'cms',
    });
  });

  it('is hidden without it, also for the other blog keys', () => {
    expect(ids([])).not.toContain('blog');
    expect(ids(['blog.post.edit', 'blog.post.publish'])).not.toContain('blog');
  });
});

describe('admin nav: Catalogue', () => {
  it('shows Products for catalog.product.view, with the package icon, in the catalogue group', () => {
    expect(ids(['catalog.product.view'])).toEqual([
      'home',
      'work-queue',
      'review-queue',
      'offer-reviews',
      'diet-reviews',
      'analytics-catalogue',
      'products',
    ]);
    const item = adminNav.items.find((entry) => entry.id === 'products');
    expect(item).toMatchObject({
      icon: 'package',
      href: '/catalog/products',
      labelKey: 'nav.products',
      group: 'catalogue',
      anyOf: ['catalog.product.view'],
    });
    expect(adminNav.groups).toContainEqual({
      id: 'catalogue',
      labelKey: 'nav.group.catalogue',
      icon: 'package',
    });
  });

  it('is one group holding every catalogue page, in the menu design order', () => {
    const everyKey = new Set(adminNav.items.flatMap((item) => item.anyOf ?? []));
    const sections = navSections(adminNav.groups, visibleNavItems(adminNav, everyKey));
    const catalogue = sections.filter(
      (section) => section.kind === 'group' && section.group.id === 'catalogue',
    );
    expect(catalogue).toHaveLength(1);
    expect(catalogue[0]?.kind === 'group' && catalogue[0].group.id).toBe('catalogue');
    expect(catalogue[0]?.kind === 'group' && catalogue[0].items.map((item) => item.id)).toEqual([
      'products',
      'categories',
      'attributes',
      'feature-sets',
      'variants',
      'brands',
      'tags',
      'business-activities',
    ]);
  });

  it('is hidden without the key, and the Review queue item stays in Inbox', () => {
    expect(ids(['catalog.product.approve'])).not.toContain('products');
    expect(adminNav.items.find((entry) => entry.id === 'review-queue')?.group).toBe('inbox');
  });
});

describe('admin nav: Buyer reviews', () => {
  it('shows the queue for reviews.moderation.queue, in the Customers group', () => {
    expect(ids(['reviews.moderation.queue'])).toEqual(['home', 'work-queue', 'review-moderation']);
    expect(adminNav.items.find((entry) => entry.id === 'review-moderation')).toMatchObject({
      href: '/reviews/moderation',
      group: 'customers',
      anyOf: ['reviews.moderation.queue'],
    });
  });

  it('is hidden with only the moderate or remove key', () => {
    expect(ids(['reviews.moderation.moderate', 'reviews.moderation.remove'])).toEqual(['home']);
  });
});

describe('admin nav: Work queue', () => {
  it('shows for the key of any one queue', () => {
    expect(ids(['customers.account-deletion-requests.view'])).toContain('work-queue');
    expect(ids(['system-requests.request.view'])).toContain('work-queue');
    expect(ids(['commission-payouts.payout.view'])).toContain('work-queue');
  });
});

describe('admin nav: Wallet', () => {
  it('lists the one credit page for wallet.credit.view; the switch is a settings page', () => {
    expect(ids(['wallet.credit.view'])).toEqual([
      'home',
      'work-queue',
      'accounting-overview',
      'store-credit',
    ]);
    expect(ids(['wallet.settings.view'])).toEqual(['home', 'settings']);
  });

  it('is hidden without the keys, and the manage keys alone show nothing', () => {
    expect(ids([])).toEqual(['home']);
    expect(ids(['wallet.settings.manage', 'wallet.credit.issue', 'wallet.credit.approve'])).toEqual(
      ['home'],
    );
  });

  it('shows the review queue to who manages promotions too: it has their tab', () => {
    expect(ids(['promotions.promotion.manage'])).toContain('review-queue');
    expect(ids(['promotions.promotion.view'])).not.toContain('review-queue');
  });

  it('puts the one credit item in Accounting with its route and icon', () => {
    const wallet = adminNav.items.filter(
      (item) =>
        !['work-queue', 'accounting-overview'].includes(item.id) &&
        item.anyOf?.includes('wallet.credit.view'),
    );
    expect(wallet.map((item) => [item.id, item.href, item.icon, item.group])).toEqual([
      ['store-credit', '/store-credit', 'receipt', 'accounting'],
    ]);
  });
});

describe('admin nav: daily work only', () => {
  it('keeps exactly the work items in the menu, in this order', () => {
    expect(
      adminNav.items.filter((item) => item.placement !== 'footer').map((item) => item.id),
    ).toEqual([
      'home',
      'work-queue',
      'seller-requests',
      'tax-checks',
      'certificates',
      'review-queue',
      'offer-reviews',
      'diet-reviews',
      'price-holds',
      'system-requests',
      'analytics-sales',
      'analytics-orders',
      'analytics-delivery-costs',
      'analytics-sellers',
      'analytics-seller-map',
      'analytics-catalogue',
      'analytics-customers',
      'analytics-marketing',
      'analytics-finance',
      'analytics-tax',
      'orders',
      'shipments',
      'pickups',
      'delivery-costs',
      'refunds',
      'invoices',
      'products',
      'categories',
      'attributes',
      'feature-sets',
      'variants',
      'brands',
      'tags',
      'business-activities',
      'sellers',
      'customers',
      'customer-groups',
      'deletion-requests',
      'customer-attributions',
      'review-moderation',
      'promotions',
      'coupons',
      'buyer-referral',
      'seller-referral',
      'points-program',
      'campaigns',
      'automatic-emails',
      'accounting-overview',
      'payouts',
      'held-money',
      'payout-accounts',
      'disputes',
      'money-checks',
      'stripe-events',
      'store-credit',
      'ledger',
      'month-end',
      'membership-programs',
      'membership-plans',
      'membership-members',
      'membership-library',
      'content',
      'blog',
      'sliders',
      'popups',
      'showcases',
      'menus',
      'mega-menus',
      'footer',
      'translations',
      'security',
      'activity',
      'integrity',
      'backups',
    ]);
  });

  it('holds no rarely-changed settings page, and no empty Platform group', () => {
    const all = new Set(adminNav.items.map((item) => item.id));
    for (const gone of ['delivery-settings', 'fleet-selection', 'wallet-settings', 'team']) {
      expect(all.has(gone), gone).toBe(false);
    }
    expect((adminNav.groups ?? []).map((group) => group.id)).not.toContain('platform');
    expect(adminNav.items.every((item) => item.group !== 'platform')).toBe(true);
  });
});

describe('admin nav: Settings', () => {
  const settings = adminNav.items.find((item) => item.id === 'settings');

  it('is one item pinned to the sidebar footer, with the sliders icon, to the hub', () => {
    expect(adminNav.items.filter((item) => item.placement === 'footer')).toHaveLength(1);
    expect(settings).toMatchObject({
      href: '/settings',
      icon: 'sliders',
      labelKey: 'nav.settings',
      placement: 'footer',
    });
    expect(settings?.group).toBeUndefined();
  });

  it('shows with the view key of any one settings page', () => {
    for (const key of [
      'notifications.support-contact.view',
      'assistant.settings.view',
      'shipping.delivery-settings.view',
      'shipping.fleet-selection.view',
      'wallet.settings.view',
      'identity.admin-account.view',
      'identity.platform-role.view',
    ]) {
      expect(ids([key]), key).toContain('settings');
    }
  });

  it('is hidden without a view key; manage keys and other pages alone do not show it', () => {
    expect(ids([])).not.toContain('settings');
    expect(
      ids([
        'notifications.support-contact.manage',
        'shipping.delivery-settings.manage',
        'storefront.slide.read',
        'ordering.order.view',
      ]),
    ).not.toContain('settings');
  });

  it('is the last visible item', () => {
    expect(ids(['ordering.order.view', 'wallet.settings.view']).at(-1)).toBe('settings');
  });
});

describe('admin nav: Disputes', () => {
  it('is there for commission-payouts.dispute.view, in Accounting after the seller accounts', () => {
    expect(ids(['commission-payouts.dispute.view'])).toEqual([
      'home',
      'work-queue',
      'accounting-overview',
      'disputes',
    ]);
    const money = adminNav.items
      .filter((item) => item.group === 'accounting')
      .map((item) => item.id);
    expect(money.indexOf('disputes')).toBe(money.indexOf('payout-accounts') + 1);
    expect(adminNav.items.find((item) => item.id === 'disputes')).toMatchObject({
      icon: 'shield-check',
      href: '/disputes',
      labelKey: 'nav.disputes',
      group: 'accounting',
    });
  });

  it('is hidden without it, also with the decision key alone', () => {
    expect(ids([])).not.toContain('disputes');
    expect(ids(['commission-payouts.dispute.attribute'])).not.toContain('disputes');
  });
});

describe('admin nav: Money checks', () => {
  it('is there for commission-payouts.money-check.view, with the counter of open differences', () => {
    expect(ids(['commission-payouts.money-check.view'])).toEqual([
      'home',
      'work-queue',
      'accounting-overview',
      'money-checks',
    ]);
    expect(adminNav.items.find((item) => item.id === 'money-checks')).toMatchObject({
      href: '/money-checks',
      labelKey: 'nav.money-checks',
      group: 'accounting',
      badgeSource: 'money-checks',
    });
    expect(ids(['commission-payouts.money-check.close'])).not.toContain('money-checks');
  });
});

describe('admin nav: Stripe events', () => {
  it('is there for payments.stripe-event.view, with the counter of events not applied', () => {
    expect(ids(['payments.stripe-event.view'])).toEqual(['home', 'work-queue', 'stripe-events']);
    expect(adminNav.items.find((item) => item.id === 'stripe-events')).toMatchObject({
      href: '/stripe-events',
      labelKey: 'nav.stripe-events',
      group: 'accounting',
      badgeSource: 'stripe-events',
    });
    expect(ids(['payments.stripe-event.rerun'])).not.toContain('stripe-events');
  });
});

describe('admin nav: Month end', () => {
  it('is the last item of Accounting, for its own view key only, without a counter', () => {
    expect(ids(['reporting.month-end.view'])).toEqual(['home', 'month-end']);
    const accounting = adminNav.items.filter((item) => item.group === 'accounting');
    expect(accounting.at(-1)).toMatchObject({
      id: 'month-end',
      href: '/month-end',
      labelKey: 'nav.month-end',
    });
    expect(accounting.at(-1)?.badgeSource).toBeUndefined();
    expect(ids(['reporting.month-end.create', 'reporting.month-end.download'])).not.toContain(
      'month-end',
    );
  });
});

describe('admin nav: Payouts', () => {
  it('sits in Accounting right before Held money, for commission-payouts.payout.view', () => {
    expect(ids(['commission-payouts.payout.view'])).toEqual([
      'home',
      'work-queue',
      'accounting-overview',
      'payouts',
    ]);
    expect(ids(['commission-payouts.payout.approve'])).toEqual(['home']);
    const order = adminNav.items.map((item) => item.id);
    expect(order.indexOf('payouts')).toBe(order.indexOf('held-money') - 1);
    expect(order.indexOf('held-money')).toBe(order.indexOf('payout-accounts') - 1);
    expect(ids(['commission-payouts.settlement.view'])).toContain('held-money');
    expect(adminNav.items.find((item) => item.id === 'payouts')).toMatchObject({
      icon: 'receipt',
      href: '/payouts',
      group: 'accounting',
      labelKey: 'nav.payouts',
    });
  });
});

describe('admin nav: Settings', () => {
  it('is there for the account deletion setting alone', () => {
    expect(ids(['customers.account-deletion-settings.view'])).toContain('settings');
    expect(ids(['customers.account-deletion-settings.manage'])).not.toContain('settings');
  });
});

describe('admin nav: Brands', () => {
  it('is there for catalog.brand.read, in the Catalogue group, with the tag icon', () => {
    expect(ids(['catalog.brand.read'])).toEqual(['home', 'work-queue', 'brands']);
    expect(adminNav.items.find((item) => item.id === 'brands')).toMatchObject({
      icon: 'tag',
      href: '/catalog/brands',
      labelKey: 'nav.brands',
      group: 'catalogue',
    });
  });

  it('is hidden without it, also with the edit key alone', () => {
    expect(ids([])).not.toContain('brands');
    expect(ids(['catalog.brand.edit'])).not.toContain('brands');
  });
});

describe('admin nav: Attributes', () => {
  it('is there for catalog.attribute.view, in the Catalogue group before Brands', () => {
    expect(ids(['catalog.attribute.view'])).toEqual(['home', 'attributes', 'feature-sets']);
    expect(ids(['catalog.attribute.view', 'catalog.brand.read'])).toEqual([
      'home',
      'work-queue',
      'attributes',
      'feature-sets',
      'brands',
    ]);
    expect(adminNav.items.find((item) => item.id === 'attributes')).toMatchObject({
      icon: 'sliders',
      href: '/catalog/attributes',
      labelKey: 'nav.attributes',
      group: 'catalogue',
    });
  });

  it('puts Attribute sets right after Attributes, with the same key', () => {
    expect(adminNav.items.find((item) => item.id === 'feature-sets')).toMatchObject({
      href: '/catalog/attribute-sets',
      labelKey: 'nav.feature-sets',
      group: 'catalogue',
      anyOf: ['catalog.attribute.view'],
    });
    expect(ids([])).not.toContain('feature-sets');
  });

  it('is hidden without it, also with the protected edit key alone', () => {
    expect(ids([])).not.toContain('attributes');
    expect(ids(['catalog.attribute.edit'])).not.toContain('attributes');
  });
});

describe('admin nav: Variants', () => {
  it('is there for catalog.variant.view, in the Catalogue group', () => {
    expect(ids(['catalog.variant.view'])).toEqual(['home', 'variants']);
    expect(adminNav.items.find((item) => item.id === 'variants')).toMatchObject({
      href: '/catalog/variants',
      labelKey: 'nav.variants',
      group: 'catalogue',
    });
  });

  it('is hidden without it, also with the edit keys alone', () => {
    expect(ids([])).not.toContain('variants');
    expect(ids(['catalog.variant-type.edit', 'catalog.attribute.edit'])).not.toContain('variants');
  });
});

describe('admin nav: Business activities', () => {
  it('is there for catalog.business-activity.read, in the Catalogue group', () => {
    expect(ids(['catalog.business-activity.read'])).toEqual(['home', 'business-activities']);
    expect(adminNav.items.find((item) => item.id === 'business-activities')).toMatchObject({
      href: '/catalog/business-activities',
      labelKey: 'nav.business-activities',
      group: 'catalogue',
    });
  });

  it('is hidden without it, also with the edit key alone', () => {
    expect(ids([])).not.toContain('business-activities');
    expect(ids(['catalog.business-activity.edit'])).not.toContain('business-activities');
  });
});

describe('admin nav: Tags', () => {
  it('is there for catalog.topic.read, in the Catalogue group', () => {
    expect(ids(['catalog.topic.read'])).toEqual(['home', 'tags']);
    expect(adminNav.items.find((item) => item.id === 'tags')).toMatchObject({
      href: '/catalog/tags',
      labelKey: 'nav.tags',
      group: 'catalogue',
      icon: 'star',
    });
  });

  it('is hidden without it, also with the manage key alone', () => {
    expect(ids([])).not.toContain('tags');
    expect(ids(['catalog.topic.manage'])).not.toContain('tags');
  });
});

describe('admin nav: Marketing', () => {
  it('is a group between Customers and Accounting with the tag icon and holds Promotions and Campaigns', () => {
    const order = (adminNav.groups ?? []).map((group) => group.id);
    expect(order.indexOf('marketing')).toBe(order.indexOf('customers') + 1);
    expect(order.indexOf('accounting')).toBe(order.indexOf('marketing') + 1);
    expect(adminNav.groups).toContainEqual({
      id: 'marketing',
      labelKey: 'nav.group.marketing',
      icon: 'tag',
    });
    expect(adminNav.items.filter((item) => item.group === 'marketing')).toEqual([
      {
        id: 'promotions',
        icon: 'tag',
        labelKey: 'nav.promotions',
        href: '/promotions',
        group: 'marketing',
        anyOf: ['promotions.promotion.view'],
      },
      {
        id: 'coupons',
        icon: 'tag',
        labelKey: 'nav.coupons',
        href: '/coupons',
        group: 'marketing',
        anyOf: ['promotions.promotion.view'],
      },
      {
        id: 'buyer-referral',
        icon: 'tag',
        labelKey: 'nav.buyer-referral',
        href: '/buyer-referral',
        group: 'marketing',
        anyOf: ['promotions.referral.view'],
      },
      {
        id: 'seller-referral',
        icon: 'tag',
        labelKey: 'nav.seller-referral',
        href: '/seller-referral',
        group: 'marketing',
        anyOf: ['marketing.seller-referral.view'],
      },
      {
        id: 'points-program',
        icon: 'tag',
        labelKey: 'nav.points-program',
        href: '/points-program',
        group: 'marketing',
        anyOf: ['loyalty.program.view', 'loyalty.member.view'],
      },
      {
        id: 'campaigns',
        icon: 'tag',
        labelKey: 'nav.campaigns',
        href: '/campaigns',
        group: 'marketing',
        anyOf: ['marketing.campaign.view'],
      },
      {
        id: 'automatic-emails',
        icon: 'tag',
        labelKey: 'nav.automatic-emails',
        href: '/automatic-emails',
        group: 'marketing',
        anyOf: ['notifications.automatic-mail.view'],
      },
    ]);
  });

  // Needs action comes along: each key has its queue of held referrals there.
  it('shows Buyer referral for promotions.referral.view only', () => {
    expect(ids(['promotions.referral.view'])).toEqual(['home', 'work-queue', 'buyer-referral']);
  });

  it('shows Seller referral for marketing.seller-referral.view only', () => {
    expect(ids(['marketing.seller-referral.view'])).toEqual([
      'home',
      'work-queue',
      'seller-referral',
    ]);
  });

  it('shows Points program for loyalty.program.view or loyalty.member.view', () => {
    expect(ids(['loyalty.program.view'])).toEqual(['home', 'points-program']);
    expect(ids(['loyalty.member.view'])).toEqual(['home', 'points-program']);
  });

  it('shows Promotions and Coupons for promotions.promotion.view, and to nobody else', () => {
    expect(ids(['promotions.promotion.view'])).toEqual(['home', 'promotions', 'coupons']);
    expect(ids([])).not.toContain('promotions');
  });

  it('shows Campaigns for marketing.campaign.view alone', () => {
    expect(ids(['marketing.campaign.view'])).toEqual(['home', 'campaigns']);
  });

  it('shows Automatic emails for notifications.automatic-mail.view alone', () => {
    expect(ids(['notifications.automatic-mail.view'])).toEqual(['home', 'automatic-emails']);
  });
});

describe('admin nav: Audit Logs > Security', () => {
  it('is the Security item under Audit Logs, for security.centre.view only', () => {
    expect(ids(['security.centre.view'])).toEqual(['home', 'work-queue', 'security']);
    expect(ids(['security.alerts.respond'])).toEqual(['home']);
    expect(adminNav.items.find((item) => item.id === 'security')).toMatchObject({
      href: '/security/alerts',
      labelKey: 'nav.security',
      group: 'audit-logs',
    });
  });

  it('keeps the Audit Logs header over its single item', () => {
    const sections = navSections(
      adminNav.groups,
      visibleNavItems(adminNav, new Set(['security.centre.view'])),
    );
    expect(
      sections.map((section) => (section.kind === 'group' ? section.group.id : section.item.id)),
    ).toEqual(['home', 'work-queue', 'audit-logs']);
  });
});
