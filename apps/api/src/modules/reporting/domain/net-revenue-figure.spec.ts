import type { LedgerReadiness } from './ledger';
import {
  commissionDeltaOf,
  commissionOf,
  coverageOf,
  marketGateOf,
  MIN_COVERAGE_BP,
  NET_REVENUE_PARTS,
  netRevenueDeltasOf,
  netRevenueFigureOf,
  type NetRevenueHistory,
  type NetRevenueSums,
  type OrderGroup,
} from './net-revenue-figure';

// The net revenue figure of a range (net revenue, PR 3.1): the counted orders added up less the
// credits given without an order, or no amount at all, with the reason.

const group = (over: Partial<OrderGroup> = {}): OrderGroup => ({
  status: 'counted',
  commissionKnown: true,
  orders: 10,
  gmv: 100_000n,
  commission: 13_000n,
  deliveryResult: -500n,
  platformDiscounts: 1_000n,
  cashback: 300n,
  platformRefunds: 200n,
  fees: 1_500n,
  lostDisputes: 100n,
  ...over,
});
const leftOut = (over: Partial<OrderGroup>): OrderGroup =>
  group({ status: 'waiting', commissionKnown: false, commission: 0n, ...over });
const sums = (groups: readonly OrderGroup[], over: Partial<NetRevenueSums> = {}) => ({
  groups,
  salesGmv: groups.reduce((total, one) => total + one.gmv, 0n),
  credits: 0n,
  ...over,
});
const tooFew = { status: 'withheld', reason: 'too-few-orders', missing: [] };

describe('the net revenue of a range', () => {
  it('adds the counted orders up, takes the costs off, and measures the rate on their GMV', () => {
    const figure = netRevenueFigureOf(
      sums([group(), leftOut({ orders: 1, gmv: 5_000n, deliveryResult: 9_999n, fees: 9_999n })], {
        credits: 400n,
      }),
      null,
    );
    // 13000 - 500 - 1000 - (300 + 400) - 200 - 1500 - 100
    expect(figure).toEqual({
      status: 'complete',
      total: 9_000n,
      parts: {
        commission: 13_000n,
        deliveryResult: -500n,
        platformDiscounts: 1_000n,
        cashbackAndCredits: 700n,
        platformRefunds: 200n,
        fees: 1_500n,
        lostDisputes: 100n,
      },
      creditsWithoutOrder: 400n,
      gmv: 100_000n,
      takeRateBp: 900,
    });
  });

  it('answers a loss as a negative total and rate, rounded like a gain', () => {
    const at = (commission: bigint) =>
      netRevenueFigureOf(
        sums([
          group({
            gmv: 10_000_000n,
            commission,
            deliveryResult: 0n,
            platformDiscounts: 0n,
            cashback: 0n,
            platformRefunds: 0n,
            fees: 5_000n,
            lostDisputes: 0n,
          }),
        ]),
        null,
      );
    // 1.6 basis points either way.
    expect(at(3_400n)).toMatchObject({ total: -1_600n, takeRateBp: -2 });
    expect(at(6_600n)).toMatchObject({ total: 1_600n, takeRateBp: 2 });
    // A loss too small for a basis point is 0, not a negative zero.
    expect(Object.is((at(4_990n) as { takeRateBp: number }).takeRateBp, 0)).toBe(true);
  });

  it('answers a range without orders whole: the credits given are its cost, and there is no rate', () => {
    expect(netRevenueFigureOf(sums([], { credits: 6_000n }), null)).toMatchObject({
      status: 'complete',
      total: -6_000n,
      creditsWithoutOrder: 6_000n,
      takeRateBp: null,
    });
    expect(netRevenueFigureOf(sums([]), null)).toMatchObject({ status: 'complete', total: 0n });
  });

  it('withholds the amount under 80% of the orders, whatever their GMV', () => {
    const of = (counted: number) =>
      netRevenueFigureOf(
        sums([group({ orders: counted }), leftOut({ orders: 100 - counted, gmv: 0n })]),
        null,
      );
    expect(MIN_COVERAGE_BP).toBe(8_000);
    expect(of(80).status).toBe('complete');
    expect(of(79)).toEqual(tooFew);
  });

  it('withholds the amount under 80% of the GMV, whatever the count', () => {
    const of = (counted: bigint) =>
      netRevenueFigureOf(
        sums([
          group({ orders: 99, gmv: counted }),
          leftOut({ orders: 1, gmv: 100_000n - counted }),
        ]),
        null,
      );
    expect(of(80_000n).status).toBe('complete');
    expect(of(79_999n)).toEqual(tooFew);
  });

  it('measures the GMV on the sales facts when they know more than the orders read', () => {
    // An order nobody read yet has no GMV of its own, and one without a row is not even counted.
    const groups = [group({ orders: 9, gmv: 79_999n }), leftOut({ orders: 1, gmv: 0n })];
    expect(netRevenueFigureOf(sums(groups), null).status).toBe('complete');
    expect(netRevenueFigureOf(sums(groups, { salesGmv: 100_000n }), null)).toEqual(tooFew);
  });

  it('counts the orders left out by reason', () => {
    expect(
      coverageOf([
        group({ orders: 1496 }),
        leftOut({ orders: 7 }),
        leftOut({ orders: 4, commissionKnown: true }),
        leftOut({ status: 'disputed', orders: 2 }),
        leftOut({ status: 'unknown', orders: 3 }),
        leftOut({ status: 'not-recorded', orders: 5 }),
      ]),
    ).toEqual({
      orders: 1517,
      counted: 1496,
      leftOut: { waiting: 11, disputed: 2, unknown: 3, notRecorded: 5 },
    });
  });

  it('compares two whole periods only', () => {
    const now = netRevenueFigureOf(sums([group({ commission: 14_000n })]), null);
    const before = netRevenueFigureOf(sums([group({ commission: 24_000n })]), null);
    const early = netRevenueFigureOf(sums([leftOut({})]), null);
    // 104.00 against 204.00.
    expect(netRevenueDeltasOf(now, before)).toEqual({
      total: { value: -4901, direction: 'down', state: 'ok' },
      takeRateBp: { value: -1000, direction: 'down', state: 'ok' },
    });
    for (const [a, b] of [
      [now, early],
      [early, before],
    ] as const) {
      expect(netRevenueDeltasOf(a, b)).toMatchObject({
        total: { state: 'na' },
        takeRateBp: { state: 'na' },
      });
    }
  });
});

