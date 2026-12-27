import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ADMIN_QUEUES } from './queues.ts';

describe('the admin queues against the API', () => {
  it('names every admin queue the API binds, at its level and in its order', () => {
    // The panel cannot import the API (panel boundaries): read the bindings as text.
    const source = readFileSync(
      fileURLToPath(
        new URL('../../../api/src/modules/dashboard/dashboard.module.ts', import.meta.url),
      ),
      'utf8',
    );
    const bound = [
      ...source.matchAll(/key: '([^']+)',\s*panel: '(admin|seller)',\s*level: '([a-z]+)'/g),
    ]
      .filter((match) => match[2] === 'admin')
      .map((match) => `${match[1]}:${match[3]}`);
    expect(bound.length).toBeGreaterThan(0);
    const levelOf = (index: number) => (index < 6 ? 'critical' : index < 26 ? 'today' : 'review');
    expect(ADMIN_QUEUES.map((queue, index) => `${queue.key}:${levelOf(index)}`)).toEqual(bound);
  });

  it('opens the seller accept flow queues on their Shipments tabs', () => {
    const href = (key: string) => ADMIN_QUEUES.find((queue) => queue.key === key)?.href;
    expect(href('ordering.awaiting-acceptance')).toBe('/orders?tab=awaiting-acceptance');
    expect(href('ordering.delivery-problems')).toBe('/orders?tab=courier-problems');
    expect(href('ordering.pickups-uncollected')).toBe('/orders?tab=pickup-waiting');
  });

  it('opens the added queues on the lists that hold exactly their items', () => {
    const href = (key: string) => ADMIN_QUEUES.find((queue) => queue.key === key)?.href;
    expect(href('commission-payouts.payouts-to-approve')).toBe('/payouts?status=awaiting-approval');
    expect(href('wallet.credit-requests')).toBe('/store-credit');
    expect(href('ordering.cost-over-cap')).toBe('/orders?tab=cost-over-cap');
    expect(href('catalog.offer-changes')).toBe('/offer-reviews?tab=edits');
    expect(href('catalog.offer-post-reviews')).toBe('/offer-reviews?tab=after');
    expect(href('catalog.diet-reviews')).toBe('/diet-reviews');
    expect(href('customers.deletion-requests')).toBe('/customers/deletion-requests');
    expect(href('sellers.tax-checks')).toBe('/sellers?taxCheck=open');
    expect(href('system-requests.to-review')).toBe('/system-requests?view=needs-my-review');
  });

  it('opens the brand merge queue straight on the Duplicates page (brands v2 phase 3)', () => {
    const merges = ADMIN_QUEUES.find((queue) => queue.key === 'catalog.brand-merges');
    expect(merges?.href).toBe('/catalog/brands/duplicates');
  });

  it('opens failed payments on the cancelled orders (drill-down, a status the list knows)', () => {
    const failed = ADMIN_QUEUES.find((queue) => queue.key === 'ordering.failed-payments');
    expect(failed?.href).toBe('/orders?status=cancelled');
  });

  it('opens the held and reported review queues on their moderation tabs', () => {
    const href = (key: string) => ADMIN_QUEUES.find((queue) => queue.key === key)?.href;
    expect(href('reviews.disputed')).toBe(
      '/reviews/moderation?view=held&reportReason=illness-disputed',
    );
    expect(href('reviews.held')).toBe('/reviews/moderation?view=held');
    expect(href('reviews.reported')).toBe('/reviews/moderation?view=reported');
  });

  it('opens the photos that need attention on the Products list with its photo filter', () => {
    const photos = ADMIN_QUEUES.find((queue) => queue.key === 'catalog.photos-need-attention');
    expect(photos).toMatchObject({
      requires: 'catalog.product.view',
      href: '/catalog/products?photo=needs-attention',
      signal: 'age',
    });
  });

  it('opens the held referrals on the Needs review tab of their page, with its own key', () => {
    const queue = (key: string) => ADMIN_QUEUES.find((entry) => entry.key === key);
    expect(queue('promotions.referrals')).toMatchObject({
      requires: 'promotions.referral.view',
      href: '/buyer-referral?tab=review',
    });
    expect(queue('marketing.seller-referrals')).toMatchObject({
      requires: 'marketing.seller-referral.view',
      href: '/seller-referral?tab=review',
    });
  });

  it('opens the seller promotions to review and the budgets near their limit on their lists', () => {
    const queue = (key: string) => ADMIN_QUEUES.find((entry) => entry.key === key);
    expect(queue('promotions.reviews')).toMatchObject({
      requires: 'promotions.promotion.manage',
      href: '/review?type=promotion',
    });
    expect(queue('promotions.budgets-near-limit')).toMatchObject({
      requires: 'promotions.promotion.manage',
      href: '/promotions?budget=warning',
    });
  });
});
