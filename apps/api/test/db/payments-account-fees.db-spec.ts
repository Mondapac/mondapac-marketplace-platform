import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import type { AccountFeeEntry } from '../../src/modules/payments/domain/account-fee';
import { PrismaAccountFeeStore } from '../../src/modules/payments/infrastructure/prisma-account-fee-store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Stripe's own bills on PostgreSQL (payments.md 4.10), as the application role, for both Market
// fixtures: one row per bill in all Markets, the sum of a window, the place that moves on, and the
// CHECKs and grants behind them.

const T0 = Temporal.Instant.from('2026-12-25T01:00:00Z');
const NO_PRIVILEGE = '42501';
let sequence = 0;

describe.each(TEST_MARKETS)('account fee store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  let db: Persistence;
  let store: PrismaAccountFeeStore;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
    store = new PrismaAccountFeeStore(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const fee = (
    fields: Partial<AccountFeeEntry> = {},
  ): AccountFeeEntry & { readonly ourId: string } => ({
    ourId: randomUUID(),
    id: `txn_test_${process.pid}_${(sequence += 1)}_${Date.now()}`,
    kind: 'connect',
    costMinor: 220n,
    taxMinor: 20n,
    currency,
    createdAt: T0,
    ...fields,
  });

  it('keeps a bill once in all Markets and adds up a window in one currency', async () => {
    const first = fee();
    const back = fee({ costMinor: -50n, taxMinor: -5n, kind: 'dispute-countered' });
    const rows = [
      first,
      back,
      fee({ currency: 'NZD' }),
      fee({ createdAt: T0.add({ hours: 1 }), taxMinor: null }),
      fee({ createdAt: T0.subtract({ milliseconds: 1 }) }),
    ];
    expect(await value(market, () => store.insert(market, rows, T0))).toBe(5);
    expect(await value(market, () => store.insert(market, [first], T0))).toBe(0);
    expect(
      await value(other, () => store.insert(other, [{ ...first, ourId: randomUUID() }], T0)),
    ).toBe(0);
    const window = { from: T0, to: T0.add({ hours: 1 }) };
    expect(await value(market, () => store.total(market, currency, window))).toBe(170n);
    expect(await value(other, () => store.total(other, currency, window))).toBe(0n);
  });

  it('remembers how far each Market was read', async () => {
    await value(market, () => store.moveReadTo(market, T0, T0));
    const later = T0.add({ hours: 12 });
    await value(market, () => store.moveReadTo(market, later, later));
    expect(await value(market, () => store.readTo(market))).toEqual(later);
  });

  it.each([
    ['a bill of nothing', { costMinor: 0n, taxMinor: null }],
    ['a tax above the bill', { costMinor: 5n, taxMinor: 6n }],
    ['a tax of the other sign', { costMinor: -5n, taxMinor: 1n }],
    ['an id that is not a balance transaction', { id: 'ch_1' }],
  ])('refuses %s', async (_name, fields) => {
    await expect(value(market, () => store.insert(market, [fee(fields)], T0))).rejects.toThrow();
  });

  it('never lets the application change or remove a bill', async () => {
    for (const statement of [
      'UPDATE payments.account_fees SET amount_minor = 1',
      'DELETE FROM payments.account_fees',
      'DELETE FROM payments.account_fee_reads',
    ]) {
      await expect(sql.query(statement)).rejects.toMatchObject({ code: NO_PRIVILEGE });
    }
  });
});
