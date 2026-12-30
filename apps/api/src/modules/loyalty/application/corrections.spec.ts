import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeStepUp } from '../../../../test/support/step-up-fakes';
import { RecordingReview } from '../../../../test/support/system-request-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { RevertRequest } from '../../../platform/change-review/change-review';
import { UuidV7IdGenerator } from '../../../platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { Reward } from '../domain/rewards';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';
import { ConfigLoyaltyPolicy } from '../infrastructure/config-loyalty-policy';
import { CorrectionApplier } from './correction-applier';
import { correctMemberPoints, type CorrectionInput } from './correction-flow';
import { setLiabilityAlert, viewLiability } from './liability-flow';
import type { MembersDependencies } from './members-dependencies';
import type { MemberPeers } from './ports/member-peers';
import type { PointsTotals } from './ports/member-points.reader';
import { InMemoryCorrections } from './testing/in-memory-corrections';
import { InMemoryPoints } from './testing/in-memory-points';
import { InMemoryPrograms } from './testing/in-memory-programs';

// Points by hand, and what is owed as points, over fakes in both Market fixtures (marketing PR 6.6).
// The list, the ledger reads and the locks run on the database: test/db/loyalty-members.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-03-10T09:00:00Z');
const uuid = <K extends string>(n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<K>;
const [BUYER, OTHER, ADMIN, SECOND] = [0xa1, 0xa2, 0xad, 0xae].map((n) => uuid<'Account'>(n)) as [
  Id<'Account'>,
  Id<'Account'>,
  Id<'Account'>,
  Id<'Account'>,
];

describe.each(['AU', 'ZZ'])('points by hand in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const own = new ConfigLoyaltyPolicy(markets, new FakeTaxTopics()).program(market)!;
  const limits = own.corrections!;
  const admin = (accountId = ADMIN) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId,
        sessionId: uuid<'Session'>(0xb1),
        sellerId: null,
      }),
    );
  let clock: FixedClock;
  let points: InMemoryPoints;
  let programs: InMemoryPrograms;
  let corrections: InMemoryCorrections;
  let stepUp: FakeStepUp;
  let review: RecordingReview;
  let audited: AuditEntry[];
  let standing: Awaited<ReturnType<MemberPeers['standing']>> | null;
  let settings: { enabled: boolean; taxConfirmed: boolean };
  let inForce: typeof limits;
  let totals: PointsTotals;
  let deps: MembersDependencies;
  let keys: number;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    clock = new FixedClock(T0);
    [points, programs, corrections] = [
      new InMemoryPoints(),
      new InMemoryPrograms(),
      new InMemoryCorrections(),
    ];
    stepUp = new FakeStepUp();
    review = new RecordingReview().review('money', 'medium');
    [audited, standing, keys] = [[], null, 0x9000];
    settings = { enabled: true, taxConfirmed: true };
    inForce = limits;
    totals = { usable: 0n, short: 0n, pending: 0n, held: 0n };
    const nothing = {
      given: 0n,
      used: 0n,
      takenBack: 0n,
      ended: 0n,
      correctedUp: 0n,
      correctedDown: 0n,
    };
    const settingsNow = () => ({ ...own, enabled: settings.enabled, corrections: inForce });
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      points,
      programs,
      corrections,
      policy: {
        program: () => ({ ...own, enabled: settings.enabled }),
        inForce: () => Promise.resolve(settingsNow()),
        inForceInUnit: () => Promise.resolve(settingsNow()),
        taxConfirmed: () => Promise.resolve(settings.taxConfirmed),
      },
      people: {
        standing: (context, accountId) =>
          Promise.resolve(
            standing ??
              (context.actor.kind === 'authenticated' && context.actor.accountId === accountId
                ? 'own'
                : 'other'),
          ),
      } as MemberPeers,
      members: {
        totals: () => Promise.resolve(totals),
        moved: () => Promise.resolve(nothing),
      } as unknown as MembersDependencies['members'],
      proposer: review,
      stepUp,
      audit: {
        record: (_context: unknown, entry: AuditEntry) => {
          audited.push(entry);
          return Promise.resolve();
        },
      } as MembersDependencies['audit'],
      ids: new UuidV7IdGenerator(clock),
      clock,
    } as unknown as MembersDependencies;
  });
  afterEach(() => jest.restoreAllMocks());

  const correct = (over: CorrectionInput = {}, context = admin()) =>
    correctMemberPoints(deps, context, {
      accountId: BUYER,
      points: 100,
      reason: 'SERVICE_PROBLEM',
      note: ' The order came late ',
      requestKey: uuid((keys += 1)),
      ...over,
    });
  const said = async (over?: CorrectionInput, context?: ReturnType<typeof admin>) => {
    const result = await correct(over, context);
    return result.ok ? (result.value.request === null ? 'done' : 'filed') : result.error;
  };
  const balance = (accountId = BUYER) => points.accounts.get(accountId)?.available;

  it('gives points and takes them, each a ledger row of its own with a fresh code', async () => {
    const given = await correct();
    expect(given).toMatchObject({
      ok: true,
      value: { available: 100n, request: null, correction: { by: ADMIN, systemRequestId: null } },
    });
    expect(await said({ points: -40, reason: 'WRONG_POINTS' })).toBe('done');
    expect(balance()).toBe(60n);
    expect(
      points.entries.map((entry) => [entry.kind, entry.availableDelta, entry.correctionId]),
    ).toEqual([
      ['CORRECTION', 100n, corrections.rows[0]!.id],
      ['CORRECTION', -40n, corrections.rows[1]!.id],
    ]);
    expect(corrections.rows[0]).toMatchObject({ note: 'The order came late', month: '2027-03-01' });
    expect(stepUp.spent).toEqual(['loyalty.points.correct', 'loyalty.points.correct']);
    expect(audited.map(({ action }) => action)).toEqual([
      'loyalty.points.corrected',
      'loyalty.points.corrected',
    ]);
    // The free text stays with the correction.
    expect(JSON.stringify(audited)).not.toContain('late');
  });

  it('starts the months of unused points again with points given, not with points taken', async () => {
    await correct();
    const endsAt = T0.add({ hours: 5 });
    const old = { ...points.accounts.get(BUYER)!, activeAt: T0.subtract({ hours: 9000 }), endsAt };
    points.accounts.set(BUYER, old);
    await correct({ points: -10 });
    expect(points.accounts.get(BUYER)).toMatchObject({ activeAt: old.activeAt, endsAt });
    await correct({ points: 10 });
    expect(points.accounts.get(BUYER)).toMatchObject({ activeAt: T0, endsAt: null });
  });

  it('corrects once for one key, and refuses the key for something else', async () => {
    const requestKey = uuid(1);
    expect(await said({ requestKey })).toBe('done');
    expect(await said({ requestKey })).toBe('done');
    expect(balance()).toBe(100n);
    expect(stepUp.spent).toHaveLength(1);
    expect(await said({ requestKey, points: 101 })).toEqual({ code: 'idempotency.key-reused' });
  });

  it.each<[string, () => void, CorrectionInput, object]>([
    ['the own account', () => {}, { accountId: ADMIN }, { code: 'loyalty.own-account' }],
    ['nobody', () => (standing = 'not-found'), {}, { code: 'loyalty.member-not-found' }],
    [
      'an account nobody can name',
      () => (standing = 'unavailable'),
      {},
      { code: 'loyalty.unavailable' },
    ],
    ['more than there is', () => {}, { points: -1 }, { code: 'loyalty.not-enough-points' }],
    ['a closed program', () => (settings.enabled = false), {}, { code: 'loyalty.disabled' }],
    ['no tax ruling', () => (settings.taxConfirmed = false), {}, { code: 'loyalty.disabled' }],
  ])('refuses %s before the code is spent', async (_name, arrange, input, error) => {
    arrange();
    expect(await said(input)).toEqual(error);
    expect([stepUp.spent, points.entries, audited]).toEqual([[], [], []]);
  });

  it.each([
    [{ points: 0 }, 'points'],
    [{ points: 1.5 }, 'points'],
    [{ points: '5' }, 'points'],
    [{ points: 50_001 }, 'points'],
    [{ reason: 'GIFT' }, 'reason'],
    [{ note: ' ' }, 'note'],
    [{ note: 'x'.repeat(501) }, 'note'],
    [{ note: 'a\u202Eb' }, 'note'],
    [{ requestKey: 'one' }, 'requestKey'],
    [{ accountId: 'me' }, 'accountId'],
  ])('refuses %j by its field', async (input, path) => {
    expect(await said(input)).toMatchObject({ code: 'validation.failed', fields: [{ path }] });
  });

  it('asks for a fresh code, and does nothing without one', async () => {
    stepUp.proofs = 0;
    expect(await said()).toMatchObject({ code: 'second-factor.required' });
    expect(points.entries).toEqual([]);
  });

  it('counts both ways up to the limit of a buyer, then asks a second admin', async () => {
    const { buyerMonthPoints: limit } = limits;
    expect(await said({ points: limit - 100 })).toBe('done');
    // Taking them back makes no room, nor does another admin.
    expect(await said({ points: -100 })).toBe('done');
    expect(await said({ points: 1 }, admin(SECOND))).toBe('filed');
    expect(review.proposed).toMatchObject([
      {
        area: 'money',
        subjectKind: 'loyalty.points-correction',
        subjectRef: BUYER,
        risk: 'high',
        note: 'The order came late',
        after: { action: 'correct', points: 1, reason: 'SERVICE_PROBLEM' },
      },
    ]);
    expect(balance()).toBe(BigInt(limit - 200));
    // One of a buyer waits at a time; another buyer has a month of their own.
    expect(await said({ points: 2 })).toEqual({ code: 'loyalty.correction-waiting', number: 1 });
    expect(await said({ points: 2, accountId: OTHER })).toBe('done');
    // The next month starts anew.
    clock.set(T0.add({ hours: 24 * 31 }));
    expect(await said({ points: 1 })).toBe('done');
  });

  it('counts what one admin corrects for all buyers', async () => {
    const { staffMonthPoints: limit, buyerMonthPoints: each } = limits;
    corrections.months.set(`${ADMIN}:2027-03-01`, limit - 1);
    expect(await said({ points: 2, accountId: OTHER })).toBe('filed');
    expect(await said({ points: 1 })).toBe('done');
    expect(await said({ points: Math.min(each, 50) }, admin(SECOND))).toBe('done');
    expect(corrections.months.get(`${ADMIN}:2027-03-01`)).toBe(limit);
  });

  it('refuses what is over a limit when the Market reviews nothing', async () => {
    review.reset();
    expect(await said({ points: limits.buyerMonthPoints + 1 })).toEqual({
      code: 'loyalty.correction-limit',
    });
    expect(points.entries).toEqual([]);
  });

  it('holds the limits an admin set, not those of the Market file', async () => {
    inForce = { buyerMonthPoints: 10, staffMonthPoints: 10, maxPoints: 20 };
    expect(await said({ points: 21 })).toMatchObject({ code: 'validation.failed' });
    expect(await said({ points: 11 })).toBe('filed');
    expect(await said({ points: 10, accountId: OTHER })).toBe('done');
  });

  describe('a correction over a limit, approved', () => {
    const file = async (size = limits.buyerMonthPoints + 1): Promise<RevertRequest> => {
      expect(await said({ points: size })).toBe('filed');
      const { subjectKind, subjectRef, before, after } = review.proposed.at(-1)!;
      return {
        requestId: uuid<'SystemRequest'>(0x51),
        subjectKind,
        subjectRef,
        before,
        after,
      } as unknown as RevertRequest;
    };
    const applier = () => new CorrectionApplier(deps);

    it('is made once by the second admin, and counts in no month', async () => {
      const request = await file();
      expect(await applier().check(admin(SECOND), request)).toBe('ok');
      expect(await applier().apply(admin(SECOND), request)).toBe('applied');
      expect(await applier().apply(admin(SECOND), request)).toBe('changed-since');
      expect(balance()).toBe(BigInt(limits.buyerMonthPoints + 1));
      expect(corrections.rows).toMatchObject([
        { by: SECOND, note: null, systemRequestId: request.requestId },
      ]);
      expect(corrections.months.size).toBe(0);
      expect(await said({ points: 1 })).toBe('done');
    });

    it('is refused when the most of one correction was lowered under it since', async () => {
      const request = await file();
      inForce = { ...limits, maxPoints: limits.buyerMonthPoints };
      expect(await applier().check(admin(SECOND), request)).toBe('not-permitted');
      expect(await applier().apply(admin(SECOND), request)).toBe('gone');
      expect(balance()).toBe(0n);
    });

    it('is refused to the buyer’s own admin account, to a closed program and to no admin', async () => {
      const request = await file();
      expect(await applier().check(admin(BUYER), request)).toBe('not-permitted');
      expect(await applier().check(testCallContext(market, 'system'), request)).toBe(
        'not-permitted',
      );
      settings.enabled = false;
      expect(await applier().check(admin(SECOND), request)).toBe('not-permitted');
      expect(await applier().apply(admin(SECOND), request)).toBe('not-permitted');
      expect(balance()).toBe(0n);
    });

    it('never takes more than is still there, and nothing that is not ours', async () => {
      expect(await said({ points: 10 })).toBe('done');
      const request = await file();
      const with_ = (after: object) =>
        ({ ...request, after: { ...request.after, ...after } }) as RevertRequest;
      expect(await applier().apply(admin(SECOND), with_({ points: -11 }))).toBe('changed-since');
      expect(await applier().apply(admin(SECOND), with_({ points: 50_001 }))).toBe('gone');
      expect(await applier().apply(admin(SECOND), with_({ action: 'give' }))).toBe('gone');
      expect(balance()).toBe(10n);
    });
  });

  describe('what is owed', () => {
    const CREDIT: Reward = {
      id: uuid<'LoyaltyReward'>(1),
      on: true,
      points: 600,
      perMonth: null,
      perYear: null,
      benefit: { kind: 'STORE_CREDIT', amountMinor: 500n },
    };
    const publish = (rewards: readonly Reward[]) =>
      programs.versions.push({
        version: 1,
        currency: own.currency,
        effectiveFrom: T0,
        rows: [],
        rewards,
        expiryMonths: 12,
        activities: null,
        worse: false,
        publishedAt: T0,
        publishedBy: ADMIN,
        cancelledAt: null,
      });
    const report = async () => {
      const result = await viewLiability(deps, admin());
      if (!result.ok) throw new Error(result.error.code);
      return result.value;
    };
    const level = (levelMinor: unknown, expectedVersion: unknown = corrections.level.version) =>
      setLiabilityAlert(deps, admin(), { levelMinor, expectedVersion });

    it('is the usable and the held points, with the waiting ones apart', async () => {
      publish([CREDIT]);
      totals = { usable: 5400n, short: -300n, pending: 1200n, held: 600n };
      expect(await report()).toMatchObject({
        open: true,
        owed: 6000n,
        owedMinor: 5000n,
        pendingMinor: 1000n,
        passed: null,
        months: [{ month: '2027-03-01' }, { month: '2027-02-01' }],
      });
    });

    it('warns from the level on, and says when it cannot tell', async () => {
      totals = { usable: 6000n, short: 0n, pending: 0n, held: 0n };
      expect(await level('5000')).toMatchObject({ ok: true, value: { version: 1 } });
      // Without a reward that gives money the points have no price.
      expect(await report()).toMatchObject({ owedMinor: null, passed: null });
      publish([CREDIT]);
      expect((await report()).passed).toBe(true);
      await level('5001');
      expect((await report()).passed).toBe(false);
      await level(null);
      expect((await report()).passed).toBeNull();
      expect(audited.map(({ action }) => action)).toEqual(
        Array.from({ length: 3 }, () => 'loyalty.liability-alert.set'),
      );
    });

    it('sets nothing over a newer level, and refuses what is no amount', async () => {
      await level('5000');
      expect(await level('7000', 0)).toMatchObject({ error: { code: 'loyalty.program-changed' } });
      for (const wrong of ['0', '-1', '1.5', 5000, undefined, '100000000001']) {
        expect(await level(wrong)).toMatchObject({ error: { code: 'validation.failed' } });
      }
      expect(await level('5000')).toMatchObject({ value: { version: 1 } });
    });
  });
});
