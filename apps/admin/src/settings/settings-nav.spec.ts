import { describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { settingsGroups, settingsLink, settingsViewKeys, visibleSettings } from './settings-nav.ts';

const shape = (keys: string[]) =>
  visibleSettings(keys).map(({ group, links }) => [
    group.id,
    links.map(({ link, viewOnly }) => (viewOnly ? `${link.id}:view-only` : link.id)),
  ]);

describe('settings map', () => {
  it('lists the groups and pages that exist today, in design order', () => {
    expect(settingsGroups.map((group) => [group.id, group.links.map((link) => link.href)])).toEqual(
      [
        [
          'general',
          [
            '/settings/support',
            '/settings/service-areas',
            '/settings/languages',
            '/settings/lists',
            '/settings/business-details',
          ],
        ],
        ['sellers', ['/settings/seller-sign-up']],
        [
          'orders',
          ['/settings/order-acceptance', '/settings/payment-window', '/settings/order-alerts'],
        ],
        ['delivery', ['/settings/delivery', '/settings/fleets']],
        [
          'catalogue',
          [
            '/settings/offer-review',
            '/settings/emergency-stop',
            '/settings/reviews',
            '/settings/blocked-words',
            '/settings/photo-studio',
          ],
        ],
        ['food', ['/settings/food-data']],
        [
          'storefront',
          [
            '/settings/storefront/appearance',
            '/settings/storefront/seo',
            '/settings/storefront/mega-menu',
            '/settings/storefront/social-media',
            '/settings/storefront/site-search',
          ],
        ],
        ['buyers', ['/settings/buyer-sign-in']],
        ['money', ['/settings/commission-payouts', '/settings/wallet', '/settings/refund-limits']],
        [
          'law',
          ['/settings/tax', '/settings/tax/rates', '/settings/tax/rules', '/settings/tax/answers'],
        ],
        ['marketing', ['/settings/promotions', '/settings/free-delivery/areas']],
        ['messages', ['/settings/emails']],
        [
          'ai',
          [
            '/settings/assistant',
            '/settings/seller-assistant',
            '/settings/ai',
            '/settings/ai-gateway',
            '/settings/ai-models',
          ],
        ],
        ['integrations', ['/settings/connections', '/settings/email-sending']],
        ['privacy', ['/settings/account-deletion', '/settings/ship-to-retention']],
        [
          'people',
          [
            '/settings/admins',
            '/settings/roles',
            '/settings/review-policy',
            '/settings/admin-alerts',
          ],
        ],
      ],
    );
  });

  it('keeps every group to at most five pages (a sixth splits the group)', () => {
    for (const group of settingsGroups) expect(group.links.length, group.id).toBeLessThanOrEqual(5);
  });

  it('gives each renamed page its former name as a search word', () => {
    const renamed = [
      'assistant',
      'ship-to-retention',
      'refund-limits',
      'lists',
      'ai',
      'ai-gateway',
      'ai-models',
      'promotions',
    ];
    for (const id of [...renamed, 'review-policy']) {
      expect(settingsLink(id)?.link.keywordsKey, id).toBe(`settings.hub.words.${id}`);
    }
    const words: Record<string, string> = messages.settings.hub.words;
    expect(words['review-policy']).toContain('Review policy');
    expect(words['assistant']).toContain('Smart assistant');
    for (const group of settingsGroups) {
      for (const link of group.links) {
        if (link.keywordsKey === undefined) continue;
        expect(words[link.keywordsKey.replace('settings.hub.words.', '')], link.id).toBeTruthy();
      }
    }
  });

  it('gives every page a one-line description that exists in the messages', () => {
    const about: Record<string, string> = messages.settings.hub.about;
    for (const group of settingsGroups) {
      for (const link of group.links) {
        expect(link.descriptionKey, link.id).toBe(`settings.hub.about.${link.id}`);
        expect(about[link.id], link.id).toBeTruthy();
      }
    }
  });

  it('uses unique link ids, and every page has a view key and a manage key', () => {
    const ids = settingsGroups.flatMap((group) => group.links.map((link) => link.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const group of settingsGroups) {
      for (const link of group.links) {
        expect(link.view.length, link.id).toBeGreaterThan(0);
        expect(link.manage.length, link.id).toBeGreaterThan(0);
      }
    }
  });

  it('maps the pages to their permission keys', () => {
    const keys = (id: string) => settingsLink(id)?.link.view;
    expect(keys('support')).toEqual(['notifications.support-contact.view']);
    expect(keys('service-areas')).toEqual(['sellers.seller.view']);
    expect(keys('assistant')).toEqual(['assistant.settings.view']);
    expect(keys('seller-assistant')).toEqual(['assistant.settings.view']);
    expect(keys('delivery')).toEqual(['shipping.delivery-settings.view']);
    expect(keys('emails')).toEqual(['notifications.mail-text.view']);
    expect(keys('fleets')).toEqual(['shipping.fleet-selection.view']);
    expect(keys('account-deletion')).toEqual(['customers.account-deletion-settings.view']);
    expect(keys('payment-window')).toEqual(['ordering.payment-window.view']);
    expect(keys('ship-to-retention')).toEqual(['ordering.ship-to-retention.view']);
    expect(keys('lists')).toEqual(['settings.list-paging.view']);
    expect(keys('ai')).toEqual(['settings.ai.view']);
    expect(keys('ai-gateway')).toEqual(['settings.ai-gateway.view']);
    expect(keys('ai-models')).toEqual(['settings.ai-gateway.view']);
    expect(keys('wallet')).toEqual(['wallet.settings.view']);
    expect(keys('tax-settings')).toEqual(['settings.tax.view']);
    expect(keys('law-rules')).toEqual(['settings.law-rules.view']);
    expect(keys('tax-rates')).toEqual(['tax.strategy.view']);
    expect(keys('commission-payouts')).toEqual(['commission-payouts.market-commission.view']);
    expect(keys('tax-answers')).toEqual(['tax.adviser-answer.view']);
    expect(keys('refund-limits')).toEqual(['ordering.refund-limits.view']);
    expect(keys('promotions')).toEqual(['promotions.settings.view']);
    expect(keys('free-delivery-areas')).toEqual(['promotions.promotion.manage']);
    expect(keys('admins')).toEqual(['identity.admin-account.view']);
    expect(keys('roles')).toEqual(['identity.platform-role.view']);
    expect(keys('review-policy')).toEqual(['system-requests.policy.view']);
    expect(keys('languages')).toEqual(['languages.language.view']);
    expect(keys('offer-review')).toEqual(['settings.offer-review.view']);
    expect(keys('order-acceptance')).toEqual(['settings.order-acceptance.view']);
    expect(keys('order-alerts')).toEqual(['settings.order-alerts.view']);
    expect(keys('admin-alerts')).toEqual(['settings.admin-alerts.view']);
    expect(keys('emergency-stop')).toEqual([
      'settings.offer-review.view',
      'settings.offer-review.emergency-stop',
    ]);
    expect(keys('appearance')).toEqual([
      'storefront.appearance.view',
      'settings.storefront-listing.view',
    ]);
    expect(keys('seo')).toEqual(['storefront.seo.view']);
    expect(keys('reviews')).toEqual(['settings.reviews.view']);
    expect(keys('blocked-words')).toEqual(['settings.content.view']);
    expect(keys('photo-studio')).toEqual(['catalog.photo-cutout.manage']);
    expect(keys('social-media')).toEqual(['settings.social-media.view']);
    expect(keys('site-search')).toEqual(['storefront.search-settings.view']);
    expect(keys('business-details')).toEqual(['settings.business-details.view']);
    expect(keys('seller-sign-up')).toEqual(['settings.seller-sign-up.view']);
    expect(keys('food-data')).toEqual(['settings.food-data.view']);
    expect(keys('connections')).toEqual(['settings.connections.view']);
    expect(keys('buyer-sign-in')).toEqual(['settings.sign-in-methods.view']);
    // One view key per link, repeats included: update this total with every new Settings page.
    expect(keys('mega-menu')).toEqual(['storefront.mega-menu.read']);
    expect(settingsViewKeys).toHaveLength(48);
  });

  it('finds a link with its group, and nothing for an unknown id', () => {
    expect(settingsLink('fleets')?.group.id).toBe('delivery');
    expect(settingsLink('nope')).toBeUndefined();
  });
});

describe('visibleSettings', () => {
  it('shows every group to a holder of every view and manage key (super admin)', () => {
    const all = settingsGroups.flatMap((group) =>
      group.links.flatMap((link) => [...link.view, ...link.manage]),
    );
    expect(shape(all)).toEqual([
      ['general', ['support', 'service-areas', 'languages', 'lists', 'business-details']],
      ['sellers', ['seller-sign-up']],
      ['orders', ['order-acceptance', 'payment-window', 'order-alerts']],
      ['delivery', ['delivery', 'fleets']],
      ['catalogue', ['offer-review', 'emergency-stop', 'reviews', 'blocked-words', 'photo-studio']],
      ['food', ['food-data']],
      ['storefront', ['appearance', 'seo', 'mega-menu', 'social-media', 'site-search']],
      ['buyers', ['buyer-sign-in']],
      ['money', ['commission-payouts', 'wallet', 'refund-limits']],
      ['law', ['tax-settings', 'tax-rates', 'law-rules', 'tax-answers']],
      ['marketing', ['promotions', 'free-delivery-areas']],
      ['messages', ['emails']],
      ['ai', ['assistant', 'seller-assistant', 'ai', 'ai-gateway', 'ai-models']],
      ['integrations', ['connections', 'email-sending']],
      ['privacy', ['account-deletion', 'ship-to-retention']],
      ['people', ['admins', 'roles', 'review-policy', 'admin-alerts']],
    ]);
  });

  it('shows only the delivery group to an operations role', () => {
    expect(
      shape([
        'shipping.delivery-settings.view',
        'shipping.delivery-settings.manage',
        'shipping.fleet-selection.view',
        'shipping.fleet-selection.manage',
        'ordering.order.view',
      ]),
    ).toEqual([['delivery', ['delivery', 'fleets']]]);
  });

  it('shows nothing to a content editor', () => {
    expect(shape(['storefront.slide.read', 'storefront.slide.edit'])).toEqual([]);
    expect(visibleSettings([])).toEqual([]);
  });

  it('marks a page View only when the view key is held without a manage key', () => {
    expect(
      shape([
        'notifications.support-contact.view',
        'assistant.settings.view',
        'assistant.settings.manage',
      ]),
    ).toEqual([
      ['general', ['support:view-only']],
      ['ai', ['assistant', 'seller-assistant']],
    ]);
  });

  it('does not show a page for its manage key alone', () => {
    expect(shape(['wallet.settings.manage', 'identity.platform-role.create'])).toEqual([]);
  });

  it('leaves out a group with no visible link, and keeps the others in place', () => {
    expect(shape(['identity.platform-role.view', 'wallet.settings.view'])).toEqual([
      ['money', ['wallet:view-only']],
      ['people', ['roles:view-only']],
    ]);
  });

  it('treats any of several manage keys as manage', () => {
    expect(shape(['identity.admin-account.view', 'identity.admin-account.invite'])).toEqual([
      ['people', ['admins']],
    ]);
    expect(shape(['identity.admin-account.view', 'identity.platform-role.assign'])).toEqual([
      ['people', ['admins']],
    ]);
  });
});
