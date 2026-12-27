import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { InMemoryBuyingGateStates } from '../../../../../test/support/sellers-buying-gate-fakes';
import {
  RecordingOutbox,
  TransactionalUnitOfWork,
} from '../../../../../test/support/sellers-submit-fakes';
import {
  FakeTermsPolicy,
  InMemoryTermsRequests,
} from '../../../../../test/support/sellers-terms-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import type { MailMessage } from '../../../../platform/mail/mail-transport';
import { NO_EDITED_TEXTS } from '../../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { AccessState } from '../../domain/seller-status';
import type { TermsNotice } from '../../domain/terms-request';
import { ConfigSellerMailPolicy } from '../../infrastructure/ai-access-notice-adapters';
import { askSellerTermsJob } from '../../presentation/jobs/ask-seller-terms.job';
import type { SellerAccessReader } from '../ports/seller-access-reader';
import type { SellerFileRepository } from '../ports/seller-file.repository';
import type { SellingFactsRepository } from '../ports/selling-facts.repository';
import type { SellerTermsRecords } from '../ports/terms-requests';
import { AcceptOwnTerms } from './accept-own-terms.use-case';
import { AskSellerTerms, TERMS_NOTICES_A_RUN } from './ask-seller-terms.use-case';
import { OwnTermsRequest } from './own-terms-request.use-case';
import { SellerTermsRead } from './seller-terms-read.use-case';
import { SendTermsMail } from './send-terms-mail.use-case';

