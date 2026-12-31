import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { expectSystemOnly, openGate } from '../../../../test/support/system-only-denial';
import { accountFeeKindOf, type AccountFeeEntry } from '../domain/account-fee';
import { StripeMoneyApiReader } from '../infrastructure/stripe-money-reader';
import { MAX_ACCOUNT_FEE_PAGES } from './account-fee-flow';
import type { AccountFeeDependencies } from './account-fee-flow';
import type { AccountFeeStore } from './ports/account-fee-store';
import { AccountFeeTotalQuery } from './use-cases/account-fee-total.use-case';
import { ReadAccountFees } from './use-cases/read-account-fees.use-case';

// Stripe's own bills (payments.md 4.10) on both Market fixtures, over Stripe's REST answers: what a
// bill and a returned one cost, a place that moves on only after everything was read, and a bill we
// cannot read that is never passed over.

const T0 = Temporal.Instant.from('2026-12-31T06:00:00Z');
const CREATED = Temporal.Instant.from('2026-12-24T09:00:00Z');
const id = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

class MemoryAccountFeeStore implements AccountFeeStore {
  /** By Stripe's id: one row in all Markets. */
  readonly rows = new Map<string, AccountFeeEntry & { readonly marketId: string }>();
  readonly places = new Map<string, Temporal.Instant>();
  insert(market: MarketContext, fees: readonly AccountFeeEntry[]) {
    const fresh = fees.filter((fee) => !this.rows.has(fee.id));
    for (const fee of fresh) this.rows.set(fee.id, { ...fee, marketId: market.marketId });
    return Promise.resolve(fresh.length);
  }
  readTo(market: MarketContext) {
    return Promise.resolve(this.places.get(market.marketId) ?? null);
  }
  moveReadTo(market: MarketContext, to: Temporal.Instant) {
    this.places.set(market.marketId, to);
    return Promise.resolve();
  }
  total(market: MarketContext) {
    const own = [...this.rows.values()].filter((row) => row.marketId === market.marketId);
    return Promise.resolve(own.reduce((sum, row) => sum + row.costMinor, 0n));
  }
}

