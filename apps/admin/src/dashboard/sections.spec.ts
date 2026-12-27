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
        'reporting.tax-report.view',
      ]),
    ).toEqual([
      'operations',
      'finance',
      'net-revenue',
      'market-target',
      'highlight-sales',
      'highlight-orders',
      'highlight-delivery-costs',
      'highlight-sellers',
      'highlight-catalogue',
      'highlight-customers',
      'highlight-marketing',
      'highlight-finance',
      'highlight-tax',
    ]);
  });

  it('follow the keys of each figure', () => {
    expect(dashboardSections([ORDERS])).toEqual([
      'operations',
      'highlight-orders',
      'highlight-sellers',
      'highlight-customers',
    ]);
    expect(dashboardSections([MONEY])).toEqual(['finance', 'commission', 'highlight-sales']);
    expect(dashboardSections(['catalog.product.view'])).toEqual(['highlight-catalogue']);
    expect(dashboardSections(['reporting.delivery-report.view'])).toEqual([
      'highlight-delivery-costs',
    ]);
    expect(dashboardSections(['reporting.tax-report.view'])).toEqual(['highlight-tax']);
  });

  it('are net revenue with its three keys, else the commission, never both', () => {
    const three = [MONEY, 'reporting.delivery-report.view', 'promotions.promotion.manage'];
    const figure = (keys: readonly string[]) =>
      dashboardSections(keys).filter((name) => name === 'net-revenue' || name === 'commission');
    expect(figure(three)).toEqual(['net-revenue']);
    expect(three.map((left) => figure(three.filter((key) => key !== left)))).toEqual([
      [],
      ['commission'],
      ['commission'],
    ]);
  });

  it('are none for a session with no figure here, so nothing is read', () => {
    for (const keys of [[], [TARGET], ['sellers.seller.view'], ['reviews.settings.view']]) {
      expect(dashboardSections(keys)).toEqual([]);
    }
  });
});
