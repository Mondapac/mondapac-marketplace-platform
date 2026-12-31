import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { MAX_FACADE_BATCH, type CatalogFacade } from '../../catalog';
import type { SellersFacade } from '../../sellers';
import { FacadePublicVisibility } from './facade-public-visibility';

// The re-check of a list with catalog and sellers, on both Market fixtures, against facades that
// refuse a call above their own maximum, as the real ones do.

const MAX_SELLERS = 100;
const idOf = <T extends string>(n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<T>;

describe.each(['AU', 'ZZ'])('FacadePublicVisibility in market %s', (code) => {
  const context: CallContext = testCallContext(testMarketContext(code, 'default'), 'anonymous');
  // One seller each; every tenth Offer is not listed and every seventh seller may not sell.
  const offers = Array.from({ length: 250 }, (_, n) => ({
    offerId: idOf<'Offer'>(0x1000 + n),
    sellerId: idOf<'Seller'>(0x9000 + n),
  }));
  const listed = (n: number) => n % 10 !== 0;
  const eligible = (n: number) => n % 7 !== 0;
  const numberOf = (id: string, base: number) => parseInt(id.slice(-12), 16) - base;

  const facades = (failing: 'catalog' | 'sellers' | null = null) => {
    const sizes = { catalog: [] as number[], sellers: [] as number[] };
    const catalog = {
      offerSellUnits: (_context: CallContext, ids: readonly Id<'Offer'>[]) => {
        sizes.catalog.push(ids.length);
        if (ids.length > MAX_FACADE_BATCH || (failing === 'catalog' && sizes.catalog.length === 2))
          return Promise.resolve(err({ code: 'batch.too-large' }));
        return Promise.resolve(
          ok(
            new Map(
              ids.map((id) => {
                const n = numberOf(id, 0x1000);
                return [
                  id,
                  { status: 'published', listed: listed(n), sellerId: idOf<'Seller'>(0x9000 + n) },
                ];
              }),
            ),
          ),
        );
      },
    } as unknown as CatalogFacade;
    const sellers = {
      sellingEligibility: (_context: CallContext, ids: readonly Id<'Seller'>[]) => {
        sizes.sellers.push(ids.length);
        if (ids.length > MAX_SELLERS || (failing === 'sellers' && sizes.sellers.length === 2))
          return Promise.resolve(err({ code: 'validation.failed' }));
        return Promise.resolve(
          ok(new Map(ids.map((id) => [id, { eligible: eligible(numberOf(id, 0x9000)) }]))),
        );
      },
    } as unknown as SellersFacade;
    return { sizes, visibility: new FacadePublicVisibility(catalog, sellers) };
  };

  it('checks a list longer than one call of either facade', async () => {
    const { sizes, visibility } = facades();

    const visible = await visibility.visible(context, [...offers, ...offers]);

    expect(visible).toEqual(
      new Set(offers.filter((_, n) => listed(n) && eligible(n)).map((o) => o.offerId)),
    );
    expect(sizes).toEqual({ catalog: [200, 50], sellers: [100, 100, 50] });
  });

  it.each(['catalog', 'sellers'] as const)(
    'is null (fail closed) when one call to %s is refused',
    async (failing) => {
      expect(await facades(failing).visibility.visible(context, offers)).toBeNull();
    },
  );
});
