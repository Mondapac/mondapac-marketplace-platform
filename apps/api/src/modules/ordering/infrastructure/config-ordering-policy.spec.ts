import { testMarketContext } from '@mondapac/shared-kernel/testing';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import {
  ConfigOrderingPolicy,
  type AcceptanceRulesReader,
  type PaymentWindowReader,
  type PickupDaysAheadReader,
} from './config-ordering-policy';

describe('ConfigOrderingPolicy.storeCredit', () => {
  const read = (config: object) =>
    new ConfigOrderingPolicy(
      { get: () => config } as unknown as MarketRegistry,
      {} as ServiceAreaReader,
      {} as AcceptanceRulesReader,
      {} as PickupDaysAheadReader,
      {} as PaymentWindowReader,
    ).storeCredit(testMarketContext('AU', 'default'));
  const wallet = (enabled: boolean) => ({
    spendAtCheckout: { enabled, minimumCardMinor: 50, confirmAboveMinor: 20000 },
  });
  const refunds = (enabled: boolean) => ({ refundCredit: { enabled } });

  it('is on only with its own switch and with refunds, which must be able to give it back', () => {
    expect(read({ wallet: wallet(true), tax: refunds(true) })).toEqual({
      minimumCardMinor: 50n,
      confirmAboveMinor: 20000n,
    });
  });

  it.each([
    ['its switch is off', { wallet: wallet(false), tax: refunds(true) }],
    ['refunds are off', { wallet: wallet(true), tax: refunds(false) }],
    ['refunds are not set up', { wallet: wallet(true) }],
    ['the wallet has no such setting', { wallet: {}, tax: refunds(true) }],
    ['the Market has no wallet', { tax: refunds(true) }],
  ])('is off when %s', (_name, config) => {
    expect(read(config)).toBeNull();
  });
});
