import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { evaluateMember } from '../../src/modules/memberships/application/member-evaluation';
import { PurchaseLedger } from '../../src/modules/memberships/application/testing/purchase-ledger';
import { buyerClubPlans } from '../../src/modules/memberships/domain/buyer-club';
import type { CountingDependencies } from '../../src/modules/memberships/application/counting/counting-dependencies';
import { GivePlanMonths } from '../../src/modules/memberships/application/use-cases/give-plan-months.use-case';
import { PrismaCountedOrdersRepository } from '../../src/modules/memberships/infrastructure/counting/prisma-counted-orders.repository';
import type { MembershipsDependencies } from '../../src/modules/memberships/application/memberships-dependencies';
import { ChangeSellerPlan } from '../../src/modules/memberships/application/use-cases/change-seller-plan.use-case';
import { EvaluateBuyer } from '../../src/modules/memberships/application/use-cases/evaluate-buyer.use-case';
import { MoveSellerPlans } from '../../src/modules/memberships/application/use-cases/move-seller-plans.use-case';
import { SeedBuyerClub } from '../../src/modules/memberships/application/use-cases/seed-buyer-club.use-case';
import type { MembersDependencies } from '../../src/modules/memberships/application/members-dependencies';
import { ListMembers } from '../../src/modules/memberships/application/use-cases/list-members.use-case';
import { MoveMembers } from '../../src/modules/memberships/application/use-cases/move-members.use-case';
import { PauseMember } from '../../src/modules/memberships/application/use-cases/pause-member.use-case';
import { UndoMemberMove } from '../../src/modules/memberships/application/use-cases/undo-member-move.use-case';
import { EndOverride } from '../../src/modules/memberships/application/use-cases/end-override.use-case';
import { GrantOverride } from '../../src/modules/memberships/application/use-cases/grant-override.use-case';
import { ListOpenOverrides } from '../../src/modules/memberships/application/use-cases/list-open-overrides.use-case';
import { CreatePlan } from '../../src/modules/memberships/application/use-cases/create-plan.use-case';
import { CreateProgram } from '../../src/modules/memberships/application/use-cases/create-program.use-case';
import { ListPrograms } from '../../src/modules/memberships/application/use-cases/list-programs.use-case';
import { SavePlanDraft } from '../../src/modules/memberships/application/use-cases/save-plan-draft.use-case';
import { ViewProgram } from '../../src/modules/memberships/application/use-cases/view-program.use-case';
import { CancelPlanSchedule } from '../../src/modules/memberships/application/use-cases/cancel-plan-schedule.use-case';
import { ChangeProgramStatus } from '../../src/modules/memberships/application/use-cases/change-program-status.use-case';
import { PublishPlan } from '../../src/modules/memberships/application/use-cases/publish-plan.use-case';
import { RestorePlanVersion } from '../../src/modules/memberships/application/use-cases/restore-plan-version.use-case';
import { RunPlanSchedules } from '../../src/modules/memberships/application/use-cases/run-plan-schedules.use-case';
import type { PublishingDependencies } from '../../src/modules/memberships/application/publishing/publishing-dependencies';
import { PrismaPlanSchedulesRepository } from '../../src/modules/memberships/infrastructure/prisma-plan-schedules.repository';
import {
  plainContent,
  type DraftContent,
  type PlanOffer,
} from '../../src/modules/memberships/domain/version-content';
import { SeedSellerPlans } from '../../src/modules/memberships/application/use-cases/seed-seller-plans.use-case';
import type {
  AssistantSellerEntitlement,
  EntitlementKey,
} from '../../src/modules/memberships/domain/entitlements';
import type { SellerPlanCode } from '../../src/modules/memberships/domain/plans';
import { ConfigMarketFacts } from '../../src/modules/memberships/infrastructure/config-market-facts';
import { PrismaMemberListReader } from '../../src/modules/memberships/infrastructure/prisma-member-list.reader';
import { PrismaMemberMovesRepository } from '../../src/modules/memberships/infrastructure/prisma-member-moves.repository';
import { PrismaMembersRepository } from '../../src/modules/memberships/infrastructure/prisma-members.repository';
import { PrismaMembershipsRepository } from '../../src/modules/memberships/infrastructure/prisma-memberships.repository';
import { PrismaPlanBuilderRepository } from '../../src/modules/memberships/infrastructure/prisma-plan-builder.repository';
import { facadeOf } from '../support/memberships-facade';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { ExceljsSheetWriter } from '../../src/platform/list-export';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { migrationDatabaseUrl, REPO_ROOT, testDatabaseUrl } from './test-database';
import { FakeTaxTopics } from '../support/fake-tax-topics';

// Membership M1 as the application role, in both Market fixtures (seller assistant build phase
// M): the real use cases on the real unit of work write a plan's entitlement, a seller's plan and an
// override, and the single entitlement answer reads them, never across Markets. Two concurrent
// grants for one seller leave one open override. The CHECKs refuse an empty reason, an end before
// the grant and a half-ended row; the trigger keeps an ended override from changing; the grants
// allow no DELETE. The Markets' plans are not seeded in the first block (the old tables answer); the
// second block seeds them. The last block holds the Members list and its actions (build PR 1.2).
// Only this file writes the memberships tables.

const T0 = Temporal.Instant.from('2026-12-07T09:00:00Z');
const CHECK = '23514';
const RESTRICT = '23001';
const DENIED = '42501';
const UNIQUE = '23505';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

const PRO: AssistantSellerEntitlement = {
  enabled: true,
  messagesPerMonth: 300,
  filesPerMonth: 20,
  rowsPerFile: 500,
  features: ['price-list', 'bulk-edit', 'today'],
  dailySpendCapMicroUsd: 500_000,
};
const PILOT: AssistantSellerEntitlement = { ...PRO, messagesPerMonth: 1500, rowsPerFile: 2000 };

/** The run database as its owner, the migration role. */
function ownerUrl(): string {
  const url = new URL(migrationDatabaseUrl());
  url.pathname = new URL(testDatabaseUrl()).pathname;
  return url.toString();
}

