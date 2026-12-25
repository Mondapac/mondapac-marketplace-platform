import { campaignLinkSalesOf, TOP_LINKS, type OrderOrigin } from './campaign-link-sales';
import type { CampaignSellerOrder } from './campaign-report';

type Case = { readonly origin: OrderOrigin; readonly own: readonly CampaignSellerOrder[] };
let next = 0;
const order = (
  origin: Partial<Omit<OrderOrigin, 'orderId'>>,
  ...sellerOrders: readonly Partial<CampaignSellerOrder>[]
): Case => {
  const orderId = `order-${next++}`;
  return {
    origin: { orderId, source: null, friendIfFirst: false, ...origin },
    own: (sellerOrders.length === 0 ? [{}] : sellerOrders).map((one, index) => ({
      orderId,
      sellerOrderId: `${orderId}-${index}`,
      goods: 1000n,
      goodsTax: 90n,
      refundedGoods: 0n,
      cancelled: false,
      buyerFirstOrder: false,
      ...one,
    })),
  };
};
const link = (id: string) => ({ source: { kind: 'link', id } as const });
const CODE = { source: { kind: 'code' } as const };
const times = (count: number, make: () => Case): readonly Case[] =>
  Array.from({ length: count }, make);
const read = (cases: readonly Case[], gmv = 100_000n) =>
  campaignLinkSalesOf(
    cases.map(({ origin }) => origin),
    cases.flatMap(({ own }) => own),
    gmv,
  );
const rowsOf = (cases: readonly Case[]) => {
  const result = read(cases);
  if (result.status !== 'available') throw new Error('expected figures');
  return result.rows;
};

describe('the sales by campaign link', () => {
  it('puts every order in one row, and the rows add up to the total', () => {
    const result = read([
      ...times(6, () => order(link('a'))),
      ...times(7, () => order(CODE, { goods: 3000n })),
      ...times(5, () => order({ ...link('a'), friendIfFirst: true }, { buyerFirstOrder: true })),
    ]);
    expect(result).toEqual({
      status: 'available',
      orders: 18,
      sales: 32_000n,
      gmvShareBp: 3200,
      rows: [
        { source: { kind: 'link', id: 'a' }, orders: 6, sales: 6000n },
        { source: { kind: 'partner-codes' }, orders: 7, sales: 21_000n },
        { source: { kind: 'friend-invites' }, orders: 5, sales: 5000n },
      ],
    });
  });

  it('counts a friend for a first order only, whichever seller order says so', () => {
    const rows = rowsOf([
      ...times(5, () =>
        order({ friendIfFirst: true }, { buyerFirstOrder: false }, { buyerFirstOrder: true }),
      ),
      // Not the first, or not recorded: the link has them, and without a link nothing does.
      ...times(3, () => order({ ...link('a'), friendIfFirst: true })),
      ...times(3, () => order({ ...link('a'), friendIfFirst: true }, { buyerFirstOrder: null })),
      ...times(9, () => order({ friendIfFirst: true })),
    ]);
    expect(rows.map(({ source, orders }) => [source.kind, orders])).toEqual([
      ['link', 6],
      ['friend-invites', 5],
    ]);
  });

  it('leaves out what was not paid in the period, cancelled or wholly refunded', () => {
    const unpaid = order(link('a'));
    const result = read([
      ...times(5, () => order(link('a'), { refundedGoods: 400n })),
      { ...unpaid, own: [] },
      order(link('a'), { cancelled: true }),
      order(link('a'), { refundedGoods: 1000n }),
      // One seller cancelled, the other delivered.
      order(link('a'), { cancelled: true }, { goods: 500n }),
    ]);
    expect(result).toMatchObject({ orders: 6, sales: 3500n });
  });

  it('names the links that sold the most and adds up the rest', () => {
    const many = Array.from({ length: TOP_LINKS + 1 }, (_, index) =>
      times(5, () => order(link(`l${index}`), { goods: BigInt(1000 * (index + 1)) })),
    ).flat();
    const rows = rowsOf([...many, ...times(2, () => order(link('small'), { goods: 90_000n }))]);
    expect(rows.map(({ source }) => (source.kind === 'link' ? source.id : source.kind))).toEqual([
      'l5',
      'l4',
      'l3',
      'l2',
      'l1',
      'other-links',
    ]);
    expect(rows.at(-1)).toMatchObject({ orders: 7, sales: 185_000n });
  });

  it('holds back 1 to 4 orders, and the smallest other row that would tell them', () => {
    const rows = rowsOf([
      ...times(9, () => order(link('a'))),
      ...times(6, () => order(CODE)),
      ...times(2, () => order(link('small'))),
    ]);
    expect(rows).toEqual([
      { source: { kind: 'link', id: 'a' }, orders: 9, sales: 9000n },
      { source: { kind: 'other-links' }, orders: null, sales: null },
      { source: { kind: 'partner-codes' }, orders: null, sales: null },
    ]);
  });

  it('never names a link it holds back, for that would say five or more', () => {
    const rows = rowsOf([
      ...times(5, () => order(link('a'))),
      order(link('b')),
      ...times(20, () => order(CODE)),
    ]);
    expect(rows).toEqual([
      { source: { kind: 'other-links' }, orders: 6, sales: 6000n },
      { source: { kind: 'partner-codes' }, orders: 20, sales: 20_000n },
    ]);
  });

  it('says too few below five orders, and no share without GMV', () => {
    expect(read(times(4, () => order(CODE)))).toEqual({
      status: 'not-enough-data',
      none: false,
      minimum: 5,
    });
    expect(read([])).toMatchObject({ status: 'not-enough-data', none: true });
    expect(
      read(
        times(5, () => order(CODE)),
        0n,
      ),
    ).toMatchObject({ gmvShareBp: null });
  });
});
