import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import type { MarketConfig } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { SellersFacade } from '../../sellers';
import { FacadePickupAddresses } from './facade-pickup-addresses';

// The buyer's pickup address as display lines, from sellers' audited read: ordered by the Market's
// own address format (a synthetic one here, so no country's layout is assumed), asked with the
// caller's context unchanged, and null for every refusal or fault.

const registry = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER = id<'Seller'>(0xa3);
const REQUEST = { sellerId: SELLER, sellerOrderId: id<'SellerOrder'>(0xa4) };

type Answer = Awaited<ReturnType<SellersFacade['buyerPickupAddress']>>;

describe.each(TEST_MARKETS)('FacadePickupAddresses in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const context = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'customer',
      accountId: id<'Account'>(0xa1),
      sessionId: id<'Session'>(0xa2),
      sellerId: null,
    }),
  );
  const format = {
    fields: [{ key: 'road' }, { key: 'unit' }, { key: 'town' }, { key: 'county' }, { key: 'zip' }],
    localityField: 'town',
    regionField: 'county',
    postcodeField: 'zip',
  };
  const marketsWith = (address: unknown): Pick<MarketRegistry, 'get'> => ({
    get: (marketId) => {
      const config = registry.get(marketId);
      return { ...config, sellers: { ...config.sellers, address } } as unknown as MarketConfig;
    },
  });
  let answer: () => Promise<Answer>;
  let asked: unknown[][];
  const linesOf = (address: unknown = format) =>
    new FacadePickupAddresses(
      {
        buyerPickupAddress: (...args) => {
          asked.push(args);
          return answer();
        },
      },
      marketsWith(address),
    ).linesOf(context, REQUEST);
  const found = (operatingAddress: Record<string, string>) => () =>
    Promise.resolve(ok({ sellerId: SELLER, operatingAddress }));

  beforeEach(() => {
    asked = [];
    answer = found({ zip: '4109', town: 'Sunnybank', county: 'QLD', road: '12 Sample Street' });
  });

  it('gives the street, then town, region and postcode on one line, as the buyer', async () => {
    expect(await linesOf()).toEqual(['12 Sample Street', 'Sunnybank QLD 4109']);
    expect(asked).toEqual([[context, REQUEST]]);
  });

  it('keeps a second street line and leaves blank and unknown fields out', async () => {
    answer = found({
      road: ' 12 Sample Street ',
      unit: 'Shop 3',
      town: 'Sunnybank',
      county: ' ',
      x: 'y',
    });
    expect(await linesOf()).toEqual(['12 Sample Street', 'Shop 3', 'Sunnybank']);
  });

  it('is null without a street line, and asks nothing in a Market without an address format', async () => {
    answer = found({ town: 'Sunnybank', county: 'QLD', zip: '4109' });
    expect(await linesOf()).toBeNull();
    asked = [];
    const without = new FacadePickupAddresses(
      { buyerPickupAddress: () => Promise.reject(new Error('never asked')) },
      { get: (marketId) => ({ ...registry.get(marketId), sellers: undefined }) as MarketConfig },
    );
    expect(await without.linesOf(context, REQUEST)).toBeNull();
    expect(asked).toEqual([]);
  });

  it('is null when sellers refuses or fails', async () => {
    answer = () => Promise.resolve(err({ code: 'seller.details-not-found' }) as Answer);
    expect(await linesOf()).toBeNull();
    answer = () => Promise.reject(new Error('down'));
    expect(await linesOf()).toBeNull();
  });
});
