import { err, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { RecordingDocumentTasks } from '../../../../test/support/commission-document-fakes';
import { payoutStores } from '../../../../test/support/commission-payouts-fakes';
import {
  FakeAdminNames,
  FakeOrderLabels,
  FakeSellerNames,
  RecordingSecurityEvents,
} from '../../../../test/support/commission-payouts-dispute-fakes';
import {
  MemoryMoneyChecks,
  ScriptedMoneySource,
} from '../../../../test/support/commission-payouts-money-check-fakes';
import {
  FixedPayoutPolicy,
  MemoryPayoutFunding,
  MemoryPayouts,
  NetLedger,
  ScriptedAccess,
  ScriptedPayments,
  ScriptedPrerequisites,
} from '../../../../test/support/commission-payouts-payout-fakes';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  DAYS_BACK,
  STRIPE_CHECKS,
  dayWindow,
  judgePayout,
  nightOf,
  type FoundDifference,
  type MoneyCheckName,
  type PayoutTransfer,
} from '../domain/money-check';
import { openPayout, type Payout, type PayoutState } from '../domain/payout';
import { ConfigCommissionPolicy } from '../infrastructure/config-commission-policy';
import { ConfigPayoutTermsPolicy } from '../infrastructure/config-payout-terms-policy';
import { KEPT_AT_ONCE, MANY_SELLERS } from './money-check-writer';
import type { MoneyCheckDependencies } from './payout-dependencies';
import { CheckMoney } from './use-cases/check-money.use-case';

// The nightly money check (accounting 1.3; design 4.9a), on both Market fixtures: which days it asks
// for, what it keeps, when it alerts and holds, and that it never corrects a book.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER = id<'Seller'>(0x51);
const OTHER = id<'Seller'>(0x52);
const PAYOUT = id<'Payout'>(0x901);
const TRANSFER = id<'TransferExecution'>(0xe01);
const AMOUNT = 20_000n;
const HOUR = Temporal.Duration.from({ hours: 1 });
const DAY = Temporal.Duration.from({ hours: 24 });
const ZONES = { AU: 'Australia/Sydney', ZZ: 'Asia/Tokyo' } as const;
const CURRENCIES = { AU: 'AUD', ZZ: 'JPY' } as const;

const must = <T>(result: Result<T, unknown>): T => {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  return result.value;
};
const payoutOf = (currency: string, state: PayoutState, over: Partial<Payout> = {}): Payout => ({
  ...openPayout({
    id: PAYOUT,
    sellerId: SELLER,
    currency,
    items: [{ sellerOrderId: id<'SellerOrder'>(0x201), amount: AMOUNT }],
    netted: 0n,
    approvalMode: 'AUTO',
    firstPayout: false,
    minimum: 3000n,
    slotAt: Temporal.Instant.from('2026-10-10T00:00:00Z'),
    now: Temporal.Instant.from('2026-10-10T00:00:00Z'),
  }),
  state,
  ...over,
});

describe('the night of a Market', () => {
  it.each([
    // Three o'clock in Sydney (UTC+11) is 16:00Z of the day before.
    ['Australia/Sydney', '2026-10-19T15:59:59Z', '2026-10-18T16:00:00Z', '2026-10-18'],
    ['Australia/Sydney', '2026-10-19T16:00:00Z', '2026-10-19T16:00:00Z', '2026-10-19'],
    ['Asia/Tokyo', '2026-10-19T17:59:59Z', '2026-10-18T18:00:00Z', '2026-10-18'],
    ['Asia/Tokyo', '2026-10-19T18:00:00Z', '2026-10-19T18:00:00Z', '2026-10-19'],
  ])('in %s at %s', (zone, now, begins, newest) => {
    const night = nightOf(Temporal.Instant.from(now), zone);
    expect([night.begins.toString(), night.newestDay.toString()]).toEqual([begins, newest]);
  });

  it('gives a day its own length when the clocks change', () => {
    const hours = (day: string) => {
      const { from, to } = dayWindow(Temporal.PlainDate.from(day), 'Australia/Sydney');
      return (to.epochMilliseconds - from.epochMilliseconds) / 3_600_000;
    };
    expect([hours('2026-10-03'), hours('2026-10-04'), hours('2027-04-04')]).toEqual([24, 23, 25]);
  });
});

