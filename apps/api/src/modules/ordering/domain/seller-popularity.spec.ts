import type { SalesOrder } from './offer-sales-ranks';
import { SellerPopularityCounter } from './seller-popularity';

// The coarse popularity tier of a store: at least 3 buyers, at most 4 orders counted per buyer,
// tiers from 25, 100 and 400 counted orders, and no order of a store's own people.

const order = (accountId: string, ...sellerIds: string[]): SalesOrder =>
  ({
    accountId,
    lines: sellerIds.map((sellerId, n) => ({ sellerId, offerId: `offer-${n}` })),
  }) as unknown as SalesOrder;

const counter = (over: { staff?: string[]; ties?: [string, string[]][] } = {}) =>
  new SellerPopularityCounter({
    staffAccounts: new Set(over.staff ?? []),
    sellerTies: new Map((over.ties ?? []).map(([id, sellers]) => [id, new Set(sellers)])),
  } as never);

describe('seller popularity tiers', () => {
  it.each([
    [2, undefined],
    [3, 1],
    [24, 1],
    [25, 2],
    [99, 2],
    [100, 3],
    [399, 3],
    [400, 4],
  ])('%i buyers with one order each: tier %s', (buyers, tier) => {
    const count = counter();
    for (let n = 0; n < buyers; n += 1) count.add(order(`buyer-${n}`, 's1'));
    expect(count.tiers()[0]?.tier).toBe(tier);
  });

  it('counts at most 4 orders of one buyer, and an order once however many lines it has', () => {
    const count = counter();
    // 3 buyers, 50 orders of 3 lines each: 12 counted orders, still the first tier.
    for (let n = 0; n < 150; n += 1) count.add(order(`buyer-${n % 3}`, 's1', 's1', 's1'));
    expect(count.tiers()).toEqual([{ sellerId: 's1', tier: 1 }]);
  });

  it("leaves out platform staff everywhere and a seller's own people for that seller only", () => {
    const count = counter({ staff: ['staff'], ties: [['owner', ['s1']]] });
    for (const id of ['a', 'b', 'staff', 'owner']) count.add(order(id, 's1', 's2'));
    expect(count.tiers()).toEqual([{ sellerId: 's2', tier: 1 }]);
  });
});