describe.each([
  ['AU', 'aud'],
  ['ZZ', 'jpy'],
] as const)('Stripe’s own bills in market %s', (code, currency) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system', 'bill-0001-abcd');
  /** A bill as Stripe sent it in test mode (24 Dec 2026): 2500 and 250 GST, taken off the balance. */
  const bill = (fields: Record<string, unknown> = {}) => ({
    id: 'txn_1',
    object: 'balance_transaction',
    type: 'stripe_fee',
    amount: -2500,
    fee: 250,
    net: -2750,
    fee_details: [{ type: 'tax', amount: 250, currency }],
    currency,
    created: CREATED.epochMilliseconds / 1000,
    description: 'Card Dispute Countered Fee (2026-12-24)',
    source: null,
    ...fields,
  });

  let store: MemoryAccountFeeStore;
  let units: FakeUnitOfWork;
  let clock: FixedClock;
  let asked: URLSearchParams[];
  let pages: Record<string, unknown[][]>;
  let deps: AccountFeeDependencies;
  let read: ReadAccountFees;

  const withKey = (key: string | null, status = 200) => {
    deps = {
      unitOfWork: units,
      fees: store,
      reader: new StripeMoneyApiReader(
        () => key,
        (url, init) => {
          expect(init.method).toBe('GET');
          // No unit is open while Stripe answers.
          expect(units.open).toBe(0);
          const query = new URL(url).searchParams;
          asked.push(query);
          const type = query.get('type')!;
          const rest = pages[type] ?? [];
          const data = rest.shift() ?? [];
          return Promise.resolve({
            status,
            json: () => Promise.resolve({ object: 'list', data, has_more: rest.length > 0 }),
          });
        },
      ),
      policy: { marketCurrency: () => currency.toUpperCase() },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    read = new ReadAccountFees(openGate(), deps);
  };

  beforeEach(() => {
    store = new MemoryAccountFeeStore();
    units = new FakeUnitOfWork();
    clock = new FixedClock(T0);
    asked = [];
    pages = {};
    withKey('sk_test_abcdefgh12345678');
  });

  it('stores what each bill cost and what came back, page by page', async () => {
    pages = {
      stripe_fee: [
        [bill(), bill({ id: 'txn_2', description: 'Connect: active accounts', fee_details: [] })],
        [
          bill({
            id: 'txn_3',
            amount: 2500,
            fee: -250,
            net: 2750,
            fee_details: [{ type: 'tax', amount: -250 }],
          }),
        ],
      ],
      stripe_fx_fee: [
        [bill({ id: 'txn_4', type: 'stripe_fx_fee', amount: -40, fee: 0, net: -40 })],
      ],
      tax_fee: [
        [bill({ id: 'txn_5', type: 'tax_fee', amount: -4, fee: 0, net: -4, fee_details: [] })],
      ],
    };
    expect(await read.execute(system, {})).toEqual(ok({ pages: 4, stored: 5, complete: true }));
    expect(
      [...store.rows.values()].map((row) => [row.id, row.kind, row.costMinor, row.taxMinor]),
    ).toEqual([
      ['txn_1', 'dispute-countered', 2750n, 250n],
      ['txn_2', 'connect', 2750n, null],
      ['txn_3', 'dispute-countered', -2750n, -250n],
      ['txn_4', 'currency-conversion', 40n, null],
      ['txn_5', 'tax', 4n, 4n],
    ]);
    expect(store.rows.get('txn_1')).toMatchObject({
      currency: currency.toUpperCase(),
      createdAt: CREATED,
    });
    expect(asked[0]!.get('created[gte]')).toBeNull();
    expect(asked[1]!.get('starting_after')).toBe('txn_2');
    expect(store.places.get(code)).toEqual(T0);
  });

  it('lists the last two days again and stores nothing twice', async () => {
    pages = { stripe_fee: [[bill()]] };
    await read.execute(system, {});
    clock.set(T0.add({ hours: 12 }));
    pages = { stripe_fee: [[bill()]] };
    asked = [];
    expect(await read.execute(system, {})).toEqual(ok({ pages: 3, stored: 0, complete: true }));
    const from = T0.subtract({ hours: 48 }).epochMilliseconds / 1000;
    expect(asked[0]!.get('created[gte]')).toBe(String(from));
    expect(store.rows.size).toBe(1);
  });

  it('leaves another currency and a bill of nothing alone', async () => {
    pages = {
      stripe_fee: [
        [
          bill({ currency: 'nzd' }),
          bill({ id: 'txn_2', amount: 0, fee: 0, net: 0, fee_details: [] }),
        ],
      ],
    };
    expect(await read.execute(system, {})).toEqual(ok({ pages: 3, stored: 0, complete: true }));
  });

  it.each([
    ['amounts that do not add up', { net: -2500 }],
    ['no amount', { amount: null }],
    ['another type', { type: 'payout' }],
    ['no time', { created: null }],
    ['an object of the other mode', { livemode: true }],
  ])('does not move on over %s', async (_name, fields) => {
    pages = { stripe_fee: [[bill(fields)]] };
    expect(await read.execute(system, {})).toEqual(ok({ pages: 0, stored: 0, complete: false }));
    expect(store.places.size).toBe(0);
  });

  it('says no tax when the lines do not state it', async () => {
    pages = { stripe_fee: [[bill({ fee_details: [{ type: 'tax', amount: 249 }] })]] };
    await read.execute(system, {});
    expect(store.rows.get('txn_1')).toMatchObject({ costMinor: 2750n, taxMinor: null });
  });

  it('keeps its place without a key, without an answer and after too many pages', async () => {
    withKey(null);
    expect(await read.execute(system, {})).toEqual(ok({ pages: 0, stored: 0, complete: false }));
    expect(asked).toEqual([]);
    withKey('sk_test_abcdefgh12345678', 500);
    expect(await read.execute(system, {})).toEqual(ok({ pages: 0, stored: 0, complete: false }));
    withKey('sk_test_abcdefgh12345678');
    pages = {
      stripe_fee: Array.from({ length: MAX_ACCOUNT_FEE_PAGES + 1 }, (_, n) => [
        bill({ id: `txn_${n}` }),
      ]),
    };
    expect(await read.execute(system, {})).toEqual(
      ok({ pages: MAX_ACCOUNT_FEE_PAGES, stored: MAX_ACCOUNT_FEE_PAGES, complete: false }),
    );
    expect(store.places.size).toBe(0);
  });

  it('is run by the system only', async () => {
    await expectSystemOnly(code, (context) => read.execute(context, {}));
  });

  it('tells an admin the total and how far it was read, and nobody else', async () => {
    const total = new AccountFeeTotalQuery(openGate(), deps);
    const window = { from: CREATED, to: T0 };
    const as = (population: 'admin' | 'customer') =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population,
          accountId: id(0xa1) as never,
          sessionId: id(0x10a1) as never,
          sellerId: null,
        }),
      );
    const money = { currency: currency.toUpperCase() };
    expect(await total.execute(as('admin'), window)).toEqual(
      ok({ ...money, amount: 0n, readTo: null }),
    );
    pages = { stripe_fee: [[bill()]] };
    await read.execute(system, {});
    expect(await total.execute(as('admin'), window)).toEqual(
      ok({ ...money, amount: 2750n, readTo: T0 }),
    );
    expect(await total.execute(as('admin'), { from: T0, to: T0 })).toMatchObject({
      error: { code: 'validation.failed' },
    });
    expect(await total.execute(as('customer'), window)).toMatchObject({
      error: { code: 'access.denied' },
    });
    expect(AccountFeeTotalQuery.access.rule).toEqual({
      kind: 'permissions',
      allOf: ['commission-payouts.settlement.view'],
    });
  });
});

it('names a bill from Stripe’s own words and counts an unknown one as other', () => {
  expect(accountFeeKindOf('stripe_fee', 'Smart Disputes fee')).toBe('smart-disputes');
  expect(accountFeeKindOf('stripe_fee', 'Radar')).toBe('other');
  expect(accountFeeKindOf('stripe_fee', null)).toBe('other');
});