// A new version of the Seller terms, from the job that asks to the seller that accepts (lawyer's answer
// 10), on both Market fixtures. The rules are in domain/terms-request.spec.ts, the SQL in
// test/db/sellers-terms-requests.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const START = Temporal.Instant.from('2027-01-01T00:00:00Z');
const OWNER = 'owner.canary@example.test';
const STOP = { whenNew: 'stop-sales', acceptDays: 30, reminderDays: 7 } as const;
const NOTHING = { asked: 0, reminded: 0, stopped: 0, accepted: 0, closed: 0, failed: 0 };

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
] as const)('new Seller terms in %s', (code, zone, lastDay) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');
  const signIn = markets.get(market.marketId).identity.links.targets.seller!['sign-in'];
  const allowed = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let clock: FixedClock;
  let ids: SequenceIdGenerator;
  let policy: FakeTermsPolicy;
  let requests: InMemoryTermsRequests;
  let states: InMemoryBuyingGateStates;
  let outbox: RecordingOutbox;
  let unitOfWork: TransactionalUnitOfWork;
  let access: Map<string, AccessState>;
  let published: { versionNo: number } | null;
  let accepted: Set<string>;
  let unreadable: boolean;
  let sent: MailMessage[];
  let address: string | null;
  let ask: AskSellerTerms;
  let mail: SendTermsMail;
  let own: OwnTermsRequest;
  let accept: AcceptOwnTerms;
  let admin: SellerTermsRead;

  beforeEach(() => {
    clock = new FixedClock(START);
    ids = new SequenceIdGenerator(clock);
    policy = new FakeTermsPolicy();
    policy.value = STOP;
    requests = new InMemoryTermsRequests();
    states = new InMemoryBuyingGateStates();
    outbox = new RecordingOutbox();
    unitOfWork = new TransactionalUnitOfWork([outbox, requests]);
    access = new Map();
    published = { versionNo: 4 };
    accepted = new Set();
    unreadable = false;
    sent = [];
    address = OWNER;
    const outside = <T>(value: () => T): Promise<T> => {
      if (unitOfWork.open) throw new Error('called inside a unit');
      return Promise.resolve(value());
    };
    const termsRecords: SellerTermsRecords = {
      sellerTermsAcceptedBy: () =>
        outside(() =>
          unreadable
            ? err({ code: 'terms.unavailable' as const })
            : ok(
                published === null
                  ? null
                  : { versionNo: published.versionNo, accepted: accepted as Set<Id<'Seller'>> },
              ),
        ),
      acceptSellerTerms: (context, { sellerTerms }) =>
        outside(() => {
          const { actor } = context as CallContext & {
            actor: { sellerId: string; accountId: Id<'Account'> };
          };
          if (typeof sellerTerms !== 'number') {
            return err({
              code: 'validation.failed' as const,
              fields: [{ path: 'sellerTerms', code: 'invalid' }],
            });
          }
          if (sellerTerms !== published!.versionNo) {
            return err({
              code: 'terms.outdated' as const,
              document: 'seller-terms' as const,
              currentVersionNo: published!.versionNo,
            });
          }
          accepted.add(actor.sellerId);
          return ok({
            id: ids.next<'SellerAcceptance'>(),
            versionNo: sellerTerms,
            acceptedAt: clock.now(),
            acceptedBy: actor.accountId,
          });
        }),
    };
    const shared = { unitOfWork, termsRequests: requests, termsPolicy: policy, clock };
    ask = new AskSellerTerms(allowed, {
      ...shared,
      buyingGateStates: states,
      sellingFacts: {
        approvedSellingFacts: (_market: MarketContext, sellerIds: readonly Id<'Seller'>[]) =>
          Promise.resolve(new Map(sellerIds.map((id) => [id, { operatingTimezone: zone }]))),
      } as unknown as SellingFactsRepository,
      accessReader: {
        accessOfMany: () => outside(() => access),
      } as unknown as SellerAccessReader,
      termsRecords,
      outbox,
      ids,
    });
    mail = new SendTermsMail(allowed, {
      ...shared,
      termsRecords,
      contacts: { emailOf: () => Promise.resolve(address) },
      mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
      transport: {
        send: (message) => {
          sent.push(message);
          return Promise.resolve();
        },
      },
      mailPolicy: new ConfigSellerMailPolicy(markets),
    });
    own = new OwnTermsRequest(allowed, shared);
    accept = new AcceptOwnTerms(allowed, { ...shared, termsRecords });
    admin = new SellerTermsRead(allowed, {
      ...shared,
      files: {
        findById: (_market: MarketContext, sellerId: string) =>
          Promise.resolve(access.has(sellerId) ? {} : null),
      } as unknown as SellerFileRepository,
    });
  });

  const approve = (state: AccessState = 'approved') => {
    const sellerId = ids.next<'Seller'>();
    states.approved.set(code, [...(states.approved.get(code) ?? []), sellerId]);
    access.set(sellerId, state);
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
    const result = await ask.execute(system, undefined);
    if (!result.ok) throw new Error('refused');
    return result.value;
  };
  /** Delivers what the last run told, and answers the subjects. */
  const deliver = async () => {
    for (const event of outbox.events.splice(0)) {
      const payload = event.payload as { requestId: string; sellerId: string; notice: TermsNotice };
      await mail.execute(system, {
        delivery: { eventId: ids.next<'event'>(), subscriber: 'sellers.terms-mail', attempt: 1 },
        ...payload,
      });
    }
    return sent.splice(0);
  };

  it('asks, reminds, stops and opens again on the acceptance, each told once', async () => {
    const sellerId = approve();
    const member = memberOf(sellerId);
    expect(await own.execute(member, {})).toEqual(ok({ state: 'none', request: null }));

    expect(await run()).toEqual({ ...NOTHING, asked: 1 });
    expect(await run()).toEqual(NOTHING);
    const [asked, ...none] = await deliver();
    expect(none).toEqual([]);
    expect(asked).toMatchObject({
      to: OWNER,
      mail: 'sellers.seller-terms',
      family: 'account',
      marketId: code,
      subject: 'Please accept the new Mondapac Seller terms',
    });
    expect(asked!.text).toContain(`by the end of ${lastDay}`);
    expect(asked!.text).toContain("buyers can't buy your products until you accept");
    expect(asked!.text).toContain(signIn);
    const waiting = await own.execute(member, {});
    expect(waiting).toMatchObject(
      ok({ state: 'asked', request: { versionNo: 4, stops: true, timeZone: zone } }),
    );
    const dueAt = requests.rows[0]!.dueAt;

    clock.set(dueAt.subtract({ hours: 7 * 24 }));
    expect(await run()).toEqual({ ...NOTHING, reminded: 1 });
    expect((await deliver()).map(({ subject }) => subject)).toEqual([
      'Your Mondapac sales will stop soon: accept the new Seller terms',
    ]);

    clock.set(dueAt);
    expect(await own.execute(member, {})).toMatchObject(ok({ state: 'stopped' }));
    expect(await run()).toEqual({ ...NOTHING, stopped: 1 });
    expect((await deliver()).map(({ subject }) => subject)).toEqual([
      'Your Mondapac sales have stopped',
    ]);
    expect(await run()).toEqual(NOTHING);

    expect(await accept.execute(member, { versionNo: 4 })).toEqual(
      ok({ versionNo: 4, acceptedAt: dueAt }),
    );
    expect(await own.execute(member, {})).toEqual(ok({ state: 'none', request: null }));
    expect(await admin.execute(memberOf(sellerId, 'admin'), { sellerId })).toEqual(
      ok({ state: 'none', request: null, accepted: { versionNo: 4, at: dueAt } }),
    );
    expect(await run()).toEqual(NOTHING);
    expect(JSON.stringify(logs.flatMap((spy) => spy.mock.calls as unknown[]))).not.toContain(OWNER);
  });

  it('asks nobody, reads nobody and closes what is open while the rule is off', async () => {
    const sellerId = approve();
    await run();
    policy.value = { ...STOP, whenNew: 'not-asked' };
    // The panel and the mail do not wait for the job.
    expect(await own.execute(memberOf(sellerId), {})).toMatchObject(ok({ state: 'none' }));
    expect(await deliver()).toEqual([]);
    expect(await run()).toEqual({ ...NOTHING, closed: 1 });
    unreadable = true;
    expect(await run()).toEqual(NOTHING);
  });

  it('leaves out sellers that accepted or are not approved', async () => {
    accepted.add(approve());
    approve('suspended');
    expect(await run()).toEqual(NOTHING);
  });

  it('ends a request whose seller accepted when only legal knows', async () => {
    const sellerId = approve();
    await run();
    accepted.add(sellerId);
    expect(await run()).toEqual({ ...NOTHING, accepted: 1 });
    expect(await deliver()).toEqual([]);
  });

  it('never stops a seller that was not told, and asks it again with all its days', async () => {
    const sellerId = approve();
    const member = memberOf(sellerId);
    address = null;
    await run();
    expect(await deliver()).toEqual([]);
    expect(await admin.execute(memberOf(sellerId, 'admin'), { sellerId })).toMatchObject(
      ok({ request: { told: false } }),
    );
    const [first] = requests.rows;
    clock.set(first!.dueAt);
    expect(await own.execute(member, {})).toMatchObject(ok({ state: 'asked' }));
    address = OWNER;
    expect(await run()).toEqual({ ...NOTHING, asked: 1 });
    expect(requests.rows[1]!.dueAt.epochMilliseconds).toBeGreaterThan(
      first!.dueAt.epochMilliseconds,
    );
    expect(await deliver()).toHaveLength(1);
    expect(requests.rows[1]!.toldAt).toEqual(clock.now());
  });

  it('does not tell a seller on a later day than it was asked: its days would be short', async () => {
    approve();
    await run();
    clock.set(clock.now().add({ hours: 24 }));
    expect(await deliver()).toEqual([]);
    expect(requests.rows[0]!.toldAt).toBeNull();
    clock.set(clock.now().add({ hours: 24 }));
    expect(await run()).toEqual({ ...NOTHING, asked: 1 });
    expect(await deliver()).toHaveLength(1);
  });

  it('sends nothing to a seller that accepted between the run and the mail', async () => {
    const sellerId = approve();
    await run();
    accepted.add(sellerId);
    expect(await deliver()).toEqual([]);
  });

  it('tells a stopped seller about a newer version, and keeps it stopped', async () => {
    const sellerId = approve();
    await run();
    await deliver();
    clock.set(requests.rows[0]!.dueAt);
    await run();
    await deliver();
    published = { versionNo: 5 };
    expect(await run()).toEqual({ ...NOTHING, asked: 1 });
    expect((await deliver()).map(({ subject }) => subject)).toEqual([
      'The Mondapac Seller terms have changed again',
    ]);
    expect(await own.execute(memberOf(sellerId), {})).toMatchObject(
      ok({ state: 'stopped', request: { versionNo: 5 } }),
    );
  });

  it('only reminds, and never speaks of a stop, where the rule does not stop sales', async () => {
    policy.value = { ...STOP, whenNew: 'remind-only' };
    const sellerId = approve();
    await run();
    const asked = await deliver();
    clock.set(requests.rows[0]!.dueAt.subtract({ hours: 7 * 24 }));
    await run();
    const mails = [...asked, ...(await deliver())];
    expect(mails).toHaveLength(2);
    for (const { text } of mails) expect(text).not.toMatch(/buyers|stop/i);
    clock.set(requests.rows[0]!.dueAt);
    expect(await run()).toEqual(NOTHING);
    expect(await own.execute(memberOf(sellerId), {})).toMatchObject(ok({ state: 'asked' }));
  });

  it('says what is true when the mail goes out, not when it was decided', async () => {
    approve();
    await run();
    policy.value = { ...STOP, whenNew: 'remind-only' };
    expect((await deliver())[0]!.text).not.toMatch(/buyers|stop/i);
    // A reminder that waited until after the day says nothing any more.
    policy.value = STOP;
    clock.set(requests.rows[0]!.dueAt.subtract({ hours: 7 * 24 }));
    await run();
    clock.set(requests.rows[0]!.dueAt);
    expect(await deliver()).toEqual([]);
  });

  it('sends nothing without an address, and nothing for a request that ended', async () => {
    const sellerId = approve();
    await run();
    address = null;
    expect(await deliver()).toEqual([]);
    address = OWNER;
    clock.set(requests.rows[0]!.dueAt);
    await run();
    await accept.execute(memberOf(sellerId), { versionNo: 4 });
    expect(await deliver()).toEqual([]);
  });

  it.each([
    ['the terms', () => (unreadable = true)],
    ['the rule', () => (policy.fails = true)],
  ])('changes nothing when %s cannot be read', async (_what, breaks) => {
    const sellerId = approve();
    await run();
    outbox.events.splice(0);
    clock.set(requests.rows[0]!.dueAt);
    breaks();
    const before = [...requests.rows];
    await expect(run()).rejects.toThrow();
    expect(requests.rows).toEqual(before);
    expect(outbox.events).toEqual([]);
    if (policy.fails) {
      expect(await own.execute(memberOf(sellerId), {})).toEqual(
        err({ code: 'sellers.unavailable' }),
      );
      expect(await admin.execute(memberOf(sellerId, 'admin'), { sellerId })).toEqual(
        err({ code: 'sellers.unavailable' }),
      );
    }
  });

  it('goes on after a seller that failed, and the job reports it', async () => {
    requests.failing.add(approve());
    approve();
    expect(await run()).toEqual({ ...NOTHING, asked: 1, failed: 1 });
    const job = askSellerTermsJob(ask);
    await expect(job.run(system as never)).rejects.toThrow('1 sellers failed');
  });

  it('tells a bounded number of sellers in one run and the others in the next', async () => {
    for (let i = 0; i < TERMS_NOTICES_A_RUN + 5; i += 1) approve();
    expect((await run()).asked).toBe(TERMS_NOTICES_A_RUN);
    expect((await run()).asked).toBe(5);
    expect(await run()).toEqual(NOTHING);
  });

  it('accepts only the published version, and keeps the request otherwise', async () => {
    const sellerId = approve();
    await run();
    const member = memberOf(sellerId);
    expect(await accept.execute(member, { versionNo: 3 })).toEqual(
      err({ code: 'terms.outdated', document: 'seller-terms', currentVersionNo: 4 }),
    );
    expect(await accept.execute(member, { versionNo: '4' })).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'versionNo', code: 'invalid' }] }),
    );
    expect(await own.execute(member, {})).toMatchObject(ok({ state: 'asked' }));
  });

  it('is closed to other callers, and unknown sellers are not found', async () => {
    const sellerId = approve();
    const [seller, platform] = [memberOf(sellerId), memberOf(sellerId, 'admin')];
    expect((await ask.execute(seller, undefined)).ok).toBe(false);
    expect((await own.execute(platform, {})).ok).toBe(false);
    expect((await accept.execute(platform, { versionNo: 4 })).ok).toBe(false);
    expect((await admin.execute(seller, { sellerId })).ok).toBe(false);
    for (const unknown of [ids.next<'Seller'>(), 'x']) {
      expect(await admin.execute(platform, { sellerId: unknown })).toEqual(
        err({ code: 'file.not-found' }),
      );
    }
  });
});
