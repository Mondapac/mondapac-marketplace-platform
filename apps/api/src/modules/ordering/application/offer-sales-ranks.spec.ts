import {
  MAX_SALES_RANKS_PER_PERIOD,
  SALES_RANK_MIN_BUYERS,
  SalesRankCounter,
  type SalesExclusions,
  type SalesOrder,
} from '../domain/offer-sales-ranks';
import { toExclusions } from './use-cases/rebuild-offer-sales-ranks.use-case';

const NOW = Date.parse('2026-12-22T03:00:00Z');
const HOUR = 3_600_000;
const none: SalesExclusions = { staffAccounts: new Set(), sellerTies: new Map() };

const order = (
  accountId: string,
  offers: readonly string[],
  hoursAgo = 1,
  sellerId = 'seller-1',
): SalesOrder => ({
  accountId,
  confirmedAtMs: NOW - hoursAgo * HOUR,
  lines: offers.map((offerId) => ({ offerId, sellerId })),
});

const ranked = (counter: SalesRankCounter, period: '24h' | '7d' | '30d') =>
  counter
    .ranks()
    .filter((row) => row.period === period)
    .map((row) => [row.rank, row.offerId, row.buyers]);

describe('sales rank counter (showcases phase 1)', () => {
  it('ranks by distinct buyers, needs 3 of them, and counts one buyer once however many orders', () => {
    const counter = new SalesRankCounter(NOW, none);
    for (const buyer of ['a', 'b', 'c']) counter.add(order(buyer, ['o1']));
    for (const buyer of ['a', 'b', 'c', 'd']) counter.add(order(buyer, ['o2']));
    // One buyer, ten orders: never ranked.
    for (let i = 0; i < 10; i++) counter.add(order('e', ['o3']));
    // Two buyers, many orders: still not ranked.
    for (let i = 0; i < 5; i++) counter.add(order('f', ['o4']));
    counter.add(order('g', ['o4']));

    expect(SALES_RANK_MIN_BUYERS).toBe(3);
    expect(ranked(counter, '24h')).toEqual([
      [1, 'o2', 4],
      [2, 'o1', 3],
    ]);
  });

  it('breaks a tie of buyers by counted lines, then by Offer id', () => {
    const counter = new SalesRankCounter(NOW, none);
    for (const buyer of ['a', 'b', 'c']) counter.add(order(buyer, ['z1']));
    for (const buyer of ['a', 'b', 'c']) counter.add(order(buyer, ['y1']));
    for (const buyer of ['a', 'b', 'c']) counter.add(order(buyer, ['x1']));
    counter.add(order('a', ['z1']));

    expect(ranked(counter, '24h')).toEqual([
      [1, 'z1', 3],
      [2, 'x1', 3],
      [3, 'y1', 3],
    ]);
  });

  it('keeps each period apart: a buyer counts in a period only with an order inside it', () => {
    const counter = new SalesRankCounter(NOW, none);
    // Three buyers in the last day, two more only a week ago, one more 20 days ago.
    for (const buyer of ['a', 'b', 'c']) counter.add(order(buyer, ['o1'], 2));
    for (const buyer of ['d', 'e']) counter.add(order(buyer, ['o1'], 6 * 24));
    counter.add(order('f', ['o1'], 20 * 24));
    // An Offer that sold to three buyers only 10 days ago: in 30d only.
    for (const buyer of ['a', 'b', 'c']) counter.add(order(buyer, ['o2'], 10 * 24));

    expect(ranked(counter, '24h')).toEqual([[1, 'o1', 3]]);
    expect(ranked(counter, '7d')).toEqual([[1, 'o1', 5]]);
    expect(ranked(counter, '30d')).toEqual([
      [1, 'o1', 6],
      [2, 'o2', 3],
    ]);
  });

  it('takes both period edges as inside: exactly 24 hours ago is in, a moment older is out', () => {
    const counter = new SalesRankCounter(NOW, none);
    counter.add(order('a', ['o1'], 24));
    counter.add(order('b', ['o1'], 0));
    counter.add({
      accountId: 'c',
      confirmedAtMs: NOW - 24 * HOUR - 1,
      lines: [{ offerId: 'o1', sellerId: 's' }],
    });
    expect(ranked(counter, '24h')).toEqual([]);

    counter.add(order('d', ['o1'], 24));
    expect(ranked(counter, '24h')).toEqual([[1, 'o1', 3]]);
    expect(ranked(counter, '7d')).toEqual([[1, 'o1', 4]]);
  });

  it("leaves out staff buyers for every Offer and a team member for their own seller's Offers only", () => {
    const exclusions = toExclusions([
      { accountId: 'staff', sellerId: null },
      { accountId: 'owner', sellerId: 'seller-1' },
    ]);
    const counter = new SalesRankCounter(NOW, exclusions);
    for (const buyer of ['a', 'b', 'staff']) counter.add(order(buyer, ['own'], 1, 'seller-1'));
    for (const buyer of ['a', 'b', 'owner']) counter.add(order(buyer, ['mine'], 1, 'seller-1'));
    // The owner buying from another seller is an outside buyer there.
    for (const buyer of ['a', 'b', 'owner']) counter.add(order(buyer, ['theirs'], 1, 'seller-2'));

    expect(counter.add(order('staff', ['theirs'], 1, 'seller-2'))).toBe('excluded');
    expect(counter.add(order('owner', ['mine'], 1, 'seller-1'))).toBe('excluded');
    expect(ranked(counter, '24h')).toEqual([[1, 'theirs', 3]]);
  });

  it('caps each period at the most ranks kept', () => {
    const counter = new SalesRankCounter(NOW, none);
    const offers = Array.from(
      { length: MAX_SALES_RANKS_PER_PERIOD + 2 },
      (_, i) => `o${String(i).padStart(5, '0')}`,
    );
    for (const buyer of ['a', 'b', 'c'])
      counter.add({
        ...order(buyer, []),
        lines: offers.map((offerId) => ({ offerId, sellerId: 's' })),
      });

    const rows = counter.ranks().filter((row) => row.period === '30d');
    expect(rows).toHaveLength(MAX_SALES_RANKS_PER_PERIOD);
    expect(rows[rows.length - 1]).toMatchObject({ rank: MAX_SALES_RANKS_PER_PERIOD });
  });

  it('refuses at the ceiling of (Offer, buyer) entries instead of dropping buyers', () => {
    const counter = new SalesRankCounter(NOW, none, 2);
    expect(counter.add(order('a', ['o1', 'o2']))).toBe('counted');
    expect(counter.add(order('a', ['o1']))).toBe('counted');
    expect(counter.add(order('b', ['o1']))).toBe('ceiling');
  });
});
