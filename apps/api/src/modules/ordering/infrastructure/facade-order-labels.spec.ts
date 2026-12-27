import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { sellUnitKey, type CatalogFacade, type SellUnitKey } from '../../catalog';
import type { CustomersReadFacade } from '../../customers';
import type { IdentityFacade } from '../../identity';
import type { SellersFacade } from '../../sellers';
import { orderUnitKey } from '../application/ports/order-labels';
import { FacadeOrderLabels } from './facade-order-labels';

// The adapter behind the admin order names, on both Market fixtures: the caller's context goes
// through unchanged, the Market's default locale is asked, each facade's batch limit is kept,
// only requested keys are kept, a refusal is thrown, and identity's access.denied is "no names".

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const uuid = (n: number) => `01990000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const never = {} as never;

describe.each(['AU', 'ZZ'] as const)('order label adapter in market %s', (code) => {
  const context: CallContext = testCallContext(testMarketContext(code, 'default'), 'anonymous');

  it('asks catalog in batches of 200, with the context and the Market default locale', async () => {
    const keys = Array.from({ length: 201 }, (_, n) => ({
      offerId: uuid(1000 + n) as Id<'Offer'>,
      variantId: uuid(1) as Id<'Variant'>,
    }));
    const calls: { context: unknown; size: number; locale: unknown }[] = [];
    const catalog = {
      sellUnitLabels: (c: unknown, batch: readonly SellUnitKey[], locale: unknown) => {
        calls.push({ context: c, size: batch.length, locale });
        return Promise.resolve(
          ok(
            new Map([
              ...batch.map((k) => [
                sellUnitKey(k),
                {
                  productName: 'Dates',
                  variantLabel: null,
                  categoryId: 'cat-1',
                  productId: 'product-1',
                  primaryImageId: 'image-1',
                },
              ]),
              [
                'extra:key',
                {
                  productName: 'Extra',
                  variantLabel: null,
                  categoryId: null,
                  productId: 'product-2',
                  primaryImageId: null,
                },
              ],
            ] as [
              string,
              {
                productName: string;
                variantLabel: null;
                categoryId: string | null;
                productId: string;
                primaryImageId: string | null;
              },
            ][]),
          ),
        );
      },
    } as unknown as CatalogFacade;

    const labels = await new FacadeOrderLabels(catalog, never, never, markets, never).unitLabelsOf(
      context,
      keys,
    );

    const locale = markets.get(context.market.marketId).defaultLocale;
    expect(calls).toEqual([
      { context, size: 200, locale },
      { context, size: 1, locale },
    ]);
    expect(labels.size).toBe(201);
    expect(labels.get(orderUnitKey(keys[200]!))).toEqual({
      productName: 'Dates',
      variantLabel: null,
      categoryId: 'cat-1',
      productId: 'product-1',
      primaryImageId: 'image-1',
    });
  });

  it('throws when catalog or sellers refuse', async () => {
    const catalog = {
      sellUnitLabels: () => Promise.resolve(err({ code: 'batch.too-large' as const })),
    } as unknown as CatalogFacade;
    const sellers = {
      sellerSummaries: () => Promise.resolve(err({ code: 'sellers.unavailable' as const })),
    } as unknown as SellersFacade;
    const adapter = new FacadeOrderLabels(catalog, sellers, never, markets, never);
    const key = { offerId: uuid(1) as Id<'Offer'>, variantId: uuid(2) as Id<'Variant'> };

    await expect(adapter.unitLabelsOf(context, [key])).rejects.toThrow();
    await expect(adapter.storeNamesOf(context, [uuid(3) as Id<'Seller'>])).rejects.toThrow();
  });

  it('keeps only the approved store names of the requested sellers', async () => {
    const [a, b] = [uuid(10), uuid(11)] as Id<'Seller'>[];
    const sellers = {
      sellerSummaries: () =>
        Promise.resolve(
          ok([
            { sellerId: a, exists: true, storeName: 'Al Noor' },
            { sellerId: b, exists: true, storeName: null },
            { sellerId: uuid(12), exists: true, storeName: 'Not asked' },
          ]),
        ),
    } as unknown as SellersFacade;

    const names = await new FacadeOrderLabels(never, sellers, never, markets, never).storeNamesOf(
      context,
      [a!, b!, a!],
    );

    expect([...names]).toEqual([[a, 'Al Noor']]);
  });

  it("answers no customers on identity's access.denied, and throws on any other refusal", async () => {
    const customer = uuid(20) as Id<'Account'>;
    const identityAnswering = (answer: unknown) =>
      ({ customerAccountSummaries: () => Promise.resolve(answer) }) as unknown as IdentityFacade;

    const denied = new FacadeOrderLabels(
      never,
      never,
      identityAnswering(err({ code: 'access.denied' })),
      markets,
      never,
    );
    const invalid = new FacadeOrderLabels(
      never,
      never,
      identityAnswering(err({ code: 'validation.failed', fields: [] })),
      markets,
      never,
    );
    const found = new FacadeOrderLabels(
      never,
      never,
      identityAnswering(ok([{ accountId: customer, displayName: null, email: 'j@example.com' }])),
      markets,
      never,
    );

    expect((await denied.customersOf(context, [customer])).size).toBe(0);
    // The right to see customers does not depend on the account: an erased one answers no row.
    const erased = uuid(21) as Id<'Account'>;
    expect(await denied.maySeeCustomer(context, customer)).toBe(false);
    expect(await found.maySeeCustomer(context, erased)).toBe(true);
    await expect(invalid.maySeeCustomer(context, customer)).rejects.toThrow();
    await expect(invalid.customersOf(context, [customer])).rejects.toThrow();
    expect([...(await found.customersOf(context, [customer]))]).toEqual([
      [customer, { displayName: null, email: 'j@example.com' }],
    ]);
  });

  it('turns identity access.denied into no customer matches, and throws any other refusal', async () => {
    const identityAnswering = (answer: unknown) =>
      ({ searchCustomerAccounts: () => Promise.resolve(answer) }) as unknown as IdentityFacade;
    const accountId = uuid(30) as Id<'Account'>;

    const denied = new FacadeOrderLabels(
      never,
      never,
      identityAnswering(err({ code: 'access.denied' })),
      markets,
      never,
    );
    const invalid = new FacadeOrderLabels(
      never,
      never,
      identityAnswering(err({ code: 'validation.failed', fields: [] })),
      markets,
      never,
    );
    const found = new FacadeOrderLabels(
      never,
      never,
      identityAnswering(ok({ accountIds: [accountId], capped: true })),
      markets,
      never,
    );

    expect(await denied.customerAccountsMatching(context, 'jane')).toEqual({
      accountIds: [],
      capped: false,
      searched: false,
    });
    await expect(invalid.customerAccountsMatching(context, 'jane')).rejects.toThrow();
    expect(await found.customerAccountsMatching(context, 'jane')).toEqual({
      accountIds: [accountId],
      capped: true,
      searched: true,
    });
  });

  it('passes the store matches of sellers through, with the context, and throws a refusal', async () => {
    const sellerId = uuid(31) as Id<'Seller'>;
    const seen: unknown[] = [];
    const sellersAnswering = (answer: unknown) =>
      ({
        searchStoreNames: (c: unknown, term: string) => {
          seen.push([c, term]);
          return Promise.resolve(answer);
        },
      }) as unknown as SellersFacade;

    const found = new FacadeOrderLabels(
      never,
      sellersAnswering(ok({ sellerIds: [sellerId], capped: false })),
      never,
      markets,
      never,
    );
    const down = new FacadeOrderLabels(
      never,
      sellersAnswering(err({ code: 'sellers.unavailable' })),
      never,
      markets,
      never,
    );

    expect(await found.sellersMatching(context, 'butcher')).toEqual({
      sellerIds: [sellerId],
      capped: false,
    });
    expect(seen).toEqual([[context, 'butcher']]);
    await expect(down.sellersMatching(context, 'butcher')).rejects.toThrow();
  });
  it("reads the shop's code and first name through customers, only for accounts asked", async () => {
    const a = uuid(20) as Id<'Account'>;
    const b = uuid(21) as Id<'Account'>;
    const seen: unknown[] = [];
    const customersAnswering = (answer: unknown) =>
      ({
        sellerOrderCustomers: (c: CallContext, ids: readonly Id<'Account'>[]) => {
          seen.push([c, ids]);
          return Promise.resolve(answer);
        },
      }) as unknown as CustomersReadFacade;
    const found = new FacadeOrderLabels(
      never,
      never,
      never,
      markets,
      customersAnswering(
        ok(
          new Map([
            [a, { code: 'K7QM-2XTR', firstName: 'Sara', email: 'leak@example.test' }],
            [uuid(22), { code: 'ZZZZ-9999', firstName: 'Not asked' }],
          ]),
        ),
      ),
    );
    const down = new FacadeOrderLabels(
      never,
      never,
      never,
      markets,
      customersAnswering(err({ code: 'access.denied' })),
    );

    const answer = await found.sellerCustomersOf(context, [a, b, a]);
    expect([...answer]).toEqual([[a, { code: 'K7QM-2XTR', firstName: 'Sara' }]]);
    expect(seen).toEqual([[context, [a, b]]]);
    await expect(down.sellerCustomersOf(context, [a])).rejects.toThrow();
  });
});
