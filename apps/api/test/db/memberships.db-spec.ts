import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { facadeOf } from '../support/memberships-facade';
import type { MembershipsDependencies } from '../../src/modules/memberships/application/memberships-dependencies';
import { ChangePlanEntitlement } from '../../src/modules/memberships/application/use-cases/change-plan-entitlement.use-case';
import { ChangeSellerPlan } from '../../src/modules/memberships/application/use-cases/change-seller-plan.use-case';
import { EndOverride } from '../../src/modules/memberships/application/use-cases/end-override.use-case';
import { GrantOverride } from '../../src/modules/memberships/application/use-cases/grant-override.use-case';
import { ListOpenOverrides } from '../../src/modules/memberships/application/use-cases/list-open-overrides.use-case';
import { CreatePlan } from '../../src/modules/memberships/application/use-cases/create-plan.use-case';
import { CreateProgram } from '../../src/modules/memberships/application/use-cases/create-program.use-case';
import { ListPrograms } from '../../src/modules/memberships/application/use-cases/list-programs.use-case';
import { SavePlanDraft } from '../../src/modules/memberships/application/use-cases/save-plan-draft.use-case';
import { ViewProgram } from '../../src/modules/memberships/application/use-cases/view-program.use-case';
import { SeedSellerPlans } from '../../src/modules/memberships/application/use-cases/seed-seller-plans.use-case';
import type { AssistantSellerEntitlement } from '../../src/modules/memberships/domain/entitlements';
import { ConfigMarketFacts } from '../../src/modules/memberships/infrastructure/config-market-facts';
import { PrismaMembershipsRepository } from '../../src/modules/memberships/infrastructure/prisma-memberships.repository';
import { PrismaPlanBuilderRepository } from '../../src/modules/memberships/infrastructure/prisma-plan-builder.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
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

// Membership M1 as the application role, in both Market fixtures (seller assistant build phase
// M): the real use cases on the real unit of work write a plan's entitlement, a seller's plan and an
// override, and the single entitlement answer reads them, never across Markets. Two concurrent
// grants for one seller leave one open override. The CHECKs refuse an empty reason, an end before
// the grant and a half-ended row; the trigger keeps an ended override from changing; the grants
// allow no DELETE. The Markets' plans are not seeded in the first block (the old tables answer); the
// second block seeds them. Only this file writes the memberships tables.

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
      planBuilder: new PrismaPlanBuilderRepository(db.service, ids),
      marketFacts: new ConfigMarketFacts(markets),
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

  it('writes a plan entitlement and a seller plan, and answers from them within the Market only', async () => {
    const sellerId = ids.next<'Seller'>();
    const set = await new ChangePlanEntitlement(gate, deps).execute(admin(market), {
      plan: 'pro',
      entitlementKey: 'assistant.seller',
      expectedVersion: 0,
      value: PRO,
    });
    expect(set).toMatchObject({ ok: true, value: { version: 1, value: PRO } });
    expect(
      await new ChangePlanEntitlement(gate, deps).execute(admin(market), {
        plan: 'pro',
        entitlementKey: 'assistant.seller',
        expectedVersion: 0,
        value: PRO,
      }),
    ).toEqual({ ok: false, error: { code: 'memberships.conflict' } });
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
    const row = await sql.query<{ version: number }>(
      `SELECT version FROM memberships.plan_entitlements
        WHERE market_id = $1 AND plan_code = 'business' AND entitlement_key = 'catalog.photo-studio'`,
      [market.marketId],
    );
    const seen = row.rows[0]?.version ?? 0;
    const OWN = { cutoutMode: 'automatic', cutoutsPerMonth: 1234, whenLimitReached: 'no-cutout' };
    expect(
      await new ChangePlanEntitlement(gate, deps).execute(admin(market), {
        plan: 'business',
        entitlementKey: 'catalog.photo-studio',
        expectedVersion: seen,
        value: OWN,
      }),
    ).toMatchObject({ ok: true, value: { version: seen + 1, value: OWN, isDefault: false } });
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
      planBuilder: new PrismaPlanBuilderRepository(db.service, ids),
      marketFacts: new ConfigMarketFacts(markets),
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
    const migration = (file: string) =>
      readFileSync(
        join(REPO_ROOT, 'prisma/migrations/20261225020200_memberships_plan_builder', file),
        'utf8',
      );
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
      await owner.query(migration('down.sql'));
      expect(await old()).toEqual(before);
      await owner.query(migration('migration.sql'));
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

  it('publishes two changes of one plan at once as two versions, and loses neither', async () => {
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
    const change = async (entitlementKey: string, value: unknown) => {
      const { rows } = await sql.query<{ version: number }>(
        `SELECT version FROM memberships.plan_entitlements
          WHERE market_id = $1 AND plan_code = 'business' AND entitlement_key = $2`,
        [market.marketId, entitlementKey],
      );
      return new ChangePlanEntitlement(gate, deps).execute(admin, {
        plan: 'business',
        entitlementKey,
        expectedVersion: rows[0]?.version ?? 0,
        value,
      });
    };
    const photo = { cutoutMode: 'automatic', cutoutsPerMonth: 42, whenLimitReached: 'no-cutout' };
    const results = await Promise.all([
      change('assistant.seller', PRO),
      change('catalog.photo-studio', photo),
    ]);
    expect(results).toMatchObject([{ ok: true }, { ok: true }]);
    const { rows } = await sql.query<{ number: number; benefits: unknown }>(
      `SELECT number, benefits FROM memberships.plan_versions
        WHERE market_id = $1 AND plan_id = $2 ORDER BY number`,
      [market.marketId, await planId('business')],
    );
    expect(rows.map((row) => row.number)).toEqual([1, 2, 3]);
    expect(rows[2]!.benefits).toEqual(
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
    // Publishing a draft and removing one come with a later grant.
    await expect(
      sql.query(`UPDATE memberships.plan_versions SET state = 'published' WHERE id = $1`, [draft]),
    ).rejects.toMatchObject({ code: DENIED });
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
      key: 'buyer-club',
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
      'buyer-club',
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
