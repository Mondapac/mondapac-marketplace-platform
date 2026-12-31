import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeConnectGateway,
  FakeDisputeReader,
  FakeIdentityFacade,
  FakeIntentReader,
  FakeOrderingFacade,
  FakeTransferGateway,
  MemoryAccountStore,
  MemoryReportStore,
  MemoryDisputeStore,
  MemoryFeeStore,
  MemoryInbox,
  MemoryTransferPermitStore,
  MemoryTransferStore,
  RecordingPaymentsAudit,
  RecordingPaymentsOutbox,
  StaticPaymentsPolicy,
  testKeyring,
} from '../../../../test/support/payments-fakes';
import { FakeAccountSellerNames } from '../../../../test/support/payments-account-list-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { RecordingSecurityEvents } from '../../../../test/support/recording-security-events';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { accountStandingOf, followUpState, type FollowUpFacts } from '../domain/account-follow-up';
import type { AccountSnapshot } from '../domain/connected-account';
import { SubjectFollowUpLimits } from '../infrastructure/subject-follow-up-limits';
import type { AccountFollowUpDependencies } from './account-follow-up-flow';
import type { PayoutAccountReminder } from './ports/payout-account-reminder-store';
import { AccountFollowUps } from './use-cases/account-follow-ups.use-case';
import { AccountStandings } from './use-cases/account-standings.use-case';
import { CheckConnectedAccount } from './use-cases/check-connected-account.use-case';
import { RemindPayoutAccount } from './use-cases/remind-payout-account.use-case';

// "Check now", "Remind" and the state of an account for Held money (accounting 2.2), in memory on
// both Market fixtures.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const SELLER = '01990000-0000-7000-8000-0000000000b1' as Id<'Seller'>;
const OTHER = '01990000-0000-7000-8000-0000000000b2' as Id<'Seller'>;
const ADMIN = '01990000-0000-7000-8000-0000000000c1' as Id<'Account'>;
const ACCOUNT = 'acct_test_0001';
const FACTS: FollowUpFacts = {
  status: 'pending',
  requirementsDue: 0,
  requirementsPastDue: false,
  coolingOffUntil: null,
};

describe('what an admin can do about an account', () => {
  it.each([
    [null, 'remindable'],
    [{ status: 'not-started' }, 'remindable'],
    [{ requirementsDue: 2 }, 'remindable'],
    [{ status: 'restricted', requirementsPastDue: true }, 'remindable'],
    [{}, 'in-review'],
    [{ status: 'restricted' }, 'in-review'],
    [{ status: 'rejected', requirementsDue: 2 }, 'rejected'],
    [{ status: 'enabled', requirementsDue: 2 }, 'ready'],
    [{ status: 'enabled', coolingOffUntil: T0.add({ hours: 1 }) }, 'cooling-off'],
    [{ status: 'enabled', coolingOffUntil: T0 }, 'ready'],
  ] as const)('%j is %s', (fields, state) => {
    const facts = fields === null ? null : { ...FACTS, ...fields };
    expect(followUpState(facts, false, T0)).toBe(state);
    // A reminder of today changes only what could be reminded.
    expect(followUpState(facts, true, T0)).toBe(state === 'remindable' ? 'reminded-today' : state);
  });
});

describe('whether a seller has a payout account', () => {
  it.each([
    [null, 'missing'],
    [{ status: 'not-started' }, 'missing'],
    [{ requirementsDue: 2 }, 'missing'],
    [{ status: 'restricted', requirementsPastDue: true }, 'missing'],
    [{ status: 'rejected' }, 'missing'],
    [{}, 'checking'],
    [{ status: 'restricted' }, 'checking'],
    [{ status: 'enabled', requirementsDue: 2 }, 'present'],
    [{ status: 'enabled', coolingOffUntil: T0.add({ hours: 1 }) }, 'present'],
  ] as const)('%j is %s', (fields, standing) => {
    expect(accountStandingOf(fields === null ? null : { ...FACTS, ...fields })).toBe(standing);
  });
});