describe.each(TEST_MARKETS)('memberships store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let db: Persistence;
  let sql: Client;
  let deps: MembershipsDependencies;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    deps = {
      unitOfWork: db.unitOfWork,
      memberships: new PrismaMembershipsRepository(db.service),
      members: new PrismaMembersRepository(db.service),
      purchases: new PurchaseLedger(),
      planBuilder: new PrismaPlanBuilderRepository(db.service, ids),
      marketFacts: new ConfigMarketFacts(markets, new FakeTaxTopics()),
      // Every seller id is known in its Market: the name is the id.
      sellers: {
        storeNames: (_c, sellerIds) => Promise.resolve(new Map(sellerIds.map((s) => [s, s]))),
      },
      audit: { record: () => Promise.resolve() },
      liveAdmin: { holds: () => Promise.resolve(false) },
      stepUp: {
        consume: () => Promise.resolve(ok({ sessionId: ids.next<'Session'>(), verifiedAt: T0 })),
      },
      ids,
      clock,
    };
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const admin = (target: MarketContext): CallContext =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'memb-db-abcd',
    );
  const seller = (target: MarketContext, sellerId: Id<'Seller'>): CallContext =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population: 'seller',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId,
      }),
      'memb-db-abcd',
    );
  const facade = () => facadeOf(gate, deps);
  const grant = (sellerId: Id<'Seller'>, endsAt = T0.add({ hours: 24 * 30 })) =>
    new GrantOverride(gate, deps).execute(admin(market), {
      sellerId,
      entitlementKey: 'assistant.seller',
      value: PILOT,
      endsAt: endsAt.toString(),
      reason: 'Pilot seller',
    });

  /** The first row a publish writes for a plan's key; false when there is one. */
  const addRow = async (
    planCode: SellerPlanCode,
    entitlementKey: EntitlementKey,
    value: unknown,
  ) => {
    const written = await deps.unitOfWork.run<boolean, never>(market, async () =>
      ok(
        await deps.memberships.addPlanEntitlement(market, {
          id: ids.next<'PlanEntitlement'>(),
          planCode,
          entitlementKey,
          value,
          version: 1,
          updatedAt: T0,
          updatedBy: ids.next<'Account'>(),
        }),
      ),
    );
    return written.ok && written.value;
  };

  it('writes a plan entitlement and a seller plan, and answers from them within the Market only', async () => {
    const sellerId = ids.next<'Seller'>();
    expect(await addRow('pro', 'assistant.seller', PRO)).toBe(true);
    expect(await addRow('pro', 'assistant.seller', PRO)).toBe(false);
    expect(
      await new ChangeSellerPlan(gate, deps).execute(admin(market), {
        sellerId,
        plan: 'pro',
        expectedVersion: 0,
        reason: 'Pilot',
      }),
    ).toMatchObject({ ok: true, value: { plan: 'pro', planVersion: 1 } });

    expect(await facade().ownEntitlements(seller(market, sellerId))).toEqual({
      sellerId,
      plan: 'pro',
      planRef: null,
      assistantSeller: { value: PRO, source: { kind: 'plan' } },
      // No row for the photo studio: the Pro default (owner decision Q10).
      photoStudio: {
        value: { cutoutMode: 'automatic', cutoutsPerMonth: 300, whenLimitReached: 'no-cutout' },
        source: { kind: 'plan' },
      },
    });
    // The same seller id in the other Market has nothing but the Starter default.
    expect(await facade().ownEntitlements(seller(other, sellerId))).toEqual({
      sellerId,
      plan: 'starter',
      planRef: null,
      assistantSeller: null,
      photoStudio: {
        value: { cutoutMode: 'manual', cutoutsPerMonth: 30, whenLimitReached: 'no-cutout' },
        source: { kind: 'plan' },
      },
    });
  });

  it('answers the photo studio from the plan default, then its row, then an override', async () => {
    const sellerId = ids.next<'Seller'>();
    const system = testCallContext(market, 'system');
    expect(
      await new ChangeSellerPlan(gate, deps).execute(admin(market), {
        sellerId,
        plan: 'business',
        expectedVersion: 0,
        reason: 'Photo pilot',
      }),
    ).toMatchObject({ ok: true });
    const before = (await facade().sellerEntitlements(system, sellerId)).photoStudio;
    expect(before?.source).toEqual({ kind: 'plan' });
    const OWN = { cutoutMode: 'automatic', cutoutsPerMonth: 1234, whenLimitReached: 'no-cutout' };
    expect(await addRow('business', 'catalog.photo-studio', OWN)).toBe(true);
    expect((await facade().sellerEntitlements(system, sellerId)).photoStudio).toEqual({
      value: OWN,
      source: { kind: 'plan' },
    });
    const OFF = { cutoutMode: 'off', cutoutsPerMonth: 0, whenLimitReached: 'no-cutout' };
    const granted = await new GrantOverride(gate, deps).execute(admin(market), {
      sellerId,
      entitlementKey: 'catalog.photo-studio',
      value: OFF,
      endsAt: T0.add({ hours: 48 }).toString(),
      reason: 'Paused',
    });
    expect(granted).toMatchObject({ ok: true });
    expect((await facade().sellerEntitlements(system, sellerId)).photoStudio).toEqual({
      value: OFF,
      source: { kind: 'override', endsAt: T0.add({ hours: 48 }) },
    });
    // The assistant is untouched by a photo studio override.
    expect((await facade().sellerEntitlements(system, sellerId)).assistantSeller).toBeNull();
  });

  it('lets an override win until it is ended, and keeps an ended one from changing', async () => {
    const sellerId = ids.next<'Seller'>();
    const granted = await grant(sellerId);
    if (!granted.ok) throw new Error(`grant: ${granted.error.code}`);
    expect(
      (await facade().sellerEntitlements(testCallContext(market, 'system'), sellerId))
        .assistantSeller,
    ).toEqual({
      value: PILOT,
      source: { kind: 'override', endsAt: T0.add({ hours: 24 * 30 }) },
    });
    const list = await new ListOpenOverrides(gate, deps).execute(admin(market), {});
    expect(list.ok && list.value.map((o) => o.id)).toContain(granted.value.id);

    expect(
      await new EndOverride(gate, deps).execute(admin(market), {
        overrideId: granted.value.id,
        expectedVersion: 1,
      }),
    ).toMatchObject({ ok: true, value: { version: 2 } });
    expect((await facade().ownEntitlements(seller(market, sellerId)))?.assistantSeller).toBeNull();
    await expect(
      sql.query(`UPDATE memberships.overrides SET ended_at = now() WHERE id = $1`, [
        granted.value.id,
      ]),
    ).rejects.toMatchObject({ code: RESTRICT });
    // No row of the module is ever deleted.
    await expect(
      sql.query(`DELETE FROM memberships.overrides WHERE id = $1`, [granted.value.id]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query(`DELETE FROM memberships.plan_entitlements WHERE market_id = $1`, [
        market.marketId,
      ]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query(`DELETE FROM memberships.seller_plans WHERE market_id = $1`, [market.marketId]),
    ).rejects.toMatchObject({ code: DENIED });
  });

  it('leaves one open override when two admins grant at once', async () => {
    const sellerId = ids.next<'Seller'>();
    const results = await Promise.all([grant(sellerId), grant(sellerId)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const open = await sql.query<{ n: string }>(
      `SELECT count(*) AS n FROM memberships.overrides
        WHERE market_id = $1 AND seller_id = $2 AND ended_at IS NULL`,
      [market.marketId, sellerId],
    );
    expect(open.rows[0]!.n).toBe('1');
  });

  it('refuses an empty reason, an end before the grant and a half-ended row (CHECKs)', async () => {
    const insert = (reason: string, grantedAt: string, endsAt: string, endedAt: string | null) =>
      sql.query(
        `INSERT INTO memberships.overrides (id, market_id, tenant_id, seller_id, entitlement_key,
           value, reason, granted_at, granted_by_account_id, ends_at, ended_at, version)
         VALUES ($1, $2, $3, $4, 'assistant.seller', '{}', $5, $6, $7, $8, $9, 1)`,
        [
          ids.next(),
          market.marketId,
          market.tenantId,
          ids.next(),
          reason,
          grantedAt,
          ids.next(),
          endsAt,
          endedAt,
        ],
      );
    await expect(
      insert(' ', '2026-12-07T09:00:00Z', '2026-12-08T09:00:00Z', null),
    ).rejects.toMatchObject({ code: CHECK });
    await expect(
      insert('Pilot', '2026-12-07T09:00:00Z', '2026-12-07T08:00:00Z', null),
    ).rejects.toMatchObject({ code: CHECK });
    await expect(
      insert('Pilot', '2026-12-07T09:00:00Z', '2026-12-08T09:00:00Z', '2026-12-07T10:00:00Z'),
    ).rejects.toMatchObject({ code: CHECK });
    await expect(
      sql.query(
        `INSERT INTO memberships.plan_entitlements (id, market_id, tenant_id, plan_code,
           entitlement_key, value, version, updated_at, updated_by_account_id)
         VALUES ($1, $2, $3, 'pro', 'assistant.seller', '[]', 1, now(), $4)`,
        [ids.next(), market.marketId, market.tenantId, ids.next()],
      ),
    ).rejects.toMatchObject({ code: CHECK });
  });
});

// The plan builder's tables (ADR-0063), after the block above left rows of M1 in both Markets.
describe.each(TEST_MARKETS)('the plan builder store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0.add({ hours: 1 }));
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let db: Persistence;
  let sql: Client;
  let deps: MembershipsDependencies;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    deps = {
      unitOfWork: db.unitOfWork,
      memberships: new PrismaMembershipsRepository(db.service),
      members: new PrismaMembersRepository(db.service),
      purchases: new PurchaseLedger(),
      planBuilder: new PrismaPlanBuilderRepository(db.service, ids),
      marketFacts: new ConfigMarketFacts(markets, new FakeTaxTopics()),
      sellers: { storeNames: () => Promise.resolve(new Map()) },
      audit: { record: () => Promise.resolve() },
      liveAdmin: { holds: () => Promise.resolve(false) },
      stepUp: {
        consume: () => Promise.resolve(ok({ sessionId: ids.next<'Session'>(), verifiedAt: T0 })),
      },
      ids,
      clock,
    };
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const system = (target = market) => testCallContext(target, 'system');
  const seed = () => new SeedSellerPlans(gate, deps).execute(system(), {});
  const facade = () => facadeOf(gate, deps);
  const count = async (table: string): Promise<number> => {
    const { rows } = await sql.query<{ n: string }>(
      `SELECT count(*) AS n FROM memberships.${table} WHERE market_id = $1`,
      [market.marketId],
    );
    return Number(rows[0]!.n);
  };
  const planId = async (key: string): Promise<string> => {
    const { rows } = await sql.query<{ id: string }>(
      `SELECT id FROM memberships.plans WHERE market_id = $1 AND key = $2`,
      [market.marketId, key],
    );
    return rows[0]!.id;
  };
  const addDraft = async (plan: string, benefits = '[]'): Promise<string> => {
    const id = ids.next();
    await sql.query(
      `INSERT INTO memberships.plan_versions (id, market_id, tenant_id, plan_id, state, revision,
         presentation, audience, entry_conditions, stay_conditions, benefits, life_cycle,
         created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'draft', 1, '{}', '{}', '{}', '{}', $5::jsonb, '{}', now(), now())`,
      [id, market.marketId, market.tenantId, plan, benefits],
    );
    return id;
  };
  const addOffer = (version: string, position: number, kind = 'pass', price: number | null = 990) =>
    sql.query(
      `INSERT INTO memberships.plan_offers (id, market_id, tenant_id, plan_version_id, position,
         kind, price_minor, currency, months, trial_days)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 12, 0)`,
      [
        ids.next(),
        market.marketId,
        market.tenantId,
        version,
        position,
        kind,
        price,
        price === null ? null : 'JPY',
      ],
    );

  it('keeps the rows of M1 through its migration, down and up again', async () => {
    const migration = (file: string, name = '20261225020200_memberships_plan_builder') =>
      readFileSync(join(REPO_ROOT, 'prisma/migrations', name, file), 'utf8');
    // The members' tables stand on the plan builder's, so they go first and come back last.
    const above = [
      '20261225030000_memberships_members',
      '20261225050000_memberships_publish',
      '20261225060000_memberships_member_moves',
    ];
    // As the owner of the tables, in one transaction that is undone at the end.
    const owner = new Client({ connectionString: ownerUrl() });
    await owner.connect();
    const old = async () =>
      (
        await owner.query(
          `SELECT market_id, plan_code, entitlement_key, value::text, version
             FROM memberships.plan_entitlements ORDER BY 1, 2, 3`,
        )
      ).rows as unknown[];
    try {
      await owner.query('BEGIN');
      const before = await old();
      expect(new Set(before.map((row) => (row as { market_id: string }).market_id)).size).toBe(2);
      for (const name of [...above].reverse()) await owner.query(migration('down.sql', name));
      await owner.query(migration('down.sql'));
      expect(await old()).toEqual(before);
      await owner.query(migration('migration.sql'));
      for (const name of above) await owner.query(migration('migration.sql', name));
      expect(await old()).toEqual(before);
      const { rows } = await owner.query('SELECT 1 FROM memberships.programs');
      expect(rows).toHaveLength(0);
    } finally {
      await owner.query('ROLLBACK');
      await owner.end();
    }
  });

  it('is seeded once by two workers at the same time, and answers as before', async () => {
    const sellerId = ids.next<'Seller'>();
    const { planRef: none, ...before } = await facade().sellerEntitlements(system(), sellerId);
    expect(none).toBeNull();
    const runs = await Promise.all([seed(), seed()]);
    expect(runs.map((run) => (run.ok ? run.value.seeded : -1)).sort()).toEqual([0, 3]);
    expect(await count('programs')).toBe(1);
    expect(await count('plans')).toBe(3);
    expect(await count('plan_versions')).toBe(3);
    const { planRef, ...after } = await facade().sellerEntitlements(system(), sellerId);
    expect(after).toEqual(before);
    expect(planRef).toEqual({ id: await planId('starter'), key: 'starter', name: 'Starter' });
    // Never across Markets: another Market's answer never names this Market's plan.
    const elsewhere = await facade().sellerEntitlements(system(other), sellerId);
    expect(elsewhere.planRef?.id).not.toBe(planRef?.id);
  });

  it('publishes once what an older release wrote, with two workers at the same time', async () => {
    const photo = { cutoutMode: 'automatic', cutoutsPerMonth: 42, whenLimitReached: 'no-cutout' };
    for (const [entitlementKey, value] of [
      ['assistant.seller', PRO],
      ['catalog.photo-studio', photo],
    ] as const) {
      await sql.query(
        `INSERT INTO memberships.plan_entitlements
           (id, tenant_id, market_id, plan_code, entitlement_key, value, version, updated_at,
            updated_by_account_id)
         VALUES ($1, $2, $3, 'business', $4, $5, 1, $6, $7)
         ON CONFLICT (market_id, plan_code, entitlement_key) DO UPDATE
           SET value = excluded.value, version = plan_entitlements.version + 1,
               updated_at = excluded.updated_at`,
        [
          ids.next<'PlanEntitlement'>(),
          market.tenantId,
          market.marketId,
          entitlementKey,
          JSON.stringify(value),
          clock.now().add({ minutes: 1 }).toString(),
          ids.next<'Account'>(),
        ],
      );
    }
    const runs = await Promise.all([seed(), seed()]);
    expect(runs.map((run) => (run.ok ? run.value.caughtUp : -1)).sort()).toEqual([0, 1]);
    const { rows } = await sql.query<{ number: number; benefits: unknown }>(
      `SELECT number, benefits FROM memberships.plan_versions
        WHERE market_id = $1 AND plan_id = $2 ORDER BY number`,
      [market.marketId, await planId('business')],
    );
    expect(rows.map((row) => row.number)).toEqual([1, 2]);
    expect(rows[1]!.benefits).toEqual(
      expect.arrayContaining([
        { key: 'assistant.seller', value: PRO },
        { key: 'catalog.photo-studio', value: photo },
      ]),
    );
  });

  it('never changes or removes a published version, not even for the owner of the table', async () => {
    const owner = new Client({ connectionString: ownerUrl() });
    await owner.connect();
    try {
      for (const statement of [
        `UPDATE memberships.plan_versions SET benefits = '[]' WHERE state = 'published'`,
        `DELETE FROM memberships.plan_versions WHERE state = 'published'`,
        `TRUNCATE memberships.plan_versions CASCADE`,
      ]) {
        await expect(owner.query(statement)).rejects.toMatchObject({ code: RESTRICT });
      }
    } finally {
      await owner.end();
    }
    const [version] = (
      await sql.query<{ id: string }>(
        `SELECT id FROM memberships.plan_versions WHERE market_id = $1 AND state = 'published'`,
        [market.marketId],
      )
    ).rows;
    await expect(addOffer(version!.id, 1)).rejects.toMatchObject({ code: RESTRICT });
    await expect(
      sql.query(`UPDATE memberships.plan_versions SET revision = 2 WHERE id = $1`, [version!.id]),
    ).rejects.toMatchObject({ code: RESTRICT });
  });

  it('holds one draft per plan and one live default per program, and lets a draft change', async () => {
    const plan = await planId('pro');
    const draft = await addDraft(plan);
    await expect(addDraft(plan)).rejects.toMatchObject({ code: UNIQUE });
    await sql.query(`UPDATE memberships.plan_versions SET revision = 2 WHERE id = $1`, [draft]);
    await addOffer(draft, 1);
    await expect(addOffer(draft, 1)).rejects.toMatchObject({ code: UNIQUE });
    await sql.query(`DELETE FROM memberships.plan_offers WHERE plan_version_id = $1`, [draft]);
    // A published version always has its number and its date, and no version is ever removed.
    await expect(
      sql.query(`UPDATE memberships.plan_versions SET state = 'published' WHERE id = $1`, [draft]),
    ).rejects.toMatchObject({ code: CHECK });
    await expect(
      sql.query(`DELETE FROM memberships.plan_versions WHERE id = $1`, [draft]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query(
        `INSERT INTO memberships.plans (id, market_id, tenant_id, program_id, key, rank, is_default,
           version, created_at)
         SELECT $1, market_id, tenant_id, program_id, 'second', 9, true, 1, now()
           FROM memberships.plans WHERE id = $2`,
        [ids.next(), plan],
      ),
    ).rejects.toMatchObject({ code: UNIQUE });
    // A draft gives nothing: the seller's answer still comes from the published version.
    expect(await count('plan_versions')).toBeGreaterThan(3);
  });

  it('adds a program and a plan, and keeps one of two saves of one draft', async () => {
    const admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'memb-db-abcd',
    );
    const program = await new CreateProgram(gate, deps).execute(admin, {
      key: 'club-by-admin',
      name: 'Buyer club',
      audience: 'buyer',
    });
    if (!program.ok) throw new Error(program.error.code);
    const programId = program.value.program.id;
    const plan = await new CreatePlan(gate, deps).execute(admin, {
      programId,
      key: 'gold',
      name: 'Gold',
    });
    if (!plan.ok) throw new Error(plan.error.code);
    const { currency } = deps.marketFacts.of(market);
    const save = (amountMinor: number) =>
      new SavePlanDraft(gate, deps).execute(admin, {
        planId: plan.value.id,
        version: 1,
        content: {
          ...plan.value.draft!.content,
          offers: [
            {
              kind: 'pass',
              price: { amountMinor, currency },
              months: 12,
              trialDays: 0,
              capacity: null,
            },
          ],
        },
      });
    const saves = await Promise.all([save(9_900), save(8_900)]);
    const won = saves.filter((result) => result.ok);
    expect(won).toHaveLength(1);
    expect(saves.find((result) => !result.ok)).toEqual({
      ok: false,
      error: { code: 'memberships.conflict' },
    });
    const view = await new ViewProgram(gate, deps).execute(admin, { programId });
    expect(view.ok && view.value.plans).toEqual([won[0]!.ok && won[0]!.value]);
    // The second save replaces the offers of the first.
    const again = await new SavePlanDraft(gate, deps).execute(admin, {
      planId: plan.value.id,
      version: 2,
      content: { ...plan.value.draft!.content, offers: [] },
    });
    expect(again).toMatchObject({ ok: true, value: { draft: { revision: 3, offers: [] } } });
    const list = await new ListPrograms(gate, deps).execute(admin, {});
    expect(list.ok && list.value.map((entry) => entry.program.key).sort()).toEqual([
      'club-by-admin',
      'seller-plans',
    ]);
  });

  it('refuses a content part of the wrong kind and an offer without a price (CHECKs)', async () => {
    const plan = await planId('starter');
    await expect(addDraft(plan, '{}')).rejects.toMatchObject({ code: CHECK });
    const draft = await addDraft(plan);
    await expect(addOffer(draft, 1, 'fee', null)).rejects.toMatchObject({ code: CHECK });
    await expect(addOffer(draft, 1, 'invite', 990)).rejects.toMatchObject({ code: CHECK });
    await expect(addOffer(draft, 11)).rejects.toMatchObject({ code: CHECK });
  });

  it('answers the pages of the store from live versions, and drafts only when asked', async () => {
    const draft = await addDraft(
      await planId('business'),
      JSON.stringify([{ key: 'assistant.seller', value: PRO }]),
    );
    await addOffer(draft, 2, 'invite', null);
    await addOffer(draft, 1, 'fee', 3900);
    const read = <T>(target: MarketContext, work: () => Promise<T>) =>
      db.unitOfWork.run(target, async () => ok(await work()), { readOnly: true });
    const builder = deps.planBuilder;
    const programs = await read(market, () => builder.programsForPages(market));
    if (!programs.ok) throw new Error('not read');
    // The tests above may have added a program of their own.
    const seeded = programs.value.find((program) => program.key === 'seller-plans');
    expect(seeded).toMatchObject({ audience: 'seller', status: 'on' });
    const programId = seeded!.id;

    const live = await read(market, () => builder.plansForPages(market, [programId], false));
    if (!live.ok) throw new Error('not read');
    expect(live.value.map((plan) => plan.key)).toEqual(['starter', 'pro', 'business']);
    expect(live.value.every((plan) => plan.live !== null && plan.draft === null)).toBe(true);
    // The newest published version, not the first one.
    expect(live.value[2]!.live!.content.benefits).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: 'catalog.photo-studio' })]),
    );

    const withDrafts = await read(market, () => builder.plansForPages(market, [programId], true));
    if (!withDrafts.ok) throw new Error('not read');
    expect(withDrafts.value[2]!.draft!.offers).toMatchObject([
      { kind: 'fee', price: { amountMinor: 3900, currency: 'JPY' }, months: 12, trialDays: 0 },
      { kind: 'invite', price: null },
    ]);

    // Another Market never reads them, by name or by id.
    const elsewhere = await read(other, async () => [
      ...(await builder.programsForPages(other, programId)),
      ...(await builder.plansForPages(other, [programId], true)),
    ]);
    expect(elsewhere).toEqual({ ok: true, value: [] });

    // The public answer: every live plan that has a name, no draft, and never the cost cap.
    const program = await facade().publicProgram(
      testCallContext(market, 'anonymous'),
      programId,
      // The seeded names are English; a Market with another language shows them only to who asks.
      'en',
    );
    expect(program?.plans.length).toBeGreaterThan(0);
    expect(program?.plans.flatMap((plan) => plan.offers)).toEqual([]);
    expect(JSON.stringify(program)).not.toContain('dailySpendCap');
  });

  it('leaves retired programs and plans out of the pages', async () => {
    const owner = new Client({ connectionString: ownerUrl() });
    await owner.connect();
    const read = async () => {
      const result = await db.unitOfWork.run(
        market,
        async () => {
          const found = (await deps.planBuilder.programsForPages(market)).filter(
            (program) => program.key === 'seller-plans',
          );
          const plans = await deps.planBuilder.plansForPages(
            market,
            found.map((program) => program.id),
            true,
          );
          return ok({ programs: found.length, plans: plans.map((plan) => plan.key) });
        },
        { readOnly: true },
      );
      return result.ok ? result.value : null;
    };
    const set = (table: string, change: string, where: string) =>
      owner.query(`UPDATE memberships.${table} SET ${change} WHERE market_id = $1 AND ${where}`, [
        market.marketId,
      ]);
    try {
      await set('plans', 'retired_at = now()', `key = 'pro'`);
      expect(await read()).toEqual({ programs: 1, plans: ['starter', 'business'] });
      await set('programs', `status = 'retired'`, `key = 'seller-plans'`);
      expect(await read()).toEqual({ programs: 0, plans: [] });
    } finally {
      await set('programs', `status = 'on'`, `key = 'seller-plans'`);
      await set('plans', 'retired_at = NULL', `key = 'pro'`);
      await owner.end();
    }
  });
});

