import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { MembershipsDependencies } from '../../src/modules/memberships/application/memberships-dependencies';
import { ChangePlanEntitlement } from '../../src/modules/memberships/application/use-cases/change-plan-entitlement.use-case';
import { ChangeSellerPlan } from '../../src/modules/memberships/application/use-cases/change-seller-plan.use-case';
import { EndOverride } from '../../src/modules/memberships/application/use-cases/end-override.use-case';
import { GrantOverride } from '../../src/modules/memberships/application/use-cases/grant-override.use-case';
import { ListOpenOverrides } from '../../src/modules/memberships/application/use-cases/list-open-overrides.use-case';
import { ReadOwnEntitlements } from '../../src/modules/memberships/application/use-cases/read-own-entitlements.use-case';
import { ReadSellerEntitlements } from '../../src/modules/memberships/application/use-cases/read-seller-entitlements.use-case';
import type { AssistantSellerEntitlement } from '../../src/modules/memberships/domain/entitlements';
import { PrismaMembershipsRepository } from '../../src/modules/memberships/infrastructure/prisma-memberships.repository';
import { MembershipsFacadeImplementation } from '../../src/modules/memberships/presentation/memberships.facade';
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
import { testDatabaseUrl } from './test-database';

// Membership M1 as the application role, in both Market fixtures (seller assistant build phase
// M): the real use cases on the real unit of work write a plan's entitlement, a seller's plan and an
// override, and the single entitlement answer reads them, never across Markets. Two concurrent
// grants for one seller leave one open override. The CHECKs refuse an empty reason, an end before
// the grant and a half-ended row; the trigger keeps an ended override from changing; the grants
// allow no DELETE. Only this file writes the memberships tables.

const T0 = Temporal.Instant.from('2026-12-07T09:00:00Z');
const CHECK = '23514';
const RESTRICT = '23001';
const DENIED = '42501';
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
      // Every seller id is known in its Market: the name is the id.
      sellers: {
        storeNames: (_c, sellerIds) => Promise.resolve(new Map(sellerIds.map((s) => [s, s]))),
      },
      audit: { record: () => Promise.resolve() },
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
  const facade = () =>
    new MembershipsFacadeImplementation(
      new ReadOwnEntitlements(gate, deps),
      new ReadSellerEntitlements(gate, deps),
    );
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
