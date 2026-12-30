import { MarketCommissionReader } from '../../src/modules/commission-payouts/application/market-commission-reader';
import { PrismaCommissionDocumentRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-commission-document.repository';
import { PrismaMarketCommissionRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-market-commission.repository';
import { devNull } from 'node:os';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import pino from 'pino';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { AppModule } from '../../src/app.module';
import type { CommissionPayoutsDependencies } from '../../src/modules/commission-payouts/application/commission-payouts-dependencies';
import { SellerSettingReverter } from '../../src/modules/commission-payouts/application/money-reverters';
import { PayoutTermsResolver } from '../../src/modules/commission-payouts/application/payout-terms-resolver';
import {
  COMMISSION_RATE_SCOPE,
  PAYOUT_TERMS_SCOPE,
} from '../../src/modules/commission-payouts/application/seller-setting-scope';
import { ScheduleSellerRate } from '../../src/modules/commission-payouts/application/use-cases/schedule-seller-rate.use-case';
import { SELLER_SETTINGS } from '../../src/modules/commission-payouts/domain/seller-setting';
import { CancelSellerSetting } from '../../src/modules/commission-payouts/application/use-cases/cancel-seller-setting.use-case';
import { ScheduleSellerSetting } from '../../src/modules/commission-payouts/application/use-cases/schedule-seller-setting.use-case';
import { ConfigCommissionPolicy } from '../../src/modules/commission-payouts/infrastructure/config-commission-policy';
import { ConfigPayoutTermsPolicy } from '../../src/modules/commission-payouts/infrastructure/config-payout-terms-policy';
import { PrismaEligibilityAnchorRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-eligibility-anchor.repository';
import { PrismaCommissionRewardRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-commission-reward.repository';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import { PrismaPayoutCursorRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-cursor.repository';
import { PrismaPayoutHoldRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-hold.repository';
import { PrismaSellerSettingRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-seller-setting.repository';
import {
  SYSTEM_REQUEST_RECORDER,
  SystemRequestsModule,
  type SystemRequestRecorder,
} from '../../src/modules/system-requests';
import {
  REQUEST_REPOSITORY,
  type RequestRepository,
} from '../../src/modules/system-requests/application/ports/request.repository';
import type { AuditEntry } from '@mondapac/shared-kernel';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { PrismaService } from '../../src/platform/persistence/prisma.service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import {
  testAppConfig,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../support/test-config';
import { marketOf } from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';
import { FakeTaxTopics } from '../support/fake-tax-topics';
import {
  FakeCommissionCategories,
  MemoryOfferCategories,
} from '../support/commission-payouts-fakes';
import { FakeCommissionTax } from '../support/fake-commission-tax';

// Area money of Admin Inbox › System requests on the real recorder and the real commission-payouts
// stores, in both Market fixtures (money is reviewed by default): a change without a note leaves
// nothing behind, a change with one opens its request in the same unit, and the reverters restore
// the rate and the payout terms, then answer changed-since. Sellers are new per test, so nothing
// here meets another spec's rows.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('money reviews in market %s (database)', (code) => {
  const market = marketOf(code);
  const clock = new FixedClock(Temporal.Instant.from('2026-11-15T10:00:00Z'));
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const admin = (name: string) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      name,
    );

  let app: INestApplicationContext;
  let deps: CommissionPayoutsDependencies;
  let requests: RequestRepository;
  let sql: Client;
  const audit: AuditEntry[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          config: testAppConfig({ DATABASE_URL: testDatabaseUrl() }),
          logDestination: pino.destination(devNull),
        }),
      ],
    }).compile();
    app = await moduleRef.init();
    const prisma = app.get(PrismaService);
    const reviews = app.select(SystemRequestsModule);
    const sellerSettings = new PrismaSellerSettingRepository(prisma);
    const marketNumbers = new PrismaMarketCommissionRepository(prisma);
    // Another spec plans differences of categories in the same database.
    marketNumbers.categoryDifferences = () => Promise.resolve(new Map());
    deps = {
      unitOfWork: app.get<UnitOfWork>(UNIT_OF_WORK),
      ledger: new PrismaLedgerRepository(prisma),
      documents: new PrismaCommissionDocumentRepository(prisma),
      rewards: new PrismaCommissionRewardRepository(prisma),
      policy: new ConfigCommissionPolicy(markets, new FakeTaxTopics()),
      commissionTax: new FakeCommissionTax(),
      categories: new FakeCommissionCategories(),
      offerCategories: new MemoryOfferCategories(),
      marketCommission: new MarketCommissionReader(
        new ConfigCommissionPolicy(markets, new FakeTaxTopics()),
        marketNumbers,
      ),
      sellerSettings,
      terms: new PayoutTermsResolver(
        new ConfigPayoutTermsPolicy(markets),
        marketNumbers,
        sellerSettings,
      ),
      anchors: new PrismaEligibilityAnchorRepository(prisma),
      holds: new PrismaPayoutHoldRepository(prisma),
      disputes: { decisionsForSeller: () => Promise.resolve([]) },
      sellers: {
        exists: () => Promise.resolve(true),
        inPayoutReview: () => Promise.resolve(false),
      },
      cursors: new PrismaPayoutCursorRepository(prisma),
      // The terms-change event is checked by the unit specs; here only the stores are real.
      outbox: { append: () => Promise.resolve() },
      authorisation: { check: () => Promise.resolve({ allowed: true }) },
      stepUp: {
        consume: (context) =>
          Promise.resolve(
            ok({
              sessionId: (context.actor as { sessionId: Id<'Session'> }).sessionId,
              verifiedAt: clock.now(),
            }),
          ),
      },
      audit: {
        record: (_context, entry) => {
          audit.push(entry);
          return Promise.resolve();
        },
      },
      names: { namesOf: () => Promise.resolve(new Map()) },
      review: reviews.get<SystemRequestRecorder>(SYSTEM_REQUEST_RECORDER, { strict: true }),
      ids,
      clock,
    };
    requests = reviews.get<RequestRepository>(REQUEST_REPOSITORY, { strict: true });
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  const inUnit = async <T>(work: () => Promise<T>): Promise<T> => {
    const result = await deps.unitOfWork.run(market, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  it('keeps nothing of a rate change without a reason, and takes one back with its request', async () => {
    const seller = ids.next<'Seller'>();
    // The guards of the table compare with the clock of the database.
    const live = { ...deps, clock: { now: () => Temporal.Now.instant().round('millisecond') } };
    const own = () => inUnit(() => deps.sellerSettings.live(market, seller, SELLER_SETTINGS));
    const { timeZone } = deps.policy.settings(market)!;
    const change = {
      ...{ sellerId: seller, number: 1100, followsId: null },
      startsOn: live.clock
        .now()
        .toZonedDateTimeISO(timeZone)
        .toPlainDate()
        .add({ days: 32 })
        .toString(),
    };
    const save = (over: object) =>
      new ScheduleSellerRate(gate, live).execute(admin('money-db-author'), { ...change, ...over });
    const refused = await save({});
    expect(!refused.ok && refused.error.code).toBe('validation.failed');
    expect(await own()).toEqual([]);

    const saved = await save({ reason: 'Launch deal' });
    if (!saved.ok || saved.value.request === null) throw new Error('no request opened');
    const { id, request } = saved.value;
    const stored = await inUnit(() => requests.find(market, request.id));
    expect(stored).toMatchObject({
      ...{ status: 'open', area: 'money', risk: 'high' },
      ...{ subjectKind: 'commission-payouts.commission-rate', subjectRef: seller },
      ...{ before: { rateBps: null }, after: { rateBps: 1100, id } },
    });

    const reverter = new SellerSettingReverter(
      COMMISSION_RATE_SCOPE,
      ScheduleSellerRate.access,
      live,
    );
    const { subjectRef, before, after } = stored!;
    const asked = { requestId: request.id, subjectRef, before, after };
    const reviewer = admin('money-db-reviewer');
    expect(await inUnit(() => reverter.revert(reviewer, asked))).toBe('reverted');
    expect(await own()).toMatchObject([{ startsAt: null, number: null }]);
    expect(audit.at(-1)).toMatchObject({
      after: { setting: 'commission-rate', number: null, cancelled: true, requestId: request.id },
    });
    expect(await inUnit(() => reverter.revert(reviewer, asked))).toBe('changed-since');
  });

  /** Sets a waiting version back so that it is in force; the guards of the table stop everybody. */
  const startNow = async (versionId: string) => {
    const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    try {
      const table = 'commission_payouts.seller_setting_versions';
      await owner.query('BEGIN');
      await owner.query(`ALTER TABLE ${table} DISABLE TRIGGER USER`);
      await owner.query(
        `UPDATE ${table} SET created_at = now() - interval '40 days', starts_at = now() - interval '1 minute' WHERE id = $1`,
        [versionId],
      );
      await owner.query(`ALTER TABLE ${table} ENABLE TRIGGER USER`);
      await owner.query('COMMIT');
    } finally {
      await owner.end();
    }
  };

  it('takes a payout term back on the real store: cancelled before its start, scheduled again after it', async () => {
    const seller = ids.next<'Seller'>();
    // The guards of the table compare with the clock of the database.
    const live = { ...deps, clock: { now: () => Temporal.Now.instant().round('millisecond') } };
    const own = () => inUnit(() => deps.sellerSettings.live(market, seller, SELLER_SETTINGS));
    const { timeZone } = deps.policy.settings(market)!;
    const schedule = async (number: number, followsId: string | null) => {
      const result = await new ScheduleSellerSetting(gate, live).execute(admin('money-db-terms'), {
        ...{ sellerId: seller, setting: 'payout-hold-carrier', number, followsId },
        startsOn: live.clock
          .now()
          .toZonedDateTimeISO(timeZone)
          .toPlainDate()
          .add({ days: 32 })
          .toString(),
        reason: 'Agreed with the seller.',
      });
      if (!result.ok || result.value.request === null) throw new Error(JSON.stringify(result));
      const { request, id } = result.value;
      const stored = await inUnit(() => requests.find(market, request.id));
      expect(stored).toMatchObject({
        ...{ status: 'open', area: 'money', risk: 'high' },
        subjectKind: 'commission-payouts.payout-terms',
        subjectRef: `${seller}:payout-hold-carrier`,
        after: { id },
      });
      const { subjectRef, before, after } = stored!;
      return { id, request: { requestId: request.id, subjectRef, before, after } };
    };
    const reverter = new SellerSettingReverter(
      PAYOUT_TERMS_SCOPE,
      ScheduleSellerSetting.access,
      live,
    );
    const reviewer = admin('money-db-terms-reviewer');
    const revert = (request: Parameters<typeof reverter.revert>[1]) =>
      inUnit(() => reverter.revert(reviewer, request));

    const waiting = await schedule(20, null);
    expect(await revert(waiting.request)).toBe('reverted');
    expect(await revert(waiting.request)).toBe('changed-since');
    const [first] = await own();
    expect(await own()).toMatchObject([{ startsAt: null, number: null }]);

    const started = await schedule(30, first!.id);
    await startNow(started.id);
    expect(await revert(started.request)).toBe('reverted');
    const restored = (await own()).find(({ supersedesId }) => supersedesId === started.id);
    // Shorter again is better for the seller: 72 hours.
    expect(restored).toMatchObject({ number: null, noticeHours: 72, cancelled: null });
    expect(await revert(started.request)).toBe('changed-since');

    // The value a reviewer took back must not return unseen: cancelling that change is reviewed.
    const cancel = async (id: Id<'SellerSettingVersion'>) => {
      const result = await new CancelSellerSetting(gate, live).execute(
        admin('money-db-canceller'),
        {
          ...{ sellerId: seller, versionId: id, reason: 'Scheduled by mistake.' },
        },
      );
      expect(result).toEqual(ok({ id }));
    };
    const subject = {
      subjectKind: 'commission-payouts.payout-terms',
      subjectRef: `${seller}:payout-hold-carrier`,
    };
    const open = async () =>
      (
        await inUnit(() =>
          requests.page(market, { ...subject, statuses: ['open'] }, 'number', 'desc', {
            kind: 'offset',
            offset: 0,
            limit: 10,
          }),
        )
      ).filter(({ supersededBy }) => supersededBy === null);
    await cancel(restored!.id);
    const [kept] = await open();
    expect(kept).toMatchObject({
      ...{ before: { number: null }, after: { number: 30, id: started.id, keptValue: true } },
      note: 'Scheduled by mistake.',
    });

    // A change on top of it, cancelled: its request ends and the one below can be decided again.
    const onTop = await schedule(40, started.id);
    expect(await open()).toMatchObject([{ id: onTop.request.requestId }]);
    await cancel(onTop.id);
    expect(await inUnit(() => requests.find(market, onTop.request.requestId))).toMatchObject({
      ...{ status: 'reverted', decision: 'rejected', decisionReason: 'Scheduled by mistake.' },
    });
    expect(await open()).toMatchObject([{ id: kept!.id }]);
  });
});
