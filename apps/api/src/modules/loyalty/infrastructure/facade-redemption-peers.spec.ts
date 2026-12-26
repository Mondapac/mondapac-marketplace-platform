import { err, money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { MakeRedeemedReward } from '../application/use-cases/make-redeemed-reward.use-case';
import type { FinishRedemptions } from '../application/use-cases/finish-redemptions.use-case';
import { RewardRequested } from '../domain/events';
import type { BuyerLevel, MembershipsRewardsFacade } from '../../memberships';
import type { JobContext } from '../../../platform/scheduler/job-registry';
import { redemptionJobs } from '../presentation/jobs/redemption.jobs';
import { redemptionSubscriptions } from '../presentation/subscribers/redemption.subscriptions';
import { FacadeBuyerChecks } from './facade-buyer-checks';
import { FacadeCreditRewardMaker } from './facade-credit-reward-maker';
import { FacadeBuyerPlans } from './facade-buyer-plans';
import { FacadePlanRewardMaker } from './facade-plan-reward-maker';
import { LateBoundBuyerPlans } from './late-bound-buyer-plans';

// The edges of turning points into a reward (marketing PR 6.3): the wallet, the checks at the other
// modules, the event and the job.

const T0 = Temporal.Instant.from('2027-03-01T09:00:00Z');
const uuid = <K extends string>(n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<K>;
const [BUYER, REDEMPTION, ORDER] = [
  uuid<'Account'>(1),
  uuid<'LoyaltyRedemption'>(2),
  uuid<'Order'>(3),
];

describe.each([
  ['AU', 'AUD'],
  ['ZZ', 'JPY'],
])('the edges of turning points into a reward in market %s', (code, currency) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'system');

  describe('store credit from the wallet', () => {
    let answer: unknown;
    let own: () => Promise<unknown>;
    let asked: unknown[];
    const maker = new FacadeCreditRewardMaker({
      grantCredit: (_context: unknown, grant: unknown) => {
        asked.push(grant);
        return Promise.resolve(answer);
      },
      ownSpendableCredit: () => own(),
    } as unknown as ConstructorParameters<typeof FacadeCreditRewardMaker>[0]);
    const benefit = { kind: 'STORE_CREDIT', amountMinor: 500n } as const;
    const make = () =>
      maker.make(context, {
        redemptionId: REDEMPTION,
        accountId: BUYER,
        currency,
        benefit,
        requestedAt: T0,
      });
    beforeEach(() => {
      asked = [];
    });

    it('asks for promo credit with one key per redemption', async () => {
      answer = ok({ journalId: uuid(9) });
      expect(await make()).toEqual(ok({ madeId: uuid(9) }));
      expect(asked).toEqual([
        {
          customerAccountId: BUYER,
          source: 'promo',
          amount: money(500n, currency),
          reasonCode: 'points-reward',
          idempotencyKey: `points-reward:${REDEMPTION}`,
        },
      ]);
    });

    it.each([
      ['wallet.cap-exceeded', false],
      ['wallet.account-not-active', false],
      ['validation.failed', true],
      ['wallet.conflict', true],
      ['access.denied', true],
      ['idempotency.key-reused', true],
    ])('takes %s for an answer that may change: %s', async (refused, retry) => {
      answer = err({ code: refused });
      expect(await make()).toEqual(err({ retry, code: refused }));
    });

    it('offers credit only while the buyer could use it', async () => {
      const offered = () => maker.offered(context, [benefit, benefit]);
      own = () => Promise.resolve(ok(money(0n, currency)));
      expect(await offered()).toEqual([true, true]);
      own = () => Promise.resolve(ok(null));
      expect(await offered()).toEqual([false, false]);
      own = () => Promise.resolve(err({ code: 'wallet.disabled' }));
      expect(await offered()).toEqual([false, false]);
      own = () => Promise.reject(new Error('down'));
      expect(await offered()).toEqual([false, false]);
    });
  });

  describe('the checks of the buyer', () => {
    const clean = {
      email: ok({ typed: 'b@example.com', normalized: 'b@example.com' }) as unknown,
      returned: ok(false) as unknown,
      orders: ok({ refundPending: false, orderIds: [ORDER] }) as unknown,
      disputed: ok(false) as unknown,
    };
    const check = (over: Partial<typeof clean> = {}) => {
      const answers = { ...clean, ...over };
      const asked: unknown[] = [];
      const fake = (answer: unknown) => (_context: unknown, input: unknown) => {
        asked.push(input);
        return Promise.resolve(answer);
      };
      const checks = new FacadeBuyerChecks(
        {
          contactEmailOf: fake(answers.email),
          customerAccountReturned: fake(answers.returned),
        } as never,
        { moneyOnItsWayBack: fake(answers.orders) } as never,
        { openDisputeAmong: fake(answers.disputed) } as never,
        new FixedClock(T0),
      );
      return { asked, answer: checks.objection(context, BUYER) };
    };

    it('ask each owner, for the orders of 540 days, and find nothing against a normal buyer', async () => {
      const { asked, answer } = check();
      expect(await answer).toBeNull();
      expect(asked).toEqual([
        { kind: 'customer', accountId: BUYER },
        BUYER,
        { accountId: BUYER, since: T0.subtract({ hours: 540 * 24 }) },
        [ORDER],
      ]);
      const none = check({ orders: ok({ refundPending: false, orderIds: [] }) });
      expect(await none.answer).toBeNull();
      expect(none.asked).toHaveLength(3);
    });

    it.each([
      ['email', ok(null), 'EMAIL_NOT_VERIFIED', 'email-not-verified'],
      ['returned', ok(true), 'ACCOUNT_CHECK', 'account-returned'],
      ['orders', ok({ refundPending: true, orderIds: [ORDER] }), 'ACCOUNT_CHECK', 'refund-pending'],
      ['disputed', ok(true), 'ACCOUNT_CHECK', 'dispute-open'],
    ])('stop on what the owner of "%s" says', async (owner, said, refusal, reason) => {
      expect(await check({ [owner]: said }).answer).toEqual({ refusal, code: reason });
    });

    it('take no refusal for an answer', async () => {
      for (const owner of Object.keys(clean)) {
        const { answer } = check({ [owner]: err({ code: 'access.denied' }) });
        await expect(answer).rejects.toThrow(/^loyalty: no answer to /);
      }
    });
  });

  it('asks memberships for the months of a plan, and passes its answer on', async () => {
    const plan = { kind: 'PLAN', months: 1, freeDeliveriesPerMonth: 1 } as const;
    const [silver, gold] = [uuid<'MembershipPlan'>(5), uuid<'MembershipPlan'>(6)];
    const asked: unknown[] = [];
    let answer: Awaited<ReturnType<MembershipsRewardsFacade['givePlanMonths']>> = ok({
      sourceId: uuid(7),
    });
    const maker = new FacadePlanRewardMaker({
      ownPlanMonthsOffered: (_context, planIds) => {
        asked.push(planIds);
        return Promise.resolve([false, true]);
      },
      ownPlanNames: () => Promise.resolve([]),
      givePlanMonths: (_context, order) => {
        asked.push(order);
        return Promise.resolve(answer);
      },
    });
    const benefits = [silver, gold].map((planId) => ({ ...plan, planId }));
    expect(await maker.offered(context, benefits)).toEqual([false, true]);
    const order = {
      redemptionId: REDEMPTION,
      accountId: BUYER,
      currency,
      benefit: benefits[1]!,
      requestedAt: T0,
    };
    expect(await maker.make(context, order)).toEqual(ok({ madeId: uuid(7) }));
    expect(asked).toEqual([
      [silver, gold],
      {
        redemptionId: REDEMPTION,
        accountId: BUYER,
        planId: gold,
        months: 1,
        freeDeliveriesPerMonth: 1,
        requestedAt: T0,
      },
    ]);
    for (const retry of [true, false]) {
      answer = err({ retry, code: 'memberships.paused' });
      expect(await maker.make(context, order)).toEqual(answer);
    }
  });

  it('takes the level of a buyer and the names of plans from memberships', async () => {
    const GOLD = uuid<'MembershipPlan'>(6);
    let level: unknown;
    const named = [{ id: GOLD, names: { en: 'Gold' }, tone: 'gold' as const }];
    const plans = new FacadeBuyerPlans(
      { buyerLevel: () => Promise.resolve(level as BuyerLevel) },
      { ownPlanNames: () => Promise.resolve(named) },
    );
    for (const [said, plan] of [
      [{ state: 'known', planRef: { id: GOLD } }, GOLD],
      [{ state: 'none' }, null],
      [{ state: 'unknown' }, 'unknown'],
    ]) {
      level = said;
      expect(await plans.planNow(context, BUYER)).toBe(plan);
    }
    expect(await plans.named(context, [GOLD])).toEqual(named);
    // Until it is bound, nothing is known.
    const late = new LateBoundBuyerPlans();
    expect(await late.planNow(context, BUYER)).toBe('unknown');
    expect(await late.named(context, [GOLD])).toEqual([]);
    level = { state: 'known', planRef: { id: GOLD } };
    late.bind(plans);
    expect(await late.planNow(context, BUYER)).toBe(GOLD);
    expect(await late.named(context, [GOLD])).toEqual(named);
  });

  it('makes the reward the event names, and fails a delivery or a run that was refused', async () => {
    const asked: unknown[] = [];
    let answer: unknown = ok('done');
    const useCase = {
      execute: (_context: unknown, input: unknown) => {
        asked.push(input);
        return Promise.resolve(answer);
      },
    };
    const [subscription] = redemptionSubscriptions(useCase as unknown as MakeRedeemedReward);
    expect(subscription!.event.type).toBe(RewardRequested.type);
    const deliver = () =>
      subscription!.handle(
        { payload: { redemptionId: REDEMPTION } } as never,
        {} as never,
        context as never,
      );
    await deliver();
    expect(asked).toEqual([{ redemptionId: REDEMPTION }]);

    const [job] = redemptionJobs(useCase as unknown as FinishRedemptions);
    expect([job!.name, job!.every.total('minutes')]).toEqual(['loyalty.finish-redemptions', 1]);
    const run = () => job!.run(context as unknown as JobContext);
    answer = ok({ done: 1, failed: 0, finished: true });
    await run();
    answer = ok({ done: 1, failed: 2, finished: true });
    await expect(run()).rejects.toThrow('2 failed');
    answer = err({ code: 'access.denied' });
    await expect(run()).rejects.toThrow('refused: access.denied');
    await expect(deliver()).rejects.toThrow('refused: access.denied');
  });
});
