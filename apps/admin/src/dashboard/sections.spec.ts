import { describe, expect, it } from 'vitest';
import { dashboardSections } from './sections.ts';

const MONEY = 'commission-payouts.settlement.view';
const ORDERS = 'ordering.order.view';
const TARGET = 'settings.monthly-revenue-target.view';

describe('the sections the dashboard asks for', () => {
  it('are those of its own cards and the eight highlights, and no other', () => {
    expect(
      dashboardSections([
        MONEY,
        ORDERS,
        TARGET,
        'catalog.product.view',
        'sellers.seller.view',
        'commission-payouts.dispute.view',
        'reporting.delivery-report.view',
        'promotions.promotion.manage',
        'reviews.settings.view',
        'certification.seller-certificate.view',
      ]),
    ).toEqual([
      'operations',
      'finance',
      'market-target',
      'highlight-sales',
      'highlight-orders',
      'highlight-delivery-costs',
      'highlight-sellers',
      'highlight-catalogue',
      'highlight-customers',
      'highlight-marketing',
      'highlight-finance',
    ]);
  });

  it('follow the keys of each figure', () => {
    expect(dashboardSections([ORDERS])).toEqual([
      'operations',
      'highlight-orders',
      'highlight-sellers',
      'highlight-customers',
    ]);
    expect(dashboardSections([MONEY])).toEqual(['finance', 'highlight-sales']);
    expect(dashboardSections(['catalog.product.view'])).toEqual(['highlight-catalogue']);
    expect(dashboardSections(['reporting.delivery-report.view'])).toEqual([
      'highlight-delivery-costs',
    ]);
  });

  it('are none for a session with no figure here, so nothing is read', () => {
    for (const keys of [[], [TARGET], ['sellers.seller.view'], ['reviews.settings.view']]) {
      expect(dashboardSections(keys)).toEqual([]);
    }
  });
});