describe('what holds every amount of a Market back', () => {
  const done = { finished: true, failedFacts: 0 };
  const open = { finished: false, failedFacts: 0 };
  const history = (over: Partial<NetRevenueHistory> = {}): NetRevenueHistory => ({
    orders: done,
    referralCredits: done,
    adminCredits: done,
    pointsCredits: done,
    ...over,
  });
  const ready = { ready: true } as LedgerReadiness;
  const notReady = { ready: false } as LedgerReadiness;

  it('holds nothing back once the three histories are in and the ledger is ready', () => {
    expect(marketGateOf(history(), ready)).toBeNull();
  });

  it.each([
    ['net-revenue', { orders: open }, NET_REVENUE_PARTS],
    ['referral-credits', { referralCredits: open }, ['cashbackAndCredits']],
    ['admin-credits', { adminCredits: open }, ['cashbackAndCredits']],
    ['points-credits', { pointsCredits: open }, ['cashbackAndCredits']],
    [
      'a refused referral credit',
      { referralCredits: { finished: true, failedFacts: 1 } },
      ['cashbackAndCredits'],
    ],
    [
      'a refused admin credit',
      { adminCredits: { finished: true, failedFacts: 1 } },
      ['cashbackAndCredits'],
    ],
  ])('names the parts while %s is missing', (_name, over, missing) => {
    const gate = marketGateOf(history(over), ready);
    expect(gate).toEqual({ status: 'withheld', reason: 'history-not-loaded', missing });
    expect(netRevenueFigureOf(sums([group()]), gate)).toEqual(gate);
    expect(commissionOf(sums([group()]), gate).figure).toEqual({
      status: 'withheld',
      reason: 'history-not-loaded',
    });
  });

  it('does not wait for a refused order, which its own coverage shows', () => {
    expect(marketGateOf(history({ orders: { finished: true, failedFacts: 3 } }), ready)).toBeNull();
  });

  it('waits for the week of matching ledger', () => {
    expect(marketGateOf(history(), notReady)).toEqual({
      status: 'withheld',
      reason: 'ledger-not-ready',
      missing: [],
    });
  });
});

describe('the commission on its own', () => {
  it('counts every order whose commission is known, and says nothing of the rest', () => {
    const range = commissionOf(
      sums([
        group(),
        leftOut({ commissionKnown: true, commission: 700n, orders: 2 }),
        leftOut({ orders: 1, gmv: 1_000n }),
      ]),
      null,
    );
    expect(range).toEqual({
      figure: { status: 'complete', amount: 13_700n },
      orders: 13,
      known: 12,
    });
  });

  it('is withheld while too few orders have theirs', () => {
    const early = commissionOf(sums([group({ orders: 3 }), leftOut({ orders: 37 })]), null);
    expect(early).toEqual({
      figure: { status: 'withheld', reason: 'too-few-orders' },
      orders: 40,
      known: 3,
    });
    const whole = commissionOf(sums([group()]), null);
    expect(commissionDeltaOf(whole.figure, early.figure).state).toBe('na');
    expect(commissionDeltaOf(whole.figure, whole.figure)).toEqual({
      value: 0,
      direction: 'flat',
      state: 'ok',
    });
  });
});