describe.each(['AU', 'ZZ'] as const)('following up a payout account in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const contextOf = (population: 'admin' | 'seller', accountId = ADMIN): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: '01990000-0000-7000-8000-0000000000d1' as Id<'Session'>,
        sellerId: population === 'seller' ? SELLER : null,
      }),
    );
  const admin = contextOf('admin');

  let clock: FixedClock;
  let accounts: MemoryAccountStore;
  let connect: FakeConnectGateway;
  let audit: RecordingPaymentsAudit;
  let outbox: RecordingPaymentsOutbox;
  let securityEvents: RecordingSecurityEvents;
  let reminders: (PayoutAccountReminder & { readonly market: string })[];
  let standing: 'active' | 'inactive' | 'unknown' | 'unavailable';
  let counts: Map<string, number>;
  let counterFails: boolean;
  let deps: AccountFollowUpDependencies;

  beforeEach(() => {
    clock = new FixedClock(T0);
    accounts = new MemoryAccountStore();
    connect = new FakeConnectGateway();
    audit = new RecordingPaymentsAudit();
    outbox = new RecordingPaymentsOutbox();
    securityEvents = new RecordingSecurityEvents();
    reminders = [];
    standing = 'active';
    counts = new Map();
    counterFails = false;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      liveMode: false,
      inbox: new MemoryInbox(),
      signature: { verify: () => null } as never,
      reader: new FakeIntentReader(),
      disputeReader: new FakeDisputeReader(),
      disputes: new MemoryDisputeStore(),
      fees: new MemoryFeeStore(),
      outbox,
      ordering: new FakeOrderingFacade(),
      accounts,
      reports: new MemoryReportStore(accounts),
      connect,
      transfers: new MemoryTransferStore(),
      permits: new MemoryTransferPermitStore(),
      transferGateway: new FakeTransferGateway(),
      keyring: testKeyring(),
      policy: new StaticPaymentsPolicy(code === 'AU' ? 'AU' : 'JP'),
      identity: new FakeIdentityFacade(),
      audit,
      securityEvents,
      ids: new SequenceIdGenerator(clock),
      clock,
      sellerNames: new FakeAccountSellerNames(),
      reminders: {
        insert: (m: MarketContext, reminder) => {
          const taken = reminders.some(
            (row) =>
              row.market === m.marketId &&
              row.sellerId === reminder.sellerId &&
              row.sentOn.equals(reminder.sentOn),
          );
          if (!taken) reminders.push({ ...reminder, market: m.marketId });
          return Promise.resolve(!taken);
        },
        remindedOn: (m: MarketContext, sellerIds, day) =>
          Promise.resolve(
            new Set(
              reminders
                .filter((row) => row.market === m.marketId && row.sentOn.equals(day))
                .map((row) => row.sellerId as string)
                .filter((id) => sellerIds.includes(id)),
            ),
          ),
      },
      limits: new SubjectFollowUpLimits({
        count: (_class, subject) => {
          if (counterFails) return Promise.reject(new Error('counter down'));
          const count = (counts.get(subject) ?? 0) + 1;
          counts.set(subject, count);
          return Promise.resolve({ count, retryAfterSeconds: 1200 });
        },
      }),
      standing: { standingOf: () => Promise.resolve(standing) },
    };
  });

  const snapshot = (fields: Partial<AccountSnapshot> = {}): AccountSnapshot => ({
    id: ACCOUNT,
    metadataMarketId: code,
    metadataSellerId: SELLER,
    detailsSubmitted: true,
    transfersActive: true,
    payoutsEnabled: true,
    requirementsDue: 0,
    requirementsPastDue: false,
    disabledReason: null,
    payoutScheduleInterval: 'daily',
    externalAccountCount: 1,
    defaultExternalAccountId: 'ba_one',
    ...fields,
  });
  const linked = async () => {
    await accounts.insert(market, SELLER, T0.subtract({ hours: 48 }));
    await accounts.linkRef(market, SELLER, ACCOUNT);
  };
  const check = (sellerId: unknown = SELLER, context = admin) =>
    new CheckConnectedAccount(gate, deps).execute(context, { sellerId });
  const remind = (sellerId: unknown = SELLER, context = admin) =>
    new RemindPayoutAccount(gate, deps).execute(context, { sellerId });
  const states = (sellerIds: Id<'Seller'>[], context = admin) =>
    new AccountFollowUps(gate, deps).execute(context, { sellerIds });
  const outcomes = () =>
    audit.rows
      .filter((row) => row.action === 'payments.connected-account.checked')
      .map((row) => [row.actorKind, row.targetId, (row.after as { outcome: string }).outcome]);

  describe('payments.account-standings', () => {
    const system = testCallContext(market, 'system');
    const standingsOf = (sellerIds: Id<'Seller'>[], context = system) =>
      new AccountStandings(gate, deps).execute(context, { sellerIds });

    it('answers every seller asked, without a Stripe call', async () => {
      expect(await standingsOf([SELLER])).toEqual(ok(new Map([[SELLER, 'missing']])));
      await linked();
      await accounts.applyRead(market, SELLER, snapshot(), 'enabled', T0);
      expect(await standingsOf([SELLER, OTHER])).toEqual(
        ok(
          new Map([
            [SELLER, 'present'],
            [OTHER, 'missing'],
          ]),
        ),
      );
      expect(connect.reads).toEqual([]);
    });

    it('answers only the system, at most 100 real ids', async () => {
      expect(await standingsOf([SELLER], admin)).toEqual(err({ code: 'access.denied' }));
      for (const ids of [['x' as Id<'Seller'>], Array.from({ length: 101 }, () => SELLER)]) {
        expect(await standingsOf(ids)).toEqual(err({ code: 'validation.failed' }));
      }
    });
  });

  describe('Check now', () => {
    it('keeps what Stripe shows and says who asked', async () => {
      await linked();
      connect.readAnswer = ok(snapshot());

      expect(await check()).toMatchObject({
        ok: true,
        value: {
          outcome: 'checked',
          bankCompared: true,
          account: { status: 'enabled', ready: true, lastReadAt: T0 },
        },
      });
      expect(connect.reads).toEqual([ACCOUNT]);
      expect(outcomes()).toEqual([['authenticated', SELLER, 'updated']]);
      expect((await accounts.find(market, SELLER))!.externalAccountHmac).toMatch(
        /^hmac-sha256:k1:/,
      );
    });

    it('answers a read of the last 30 seconds without asking Stripe again', async () => {
      await linked();
      connect.readAnswer = ok(snapshot());
      await check();
      clock.advance(Temporal.Duration.from({ seconds: 29 }));
      expect(await check()).toMatchObject({
        ok: true,
        value: { outcome: 'recent', bankCompared: null },
      });
      expect(connect.reads).toHaveLength(1);
      expect(outcomes()).toHaveLength(1);
      clock.advance(Temporal.Duration.from({ seconds: 1 }));
      expect(await check()).toMatchObject({ ok: true, value: { outcome: 'checked' } });
      expect(connect.reads).toHaveLength(2);
    });

    it('treats a changed bank account as the webhook does: change, new hash, wait, pause, audit', async () => {
      await linked();
      connect.readAnswer = ok(snapshot());
      await check();
      const before = (await accounts.find(market, SELLER))!.externalAccountHmac;
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      connect.readAnswer = ok(snapshot({ defaultExternalAccountId: 'ba_two' }));

      expect(await check()).toMatchObject({
        ok: true,
        value: {
          outcome: 'checked',
          account: { ready: false, payoutsPaused: true, changes: [{ kind: 'updated' }] },
        },
      });
      const row = (await accounts.find(market, SELLER))!;
      const until = clock.now().add({ hours: 24 });
      expect(row.externalAccountHmac).not.toBe(before);
      expect(row.coolingOffUntil?.equals(until)).toBe(true);
      expect(row.payoutsPausedUntil?.equals(until)).toBe(true);
      // The pause Stripe does not show yet is marked to be written.
      expect(row.payoutScheduleRevision).toBe(1);
      expect(accounts.changes).toEqual([
        expect.objectContaining({ detectedBy: 'live-check', sourceEventId: null, kind: 'updated' }),
      ]);
      expect(audit.rows.map((entry) => [entry.action, entry.actorKind])).toEqual([
        ['payments.connected-account.checked', 'authenticated'],
        ['payments.payout-change.recorded', 'authenticated'],
        ['payments.connected-account.checked', 'authenticated'],
      ]);
    });

    it('writes nothing when a newer read was stored while Stripe answered', async () => {
      await linked();
      connect.readAnswer = ok(snapshot({ defaultExternalAccountId: 'ba_new' }));
      await check();
      clock.advance(Temporal.Duration.from({ minutes: 5 }));
      const newer = clock.now().add({ seconds: 1 });
      // The answer still shows the old bank account; a webhook stored the new one meanwhile.
      const old = snapshot({ defaultExternalAccountId: 'ba_old', payoutsEnabled: false });
      connect.readAccount = async () => {
        await accounts.applyRead(market, SELLER, snapshot(), 'enabled', newer);
        return ok(old);
      };
      const hash = (await accounts.find(market, SELLER))!.externalAccountHmac;

      expect(await check()).toMatchObject({
        ok: true,
        value: { outcome: 'recent', account: { status: 'enabled', lastReadAt: newer } },
      });
      const row = (await accounts.find(market, SELLER))!;
      expect(row.externalAccountHmac).toBe(hash);
      expect(row.coolingOffUntil).toBeNull();
      expect(accounts.changes).toEqual([]);
      expect(outcomes().map(([, , outcome]) => outcome)).toEqual(['updated', 'superseded']);
    });

    it('starts again when another change got in first, and gives up without a trace', async () => {
      await linked();
      connect.readAnswer = ok(snapshot());
      await check();
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      connect.readAnswer = ok(snapshot({ defaultExternalAccountId: 'ba_two' }));
      const record = accounts.recordChange.bind(accounts);
      let conflicts = 0;
      accounts.recordChange = (...input) => {
        conflicts += 1;
        // The unit is rolled back: the read it stored is taken back too.
        const key = `${code}/${SELLER}`;
        accounts.rows.set(key, {
          ...accounts.rows.get(key)!,
          lastReadAt: clock.now().subtract({ hours: 1 }),
        });
        return conflicts === 1 ? Promise.resolve('conflict' as const) : record(...input);
      };
      expect(await check()).toMatchObject({ ok: true, value: { outcome: 'checked' } });
      expect(conflicts).toBe(2);
      expect(accounts.changes).toHaveLength(1);

      clock.advance(Temporal.Duration.from({ hours: 48 }));
      connect.readAnswer = ok(snapshot({ defaultExternalAccountId: 'ba_three' }));
      accounts.recordChange = () => {
        const key = `${code}/${SELLER}`;
        accounts.rows.set(key, { ...accounts.rows.get(key)!, lastReadAt: T0 });
        return Promise.resolve('conflict' as const);
      };
      expect(await check()).toEqual(err({ code: 'payment.provider-unavailable' }));
      expect(outcomes().at(-1)).toEqual(['authenticated', SELLER, 'unavailable']);
    });

    it('says when the bank account could not be compared, and raises the alert', async () => {
      await linked();
      connect.readAnswer = ok(snapshot());
      await check();
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      deps = { ...deps, keyring: testKeyring({}, null) };
      connect.readAnswer = ok(snapshot({ defaultExternalAccountId: 'ba_two' }));
      expect(await check()).toMatchObject({
        ok: true,
        value: { outcome: 'checked', bankCompared: false },
      });
      expect(accounts.changes).toEqual([]);
      expect(JSON.stringify(securityEvents)).toContain('hmac-key-missing');
    });

    it('says so too when Stripe shows no bank account', async () => {
      await linked();
      connect.readAnswer = ok(snapshot({ defaultExternalAccountId: null }));
      expect(await check()).toMatchObject({
        ok: true,
        value: { outcome: 'checked', bankCompared: false },
      });
    });

    it.each([
      ['Stripe is down', err({ code: 'payment.provider-unavailable' as const })],
      ['another account', { id: 'acct_other' }],
      ['another Market', { metadataMarketId: 'XX' }],
      ['another seller', { metadataSellerId: OTHER }],
    ])('changes nothing when %s', async (_name, answer) => {
      await linked();
      const before = await accounts.find(market, SELLER);
      connect.readAnswer = 'ok' in answer ? answer : ok(snapshot(answer));
      expect(await check()).toEqual(err({ code: 'payment.provider-unavailable' }));
      expect(await accounts.find(market, SELLER)).toEqual(before);
      expect(outcomes()).toEqual([['authenticated', SELLER, 'unavailable']]);
      // Only the audit: no failed live check of a transfer is counted.
      expect(JSON.stringify(securityEvents)).not.toContain('live-check');
    });

    it('has nothing to check without an account at Stripe, and never links one', async () => {
      connect.readAnswer = ok(snapshot());
      const notStarted = err({ code: 'payments.connected-account.not-started' });
      expect(await check()).toEqual(notStarted);
      await accounts.insert(market, SELLER, T0);
      expect(await check()).toEqual(notStarted);
      await accounts.insert(other, OTHER, T0);
      await accounts.linkRef(other, OTHER, ACCOUNT);
      expect(await check(OTHER)).toEqual(notStarted);
      expect(connect.reads).toEqual([]);
      expect((await accounts.find(market, SELLER))!.accountRef).toBeNull();
    });

    it('refuses a seller, a bad id, too many attempts and a counter that fails', async () => {
      await linked();
      connect.readAnswer = ok(snapshot());
      expect(await check(SELLER, contextOf('seller'))).toEqual(err({ code: 'access.denied' }));
      expect(await check('x')).toMatchObject({ error: { code: 'validation.failed' } });
      expect(counts.size).toBe(0);
      for (let n = 0; n < 20; n += 1) await check();
      const throttled = err({ code: 'request.throttled', retryAfterSeconds: 1200 });
      // The limit of one seller, whoever asks; and the limit of one admin over all sellers.
      expect(await check()).toEqual(throttled);
      expect(await check(SELLER, contextOf('admin', OTHER as never))).toEqual(throttled);
      for (let n = 21; n < 60; n += 1) await check(OTHER);
      expect(await check('01990000-0000-7000-8000-0000000000b9')).toEqual(throttled);
      counterFails = true;
      const reads = connect.reads.length;
      expect(await check()).toEqual(err({ code: 'access.unavailable' }));
      expect(connect.reads).toHaveLength(reads);
    });
  });

  describe('Remind', () => {
    it('asks for one mail a day in the time zone of the Market, with ids only', async () => {
      expect(await remind()).toEqual(ok({ state: 'reminded-today' }));
      expect(reminders).toHaveLength(1);
      expect(reminders[0]).toMatchObject({ sellerId: SELLER, sentBy: ADMIN });
      expect(outbox.events).toEqual([
        expect.objectContaining({
          type: 'payments.payout-account-reminder-requested.v1',
          payload: { reminderId: reminders[0]!.id, sellerId: SELLER },
        }),
      ]);
      expect(audit.rows).toEqual([
        expect.objectContaining({
          action: 'payments.payout-account-reminder.requested',
          targetId: SELLER,
          after: { reminderId: reminders[0]!.id },
        }),
      ]);

      const already = err({ code: 'payments.reminder.not-needed', reason: 'reminded-today' });
      expect(await remind()).toEqual(already);
      expect(outbox.events).toHaveLength(1);
      // Brisbane is 10 hours ahead: 20:00 now, midnight in 4 hours, before midnight in UTC.
      clock.advance(Temporal.Duration.from({ hours: 3, minutes: 59 }));
      expect(await remind()).toEqual(already);
      clock.advance(Temporal.Duration.from({ minutes: 1 }));
      expect(await remind()).toEqual(ok({ state: 'reminded-today' }));
      expect(outbox.events).toHaveLength(2);
    });

    it('refuses when the seller has nothing to do, or is not active', async () => {
      const refused = (reason: string) => err({ code: 'payments.reminder.not-needed', reason });
      await linked();
      const show = (
        fields: Partial<AccountSnapshot>,
        status: 'pending' | 'enabled' | 'rejected',
      ) => {
        clock.advance(Temporal.Duration.from({ minutes: 1 }));
        return accounts.applyRead(market, SELLER, snapshot(fields), status, clock.now());
      };
      await show({}, 'pending');
      expect(await remind()).toEqual(refused('in-review'));
      await show({}, 'enabled');
      expect(await remind()).toEqual(refused('ready'));
      await show({}, 'rejected');
      expect(await remind()).toEqual(refused('rejected'));
      standing = 'inactive';
      expect(await remind(OTHER)).toEqual(refused('seller-inactive'));
      standing = 'unknown';
      expect(await remind(OTHER)).toEqual(err({ code: 'payments.reminder.seller-not-found' }));
      standing = 'unavailable';
      expect(await remind(OTHER)).toEqual(err({ code: 'access.unavailable' }));
      expect(await remind(SELLER, contextOf('seller'))).toEqual(err({ code: 'access.denied' }));
      expect([reminders, outbox.events, audit.rows]).toEqual([[], [], []]);
    });

    it('stops one admin after 30 an hour', async () => {
      for (let n = 0; n < 30; n += 1) {
        await remind(`01990000-0000-7000-8000-0000000001${n.toString(16).padStart(2, '0')}`);
      }
      expect(reminders).toHaveLength(30);
      expect(await remind()).toEqual(err({ code: 'request.throttled', retryAfterSeconds: 1200 }));
    });
  });

  describe('the state of many accounts', () => {
    it('answers each seller once, also one that never started, and this Market only', async () => {
      await linked();
      await accounts.applyRead(market, SELLER, snapshot(), 'enabled', T0);
      await accounts.insert(other, OTHER, T0);
      expect(await states([SELLER, OTHER, SELLER])).toEqual(
        ok([
          { sellerId: SELLER, state: 'ready', coolingOffUntil: null },
          { sellerId: OTHER, state: 'remindable', coolingOffUntil: null },
        ]),
      );
      await remind(OTHER);
      expect(await states([OTHER])).toEqual(
        ok([{ sellerId: OTHER, state: 'reminded-today', coolingOffUntil: null }]),
      );
    });

    it('is for a platform admin only', async () => {
      expect(await states([SELLER], contextOf('seller'))).toEqual(err({ code: 'access.denied' }));
      expect(await states(['x' as never])).toEqual(err({ code: 'validation.failed' }));
    });
  });
});
