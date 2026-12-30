import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  InMemoryBuyingGate,
  InMemoryBuyingGateStates,
} from '../../../../../test/support/sellers-buying-gate-fakes';
import {
  RecordingOutbox,
  TransactionalUnitOfWork,
} from '../../../../../test/support/sellers-submit-fakes';
import { FakePayoutAccountPolicy } from '../../../../../test/support/sellers-payout-account-fakes';
import { FakeTermsPolicy } from '../../../../../test/support/sellers-terms-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { BuyingGateFacts } from '../../domain/buying-gate';
import type { SellingFactsRepository } from '../ports/selling-facts.repository';
import { sweepBuyingGateJob } from '../../presentation/jobs/sweep-buying-gate.job';
import { OwnBuyingStatus } from './own-buying-status.use-case';
import { BUYING_GATE_SWEEP_BATCH, SweepBuyingGate } from './sweep-buying-gate.use-case';
import { TaxReadinessRead } from './tax-readiness.use-case';

// The sweep that tells search who closed or opened, the seller's own answer and the count of the Tax
// settings page (ADR-0073 decisions 3.4, 3.6 and 3.7), in both Market fixtures. The PostgreSQL reads
// are in test/db/sellers-tax-registration.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const NOW = Temporal.Instant.from('2026-12-26T05:00:00Z');
const settled = { at: NOW, by: 'register' } as const;
const SETTLED: BuyingGateFacts = { registered: true, standing: { settled, difference: null } };
const differsUntil = (deadline: Temporal.Instant): BuyingGateFacts => ({
  registered: true,
  standing: { settled, difference: { since: NOW, deadline } },
});