// The members' tables (build PR 0.2), after the block above seeded the seller plans in both Markets.
describe.each(TEST_MARKETS)('the members store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0.add({ hours: 2 }));
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const members = () => new PrismaMembersRepository(db.service);
  const ledger = new PurchaseLedger();
  let db: Persistence;
  let sql: Client;
  let deps: MembershipsDependencies;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    deps = {
      unitOfWork: db.unitOfWork,
      memberships: new PrismaMembershipsRepository(db.service),
      members: members(),
      purchases: ledger,
      planBuilder: new PrismaPlanBuilderRepository(db.service, ids),
      marketFacts: new ConfigMarketFacts(markets, new FakeTaxTopics()),
      sellers: {
        storeNames: (_c, sellerIds) => Promise.resolve(new Map(sellerIds.map((s) => [s, s]))),
      },
      audit: { record: () => Promise.resolve() },
      liveAdmin: { holds: () => Promise.resolve(false) },
      stepUp: {
        consume: () => Promise.resolve(ok({ sessionId: ids.next<'Session'>(), verifiedAt: T0 })),
      },
      ids,
      clock,
    };
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const system = (target = market) => testCallContext(target, 'system');
  const evaluate = (accountId: Id<'Account'>) =>
    new EvaluateBuyer(gate, deps).execute(system(), { accountId });
  const rowsOf = async (table: string, memberId: string) =>
    (
      await sql.query<Record<string, unknown>>(
        `SELECT * FROM memberships.${table} WHERE market_id = $1 AND member_id = $2`,
        [market.marketId, memberId],
      )
    ).rows;
  const insert = async (table: string, values: Record<string, unknown>) => {
    const names = Object.keys(values);
    await sql.query(
      `INSERT INTO memberships.${table} (${names.join(', ')})
       VALUES (${names.map((_, index) => `$${index + 1}`).join(', ')})`,
      Object.values(values),
    );
  };
  /** A way in as the table takes it: an admin's grant of the club's Gold. */
  const wayIn = async (more: Record<string, unknown> = {}) => {
    const { rows } = await sql.query<{ id: string; program_id: string }>(
      `SELECT p.id, p.program_id FROM memberships.plans p
         JOIN memberships.programs g ON g.id = p.program_id
        WHERE g.market_id = $1 AND g.key = 'buyer-club' AND p.key = 'gold'`,
      [market.marketId],
    );
    return {
      id: ids.next(),
      market_id: market.marketId,
      tenant_id: market.tenantId,
      program_id: rows[0]!.program_id,
      member_id: ids.next(),
      plan_id: rows[0]!.id,
      kind: 'admin',
      starts_at: T0.toString(),
      created_at: T0.toString(),
      ...more,
    };
  };

  it('has the buyer club once, off, however many workers seed it', async () => {
    const seed = () => new SeedBuyerClub(gate, deps).execute(system(), {});
    const runs = await Promise.all([seed(), seed(), seed()]);
    expect(runs.map((run) => (run.ok ? run.value.seeded : -1)).sort()).toEqual([0, 0, 3]);
    const { rows } = await sql.query(
      `SELECT g.status, p.key, p.rank, p.is_default, v.state, v.revision,
              (SELECT count(*)::int FROM memberships.plan_offers o WHERE o.plan_version_id = v.id) AS offers
         FROM memberships.programs g
         JOIN memberships.plans p ON p.program_id = g.id
         JOIN memberships.plan_versions v ON v.plan_id = p.id
        WHERE g.market_id = $1 AND g.key = 'buyer-club' ORDER BY p.rank`,
      [market.marketId],
    );
    const draft = { status: 'off', state: 'draft', revision: 1 };
    expect(rows).toEqual([
      { ...draft, key: 'bronze', rank: 1, is_default: true, offers: 0 },
      { ...draft, key: 'silver', rank: 2, is_default: false, offers: 0 },
      { ...draft, key: 'gold', rank: 3, is_default: false, offers: 1 },
    ]);
  });

  it("copies a seller's plan once, and an admin's change writes both tables", async () => {
    const sellerId = ids.next<'Seller'>();
    // As an older release writes it.
    await insert('seller_plans', {
      id: ids.next(),
      market_id: market.marketId,
      tenant_id: market.tenantId,
      seller_id: sellerId,
      plan_code: 'pro',
      version: 1,
      reason: 'Pilot',
      changed_at: T0.toString(),
      changed_by_account_id: ids.next(),
    });
    const move = () => new MoveSellerPlans(gate, deps).execute(system(), {});
    // Two at once: one writes the seller, the other finds it written.
    const runs = await Promise.all([move(), move()]);
    expect(runs.every((run) => run.ok)).toBe(true);
    expect(await move()).toEqual(ok({ moved: 0 }));
    expect(await rowsOf('member_sources', sellerId)).toMatchObject([
      { kind: 'admin', plan_version_id: null, ended_at: null, reason: 'Pilot' },
    ]);
    const context = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'memb-db-abcd',
    );
    const changed = await new ChangeSellerPlan(gate, deps).execute(context, {
      sellerId,
      plan: 'business',
      expectedVersion: 1,
      reason: 'Upgrade',
    });
    expect(changed.ok).toBe(true);
    const sources = await rowsOf('member_sources', sellerId);
    expect(sources.map((row) => row.ended_reason).sort()).toEqual([null, 'replaced'].sort());
    expect(await rowsOf('members', sellerId)).toMatchObject([{ version: 2, source_kind: 'admin' }]);
    expect(await rowsOf('member_changes', sellerId)).toHaveLength(2);
    const facade = facadeOf(gate, deps);
    const benefits = await facade.memberBenefits(system(), { kind: 'seller', sellerId });
    expect(benefits).toMatchObject({
      state: 'known',
      benefits: expect.arrayContaining([
        expect.objectContaining({
          source: { kind: 'plan', plan: expect.objectContaining({ key: 'business' }) as unknown },
        }),
      ]) as unknown,
    });
  });

  it('keeps one level when a buyer is evaluated by several at once', async () => {
    // What build PR 0.4 will do: publish the club's Bronze and Silver, and turn a program on.
    const programId = ids.next<'MembershipProgram'>();
    await db.unitOfWork.run(market, async () => {
      await deps.planBuilder.addProgram(market, {
        id: programId,
        key: 'club-open',
        name: 'Open club',
        audience: 'buyer',
        timeZone: 'Australia/Brisbane',
        status: 'on',
        version: 1,
        createdAt: T0,
        createdBy: null,
      });
      const currency = deps.marketFacts.of(market).currency;
      for (const [index, { key, draft }] of buyerClubPlans(currency).slice(0, 2).entries()) {
        const planId = ids.next<'MembershipPlan'>();
        const { presentation, audience, entryConditions, stayConditions, benefits, lifeCycle } =
          draft;
        await deps.planBuilder.addPlan(market, {
          id: planId,
          programId,
          key,
          rank: index + 1,
          isDefault: index === 0,
          retiredAt: null,
          version: 1,
          createdAt: T0,
          createdBy: null,
        });
        await deps.planBuilder.addPublishedVersion(market, {
          id: ids.next<'MembershipPlanVersion'>(),
          planId,
          number: 1,
          content: {
            presentation,
            audience,
            entryConditions,
            stayConditions,
            benefits,
            lifeCycle,
          },
          publishedAt: T0,
          publishedBy: null,
          offers: [],
          reason: null,
          appliesToMembers: false,
        });
      }
      return ok(null);
    });
    const buyer = ids.next<'Account'>();
    for (let n = 1; n <= 5; n += 1) ledger.buy(T0.add({ hours: 1 }), 1_000_000);
    const runs = await Promise.all(Array.from({ length: 8 }, () => evaluate(buyer)));
    expect(runs.every((run) => run.ok)).toBe(true);
    expect(await rowsOf('member_sources', buyer)).toMatchObject([
      { kind: 'orders', ended_at: null },
    ]);
    expect(await rowsOf('member_changes', buyer)).toHaveLength(1);
    const facade = facadeOf(gate, deps);
    expect(await facade.buyerLevel(system(), buyer)).toMatchObject({
      state: 'known',
      planRef: { key: 'silver' },
      source: 'orders',
    });
    // Another Market does not have the program, so it can write nothing about it.
    expect(await evaluateMember(deps, other, { memberId: buyer, programId })).toEqual(
      err({ code: 'memberships.not-found' }),
    );

    // At its end the level is due, is renewed as a new row, and the old one never changes again.
    const [level] = await rowsOf('member_sources', buyer);
    const end = Temporal.Instant.fromEpochMilliseconds((level!.ends_at as Date).getTime());
    const due = (now: Temporal.Instant) =>
      db.unitOfWork.run(market, async () => ok(await members().due(market, now, T0, null, 1_000)), {
        readOnly: true,
      });
    const key = { memberId: buyer, programId };
    const has = async (now: Temporal.Instant) => {
      const found = await due(now);
      return found.ok && found.value.some((row) => row.memberId === buyer);
    };
    expect(await has(end.subtract({ hours: 1 }))).toBe(false);
    expect(await has(end)).toBe(true);
    const page = await db.unitOfWork.run(
      market,
      async () => ok(await members().due(market, end, T0, key, 1_000)),
      { readOnly: true },
    );
    expect(page.ok && page.value.some((row) => row.memberId === buyer)).toBe(false);
    for (let n = 1; n <= 5; n += 1) ledger.buy(end.subtract({ hours: 24 }), 1_000_000);
    clock.set(end);
    expect(await evaluate(buyer)).toMatchObject({ ok: true });
    clock.set(T0.add({ hours: 2 }));
    expect((await rowsOf('member_sources', buyer)).map((row) => row.ended_reason)).toEqual(
      expect.arrayContaining(['renewed', null]),
    );
    await expect(
      sql.query(`UPDATE memberships.member_sources SET ended_reason = 'expired' WHERE id = $1`, [
        level!.id,
      ]),
    ).rejects.toMatchObject({ code: RESTRICT });

    // The buyer's own card reads the newest change; the other Market sees none.
    const lastChangeIn = (where: typeof market) =>
      db.unitOfWork.run(where, async () => ok(await members().lastChange(where, key)), {
        readOnly: true,
      });
    const older = { id: ids.next(), changed_at: T0.toString(), source_kind: 'admin' };
    await insert('member_changes', {
      ...older,
      market_id: market.marketId,
      tenant_id: market.tenantId,
      program_id: programId,
      member_id: buyer,
      to_plan_id: level!.plan_id,
    });
    const change = await lastChangeIn(market);
    expect(change).toMatchObject({
      ok: true,
      value: { memberId: buyer, programId, to: level!.plan_id, kind: 'orders' },
    });
    expect(change.ok && Temporal.Instant.compare(change.value!.at, T0)).toBe(1);
    expect(await lastChangeIn(other)).toEqual(ok(null));

    const removed = await db.unitOfWork.run(market, async () =>
      ok(await members().removeAllOf(market, buyer)),
    );
    expect(removed.ok && removed.value).toBe(5);
    for (const table of ['members', 'member_sources', 'member_changes']) {
      expect(await rowsOf(table, buyer)).toEqual([]);
    }
  });

  it('reads the ways in that had begun by a moment, ended ones too (marketing PR 6.1)', async () => {
    const memberId = ids.next<'Account'>();
    const at = (hours: number) => T0.add({ hours });
    const grant = await wayIn({
      member_id: memberId,
      ended_at: at(5).toString(),
      ended_reason: 'replaced',
    });
    await insert('member_sources', grant);
    const later = await wayIn({ member_id: memberId, starts_at: at(5).toString() });
    await insert('member_sources', later);
    const key = { programId: grant.program_id as Id<'MembershipProgram'>, memberId };
    const begunBy = async (instant: Temporal.Instant, target = market) => {
      const read = await db.unitOfWork.run(target, async () =>
        ok(await members().sourcesBegunBy(target, key, instant)),
      );
      return read.ok ? read.value.map(({ id, endedAt }) => [id, endedAt?.toString()]).sort() : null;
    };
    const first = [grant.id, at(5).toString()];
    expect(await begunBy(at(0).subtract({ seconds: 1 }))).toEqual([]);
    expect(await begunBy(at(0))).toEqual([first]);
    expect(await begunBy(at(5))).toEqual([first, [later.id, undefined]].sort());
    expect(await begunBy(at(5), other)).toEqual([]);
  });

  it('refuses a way in that cannot be, a second open one, and a half-ended one', async () => {
    const good = await wayIn();
    await insert('member_sources', good);
    const refused = async (more: Record<string, unknown>, code: string) =>
      expect(insert('member_sources', await wayIn(more))).rejects.toMatchObject({ code });
    await refused({ member_id: good.member_id }, UNIQUE);
    await refused({ kind: 'gift' }, CHECK);
    await refused({ kind: 'orders' }, CHECK);
    await refused({ ends_at: T0.toString() }, CHECK);
    await refused({ reason: ' ' }, CHECK);
    await refused({ ended_at: T0.toString() }, CHECK);
    await refused({ ended_reason: 'expired' }, CHECK);
    await refused({ market_id: other.marketId }, '23503');
    // Several passes may wait in a row.
    for (let n = 0; n < 2; n += 1) {
      await insert('member_sources', await wayIn({ member_id: good.member_id, kind: 'pass' }));
    }
    await expect(
      sql.query(`UPDATE memberships.member_sources SET plan_id = $1 WHERE id = $2`, [
        ids.next(),
        good.id,
      ]),
    ).rejects.toMatchObject({ code: DENIED });
  });

  it('gives months taken with points once, however many ask at once (marketing PR 6.3)', async () => {
    const accountId = ids.next<'Account'>();
    // The program that the test of "several at once" opened, with its published Silver.
    const { rows } = await sql.query<{ id: Id<'MembershipPlan'> }>(
      `SELECT p.id FROM memberships.plans p
         JOIN memberships.programs g ON g.id = p.program_id
        WHERE g.market_id = $1 AND g.key = 'club-open' AND p.key = 'silver'`,
      [market.marketId],
    );
    const planId = rows[0]!.id;
    const unread = () => Promise.reject(new Error('not asked here'));
    const counting: CountingDependencies = {
      ...deps,
      // The shared ledger's orders earn Silver by themselves.
      purchases: new PurchaseLedger(),
      marketFacts: {
        of: (on) => deps.marketFacts.of(on),
        taxConfirmed: () => Promise.resolve(true),
      },
      counted: new PrismaCountedOrdersRepository(db.service),
      peers: {
        purchases: { one: unread, page: unread },
        accounts: { existing: (_c, accountIds) => Promise.resolve(new Set(accountIds)) },
      },
    };
    const order = {
      redemptionId: ids.next<'LoyaltyRedemption'>(),
      accountId,
      planId,
      months: 1,
      freeDeliveriesPerMonth: 1,
      requestedAt: clock.now(),
    };
    const give = (more: Partial<typeof order> = {}) =>
      new GivePlanMonths(gate, counting).execute(system(), { ...order, ...more });
    const same = await Promise.all([give(), give(), give()]);
    const [source] = await rowsOf('member_sources', accountId);
    expect(source).toMatchObject({
      kind: 'points',
      redemption_id: order.redemptionId,
      free_deliveries_per_month: 1,
      ended_at: null,
    });
    expect(await rowsOf('member_sources', accountId)).toHaveLength(1);
    expect(same).toEqual([1, 2, 3].map(() => ok({ sourceId: source!.id })));
    expect(await rowsOf('members', accountId)).toMatchObject([
      { source_kind: 'points', plan_id: planId },
    ]);
    expect(await rowsOf('member_changes', accountId)).toMatchObject([{ source_kind: 'points' }]);

    // Two redemptions at once: one gives, the other is refused for good.
    const buyer = ids.next<'Account'>();
    const two = await Promise.all(
      [1, 2].map(() => give({ accountId: buyer, redemptionId: ids.next<'LoyaltyRedemption'>() })),
    );
    expect(two.filter((one) => one.ok)).toHaveLength(1);
    expect(two).toContainEqual(err({ retry: false, code: 'memberships.has-as-much' }));
    expect(await rowsOf('member_sources', buyer)).toHaveLength(1);
  });

  it('refuses months with points that cannot be (CHECKs, one per redemption)', async () => {
    const { plan_id } = await wayIn();
    const { rows } = await sql.query<{ id: string }>(
      `SELECT id FROM memberships.plan_versions WHERE plan_id = $1 LIMIT 1`,
      [plan_id],
    );
    const points = {
      kind: 'points',
      plan_version_id: rows[0]!.id,
      ends_at: T0.add({ hours: 24 }).toString(),
      redemption_id: ids.next(),
      free_deliveries_per_month: 0,
    };
    await insert('member_sources', await wayIn(points));
    const refused = async (more: Record<string, unknown>, code = CHECK) =>
      expect(
        insert('member_sources', await wayIn({ ...points, redemption_id: ids.next(), ...more })),
      ).rejects.toMatchObject({ code });
    await refused({ redemption_id: points.redemption_id }, UNIQUE);
    await refused({ redemption_id: null });
    await refused({ ends_at: null });
    await refused({ plan_version_id: null });
    await refused({ free_deliveries_per_month: -1 });
    await refused({ free_deliveries_per_month: 101 });
    await refused({ kind: 'pass' });
    await refused({ kind: 'pass', redemption_id: null });
  });

  it('never edits the history of plan changes, not even for the owner of the table', async () => {
    const { program_id, plan_id } = await wayIn();
    const change = {
      id: ids.next(),
      market_id: market.marketId,
      tenant_id: market.tenantId,
      program_id,
      member_id: ids.next(),
      to_plan_id: plan_id,
      source_kind: 'admin',
      changed_at: T0.toString(),
    };
    await insert('member_changes', change);
    await expect(
      insert('member_changes', { ...change, id: ids.next(), from_plan_id: plan_id }),
    ).rejects.toMatchObject({ code: CHECK });
    const update = 'UPDATE memberships.member_changes SET changed_at = now() WHERE id = $1';
    await expect(sql.query(update, [change.id])).rejects.toMatchObject({ code: DENIED });
    const owner = new Client({ connectionString: ownerUrl() });
    await owner.connect();
    try {
      await expect(owner.query(update, [change.id])).rejects.toMatchObject({ code: RESTRICT });
    } finally {
      await owner.end();
    }
  });
});

