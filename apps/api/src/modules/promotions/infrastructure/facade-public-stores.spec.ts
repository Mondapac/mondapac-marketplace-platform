import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { SellersFacade } from '../../sellers';
import { FacadePublicStores } from './facade-public-stores';

const parsed = parseId<'Seller'>('01990000-0000-7000-8000-0000000005e1');
if (!parsed.ok) throw new Error('bad id');
const SELLER: Id<'Seller'> = parsed.value;
const CONTEXT = {} as CallContext;

const storesWith = (publishedStoreCards: jest.Mock) =>
  new FacadePublicStores({ publishedStoreCards } as unknown as SellersFacade);

describe('FacadePublicStores', () => {
  it('answers the public store cards, at most 100 sellers a read, and asks nothing for nobody', async () => {
    const cards = new Map([[SELLER, { name: 'Sample Bakery', slug: 'sample-bakery', logo: null }]]);
    const read = jest.fn().mockResolvedValue(ok(cards));
    expect(await storesWith(read).storesOf(CONTEXT, [])).toEqual(new Map());
    expect(read).not.toHaveBeenCalled();
    expect(await storesWith(read).storesOf(CONTEXT, [SELLER])).toBe(cards);
    await storesWith(read).storesOf(CONTEXT, Array<Id<'Seller'>>(150).fill(SELLER));
    expect((read.mock.lastCall as [unknown, unknown[]])[1]).toHaveLength(100);
  });

  it('names no store when they cannot be read', async () => {
    for (const read of [
      jest.fn().mockResolvedValue(err({ code: 'sellers.unavailable' })),
      jest.fn().mockRejectedValue(new Error('down')),
    ]) {
      expect(await storesWith(read).storesOf(CONTEXT, [SELLER])).toEqual(new Map());
    }
  });
});
