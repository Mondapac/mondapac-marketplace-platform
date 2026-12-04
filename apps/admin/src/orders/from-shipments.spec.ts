import { describe, expect, it } from 'vitest';
import { chipOfShipmentsTab, ordersHrefFromShipments } from './from-shipments.ts';

describe('chipOfShipmentsTab', () => {
  it('keeps the words, except attention which is the courier problems chip', () => {
    expect(chipOfShipmentsTab('awaiting-acceptance')).toBe('awaiting-acceptance');
    expect(chipOfShipmentsTab('attention')).toBe('courier-problems');
    expect(chipOfShipmentsTab('all')).toBeUndefined();
    expect(chipOfShipmentsTab('nope')).toBeUndefined();
    expect(chipOfShipmentsTab(undefined)).toBeUndefined();
  });
});

describe('ordersHrefFromShipments', () => {
  it('opens the chip with the part filters, the seller and the saved name', () => {
    expect(
      ordersHrefFromShipments({
        tab: 'attention',
        filters: { deliveryMethod: 'pickup', paid: 'last-7-days' },
        sellerId: '0190a000-0000-7000-8000-000000000001',
        movedFrom: ' Brisbane pickups ',
      }),
    ).toBe(
      '/orders?tab=courier-problems&deliveryMethod=pickup&paid=last-7-days&sellerId=0190a000-0000-7000-8000-000000000001&movedFrom=Brisbane+pickups',
    );
  });

  it('drops unknown filter words and a tab without a chip', () => {
    expect(
      ordersHrefFromShipments({ tab: 'ready', filters: { attention: 'bogus', paid: '<x>' } }),
    ).toBe('/orders?tab=ready');
    expect(ordersHrefFromShipments({ tab: 'all' })).toBeNull();
  });
});