// Publishing (build PR 0.4), in a program of its own beside the seeded ones.
describe.each(TEST_MARKETS)('publishing plans in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const now = T0.add({ hours: 3 });
  const clock = new FixedClock(now);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const zone = markets.get(market.marketId).timezone;
  const CUTOUTS = { cutoutMode: 'manual', whenLimitReached: 'no-cutout' };
  let db: Persistence;
  let sql: Client;
  let deps: PublishingDependencies;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  beforeEach(() => {
    clock.set(now);
    deps = {
      unitOfWork: db.unitOfWork,
      memberships: new PrismaMembershipsRepository(db.service),
      members: new PrismaMembersRepository(db.service),
      purchases: new PurchaseLedger(),
      planBuilder: new PrismaPlanBuilderRepository(db.service, ids),
      schedules: new PrismaPlanSchedulesRepository(db.service),
      notice: { days: () => Promise.resolve(45) },
      review: {
        openReview: () => Promise.resolve(ok(null)),
        closeReview: () => Promise.reject(new Error('not used')),
        areaPolicy: () => Promise.resolve({ enabled: true, risk: 'high' }),
      },
      marketFacts: new ConfigMarketFacts(markets, new FakeTaxTopics()),
      sellers: { storeNames: () => Promise.resolve(new Map()) },
      audit: { record: () => Promise.resolve() },
      liveAdmin: { holds: () => Promise.resolve(false) },
      stepUp: {
        consume: () => Promise.resolve(ok({ sessionId: ids.next<'Session'>(), verifiedAt: T0 })),
      },
      ids,
      clock,
    };
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const admin = (target = market) =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'memb-db-abcd',
    );
  const system = () => testCallContext(market, 'system');
  const must = <T>(result: Result<T, { readonly code: string }>): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const invite = { kind: 'invite', price: null, months: 1, trialDays: 0, capacity: 5 } as const;
  const gives = (cutoutsPerMonth: number, offers: readonly PlanOffer[] = []) => ({
    ...plainContent('Basic', [
      { key: 'catalog.photo-studio', value: { ...CUTOUTS, cutoutsPerMonth } },
    ]),
    offers,
  });
  let programs = 0;
  /** A new program with one plan and its first draft. */
  const newPlan = async (content: DraftContent) => {
    programs += 1;
    const { program } = must(
      await new CreateProgram(gate, deps).execute(admin(), {
        key: `publish-${programs}`,
        name: 'Publish',
        audience: 'seller',
      }),
    );
    const plan = must(
      await new CreatePlan(gate, deps).execute(admin(), {
        programId: program.id,
        key: 'basic',
        name: 'Basic',
      }),
    );
    await draft(plan.id, 1, content);
    return { program, planId: plan.id };
  };
  const draft = async (planId: Id<'MembershipPlan'>, version: number, content: DraftContent) =>
    must(await new SavePlanDraft(gate, deps).execute(admin(), { planId, version, content })).draft!
      .revision;
  const publish = (planId: string, draftVersion: number, more: Record<string, unknown> = {}) =>
    new PublishPlan(gate, deps).execute(admin(), { planId, draftVersion, reason: 'Go', ...more });
  const versions = async (planId: string) =>
    (
      await sql.query<{ id: string; state: string; number: number | null; offers: number }>(
        `SELECT v.id, v.state, v.number,
                (SELECT count(*)::int FROM memberships.plan_offers o WHERE o.plan_version_id = v.id) AS offers
           FROM memberships.plan_versions v WHERE v.market_id = $1 AND v.plan_id = $2
          ORDER BY v.number NULLS LAST`,
        [market.marketId, planId],
      )
    ).rows;
  const local = (at: Temporal.Instant) =>
    at.toZonedDateTimeISO(zone).toPlainDateTime().toString({ smallestUnit: 'minute' });
  const run = () => new RunPlanSchedules(gate, deps).execute(system(), {});

  it('publishes a draft once, however many admins send it at once', async () => {
    const { planId } = await newPlan(gives(10, [invite]));
    const runs = await Promise.all([publish(planId, 2), publish(planId, 2), publish(planId, 2)]);
    expect(runs.filter((result) => result.ok)).toHaveLength(1);
    for (const result of runs) {
      if (!result.ok) expect(result.error.code).toBe('memberships.conflict');
    }
    expect(await versions(planId)).toMatchObject([{ state: 'published', number: 1, offers: 1 }]);
    const [version] = await versions(planId);
    expect(
      await new RestorePlanVersion(gate, deps).execute(admin(other), {
        versionId: version!.id,
        draftVersion: 0,
      }),
    ).toEqual(err({ code: 'memberships.not-found' }));
  });

  it('starts and ends a schedule once with two workers, and brings the offers back', async () => {
    const { planId } = await newPlan(gives(10, [invite]));
    must(await publish(planId, 2));
    const seen = await draft(planId, 0, gives(20));
    const start = now.add({ hours: 24 });
    const end = start.add({ hours: 48 });
    must(await publish(planId, seen, { startsAt: local(start), endsAt: local(end) }));
    expect((await versions(planId)).map((v) => v.state)).toEqual(['published', 'scheduled']);
    // The frozen version keeps its content, whoever asks.
    const frozen = (await versions(planId))[1]!;
    await expect(
      sql.query(`UPDATE memberships.plan_versions SET benefits = '[]' WHERE id = $1`, [frozen.id]),
    ).rejects.toMatchObject({ code: RESTRICT });
    clock.set(end.subtract({ hours: 1 }));
    await Promise.all([run(), run()]);
    expect((await versions(planId)).map((v) => v.number)).toEqual([1, 2]);
    clock.set(end);
    await Promise.all([run(), run()]);
    must(await run());
    expect(await versions(planId)).toMatchObject([
      { number: 1, offers: 1 },
      { number: 2, offers: 0 },
      { number: 3, offers: 1 },
    ]);
    const { rows } = await sql.query<{ id: string }>(
      'SELECT id, state, outcome, published_number, notice_days FROM memberships.plan_schedules WHERE plan_id = $1',
      [planId],
    );
    // With the days of notice it was decided with.
    expect(rows).toMatchObject([
      { state: 'closed', outcome: 'returned', published_number: 2, notice_days: 45 },
    ]);
    await expect(
      sql.query(`UPDATE memberships.plan_schedules SET outcome = 'cancelled' WHERE id = $1`, [
        rows[0]!.id,
      ]),
    ).rejects.toMatchObject({ code: RESTRICT });
    await expect(
      sql.query('DELETE FROM memberships.plan_schedules WHERE id = $1', [rows[0]!.id]),
    ).rejects.toMatchObject({ code: DENIED });
  });

  it('sets a cancelled version aside when the plan has a newer draft', async () => {
    const { planId } = await newPlan(gives(10));
    const { schedule } = must(
      await publish(planId, 2, { startsAt: local(now.add({ hours: 24 })) }),
    );
    await draft(planId, 0, gives(20));
    const cancel = await new CancelPlanSchedule(gate, deps).execute(admin(), {
      planId,
      scheduleId: schedule!.id,
    });
    expect(cancel.ok).toBe(true);
    expect((await versions(planId)).map((v) => v.state).sort()).toEqual(['discarded', 'draft']);
  });

  it('never has a program on with a version that does not work', async () => {
    const planned: DraftContent = {
      ...plainContent('Basic', [{ key: 'commission.rate', value: { rateBps: 1_500 } }]),
      offers: [],
    };
    for (let n = 0; n < 4; n += 1) {
      const { program, planId } = await newPlan(gives(10));
      must(await publish(planId, 2));
      const seen = await draft(planId, 0, planned);
      // One admin publishes a benefit that is not built while another turns the program on.
      const [published, on] = await Promise.all([
        publish(planId, seen),
        new ChangeProgramStatus(gate, deps).execute(admin(), {
          programId: program.id,
          status: 'on',
          version: 1,
          reason: 'Open',
        }),
      ]);
      expect([published.ok, on.ok].filter(Boolean)).toHaveLength(1);
      const { rows } = await sql.query<{ status: string }>(
        'SELECT status FROM memberships.programs WHERE id = $1',
        [program.id],
      );
      const works = (await versions(planId)).filter((v) => v.number !== null).length === 1;
      expect(rows[0]!.status === 'on').toBe(works);
    }
  });

  it('saves a draft of another Market nowhere, and refuses two open schedules (index)', async () => {
    const { planId } = await newPlan(gives(10));
    expect(
      await new SavePlanDraft(gate, deps).execute(admin(other), {
        planId,
        version: 2,
        content: gives(5),
      }),
    ).toEqual(err({ code: 'memberships.not-found' }));
    must(await publish(planId, 2, { startsAt: local(now.add({ hours: 24 })) }));
    await expect(
      sql.query(
        `INSERT INTO memberships.plan_schedules
         SELECT $1, market_id, tenant_id, plan_id, plan_version_id, base_number, starts_at, ends_at, reason,
                applies_to_members, state, outcome, published_number, version, created_at,
                created_by_account_id, updated_at, updated_by_account_id
           FROM memberships.plan_schedules WHERE plan_id = $2`,
        [ids.next(), planId],
      ),
    ).rejects.toMatchObject({ code: UNIQUE });
  });
});

