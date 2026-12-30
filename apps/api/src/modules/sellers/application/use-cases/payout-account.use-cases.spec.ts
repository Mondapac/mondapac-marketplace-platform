import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { InMemoryBuyingGateStates } from '../../../../../test/support/sellers-buying-gate-fakes';
import {
  FakePayoutAccountPolicy,
  InMemoryPayoutAccountCases,
} from '../../../../../test/support/sellers-payout-account-fakes';
import {
  RecordingOutbox,
  TransactionalUnitOfWork,
} from '../../../../../test/support/sellers-submit-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { MailSendError, type MailMessage } from '../../../../platform/mail/mail-transport';
import { NO_EDITED_TEXTS } from '../../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { PayoutAccountNotice, PayoutAccountStanding } from '../../domain/payout-account-case';
import type { AccessState } from '../../domain/seller-status';
import { ConfigSellerMailPolicy } from '../../infrastructure/ai-access-notice-adapters';
import { followPayoutAccountsJob } from '../../presentation/jobs/follow-payout-accounts.job';
import type { PayoutAccountFactsReader } from '../ports/payout-account-cases';
import type { SellerAccessReader } from '../ports/seller-access-reader';
import type { SellerFileRepository } from '../ports/seller-file.repository';
import type { SellingFactsRepository } from '../ports/selling-facts.repository';
import {
  FollowPayoutAccounts,
  PAYOUT_ACCOUNT_NOTICES_A_RUN,
} from './follow-payout-accounts.use-case';
import { OwnPayoutAccountCase } from './own-payout-account-case.use-case';
import { PayoutAccountCaseRead } from './payout-account-case-read.use-case';
import { PayoutAccountReviewOpen } from './payout-account-review-open.use-case';
import { SendPayoutAccountMail } from './send-payout-account-mail.use-case';

// A seller with paid orders and no payout account, from the job to the mails and the panels (lawyer's
// answer 8), on both Market fixtures. The rules are in domain/payout-account-case.spec.ts, the SQL in
// test/db/sellers-payout-account-cases.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const START = Temporal.Instant.from('2027-01-01T00:00:00Z');
const OWNER = 'owner.canary@example.test';
const NOTHING = {
  ...{ opened: 0, reminded: 0, stopped: 0, reviews: 0 },
  ...{ changed: 0, closed: 0, failed: 0 },
};

let logs: jest.SpyInstance[];
beforeEach(() => {
  logs = (['log', 'warn', 'error'] as const).map((level) =>
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
  );
});
afterEach(() => jest.restoreAllMocks());