describe('a payout against the transfer made for it', () => {
  const now = Temporal.Instant.from('2026-10-20T00:00:00Z');
  const executed: PayoutTransfer = {
    state: 'executed',
    transferExecutionId: TRANSFER,
    amountMinor: AMOUNT,
    currency: 'AUD',
    reversedMinor: 0n,
  };
  const none: PayoutTransfer = {
    state: 'none',
    transferExecutionId: null,
    amountMinor: null,
    currency: null,
    reversedMinor: 0n,
  };
  const late = (returned = 0n) => ({ transferExecutionId: TRANSFER, returned });
  const held = { transferExecutionId: TRANSFER };
  const justNow = { stateChangedAt: now.subtract({ minutes: 59 }) };
  it.each([
    ['paid, executed', 'paid', held, executed, null, [], false],
    ['paid, but another transfer', 'paid', {}, executed, null, ['payout-state'], false],
    ['paid, no transfer', 'paid', held, none, null, ['payout-state'], false],
    [
      'paid, taken back',
      'paid',
      held,
      { ...executed, reversedMinor: 5n },
      null,
      ['payout-reversed'],
      false,
    ],
    [
      'paid, other amount',
      'paid',
      held,
      { ...executed, amountMinor: 1n },
      null,
      ['payout-amount'],
      false,
    ],
    [
      'paid, other currency',
      'paid',
      held,
      { ...executed, currency: 'JPY' },
      null,
      ['payout-amount'],
      false,
    ],
    ['sent an hour ago, executed', 'instructed', held, executed, null, ['payout-state'], false],
    ['sent an hour ago, unknown', 'instructed', held, none, null, ['payout-state'], false],
    ['just sent, executed', 'instructed', justNow, executed, null, 'waiting', false],
    ['just sent, unknown', 'instructed', justNow, none, null, 'waiting', false],
    ['being sent, nothing there', 'instructing', {}, none, null, [], false],
    [
      'being sent for an hour, executed',
      'instructing',
      {},
      executed,
      null,
      ['payout-state'],
      false,
    ],
    ['not sent, nothing there', 'not-sent', {}, none, null, [], false],
    ['not sent, but executed', 'not-sent', {}, executed, null, ['payout-state'], true],
    ['not sent, posted late', 'not-sent', {}, executed, late(), [], false],
    [
      'not sent, another one posted',
      'not-sent',
      {},
      { ...executed, transferExecutionId: PAYOUT },
      late(),
      ['payout-state'],
      false,
    ],
    [
      'not sent, return not posted',
      'not-sent',
      {},
      { ...executed, reversedMinor: 7n },
      late(2n),
      ['payout-reversed'],
      true,
    ],
    [
      'not sent, too much returned',
      'not-sent',
      {},
      { ...executed, reversedMinor: 2n },
      late(7n),
      ['payout-reversed'],
      false,
    ],
    [
      'failed, all taken back',
      'failed',
      held,
      { ...executed, reversedMinor: AMOUNT },
      null,
      [],
      false,
    ],
    [
      'failed, a part taken back',
      'failed',
      held,
      { ...executed, reversedMinor: 1n },
      null,
      ['payout-state'],
      false,
    ],
    ['voided, but executed', 'voided', {}, executed, null, ['payout-state'], false],
    ['waiting for approval, nothing there', 'awaiting-approval', {}, none, null, [], false],
  ] as const)('%s', (_name, state, over, transfer, posted, kinds, post) => {
    const judged = judgePayout(payoutOf('AUD', state, over), transfer, posted, now);
    if (judged === 'waiting') {
      expect(kinds).toBe('waiting');
      return;
    }
    expect(judged.differences.map(({ kind }) => kind)).toEqual(kinds);
    expect(judged.post).toBe(post);
    expect(judged.differences.every(({ sellerIds }) => sellerIds[0] === SELLER)).toBe(true);
  });
});