const OPEN = {
  state: 'open',
  reason: null,
  settleBy: null,
  overdue: false,
  closes: false,
} as const;

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe.each(['AU', 'ZZ'] as const)('the buying gate in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const clock = new FixedClock(NOW);
  const ids = new SequenceIdGenerator(clock);
  const system = testCallContext(market, 'system');
  let gate: InMemoryBuyingGate;
  let states: InMemoryBuyingGateStates;
  let outbox: RecordingOutbox;
  let terms: FakeTermsPolicy;
  let payoutAccount: FakePayoutAccountPolicy;
  let accountDue: Map<Id<'Seller'>, Temporal.Instant>;
  let termsDue: Map<Id<'Seller'>, Temporal.Instant>;
  let sweep: () => ReturnType<SweepBuyingGate['execute']>;
  const allowed = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  const approve = (facts?: BuyingGateFacts) => {
    const sellerId = ids.next<'Seller'>();
    states.approved.set(code, [...(states.approved.get(code) ?? []), sellerId]);
    if (facts !== undefined) gate.set(market, sellerId, facts);
    return sellerId;
  };
  const reasonOf = (sellerId: Id<'Seller'>) => states.states.get(`${code}|${sellerId}`)?.reason;
  const told = () =>
    outbox.events.splice(0).map((event) => (event.payload as { sellerId: string }).sellerId);

  beforeEach(() => {
    gate = new InMemoryBuyingGate({ enforced: true });
    states = new InMemoryBuyingGateStates();
    outbox = new RecordingOutbox();
    terms = new FakeTermsPolicy();
    payoutAccount = new FakePayoutAccountPolicy();
    accountDue = new Map();
    termsDue = new Map();
    const useCase = new SweepBuyingGate(allowed, {
      unitOfWork: new TransactionalUnitOfWork([outbox]),
      ...gate.ports(),
      buyingGateStates: states,
      sellingFacts: {
        approvedSellingFacts: (_market: MarketContext, sellerIds: readonly Id<'Seller'>[]) =>
          Promise.resolve(
            new Map(
              sellerIds.map((id) => [
                id,
                {
                  termsDueAt: termsDue.get(id) ?? null,
                  payoutAccountDueAt: accountDue.get(id) ?? null,
                },
              ]),
            ),
          ),
      } as unknown as SellingFactsRepository,
      termsPolicy: terms,
      payoutAccountPolicy: payoutAccount,
      outbox,
      ids,
      clock,
    });
    sweep = () => useCase.execute(system, undefined);
  });

  describe('sellers.sweep-buying-gate', () => {
    it('tells search once when a seller closes and once when it opens', async () => {
      const open = approve(SETTLED);
      const closed = approve();
      expect(await sweep()).toEqual(ok({ sellers: 2, closed: 1, opened: 0, failed: 0 }));
      expect(told()).toEqual([closed]);
      expect(reasonOf(closed)).toBe('no-answer');
      expect(reasonOf(open)).toBeUndefined();

      expect(await sweep()).toEqual(ok({ sellers: 2, closed: 0, opened: 0, failed: 0 }));
      expect(told()).toEqual([]);

      gate.set(market, closed, SETTLED);
      expect(await sweep()).toEqual(ok({ sellers: 2, closed: 0, opened: 1, failed: 0 }));
      expect(told()).toEqual([closed]);
      expect(reasonOf(closed)).toBeNull();
    });

    it('closes and opens for the Seller terms, also where the tax gate is off', async () => {
      gate.on = false;
      terms.value = { whenNew: 'stop-sales', acceptDays: 30, reminderDays: 7 };
      const late = approve();
      termsDue.set(late, clock.now());
      expect(await sweep()).toEqual(ok({ sellers: 1, closed: 1, opened: 0, failed: 0 }));
      expect(told()).toEqual([late]);
      expect(reasonOf(late)).toBe('terms-not-accepted');

      terms.value = { ...terms.value, whenNew: 'remind-only' };
      expect(await sweep()).toEqual(ok({ sellers: 1, closed: 0, opened: 1, failed: 0 }));
      expect(told()).toEqual([late]);
    });

    it('closes and opens for a missing payout account, and changes nothing without its rule', async () => {
      gate.on = false;
      payoutAccount.value = { ...payoutAccount.value, whenMissing: 'stop-sales' };
      const late = approve();
      accountDue.set(late, clock.now());
      expect(await sweep()).toEqual(ok({ sellers: 1, closed: 1, opened: 0, failed: 0 }));
      expect(told()).toEqual([late]);
      expect(reasonOf(late)).toBe('no-payout-account');
      payoutAccount.fails = true;
      await expect(sweep()).rejects.toThrow();
      expect(reasonOf(late)).toBe('no-payout-account');
      payoutAccount.fails = false;
      accountDue.delete(late);
      expect(await sweep()).toEqual(ok({ sellers: 1, closed: 0, opened: 1, failed: 0 }));
      expect(reasonOf(late)).toBeNull();
    });

    it('changes nothing when the rule of the terms cannot be read', async () => {
      gate.on = false;
      const late = approve();
      termsDue.set(late, clock.now());
      terms.fails = true;
      await expect(sweep()).rejects.toThrow('rule failed');
      expect(reasonOf(late)).toBeUndefined();
    });

    it('keeps another reason without an event: the lists do not change', async () => {
      const seller = approve();
      await sweep();
      told();
      gate.set(market, seller, { registered: true, standing: null });
      expect(await sweep()).toEqual(ok({ sellers: 1, closed: 0, opened: 0, failed: 0 }));
      expect(reasonOf(seller)).toBe('not-settled');
      expect(told()).toEqual([]);
    });

    it('sees the adviser`s topic open and the switch go off, and never closes for a difference', async () => {
      const silent = approve();
      const late = approve(differsUntil(NOW));
      const unregistered = approve({ ...SETTLED, registered: false });
      await sweep();
      expect(told()).toEqual([silent, unregistered]);
      expect(reasonOf(late)).toBeUndefined();

      gate.topicOpen = true;
      await sweep();
      expect(told()).toEqual([unregistered]);

      gate.on = false;
      await sweep();
      expect(told()).toEqual([silent]);
    });

    it('writes and tells nothing while the switch is off and nobody was closed', async () => {
      gate.on = false;
      approve();
      expect(await sweep()).toEqual(ok({ sellers: 1, closed: 0, opened: 0, failed: 0 }));
      expect(states.states.size).toBe(0);
      expect(gate.reads).toEqual([]);
      expect(told()).toEqual([]);
    });

    it('walks every page, goes on after one seller fails and leaves a race to its winner', async () => {
      const all = Array.from({ length: BUYING_GATE_SWEEP_BATCH + 3 }, () => approve());
      states.failing.add(all[1]!);
      states.raced.add(all[2]!);
      expect(await sweep()).toEqual(
        ok({ sellers: all.length, closed: all.length - 2, opened: 0, failed: 1 }),
      );
      expect(told()).toEqual(all.filter((_, index) => index !== 1 && index !== 2));
      expect(gate.reads.map((read) => read.length)).toEqual([BUYING_GATE_SWEEP_BATCH, 3]);
      // The next run repairs the one that failed.
      states.failing.clear();
      states.raced.clear();
      await sweep();
      expect(told()).toEqual([all[1], all[2]]);
    });

    it('logs a job run as failed when one seller failed, and as done when none did', async () => {
      jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const seller = approve();
      const job = sweepBuyingGateJob({ execute: sweep } as unknown as SweepBuyingGate);
      states.failing.add(seller);
      await expect(job.run(system as never)).rejects.toThrow('1 sellers failed');
      states.failing.clear();
      await expect(job.run(system as never)).resolves.toBeUndefined();
      expect(told()).toEqual([seller]);
    });

    it('fails the run, and tells nobody, when the gate cannot be read', async () => {
      approve();
      gate.fail = true;
      await expect(sweep()).rejects.toThrow('read failed');
      expect(told()).toEqual([]);
    });

    it('fails the run, and tells nobody, when the rule is only the last good answer', async () => {
      approve();
      gate.fresh = false;
      await expect(sweep()).rejects.toThrow('cannot be read');
      expect(told()).toEqual([]);
      gate.fresh = true;
      await sweep();
      expect(told()).toHaveLength(1);
    });
  });

  describe('sellers.own-buying-status', () => {
    const own = (sellerId: Id<'Seller'>) =>
      new OwnBuyingStatus(allowed, {
        unitOfWork: new TransactionalUnitOfWork([]),
        ...gate.ports(),
        clock,
      }).execute(
        testCallContext(
          market,
          testAuthenticatedActor(market, {
            population: 'seller',
            accountId: ids.next<'Account'>(),
            sessionId: ids.next<'Session'>(),
            sellerId,
          }),
        ),
        {},
      );

    it('says open, a warning with the date, or closed with the reason, of the caller only', async () => {
      const deadline = NOW.add({ hours: 48 });
      const answers = {
        open: approve(SETTLED),
        differs: approve(differsUntil(deadline)),
        late: approve(differsUntil(NOW)),
        neverSettled: approve({
          registered: true,
          standing: { settled: null, difference: { since: NOW, deadline } },
        }),
        silent: approve(),
      };
      const closed = { state: 'closed', settleBy: null, overdue: false, closes: false };
      const warning = { state: 'warning', reason: null, closes: false };
      expect(await own(answers.open)).toEqual(ok(OPEN));
      expect(await own(answers.differs)).toEqual(
        ok({ ...warning, settleBy: deadline, overdue: false }),
      );
      expect(await own(answers.late)).toEqual(ok({ ...warning, settleBy: NOW, overdue: true }));
      expect(await own(answers.neverSettled)).toEqual(ok({ ...closed, reason: 'not-settled' }));
      expect(await own(answers.silent)).toEqual(ok({ ...closed, reason: 'no-answer' }));
      expect(gate.reads).toEqual(Object.values(answers).map((id) => [id]));
    });

    it('says that the date closes the store, and closes it then, where the Market says so', async () => {
      gate.closesForDifference = true;
      const deadline = NOW.add({ hours: 48 });
      const inTime = approve(differsUntil(deadline));
      const late = approve(differsUntil(NOW));
      expect(await own(inTime)).toEqual(
        ok({ state: 'warning', reason: null, settleBy: deadline, overdue: false, closes: true }),
      );
      expect(await own(late)).toMatchObject({
        value: { state: 'closed', reason: 'difference-overdue' },
      });
      await sweep();
      expect(told()).toEqual([late]);
      gate.on = false;
      expect(await own(late)).toMatchObject({ value: { state: 'warning', closes: false } });
    });

    it('closes nobody while the switch is off, but still warns about a difference', async () => {
      gate.on = false;
      gate.topicFails = true;
      expect(await own(approve())).toEqual(ok(OPEN));
      const difference = { since: NOW, deadline: NOW };
      const facts = { registered: false, standing: { settled: null, difference } };
      expect(await own(approve(facts))).toEqual(
        ok({ state: 'warning', reason: null, settleBy: NOW, overdue: true, closes: false }),
      );
    });

    it('is unavailable when the read fails', async () => {
      gate.fail = true;
      expect(await own(approve())).toEqual({ ok: false, error: { code: 'sellers.unavailable' } });
    });

    it('refuses an admin, who has no shop', async () => {
      const admin = testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      });
      const refused = await new OwnBuyingStatus(allowed, {
        unitOfWork: new TransactionalUnitOfWork([]),
        ...gate.ports(),
        clock,
      }).execute(testCallContext(market, admin), {});
      expect(refused.ok).toBe(false);
    });
  });

  it('sellers.tax-readiness counts by the topic and says whether the count is in force', async () => {
    const closedWhen = { warn: 2, close: 5 };
    const asked: unknown[] = [];
    const readiness = new TaxReadinessRead(allowed, {
      unitOfWork: new TransactionalUnitOfWork([]),
      taxRecords: {
        readiness: (...args) => {
          asked.push(args[2]);
          return Promise.resolve({ approved: 9, differs: 3, notChecked: 2, closedWhen });
        },
      },
      ...gate.ports(),
      clock,
    });
    const admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
    expect(await readiness.execute(admin, {})).toMatchObject({
      value: { enforced: true, closed: 2, closedWhen },
    });
    gate.topicOpen = true;
    gate.on = false;
    gate.closesForDifference = true;
    expect(await readiness.execute(admin, {})).toMatchObject({
      value: { enforced: false, closed: 5, closedWhen },
    });
    expect(asked).toEqual([false, true]);
  });
});