describe.each([
  ['AU', 'Australia/Brisbane', 'Sunday 31 January (AEST)'],
  ['ZZ', 'Pacific/Auckland', 'Sunday, January 31 (GMT+13)'],
] as const)('a missing payout account in %s', (code, zone, lastDay) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');
  const allowed = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let clock: FixedClock;
  let ids: SequenceIdGenerator;
  let policy: FakePayoutAccountPolicy;
  let cases: InMemoryPayoutAccountCases;
  let states: InMemoryBuyingGateStates;
  let outbox: RecordingOutbox;
  let access: Map<string, AccessState>;
  let standings: Map<string, PayoutAccountStanding>;
  let paid: Map<string, Temporal.Instant>;
  let unreadable: boolean;
  let sent: MailMessage[];
  let address: string | null;
  let blocked: boolean;
  let follow: FollowPayoutAccounts;
  let mail: SendPayoutAccountMail;
  let own: OwnPayoutAccountCase;
  let admin: PayoutAccountCaseRead;
  let review: PayoutAccountReviewOpen;

  beforeEach(() => {
    clock = new FixedClock(START);
    ids = new SequenceIdGenerator(clock);
    policy = new FakePayoutAccountPolicy();
    policy.value = { ...policy.value, whenMissing: 'stop-sales' };
    cases = new InMemoryPayoutAccountCases();
    states = new InMemoryBuyingGateStates();
    outbox = new RecordingOutbox();
    const unitOfWork = new TransactionalUnitOfWork([outbox, cases]);
    access = new Map();
    standings = new Map();
    paid = new Map();
    unreadable = false;
    sent = [];
    address = OWNER;
    blocked = false;
    const outside = <T>(value: () => T): Promise<T> => {
      if (unitOfWork.open) throw new Error('called inside a unit');
      return Promise.resolve(value());
    };
    const payoutAccountFacts: PayoutAccountFactsReader = {
      factsOf: (_context, sellerIds) =>
        outside(() => {
          if (unreadable) throw new Error('payout accounts: access.unavailable');
          return new Map(
            sellerIds.map((id) => [
              id,
              { standing: standings.get(id) ?? 'missing', firstPaidAt: paid.get(id) ?? null },
            ]),
          );
        }),
    };
    const shared = {
      ...{ unitOfWork, payoutAccountCases: cases, payoutAccountPolicy: policy, clock },
      payoutAccountFacts,
    };
    follow = new FollowPayoutAccounts(allowed, {
      ...shared,
      buyingGateStates: states,
      sellingFacts: {
        approvedSellingFacts: (_market: MarketContext, sellerIds: readonly Id<'Seller'>[]) =>
          Promise.resolve(new Map(sellerIds.map((id) => [id, { operatingTimezone: zone }]))),
      } as unknown as SellingFactsRepository,
      accessReader: {
        accessOfMany: () => outside(() => access),
      } as unknown as SellerAccessReader,
      outbox,
      ids,
    });
    mail = new SendPayoutAccountMail(allowed, {
      ...shared,
      contacts: { emailOf: () => Promise.resolve(address) },
      mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
      transport: {
        send: (message) => {
          if (blocked && message.whenBlocked === 'fail') {
            return Promise.reject(new MailSendError('mail.recipient-blocked'));
          }
          sent.push(message);
          return Promise.resolve();
        },
      },
      mailPolicy: new ConfigSellerMailPolicy(markets),
    });
    own = new OwnPayoutAccountCase(allowed, shared);
    review = new PayoutAccountReviewOpen(allowed, shared);
    admin = new PayoutAccountCaseRead(allowed, {
      ...shared,
      files: {
        findById: (_market: MarketContext, sellerId: string) =>
          Promise.resolve(access.has(sellerId) ? {} : null),
      } as unknown as SellerFileRepository,
    });
  });

  /** An approved seller whose first order was paid now. */
  const sellerWithOrder = (state: AccessState = 'approved') => {
    const sellerId = ids.next<'Seller'>();
    states.approved.set(code, [...(states.approved.get(code) ?? []), sellerId]);
    access.set(sellerId, state);
    paid.set(sellerId, clock.now());
    return sellerId;
  };
  const memberOf = (sellerId: Id<'Seller'>, population: 'seller' | 'admin' = 'seller') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: population === 'seller' ? sellerId : null,
      }),
    );
  const run = async () => {
    const result = await follow.execute(system, undefined);
    if (!result.ok) throw new Error('refused');
    return result.value;
  };
  const deliver = async () => {
    for (const event of outbox.events.splice(0)) {
      const payload = event.payload as {
        caseId: string;
        sellerId: string;
        notice: PayoutAccountNotice;
      };
      await mail.execute(system, {
        delivery: {
          eventId: ids.next<'event'>(),
          subscriber: 'sellers.payout-account-mail',
          attempt: 1,
        },
        ...payload,
      });
    }
    return sent.splice(0);
  };
  const subjects = async () => (await deliver()).map(({ subject }) => subject);

  it('asks, reminds, stops, reviews and ends with the account, each told once', async () => {
    const sellerId = sellerWithOrder();
    const member = memberOf(sellerId);
    expect(await own.execute(member, {})).toEqual(ok({ state: 'none', details: null }));

    expect(await run()).toEqual({ ...NOTHING, opened: 1 });
    expect(await run()).toEqual(NOTHING);
    const [asked, ...none] = await deliver();
    expect(none).toEqual([]);
    expect(asked).toMatchObject({
      to: OWNER,
      mail: 'sellers.payout-account',
      family: 'account',
      marketId: code,
      subject: 'Set up your payout account on Mondapac',
    });
    expect(asked!.text).toContain(`by the end of ${lastDay}`);
    expect(asked!.text).toContain(
      "buyers can't buy your products until your payout account is ready",
    );
    expect(asked!.text).toContain('We never ask for your bank details by email.');
    expect(await own.execute(member, {})).toMatchObject(
      ok({ state: 'asked', details: { stops: true, told: true, pastDue: false, timeZone: zone } }),
    );
    const { dueAt } = cases.rows[0]!;
    const reviewAt = cases.rows[0]!.reviewAt!;

    clock.set(dueAt.subtract({ hours: 7 * 24 }));
    expect(await run()).toEqual({ ...NOTHING, reminded: 1 });
    expect(await subjects()).toEqual([
      'Your Mondapac sales will stop soon: set up your payout account',
    ]);

    clock.set(dueAt);
    expect(await own.execute(member, {})).toMatchObject(ok({ state: 'stopped' }));
    expect(await run()).toEqual({ ...NOTHING, stopped: 1 });
    expect(await subjects()).toEqual(['Your Mondapac sales have stopped']);

    clock.set(reviewAt);
    expect(await run()).toEqual({ ...NOTHING, reviews: 1 });
    expect(outbox.events.map(({ payload }) => payload)).toEqual([
      { caseId: cases.rows[0]!.id, sellerId, notice: 'review' },
    ]);
    const [late] = outbox.events;
    clock.set(START.add({ hours: 24 * 91 }));
    expect(await subjects()).toEqual([]);
    clock.set(reviewAt);
    outbox.events.push(late!);
    expect(await subjects()).toEqual(['We are reviewing your Mondapac payouts']);
    expect(await run()).toEqual(NOTHING);
    // Commission-payouts asks before it holds anything.
    const inReview = (caseId = cases.rows[0]!.id as string) =>
      review.execute(system, { sellerId, caseId });
    expect(await inReview()).toEqual(ok(true));
    expect(await inReview(sellerId)).toEqual(ok(false));
    for (const standing of ['checking', 'present'] as const) {
      standings.set(sellerId, standing);
      expect(await inReview()).toEqual(ok(false));
    }
    standings.set(sellerId, 'missing');
    policy.value = { ...policy.value, whenMissing: 'remind-only' };
    expect(await inReview()).toEqual(ok(false));
    policy.value = { ...policy.value, whenMissing: 'stop-sales' };
    unreadable = true;
    expect(await inReview()).toEqual(err({ code: 'sellers.unavailable' }));
    unreadable = false;
    clock.set(START.add({ hours: 24 * 91 }));
    expect(await inReview()).toEqual(ok(false));
    clock.set(reviewAt);
    expect(await admin.execute(memberOf(sellerId, 'admin'), { sellerId })).toMatchObject(
      ok({ state: 'stopped', details: { reviewSince: reviewAt, reviewAt: null } }),
    );

    standings.set(sellerId, 'present');
    expect(await run()).toEqual({ ...NOTHING, closed: 1 });
    expect(await own.execute(member, {})).toEqual(ok({ state: 'none', details: null }));
    expect(JSON.stringify(logs.flatMap((spy) => spy.mock.calls as unknown[]))).not.toContain(OWNER);
  });

  it('writes to nobody, reads nobody and closes what is open while the rule is off', async () => {
    const sellerId = sellerWithOrder();
    await run();
    policy.value = { ...policy.value, whenMissing: 'nothing' };
    // The panel and the mail do not wait for the job.
    expect(await own.execute(memberOf(sellerId), {})).toMatchObject(ok({ state: 'none' }));
    expect(await deliver()).toEqual([]);
    expect(await run()).toEqual({ ...NOTHING, closed: 1 });
    unreadable = true;
    expect(await run()).toEqual(NOTHING);
  });

  it('leaves out sellers without a paid order, with an account, or not approved', async () => {
    paid.delete(sellerWithOrder());
    standings.set(sellerWithOrder(), 'present');
    standings.set(sellerWithOrder(), 'checking');
    sellerWithOrder('suspended');
    expect(await run()).toEqual(NOTHING);
  });

  it('opens the sales while Stripe checks the account, without a mail', async () => {
    const sellerId = sellerWithOrder();
    await run();
    await deliver();
    clock.set(cases.rows[0]!.dueAt);
    await run();
    await deliver();
    standings.set(sellerId, 'checking');
    expect(await run()).toEqual({ ...NOTHING, changed: 1 });
    expect(await own.execute(memberOf(sellerId), {})).toMatchObject(ok({ state: 'checking' }));
    expect(await deliver()).toEqual([]);
    standings.set(sellerId, 'missing');
    expect(await run()).toEqual({ ...NOTHING, stopped: 1 });
    expect(await subjects()).toEqual(['Your Mondapac sales have stopped']);
    expect(await own.execute(memberOf(sellerId), {})).toMatchObject(ok({ state: 'stopped' }));
  });

  it.each([
    ['has no owner', () => (address = null)],
    ['has an address that refuses mail', () => (blocked = true)],
  ])('never stops a seller that %s, and starts its days again', async (_why, breaks) => {
    const sellerId = sellerWithOrder();
    breaks();
    await run();
    expect(await deliver()).toEqual([]);
    const [first] = cases.rows;
    clock.set(first!.dueAt);
    expect(await own.execute(memberOf(sellerId), {})).toMatchObject(
      ok({ state: 'asked', details: { told: false, pastDue: true } }),
    );
    address = OWNER;
    blocked = false;
    expect(await run()).toEqual({ ...NOTHING, opened: 1 });
    expect(cases.rows[1]!.dueAt.epochMilliseconds).toBeGreaterThan(first!.dueAt.epochMilliseconds);
    expect(await deliver()).toHaveLength(1);
  });

  it('sends nothing to a seller that finished between the run and the mail', async () => {
    const sellerId = sellerWithOrder();
    await run();
    standings.set(sellerId, 'checking');
    expect(await deliver()).toEqual([]);
    expect(cases.rows[0]!.toldAt).toBeNull();
  });

  it('only reminds, and never speaks of a stop, where the rule does not stop sales', async () => {
    policy.value = { ...policy.value, whenMissing: 'remind-only' };
    const sellerId = sellerWithOrder();
    await run();
    const mails = await deliver();
    clock.set(cases.rows[0]!.dueAt.subtract({ hours: 7 * 24 }));
    await run();
    mails.push(...(await deliver()));
    expect(mails).toHaveLength(2);
    for (const { text } of mails) expect(text).not.toMatch(/buyers|stop/i);
    clock.set(cases.rows[0]!.reviewAt!);
    expect(await run()).toEqual(NOTHING);
    expect(await own.execute(memberOf(sellerId), {})).toMatchObject(
      ok({ state: 'asked', details: { stops: false, reviewAt: null } }),
    );
  });

  it('says what is true when the mail goes out, not when it was decided', async () => {
    sellerWithOrder();
    await run();
    policy.value = { ...policy.value, whenMissing: 'remind-only' };
    expect((await deliver())[0]!.text).not.toMatch(/buyers|stop/i);
    policy.value = { ...policy.value, whenMissing: 'stop-sales' };
    clock.set(cases.rows[0]!.dueAt.subtract({ hours: 7 * 24 }));
    await run();
    clock.set(cases.rows[0]!.dueAt);
    expect(await deliver()).toEqual([]);
  });

  it.each([
    ['the accounts', () => (unreadable = true)],
    ['the rule', () => (policy.fails = true)],
  ])('changes nothing when %s cannot be read', async (_what, breaks) => {
    const sellerId = sellerWithOrder();
    await run();
    outbox.events.splice(0);
    clock.set(cases.rows[0]!.dueAt);
    breaks();
    const before = [...cases.rows];
    await expect(run()).rejects.toThrow();
    expect(cases.rows).toEqual(before);
    expect(outbox.events).toEqual([]);
    if (!policy.fails) return;
    const unavailable = err({ code: 'sellers.unavailable' });
    expect(await own.execute(memberOf(sellerId), {})).toEqual(unavailable);
    expect(await admin.execute(memberOf(sellerId, 'admin'), { sellerId })).toEqual(unavailable);
  });

  it('goes on after a seller that failed, and the job reports it', async () => {
    cases.failing.add(sellerWithOrder());
    sellerWithOrder();
    expect(await run()).toEqual({ ...NOTHING, opened: 1, failed: 1 });
    await expect(followPayoutAccountsJob(follow).run(system as never)).rejects.toThrow(
      '1 sellers failed',
    );
  });

  it('tells a bounded number of sellers in one run and the others in the next', async () => {
    for (let i = 0; i < PAYOUT_ACCOUNT_NOTICES_A_RUN + 5; i += 1) sellerWithOrder();
    expect((await run()).opened).toBe(PAYOUT_ACCOUNT_NOTICES_A_RUN);
    expect((await run()).opened).toBe(5);
    expect(await run()).toEqual(NOTHING);
  });

  it('is closed to other callers, and unknown sellers are not found', async () => {
    const sellerId = sellerWithOrder();
    const [seller, platform] = [memberOf(sellerId), memberOf(sellerId, 'admin')];
    expect((await follow.execute(seller, undefined)).ok).toBe(false);
    expect((await review.execute(seller, { sellerId, caseId: sellerId })).ok).toBe(false);
    expect((await own.execute(platform, {})).ok).toBe(false);
    expect((await admin.execute(seller, { sellerId })).ok).toBe(false);
    for (const unknown of [ids.next<'Seller'>(), 'x']) {
      expect(await admin.execute(platform, { sellerId: unknown })).toEqual(
        err({ code: 'file.not-found' }),
      );
    }
  });
});