describe.each(TEST_MARKETS)('the Members list store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0.add({ hours: 3 }));
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const programId = ids.next<'MembershipProgram'>();
  const plans = { bronze: ids.next<'MembershipPlan'>(), silver: ids.next<'MembershipPlan'>() };
  let db: Persistence;
  let sql: Client;
  let deps: MembersDependencies;
  let proposed: number;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    const held = { execute: () => Promise.resolve({ ok: true }) };
    deps = {
      unitOfWork: db.unitOfWork,
      liveAdmin: { holds: () => Promise.resolve(false) },
      memberships: new PrismaMembershipsRepository(db.service),
      members: new PrismaMembersRepository(db.service),
      purchases: new PurchaseLedger(),
      planBuilder: new PrismaPlanBuilderRepository(db.service, ids),
      marketFacts: new ConfigMarketFacts(markets, new FakeTaxTopics()),
      sellers: { storeNames: () => Promise.resolve(new Map()) },
      audit: { record: () => Promise.resolve() },
      stepUp: {
        consume: () => Promise.resolve(ok({ sessionId: ids.next<'Session'>(), verifiedAt: T0 })),
      },
      ids,
      clock,
      list: new PrismaMemberListReader(db.service),
      moves: new PrismaMemberMovesRepository(db.service),
      buyers: {
        names: (_c, accounts) =>
          Promise.resolve(
            new Map(accounts.map((account) => [account, { displayName: null, email: 'x@x.test' }])),
          ),
        search: () => Promise.resolve({ ids: [], capped: false }),
      },
      storeSearch: { search: () => Promise.resolve({ ids: [], capped: false }) },
      proposer: {
        proposeChange: () => {
          proposed += 1;
          return Promise.resolve(
            ok({ id: ids.next<'SystemRequest'>(), number: proposed } as never),
          );
        },
      },
      probes: { 'memberships.member.grant': held, 'memberships.plan.manage': held },
      sheetWriter: new ExceljsSheetWriter(),
    };
    await db.unitOfWork.run(market, async () => {
      await deps.planBuilder.addProgram(market, {
        id: programId,
        key: 'club-list',
        name: 'List club',
        audience: 'buyer',
        timeZone: 'Australia/Brisbane',
        status: 'on',
        version: 1,
        createdAt: T0,
        createdBy: null,
      });
      const drafts = buyerClubPlans(deps.marketFacts.of(market).currency);
      for (const [index, key] of (['bronze', 'silver'] as const).entries()) {
        const { presentation, audience, entryConditions, stayConditions, benefits, lifeCycle } =
          drafts[index]!.draft;
        await deps.planBuilder.addPlan(market, {
          id: plans[key],
          programId,
          key,
          rank: index + 1,
          isDefault: index === 0,
          retiredAt: null,
          version: 1,
          createdAt: T0,
          createdBy: null,
        });
        await deps.planBuilder.addPublishedVersion(market, {
          id: ids.next<'MembershipPlanVersion'>(),
          planId: plans[key],
          number: 1,
          content: {
            presentation,
            audience,
            entryConditions,
            stayConditions,
            benefits,
            lifeCycle,
          },
          publishedAt: T0,
          publishedBy: null,
          offers: [],
          reason: null,
          appliesToMembers: false,
        });
      }
      return ok(null);
    });
  });
  beforeEach(() => {
    proposed = 0;
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const admin = (accountId = ids.next<'Account'>(), target = market) =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population: 'admin',
        accountId,
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'memb-db-abcd',
    );
  const buyers = (count: number) => Array.from({ length: count }, () => ids.next<'Account'>());
  const asked = { planId: plans.silver, until: '2027-01-31', reason: 'Goodwill' };
  const move = (context: CallContext, memberIds: readonly string[]) =>
    new MoveMembers(gate, deps).execute(context, { ...asked, memberIds });
  const list = async (query: object, context = admin()) => {
    const page = await new ListMembers(gate, deps).execute(context, { programId, ...query });
    if (!page.ok) throw new Error(page.error.code);
    return page.value;
  };

  it('counts requests at once against one daily limit, and files what is over it', async () => {
    const accountId = ids.next<'Account'>();
    const answers = await Promise.all(
      Array.from({ length: 6 }, () => move(admin(accountId), buyers(4))),
    );
    // 24 members in 6 moves of 4: five moves fit in 20, whichever they are.
    const moved = answers.map((answer) => (answer.ok ? answer.value.moved : -1)).sort();
    expect(moved).toEqual([0, 4, 4, 4, 4, 4]);
    expect(proposed).toBe(1);
    const { rows } = await sql.query(
      'SELECT members FROM memberships.grant_days WHERE market_id = $1 AND admin_account_id = $2',
      [market.marketId, accountId],
    );
    expect(rows).toEqual([{ members: 20 }]);
  });

  it('gives a buyer named in two moves at once one grant', async () => {
    const same = buyers(3);
    const answers = await Promise.all([move(admin(), same), move(admin(), [...same].reverse())]);
    expect(answers.filter((answer) => answer.ok)).toHaveLength(1);
    const { rows } = await sql.query(
      `SELECT count(*)::int AS open FROM memberships.member_sources
        WHERE market_id = $1 AND member_id = ANY($2) AND ended_at IS NULL`,
      [market.marketId, same],
    );
    expect(rows).toEqual([{ open: 3 }]);
  });

  it('undoes a move once when two admins undo it at once, and keeps it from another Market', async () => {
    const moved = await move(admin(), buyers(2));
    const moveId = moved.ok ? moved.value.moveId : null;
    const undo = (context = admin()) => new UndoMemberMove(gate, deps).execute(context, { moveId });
    expect(await undo(admin(undefined, other))).toEqual(err({ code: 'memberships.not-found' }));
    const answers = await Promise.all([undo(), undo()]);
    expect(answers.filter((answer) => answer.ok)).toEqual([ok({ undone: 2, left: 0 })]);
    expect(answers.find((answer) => !answer.ok)).toEqual(err({ code: 'memberships.move-undone' }));
  });

  it('counts who is on a plan now among the ids asked for, in its own Market', async () => {
    const [a, b, c] = buyers(3);
    await move(admin(), [a!, b!, c!]);
    const count = (of = market) =>
      db.unitOfWork.run(of, async () =>
        ok(await deps.list.onPlans(of, [a!, b!, c!, ...buyers(2)])),
      );
    expect(await count()).toEqual(ok(new Map([[plans.silver, 3]])));
    await sql.query(
      `UPDATE memberships.members SET paused_at = now(), paused_by_account_id = $3, pause_reason = 'x',
              plan_id = NULL, source_kind = NULL, plan_since = NULL, until = NULL
        WHERE market_id = $1 AND member_id = $2`,
      [market.marketId, c, ids.next<'Account'>()],
    );
    expect(await count()).toEqual(ok(new Map([[plans.silver, 2]])));
    expect(await count(other)).toEqual(ok(new Map()));
  });

  it('filters, sorts and counts on the stored rows, and forgets an erased buyer', async () => {
    const [a, b, c] = buyers(3);
    await move(admin(), [a!, b!, c!]);
    const spend = (memberId: string, minor: number, orders: number) =>
      sql.query(
        `UPDATE memberships.members SET spend_minor = $3, spend_orders = $4, spend_days = 90
          WHERE market_id = $1 AND member_id = $2`,
        [market.marketId, memberId, minor, orders],
      );
    await spend(a!, 500, 9);
    await spend(b!, 9_000, 2);
    const mine = async (query: object) =>
      (await list({ pageSize: 100, ...query })).items
        .map((row) => row.memberId)
        .filter((id) => [a, b, c].includes(id as never));
    expect(await mine({ sort: 'spend', direction: 'desc' })).toEqual([b, a, c]);
    expect(await mine({ sort: 'spend', direction: 'asc' })).toEqual([a, b, c]);
    expect(await mine({ sort: 'orders', direction: 'desc', minSpend: '500' })).toEqual([a, b]);
    expect(await mine({ maxSpend: '500' })).toEqual([a]);
    expect(await mine({ view: 'paused' })).toEqual([]);
    expect(await mine({ planId: plans.silver, source: 'admin', q: c })).toEqual([c]);
    expect(await mine({ untilFrom: '2027-02-01T00:00:00Z' })).toEqual([]);

    const pause = await new PauseMember(gate, deps).execute(admin(), {
      memberId: c,
      programId,
      paused: true,
      reason: 'Abuse',
    });
    expect(pause).toEqual(ok({ paused: true }));
    expect(await mine({ view: 'paused' })).toEqual([c]);
    expect(await mine({ source: 'none' })).toEqual([c]);
    expect((await list({})).counts.paused).toBeGreaterThanOrEqual(1);
    expect((await list({}, admin(undefined, other))).items).toEqual([]);

    await db.unitOfWork.run(market, async () => ok(await deps.members.removeAllOf(market, a!)));
    const { rows } = await sql.query(
      'SELECT 1 FROM memberships.member_move_items WHERE market_id = $1 AND member_id = $2',
      [market.marketId, a],
    );
    expect(rows).toEqual([]);
  });

  it('refuses a paused member with a plan, half a spend, and the change of a move (CHECKs, grants)', async () => {
    const [buyer] = buyers(1);
    await move(admin(), [buyer!]);
    const update = (set: string) =>
      sql.query(`UPDATE memberships.members SET ${set} WHERE market_id = $1 AND member_id = $2`, [
        market.marketId,
        buyer,
      ]);
    await expect(
      update(`paused_at = now(), paused_by_account_id = '${ids.next()}', pause_reason = 'x'`),
    ).rejects.toMatchObject({ code: CHECK });
    await expect(update('spend_minor = 5')).rejects.toMatchObject({ code: CHECK });
    for (const statement of [
      "UPDATE memberships.member_moves SET reason = 'x'",
      'DELETE FROM memberships.member_moves',
      'UPDATE memberships.member_move_items SET source_id = source_id',
      'DELETE FROM memberships.grant_days',
    ]) {
      await expect(sql.query(statement)).rejects.toMatchObject({ code: DENIED });
    }
  });
});