describe.each([['AU'], ['ZZ']] as const)('the nightly money check in market %s', (code) => {
  const zone = ZONES[code];
  const currency = CURRENCIES[code];
  const market = testMarketContext(code, 'default');
  const clock = new FixedClock(Temporal.Instant.from('2026-10-20T00:30:00Z'));
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'cpm-system-abcd');

  let entries: AuditEntry[];
  let stores: ReturnType<typeof payoutStores>;
  let payouts: MemoryPayouts;
  let payments: ScriptedPayments;
  let checks: MemoryMoneyChecks;
  let source: ScriptedMoneySource;
  let security: RecordingSecurityEvents;
  let unitOfWork: FakeUnitOfWork;
  let deps: MoneyCheckDependencies;

  beforeEach(() => {
    clock.set(Temporal.Instant.from('2026-10-20T00:30:00Z'));
    entries = [];
    stores = payoutStores(new ConfigPayoutTermsPolicy(markets));
    payouts = new MemoryPayouts();
    payments = new ScriptedPayments();
    checks = new MemoryMoneyChecks();
    source = new ScriptedMoneySource();
    security = new RecordingSecurityEvents();
    unitOfWork = new FakeUnitOfWork();
    source.onCall = () => expect(unitOfWork.open).toBe(0);
    deps = {
      unitOfWork,
      payouts,
      cursors: stores.cursors,
      funding: new MemoryPayoutFunding(),
      ledger: new NetLedger().asRepository(),
      documents: new RecordingDocumentTasks(),
      anchors: stores.anchors,
      holds: stores.holds,
      terms: stores.terms,
      policy: new ConfigCommissionPolicy(markets, new FakeTaxTopics()),
      payoutPolicy: new FixedPayoutPolicy(ZONES, CURRENCIES),
      access: new ScriptedAccess(),
      prerequisites: new ScriptedPrerequisites(),
      payments,
      sellerNames: new FakeSellerNames(),
      orderLabels: new FakeOrderLabels(),
      adminNames: new FakeAdminNames(),
      securityEvents: security,
      stepUp: stores.stepUp,
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          entries.push(entry);
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
      moneyChecks: checks,
      moneySource: source,
    };
  });

  const NEWEST = Temporal.PlainDate.from('2026-10-19');
  const startOf = (daysBack = 0) =>
    dayWindow(NEWEST.subtract({ days: daysBack }), zone).from.toString();
  const pass = () => new CheckMoney(gate, deps).execute(system, {});
  /** A night whose days are all answered, so that a test starts from quiet. */
  const quietNight = async () => {
    must(await pass());
    source.asked.length = 0;
  };
  const nextNight = () => clock.advance(DAY);
  const alerts = () =>
    security.events
      .filter(({ type }) => type === 'commission-payouts.money-check.alert')
      .map(({ payload }) => {
        const { check, reason } = payload as { check: string; reason: string };
        return `${check}: ${reason}`;
      });
  const holds = () => [...stores.holds.rows.values()];
  const missingPayment = (over: Partial<FoundDifference> = {}): FoundDifference => ({
    check: 'buyer-payments',
    kind: 'amount',
    subjectType: 'order',
    subjectRef: id<'Order'>(0x101),
    providerRef: 'ch_1',
    sellerIds: [],
    orderId: id<'Order'>(0x101),
    ours: { amountMinor: 100n, currency, state: null },
    stripe: { amountMinor: 90n, currency, state: null },
    ...over,
  });
  const wrongTransfer = (over: Partial<FoundDifference> = {}): FoundDifference =>
    missingPayment({
      check: 'seller-transfers',
      subjectType: 'payout',
      subjectRef: PAYOUT,
      providerRef: 'tr_1',
      sellerIds: [SELLER],
      orderId: null,
      ...over,
    });
  const store = (state: PayoutState, over: Partial<Payout> = {}) => {
    payouts.rows.set(`${code}:${PAYOUT}`, payoutOf(currency, state, over));
  };
  /** payments executed the transfer of PAYOUT. */
  const executed = (reversedMinor = 0n) => {
    const transfer = {
      instructionKey: PAYOUT,
      state: 'executed' as const,
      amountMinor: AMOUNT,
      currency,
      reversedMinor,
    };
    payments.transfers.set(PAYOUT, { ...transfer, transferExecutionId: TRANSFER });
    payments.stored.set(TRANSFER, { ...transfer, sellerId: SELLER });
  };

  describe('days', () => {
    it('asks for a month the first time, the newest day first, and is quiet when all agrees', async () => {
      const summary = must(await pass());
      expect(summary).toMatchObject({ daysCompared: DAYS_BACK, found: 0, failed: 0 });
      expect(source.asked).toHaveLength(DAYS_BACK);
      expect(source.asked[0]!.from.toString()).toBe(startOf());
      expect(source.asked.at(-1)!.from.toString()).toBe(startOf(DAYS_BACK - 1));
      expect(checks.runs).toHaveLength(DAYS_BACK * STRIPE_CHECKS.length);
      expect(security.events).toEqual([]);

      // The next hour of the same night has nothing left to do.
      clock.advance(HOUR);
      await quietNight();
      expect(checks.runs).toHaveLength(DAYS_BACK * STRIPE_CHECKS.length);
    });

    it('asks again for the three newest days every night', async () => {
      await quietNight();
      nextNight();
      must(await pass());
      expect(source.asked.map(({ from }) => from.toString())).toEqual([
        startOf(-1),
        startOf(0),
        startOf(1),
      ]);
    });

    it('asks for a day that nobody compared, and for the check that failed alone', async () => {
      source.answer('refunds', { state: 'not-run', reason: 'too-many' }, startOf(5));
      await quietNight();
      expect(alerts()).toEqual(['refunds: not-run']);
      source.answers.clear();
      for (let nights = 0; nights < 4; nights += 1) nextNight();
      must(await pass());
      const written = checks.runs.slice(DAYS_BACK * STRIPE_CHECKS.length);
      expect(
        written.filter(({ day }) => day.equals(NEWEST.subtract({ days: 5 }))).map((r) => r.check),
      ).toEqual(['refunds']);
      // The four nights the job was away.
      expect(written.filter(({ day }) => day.equals(NEWEST.add({ days: 1 })))).toHaveLength(
        STRIPE_CHECKS.length,
      );
    });

    it('asks only for the checks that are due', async () => {
      source.answer('refunds', { state: 'not-run', reason: 'too-many' }, startOf(5));
      await quietNight();
      clock.advance(HOUR);
      must(await pass());
      expect(source.asked).toMatchObject([{ checks: ['refunds'] }]);
      expect(source.asked[0]!.from.toString()).toBe(startOf(5));
    });

    it('goes on past one day that is always silent', async () => {
      const silent = { state: 'not-run', reason: 'provider-unavailable' } as const;
      for (const check of STRIPE_CHECKS) source.answer(check, silent, startOf(1));
      expect(must(await pass())).toMatchObject({
        daysCompared: DAYS_BACK - 1,
        checksNotRun: STRIPE_CHECKS.length,
      });
    });

    it.each(['no-key', 'live-mode'] as const)('stops at the first day with %s', async (reason) => {
      for (const check of STRIPE_CHECKS) source.answer(check, { state: 'not-run', reason });
      must(await pass());
      expect(source.asked).toHaveLength(1);
      expect(checks.runs).toHaveLength(STRIPE_CHECKS.length);
    });

    it('stores a day that is too long, but not one the days before it left no time for', async () => {
      const late = { state: 'not-run', reason: 'out-of-time' } as const;
      source.answer('stripe-fees', late, startOf());
      source.answer('stripe-fees', late, startOf(1));
      must(await pass());
      const fees = checks.runs.filter(
        ({ check, day }) => check === 'stripe-fees' && Temporal.PlainDate.compare(day, NEWEST) <= 0,
      );
      expect(fees).toHaveLength(DAYS_BACK - 1);
      expect(fees.some(({ day }) => day.equals(NEWEST.subtract({ days: 1 })))).toBe(false);
      expect(fees[0]!.outcome).toEqual(late);
      expect(alerts()).toEqual(['stripe-fees: not-run']);
    });

    it('stops after two silent days, tells once a night, and never says "agrees"', async () => {
      const silent = { state: 'not-run', reason: 'provider-unavailable' } as const;
      for (const check of STRIPE_CHECKS) source.answer(check, silent);
      for (let hours = 0; hours < 3; hours += 1) {
        expect(must(await pass())).toMatchObject({
          daysCompared: 0,
          checksNotRun: 2 * STRIPE_CHECKS.length,
        });
        clock.advance(HOUR);
      }
      expect(source.asked).toHaveLength(6);
      expect(checks.runs.every(({ outcome }) => outcome.state === 'not-run')).toBe(true);
      expect(alerts()).toEqual(STRIPE_CHECKS.map((check) => `${check}: not-run`));
      nextNight();
      must(await pass());
      expect(alerts()).toHaveLength(2 * STRIPE_CHECKS.length);
    });

    it('is not run when payments refuses or cannot say what became of the payouts', async () => {
      source.unavailable = true;
      must(await pass());
      expect(checks.runs.map(({ outcome }) => outcome)).toEqual(
        Array(STRIPE_CHECKS.length).fill({ state: 'not-run', reason: 'books-unavailable' }),
      );
      source.unavailable = false;
      payments.lookupUnavailable = true;
      source.moved.set('*', [PAYOUT]);
      checks.runs.length = 0;
      must(await pass());
      const of = (check: MoneyCheckName) => checks.runs.filter((run) => run.check === check);
      expect(of('seller-transfers').every((r) => r.outcome.state === 'not-run')).toBe(true);
      expect(of('refunds').every((r) => r.outcome.state === 'done')).toBe(true);
    });

    it('starts no day after six minutes and goes on the next hour', async () => {
      source.onCall = () => clock.advance(Temporal.Duration.from({ minutes: 2 }));
      must(await pass());
      expect(source.asked).toHaveLength(3);
      expect(source.asked[0]!.deadline.toString()).toBe('2026-10-20T00:38:30Z');
      source.onCall = null;
      clock.advance(HOUR);
      must(await pass());
      expect(source.asked[3]!.from.toString()).toBe(startOf(3));
      expect(source.asked).toHaveLength(DAYS_BACK);
    });

    it('keeps telling, every night, of a day that never got an answer', async () => {
      await quietNight();
      nextNight();
      source.answer('refunds', { state: 'not-run', reason: 'too-many' }, startOf(-1));
      for (let nights = 0; nights < DAYS_BACK + 1; nights += 1) {
        must(await pass());
        nextNight();
      }
      security.events.length = 0;
      must(await pass());
      clock.advance(HOUR);
      must(await pass());
      expect(alerts()).toEqual(['refunds: day-missed']);
    });

    it('does not miss the days before a check existed', async () => {
      await quietNight();
      checks.runs.splice(
        0,
        checks.runs.length,
        ...checks.runs.filter(({ check }) => check !== 'disputes'),
      );
      for (let nights = 0; nights < DAYS_BACK; nights += 1) nextNight();
      must(await pass());
      expect(alerts()).not.toContain('disputes: day-missed');
      // The others were away for that long: what they looked at then and what follows has no gap.
      clock.advance(HOUR);
      await quietNight();
      expect((await checks.firstDays(market)).get('disputes')?.toString()).toBe(
        NEWEST.add({ days: 1 }).toString(),
      );
    });

    it('goes on when one result cannot be written, says the job failed, and writes it an hour later', async () => {
      checks.failNext = 'buyer-payments';
      expect(await pass()).toEqual(err({ code: 'commission-payouts.money-check-failed' }));
      expect(checks.runs).toHaveLength(DAYS_BACK * STRIPE_CHECKS.length - 1);
      expect(alerts()).toEqual(['buyer-payments: not-stored']);
      clock.advance(HOUR);
      expect((await pass()).ok).toBe(true);
      expect(checks.runs).toHaveLength(DAYS_BACK * STRIPE_CHECKS.length);
    });
  });

  describe('differences', () => {
    beforeEach(quietNight);

    it('stores one once, tells once, and holds nobody for a buyer payment', async () => {
      nextNight();
      source.found('buyer-payments', [missingPayment(), missingPayment()]);
      expect(must(await pass())).toMatchObject({ found: 3, fresh: 1, heldSellers: 0 });
      nextNight();
      must(await pass());
      expect(checks.live(market)).toHaveLength(1);
      expect(checks.live(market)[0]).toMatchObject({
        firstDay: NEWEST.add({ days: 1 }),
        lastDay: NEWEST.add({ days: 2 }),
      });
      expect(alerts()).toEqual(['buyer-payments: difference']);
      expect(holds()).toEqual([]);
    });

    it('holds the payouts of the seller of a wrong transfer, once', async () => {
      nextNight();
      source.found('seller-transfers', [wrongTransfer()]);
      must(await pass());
      nextNight();
      must(await pass());
      const [row] = checks.live(market);
      expect(holds()).toMatchObject([
        {
          sellerId: SELLER,
          sellerOrderId: null,
          reason: 'admin-review',
          origin: 'system',
          sourceRef: row!.id,
          releasedAt: null,
        },
      ]);
      expect(entries.map(({ action }) => action)).toEqual(['commission-payouts.payout-hold.place']);
      expect(stores.cursors.lockLog).toEqual([SELLER]);
      expect(alerts()).toEqual(['seller-transfers: difference']);
      expect(must(await new CheckMoney(gate, deps).execute(system, {})).fresh).toBe(0);
    });

    it('holds both sellers when the rows disagree, locking in one order', async () => {
      nextNight();
      source.found('seller-transfers', [wrongTransfer({ sellerIds: [OTHER, SELLER] })]);
      must(await pass());
      expect(holds().map(({ sellerId }) => sellerId)).toEqual([SELLER, OTHER]);
      expect(stores.cursors.lockLog).toEqual([SELLER, OTHER]);
    });

    it('is a new row, alert and hold when the amount changed', async () => {
      nextNight();
      source.found('seller-transfers', [wrongTransfer()]);
      must(await pass());
      nextNight();
      const grown = wrongTransfer({ stripe: { amountMinor: 10n, currency, state: null } });
      source.found('seller-transfers', [grown]);
      must(await pass());
      expect(checks.live(market)).toMatchObject([{ stripe: { amountMinor: 10n } }]);
      expect(checks.ofMarket(market)).toHaveLength(2);
      expect(holds()).toHaveLength(2);
      expect(alerts()).toHaveLength(2);
      // Back to the first values: the first row is over, so it is told and held once more.
      nextNight();
      source.found('seller-transfers', [wrongTransfer()]);
      must(await pass());
      expect(checks.live(market)).toMatchObject([{ stripe: { amountMinor: 90n } }]);
      expect(checks.ofMarket(market)).toHaveLength(3);
      expect(holds()).toHaveLength(3);
      expect(alerts()).toHaveLength(3);
    });

    it('is told and held again when it is back after it was gone', async () => {
      nextNight();
      source.found('seller-transfers', [wrongTransfer()]);
      must(await pass());
      source.answers.clear();
      source.again.set(PAYOUT, []);
      nextNight();
      expect(must(await pass())).toMatchObject({ gone: 1 });
      nextNight();
      source.found('seller-transfers', [wrongTransfer()]);
      expect(must(await pass())).toMatchObject({ fresh: 1, heldSellers: 1 });
      expect(checks.live(market)).toHaveLength(1);
      expect(holds()).toHaveLength(2);
      expect(alerts()).toHaveLength(2);
    });

    it('does not let one go that another pass saw meanwhile', async () => {
      nextNight();
      const found = missingPayment();
      source.found('buyer-payments', [found]);
      must(await pass());
      source.answers.clear();
      nextNight();
      source.again.set(found.subjectRef, []);
      const lookAgain = source.lookAgain.bind(source);
      source.lookAgain = (context, differences) => {
        const [row] = checks.live(market);
        checks.rows.set(row!.id, { ...row!, marketId: code, lastFoundAt: clock.now() });
        return lookAgain(context, differences);
      };
      must(await pass());
      expect(checks.live(market)).toHaveLength(1);
    });

    it('has payments record a transfer only after its difference is stored', async () => {
      nextNight();
      source.found('seller-transfers', [wrongTransfer()], startOf(-1));
      source.learnable.set(startOf(-1), ['tr_1']);
      checks.failNext = 'seller-transfers';
      expect((await pass()).ok).toBe(false);
      expect(source.recorded).toEqual([]);
      clock.advance(HOUR);
      expect(must(await pass())).toMatchObject({ failed: 0, recorded: 1 });
      expect(source.recorded).toEqual(['tr_1']);
    });

    it('has payments record nothing on a day whose payouts could not be compared', async () => {
      nextNight();
      source.found('seller-transfers', [wrongTransfer()], startOf(-1));
      source.learnable.set(startOf(-1), ['tr_1']);
      source.moved.set(startOf(-1), [PAYOUT]);
      payments.lookupUnavailable = true;
      must(await pass());
      expect(checks.live(market)).toEqual([]);
      expect(source.recorded).toEqual([]);
      payments.lookupUnavailable = false;
      clock.advance(HOUR);
      expect(must(await pass())).toMatchObject({ fresh: 1, heldSellers: 1, recorded: 1 });
      expect(source.recorded).toEqual(['tr_1']);
    });

    it('has payments record one a later look finds', async () => {
      nextNight();
      source.found('seller-transfers', [wrongTransfer()]);
      must(await pass());
      source.answers.clear();
      source.again.set(PAYOUT, [wrongTransfer()]);
      source.learnable.set('again', ['tr_1']);
      nextNight();
      expect(must(await pass())).toMatchObject({ recorded: 1, gone: 0 });
      expect(source.recorded).toEqual(['tr_1']);
    });

    it('never drops a known difference that changed because there are many', async () => {
      const many = Array.from({ length: KEPT_AT_ONCE }, (_, n) => n);
      const fees = (from: number, minor: bigint) =>
        many.map((n) =>
          missingPayment({
            check: 'stripe-fees',
            subjectRef: `txn_${from + n}`,
            stripe: { amountMinor: minor, currency, state: null },
          }),
        );
      nextNight();
      source.found('stripe-fees', fees(0, 90n), startOf(-1));
      must(await pass());
      nextNight();
      source.found('stripe-fees', fees(1000, 90n), startOf(-1));
      must(await pass());
      expect(checks.live(market)).toHaveLength(2 * KEPT_AT_ONCE);
      nextNight();
      // Four hundred known ones changed, and there are two hundred and one new ones.
      source.found(
        'stripe-fees',
        [
          ...fees(5000, 1n),
          missingPayment({ check: 'stripe-fees', subjectRef: 'txn_9999' }),
          ...fees(0, 80n),
          ...fees(1000, 80n),
        ],
        startOf(-1),
      );
      must(await pass());
      const live = checks.live(market);
      expect(live.filter(({ stripe }) => stripe!.amountMinor === 80n)).toHaveLength(400);
      expect(live).toHaveLength(3 * KEPT_AT_ONCE);
    });

    it('leaves one an admin closed closed', async () => {
      nextNight();
      source.found('refunds', [missingPayment({ check: 'refunds' })]);
      must(await pass());
      const [row] = checks.live(market);
      checks.rows.set(row!.id, { ...row!, closedAt: clock.now() });
      nextNight();
      must(await pass());
      expect(checks.live(market)).toEqual([]);
      expect(checks.ofMarket(market)).toHaveLength(1);
      expect(alerts()).toEqual(['refunds: difference']);
    });

    it('looks again at one no day shows any more: gone only when both sides were read', async () => {
      nextNight();
      const found = missingPayment();
      source.found('buyer-payments', [found]);
      must(await pass());
      source.answers.clear();
      nextNight();
      must(await pass());
      expect(source.lookedAgain).toEqual([found.subjectRef]);
      expect(checks.live(market)).toHaveLength(1);
      clock.advance(HOUR);
      source.again.set(found.subjectRef, [found]);
      must(await pass());
      expect(checks.live(market)).toHaveLength(1);
      // Seen this night: not asked again until the next.
      clock.advance(HOUR);
      must(await pass());
      expect(source.lookedAgain).toHaveLength(2);
      expect(source.recorded).toEqual([]);
      nextNight();
      source.again.set(found.subjectRef, []);
      expect(must(await pass())).toMatchObject({ gone: 1 });
      expect(checks.live(market)).toEqual([]);
      expect(alerts()).toEqual(['buyer-payments: difference']);
    });

    it('keeps at most two hundred of a day, says so, but every transfer', async () => {
      nextNight();
      const many = Array.from({ length: KEPT_AT_ONCE + 5 }, (_, n) => n);
      source.found(
        'stripe-fees',
        many.map((n) => missingPayment({ check: 'stripe-fees', subjectRef: `txn_${n}` })),
        startOf(-1),
      );
      source.found(
        'seller-transfers',
        many.map((n) =>
          wrongTransfer({ subjectRef: `p${n}`, sellerIds: [id<'Seller'>(0x1000 + n)] }),
        ),
        startOf(-1),
      );
      must(await pass());
      const live = checks.live(market);
      expect(live.filter(({ check }) => check === 'stripe-fees')).toHaveLength(KEPT_AT_ONCE);
      expect(live.filter(({ check }) => check === 'seller-transfers')).toHaveLength(many.length);
      expect(holds()).toHaveLength(many.length);
      const run = checks.runs.find(
        (one) => one.check === 'stripe-fees' && one.day.equals(NEWEST.add({ days: 1 })),
      );
      expect(run!.outcome).toMatchObject({ found: many.length, truncated: true });
      expect(alerts()).toEqual([
        'seller-transfers: difference',
        'seller-transfers: many-sellers',
        'stripe-fees: difference',
        'stripe-fees: truncated',
      ]);
      expect(MANY_SELLERS).toBeLessThan(many.length);
    });
  });

  describe('payouts', () => {
    const at = { stateChangedAt: Temporal.Instant.from('2026-10-19T05:00:00Z') };

    it('finds a payout given up as not sent whose transfer was made, holds, and posts it', async () => {
      store('not-sent', at);
      executed();
      expect(must(await pass())).toMatchObject({ fresh: 1, heldSellers: 1, posted: 1 });
      expect(checks.live(market)).toMatchObject([
        {
          check: 'seller-transfers',
          kind: 'payout-state',
          subjectRef: PAYOUT,
          ours: { amountMinor: AMOUNT, currency, state: 'not-sent' },
          stripe: { amountMinor: AMOUNT, currency, state: 'executed' },
        },
      ]);
      expect(await payouts.findLateTransfer(market, PAYOUT)).toMatchObject({
        transferExecutionId: TRANSFER,
        amount: AMOUNT,
      });
      expect(payouts.rows.get(`${code}:${PAYOUT}`)!.state).toBe('not-sent');

      // Posted: the next night both agree. The hold stays until an admin has looked.
      nextNight();
      expect(must(await pass())).toMatchObject({ gone: 1, posted: 0 });
      expect(checks.live(market)).toEqual([]);
      expect(holds()[0]!.releasedAt).toBeNull();
    });

    it('tells and holds, but posts nothing, when what payments stored is for another seller', async () => {
      store('not-sent', at);
      executed();
      payments.stored.set(TRANSFER, { ...payments.stored.get(TRANSFER)!, sellerId: OTHER });
      expect(must(await pass())).toMatchObject({ fresh: 1, posted: 0, failed: 0 });
      expect(await payouts.findLateTransfer(market, PAYOUT)).toBeNull();
      expect(alerts()).toEqual(['seller-transfers: difference']);
      expect(security.events).toHaveLength(1);
    });

    it('finds a paid payout whose transfer Stripe took back, on the day it moved', async () => {
      store('paid', {
        transferExecutionId: TRANSFER,
        stateChangedAt: Temporal.Instant.from('2026-08-01T00:00:00Z'),
      });
      executed(5_000n);
      source.moved.set(startOf(2), [PAYOUT]);
      must(await pass());
      expect(checks.live(market)).toMatchObject([
        { kind: 'payout-reversed', ours: { amountMinor: 0n }, stripe: { amountMinor: 5_000n } },
      ]);
      expect(holds()).toHaveLength(1);
      // It stands until somebody deals with it, though no day shows it any more.
      for (let nights = 0; nights < 4; nights += 1) nextNight();
      must(await pass());
      expect(checks.live(market)).toHaveLength(1);
      expect(alerts()).toEqual(['seller-transfers: difference']);
    });

    it('finds a paid payout with no transfer behind it, and a transfer behind no payout', async () => {
      store('paid', { ...at, transferExecutionId: TRANSFER });
      const stray = id<'Payout'>(0x999);
      payments.transfers.set(stray, {
        instructionKey: stray,
        state: 'executed',
        transferExecutionId: TRANSFER,
        amountMinor: 70n,
        currency,
      });
      payments.stored.set(TRANSFER, {
        instructionKey: stray,
        state: 'executed',
        sellerId: OTHER,
        amountMinor: 70n,
        currency,
        reversedMinor: 0n,
      });
      source.moved.set('*', [stray]);
      must(await pass());
      expect(
        checks.live(market).map((row) => [row.subjectRef, row.ours?.state, row.stripe?.state]),
      ).toEqual([
        [stray, 'none', 'executed'],
        [PAYOUT, 'paid', 'none'],
      ]);
      // The seller of a transfer behind no payout is payments' own.
      expect(holds().map(({ sellerId }) => sellerId)).toEqual([SELLER, OTHER]);
    });

    it('believes the second reading when a payout moved between the two books', async () => {
      store('not-sent', at);
      executed();
      const lookup = payments.lookup.bind(payments);
      let calls = 0;
      payments.lookup = (context, keys) => {
        calls += 1;
        if (calls === 2) store('paid', { ...at, transferExecutionId: TRANSFER });
        return lookup(context, keys);
      };
      must(await pass());
      expect(checks.rows.size).toBe(0);
      expect(holds()).toEqual([]);
    });

    it('stores and holds even when the posting fails, and posts the next night', async () => {
      store('not-sent', at);
      executed();
      payments.accountChangeUnavailable = true;
      expect(must(await pass())).toMatchObject({ fresh: 1, posted: 0 });
      payments.accountChangeUnavailable = false;
      nextNight();
      expect(must(await pass())).toMatchObject({ fresh: 0, posted: 1 });
      expect(holds()).toHaveLength(1);
    });
  });

  it('keeps Markets apart', async () => {
    source.found('buyer-payments', [missingPayment()]);
    must(await pass());
    const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
    expect(checks.ofMarket(other)).toEqual([]);
    expect((await checks.firstDays(other)).size).toBe(0);
  });
});
