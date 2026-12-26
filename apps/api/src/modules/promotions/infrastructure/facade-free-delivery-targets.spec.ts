import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import type { ServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import type { SellersFacade } from '../../sellers';
import { FacadeFreeDeliveryTargets } from './facade-free-delivery-targets';

const CONTEXT = {} as CallContext;
const seller = (n: number): Id<'Seller'> => {
  const parsed = parseId<'Seller'>(`01990000-0000-7000-8000-${String(n).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const targets = (sellerSummaries: jest.Mock, areasOf: jest.Mock = jest.fn()) =>
  new FacadeFreeDeliveryTargets(
    { directoryOf: () => Promise.resolve({ areasOf }) } as unknown as ServiceAreaReader,
    { sellerSummaries } as unknown as SellersFacade,
  );

describe('FacadeFreeDeliveryTargets', () => {
  it('answers the service areas of the Market asked for', async () => {
    const areasOf = jest.fn().mockReturnValue([
      { code: 'a', names: { en: 'A' }, region: 'QLD', deliveryEnabled: true, postcodes: ['4000'] },
      { code: 'b', names: {}, deliveryEnabled: false },
    ]);
    const market = testMarketContext('ZZ', 'default');
    expect(await targets(jest.fn(), areasOf).areasOf(market)).toEqual([
      { code: 'a', names: { en: 'A' }, region: 'QLD', deliveryEnabled: true },
      { code: 'b', names: {}, region: null, deliveryEnabled: false },
    ]);
    expect(areasOf).toHaveBeenCalledWith('ZZ');
  });

  it('names the ids that are no seller, asked 100 at a time', async () => {
    const sizes: number[] = [];
    const read = jest.fn((_context: unknown, asked: readonly Id<'Seller'>[]) => {
      sizes.push(asked.length);
      return Promise.resolve(
        ok(asked.map((sellerId) => ({ sellerId, exists: sellerId !== seller(3) }))),
      );
    });
    const ids = Array.from({ length: 150 }, (_, n) => seller(n));
    expect(await targets(read).unknownSellers(CONTEXT, ids)).toEqual([seller(3)]);
    expect(sizes).toEqual([100, 50]);
  });

  it('says when the sellers cannot be read', async () => {
    const read = jest.fn().mockResolvedValue(err({ code: 'sellers.unavailable' }));
    expect(await targets(read).unknownSellers(CONTEXT, [seller(1)])).toBe('unavailable');
  });
});
