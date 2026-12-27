import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { RecordingSecurityEvents } from '../../../../test/support/commission-payouts-dispute-fakes';
import { MemoryMoneyChecks } from '../../../../test/support/commission-payouts-money-check-fakes';
import { FixedPayoutPolicy } from '../../../../test/support/commission-payouts-payout-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import type { CreditBooksReport, WalletMoneyCheckFacade } from '../../wallet';
import type { FoundDifference } from '../domain/money-check';
import { LateBoundCreditBooks } from '../infrastructure/late-bound-credit-books';
import { WalletCreditBooks } from '../infrastructure/wallet-credit-books';
import { BOOK_PAGE, checkBooks, MOST_FAULTS } from './money-books-flow';
import type { MoneyBooksDependencies } from './payout-dependencies';
import type { BookPage, MoneyBooksReader } from './ports/money-books';

// The nightly checks of our own books (accounting 1.4; design 4.9b), on both Market fixtures: once a
// night, a book that was not read to its end never says "agrees", and nothing is held or corrected.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ZONES = { AU: 'Australia/Sydney', ZZ: 'Asia/Tokyo' };
const CURRENCIES = { AU: 'AUD', ZZ: 'JPY' };
const EMPTY: BookPage = { read: 0, last: null, differences: [] };

describe.each([['AU'], ['ZZ']] as const)('the nightly book checks in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system', 'cpb-system-abcd');
  const currency = CURRENCIES[code];
  const clock = new FixedClock(Temporal.Instant.from('2026-10-20T00:30:00Z'));
  let checks: MemoryMoneyChecks;
  let security: RecordingSecurityEvents;
  let ledger: (after: string | null) => BookPage | Promise<BookPage>;
  let asked: (string | null)[];
  let credit: CreditBooksReport | 'refused';
  let deps: MoneyBooksDependencies;

  beforeEach(() => {
    clock.set(Temporal.Instant.from('2026-10-20T00:30:00Z'));
    checks = new MemoryMoneyChecks();
    security = new RecordingSecurityEvents();
    ledger = () => EMPTY;
    asked = [];
    credit = { currency, mismatches: [], journalsRead: 4, complete: true, stopped: null };
    const books: MoneyBooksReader = {
      payouts: async (target, after, page, limit) => {
        expect([target.marketId, page, limit]).toEqual([code, BOOK_PAGE, MOST_FAULTS + 1]);
        asked.push(after);
        return ledger(after);
      },
      rewards: () => Promise.resolve(EMPTY),
    };
    const wallet = {
      compareBooks: () =>
        Promise.resolve(credit === 'refused' ? { ok: false, error: {} } : ok(credit)),
    } as unknown as WalletMoneyCheckFacade;
    const bound = new LateBoundCreditBooks();
    bound.bind(new WalletCreditBooks(wallet));
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      payoutPolicy: new FixedPayoutPolicy(ZONES, CURRENCIES),
      securityEvents: security,
      ids: new SequenceIdGenerator(clock),
      clock,
      moneyChecks: checks,
      books,
      credit: bound,
      // Any hold, audit entry or ledger row would be a call of something that is not there.
    } as unknown as MoneyBooksDependencies;
  });

  const wrong = (n: number, over: Partial<FoundDifference> = {}): FoundDifference => ({
    check: 'seller-ledger',
    kind: 'journal-cash',
    subjectType: 'payout',
    subjectRef: id<'Payout'>(n),
    providerRef: null,
    sellerIds: [id<'Seller'>(0x51)],
    orderId: null,
    ours: { amountMinor: 100n, currency, state: null },
    stripe: { amountMinor: 90n, currency, state: null },
    ...over,
  });
  const pageOf = (...differences: readonly FoundDifference[]): BookPage => ({
    read: 3,
    last: id(0x99),
    differences,
  });
  const pass = async () => {
    const result = await checkBooks(deps, system);
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const nextNight = () => clock.advance(Temporal.Duration.from({ hours: 24 }));
  const alerts = () =>
    security.events.map(({ payload }) => {
      const { check, reason } = payload as { check: string; reason: string };
      return `${check}: ${reason}`;
    });
  const last = (check: string) => checks.runs.filter((run) => run.check === check).at(-1)?.outcome;

  it('looks at each book once a night, whatever the hour of the next pass', async () => {
    expect(await pass()).toMatchObject({ checksRun: 3, checksNotRun: 0, found: 0 });
    expect(checks.runs.map(({ check }) => check).sort()).toEqual([
      'commission-rewards',
      'seller-ledger',
      'store-credit',
    ]);
    expect(last('store-credit')).toMatchObject({ state: 'done', compared: 4, found: 0 });
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    expect(await pass()).toMatchObject({ checksRun: 0 });
    nextNight();
    expect(await pass()).toMatchObject({ checksRun: 3 });
    expect(alerts()).toEqual([]);
  });

  it('tells a difference once, and lets it go when the books agree again', async () => {
    ledger = () => pageOf(wrong(1));
    expect(await pass()).toMatchObject({ found: 1, fresh: 1 });
    expect(alerts()).toEqual(['seller-ledger: difference']);
    expect(last('seller-ledger')).toMatchObject({ state: 'done', found: 1, truncated: false });
    nextNight();
    expect(await pass()).toMatchObject({ found: 1, fresh: 0 });
    expect(alerts()).toHaveLength(1);
    expect(checks.live(market)).toHaveLength(1);
    nextNight();
    ledger = () => EMPTY;
    await pass();
    expect(checks.live(market)).toEqual([]);
  });

  it('reads a book page by page to its end', async () => {
    const first = id(0x10);
    ledger = (after) =>
      after === null
        ? { read: BOOK_PAGE, last: first, differences: [wrong(1)] }
        : { read: 1, last: id(0x11), differences: [wrong(2)] };
    expect(await pass()).toMatchObject({ found: 2 });
    expect(asked).toEqual([null, first]);
    expect(last('seller-ledger')).toMatchObject({ compared: BOOK_PAGE + 1 });
  });

  it('is not run when a book cannot be read, and lets nothing go', async () => {
    ledger = () => pageOf(wrong(1));
    await pass();
    nextNight();
    ledger = () => Promise.reject(new Error('statement timeout'));
    credit = 'refused';
    expect(await pass()).toMatchObject({ checksRun: 1, checksNotRun: 2 });
    expect(last('seller-ledger')).toEqual({ state: 'not-run', reason: 'books-unavailable' });
    expect(last('store-credit')).toEqual({ state: 'not-run', reason: 'books-unavailable' });
    expect(checks.live(market)).toHaveLength(1);
    expect(alerts()).toEqual(
      expect.arrayContaining(['seller-ledger: not-run', 'store-credit: not-run']),
    );
  });

  it('never says "agrees" of a book it did not finish in time', async () => {
    ledger = () => {
      clock.advance(Temporal.Duration.from({ minutes: 9 }));
      return { read: BOOK_PAGE, last: id(0x10), differences: [] };
    };
    await pass();
    expect(last('seller-ledger')).toEqual({ state: 'not-run', reason: 'out-of-time' });
  });

  it('gives each book its share of the time, so that a long one never stops the others', async () => {
    ledger = () => {
      clock.advance(Temporal.Duration.from({ seconds: 50 }));
      return { read: BOOK_PAGE, last: id(0x10), differences: [] };
    };
    await pass();
    expect(last('seller-ledger')).toEqual({ state: 'not-run', reason: 'out-of-time' });
    expect(last('store-credit')).toMatchObject({ state: 'done' });
    expect(last('commission-rewards')).toMatchObject({ state: 'done' });
  });

  it('stops at too many differences and says so, keeping the ones of before', async () => {
    ledger = () => pageOf(wrong(0xffff));
    await pass();
    nextNight();
    const many = Array.from({ length: MOST_FAULTS + 1 }, (_, n) => wrong(n + 1));
    ledger = () => ({ read: BOOK_PAGE, last: id(0x10), differences: many });
    await pass();
    expect(asked).toHaveLength(2);
    expect(last('seller-ledger')).toMatchObject({ state: 'done', truncated: true });
    expect(alerts()).toContain('seller-ledger: truncated');
    expect(checks.live(market).map(({ subjectRef }) => subjectRef)).toContain(id(0xffff));
  });

  it('tells what the wallet found in its words, and is not run without the wallet', async () => {
    const account = id<'WalletAccount'>(0x77);
    credit = {
      currency,
      journalsRead: 9,
      complete: true,
      stopped: null,
      mismatches: [
        { check: 'lots-vs-available', subject: account, expected: 107n, actual: 100n },
        { check: 'journal-unbalanced', subject: id(0x78), expected: 0n, actual: -5n },
      ],
    };
    await pass();
    expect(checks.live(market)).toMatchObject([
      {
        check: 'store-credit',
        kind: 'credit-lots',
        subjectType: 'wallet-account',
        subjectRef: account,
        sellerIds: [],
        ours: { amountMinor: 107n, currency },
        stripe: { amountMinor: 100n, currency },
      },
      { kind: 'credit-journal', subjectType: 'wallet-journal', stripe: { amountMinor: -5n } },
    ]);

    // Read in part with nothing found, and no wallet settings: neither is "agrees".
    nextNight();
    for (const [stopped, reason] of [
      ['too-many', 'too-many'],
      ['out-of-time', 'out-of-time'],
      ['unreadable', 'books-unavailable'],
    ] as const) {
      credit = { currency, mismatches: [], journalsRead: 9, complete: false, stopped };
      await pass();
      expect(last('store-credit')).toEqual({ state: 'not-run', reason });
    }
    expect(checks.live(market)).toHaveLength(2);
    nextNight();
    deps = { ...deps, credit: new LateBoundCreditBooks() };
    await pass();
    expect(last('store-credit')).toEqual({ state: 'not-run', reason: 'books-unavailable' });
  });

  it('is told when a result cannot be written, and does that check again', async () => {
    checks.failNext = 'seller-ledger';
    expect(await checkBooks(deps, system)).toEqual({
      ok: false,
      error: { code: 'commission-payouts.money-books-failed' },
    });
    expect(alerts()).toEqual(['seller-ledger: not-stored']);
    expect(last('store-credit')).toMatchObject({ state: 'done' });
    expect(await pass()).toMatchObject({ checksRun: 1 });
  });
});
