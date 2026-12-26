import { randomBytes, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok, Temporal, type Id } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { ExportMapSellers } from '../../src/modules/dashboard/application/use-cases/export-map-sellers.use-case';
import { ListMapSellers } from '../../src/modules/dashboard/application/use-cases/list-map-sellers.use-case';
import { ViewSellerMapTotals } from '../../src/modules/dashboard/application/use-cases/view-seller-map-totals.use-case';
import { SeedRoles } from '../../src/modules/identity/application/use-cases/seed-roles.use-case';
import {
  SELLER_ACCESS_CONTRACT,
  type SellerAccessContract,
} from '../../src/modules/identity/contracts/seller-access.contract';
import { SELLERS_FACADE, type SellersFacade } from '../../src/modules/sellers';
import { PrismaSellerMapReader } from '../../src/modules/sellers/infrastructure/prisma-seller-map.reader';
import { createTestApp } from '../support/test-app';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The seller map on PostgreSQL (seller map PR 2, ADR-0074), for both Market fixtures, as the
// application role: identity's bulk access states and the bulk reads of `sellers`, then the facade
// with the real gate, roles and audit log. Other files add sellers to the same Markets meanwhile, so
// each case looks at its own sellers only.

const T0 = Temporal.Instant.from('2026-12-01T00:00:00Z');
const PASSWORD_HASH = '$argon2id$v=19$m=65536,t=3,p=1$c2FsdHNhbHRzYWx0c2FsdA$dGFn';
const later = (minutes: number) => T0.add({ minutes });
const HERE: Record<string, string> = { AU: '4113', ZZ: '1000001' };
/** Postcodes only one test here uses. */
const ALONE: Record<string, string> = { AU: '4825', ZZ: '1000002' };
const newId = <T extends string>(): Id<T> =>
  `01990000-0000-7000-8000-${randomBytes(6).toString('hex')}` as Id<T>;

describe.each(TEST_MARKETS)('the seller map in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const here = HERE[code]!;
  const there = HERE[other.marketId]!;
  let app: NestExpressApplication;
  let sql: Client;
  let owner: Client;
  let db: Persistence;
  let reader: PrismaSellerMapReader;
  let sellers: SellersFacade;
  let access: SellerAccessContract;
  let logs: jest.SpyInstance[];

  beforeAll(async () => {
    ({ app } = await createTestApp({ env: { DATABASE_URL: testDatabaseUrl() } }));
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
    db = createPersistence();
    reader = new PrismaSellerMapReader(db.service);
    sellers = app.get(SELLERS_FACADE, { strict: false });
    access = app.get(SELLER_ACCESS_CONTRACT, { strict: false });
    await app
      .get(SeedRoles)
      .execute(testCallContext(market, 'system', `db-seller-map-${randomUUID()}`), {});
  });
  afterAll(async () => {
    await db.close();
    await owner.end();
    await sql.end();
    await app.close();
  });
  beforeEach(() => {
    logs = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
  });
  afterEach(() => logs.forEach((spy) => spy.mockRestore()));

  const read = async <T>(work: () => Promise<T>): Promise<T> => {
    const unit = await db.unitOfWork.run(market, async () => ok(await work()), { readOnly: true });
    if (!unit.ok) throw new Error('unreachable');
    return unit.value;
  };

  /** A seller with its access state and file; its name in the file is `Draft <id>`. */
  async function seller(
    state: 'pending' | 'approved' | 'rejected' | 'suspended',
    { target = market, registered = true } = {},
  ): Promise<Id<'Seller'>> {
    const id = newId<'Seller'>();
    const at = T0.toString();
    await owner.query(
      `INSERT INTO identity.seller_access (seller_id, market_id, tenant_id, origin, state,
       state_changed_at, reapply_count, registered_at, version, created_at)
       VALUES ($1, $2, $3, 'self', $4, $5, 0, $6, 1, $5)`,
      [id, target.marketId, target.tenantId, state, at, registered ? at : null],
    );
    await owner.query(
      `INSERT INTO sellers.seller_files (seller_id, market_id, tenant_id, origin,
       approval_required_at_registration, draft_complete, last_changed_at, version, created_at,
       store_name, store_name_key)
       VALUES ($1, $2, $3, 'self', true, false, $4, 1, $4, $5, lower($5))`,
      [id, target.marketId, target.tenantId, at, `Draft ${id.slice(-6)}`],
    );
    return id;
  }

  let revisionNo = 0;
  async function revision(
    sellerId: Id<'Seller'>,
    kind: 'onboarding' | 'identity-change',
    status: 'approved' | 'pending' | 'rejected',
    postcode: string | null,
    target = market,
  ): Promise<void> {
    const id = newId<'BusinessFileRevision'>();
    revisionNo += 1;
    await owner.query(
      `INSERT INTO sellers.business_file_revisions
        (id, market_id, tenant_id, seller_id, kind, revision_no, status, author_kind, author_account_id,
         content_ciphertext, content_schema_version, content_hash, operating_timezone, service_area_code,
         register_outcome, register_mismatches, created_at, status_changed_at, decided_at, operating_postcode)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'seller', $8, $9, 1, $10, 'Australia/Brisbane', 'open',
               'not-performed', '{}', $11, $11, $12, $13)`,
      [
        id,
        target.marketId,
        target.tenantId,
        sellerId,
        kind,
        revisionNo,
        status,
        newId<'Account'>(),
        `v1.${'A'.repeat(77)}`,
        `hmac-sha256:${randomBytes(32).toString('hex')}`,
        later(5).toString(),
        status === 'pending' ? null : later(5).toString(),
        postcode,
      ],
    );
    if (status === 'approved') {
      await owner.query(
        `UPDATE sellers.seller_files SET approved_revision_id = $2, public_store_name = $3
         WHERE seller_id = $1`,
        [sellerId, id, `Public ${sellerId.slice(-6)}`],
      );
    }
  }

  async function activity(sellerId: Id<'Seller'>, activityId: string, isMain: boolean) {
    await owner.query(
      `INSERT INTO sellers.seller_business_activities (market_id, tenant_id, seller_id, activity_id,
       is_main, assigned_by, assigned_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [market.marketId, market.tenantId, sellerId, activityId, isMain, newId(), T0.toString()],
    );
  }

  /** An admin with a seeded role. */
  async function adminWith(role: string) {
    const accountId = newId<'Account'>();
    const { rows } = await sql.query<{ id: string }>(
      `SELECT id FROM identity.roles WHERE market_id = $1 AND scope = 'platform' AND seed_code = $2`,
      [market.marketId, role],
    );
    await owner.query(
      `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email, email_normalized,
       display_name, status, email_verified_at, signed_up_at, version, created_at)
       VALUES ($1, $2, $3, 'admin', $4, $4, 'Map admin', 'active', $5, $5, 1, $5)`,
      [accountId, market.marketId, market.tenantId, `${accountId}@example.com`, T0.toString()],
    );
    await owner.query(
      `INSERT INTO identity.password_credentials (market_id, tenant_id, account_id, password_hash,
       changed_at) VALUES ($1, $2, $3, $4, $5)`,
      [market.marketId, market.tenantId, accountId, PASSWORD_HASH, T0.toString()],
    );
    await owner.query(
      `INSERT INTO identity.role_assignments (id, market_id, tenant_id, account_id, role_id,
       assigned_by_account_id, assigned_at, version) VALUES ($1, $2, $3, $4, $5, NULL, $6, 1)`,
      [newId(), market.marketId, market.tenantId, accountId, rows[0]!.id, T0.toString()],
    );
    const sessionId = newId<'Session'>();
    await owner.query(
      `INSERT INTO identity.sessions (id, market_id, tenant_id, account_id, population, token_hash,
       transport, created_at, last_seen_at, idle_timeout_seconds, absolute_expires_at)
       VALUES ($1, $2, $3, $4, 'admin', $5, 'cookie', now(), now(), 3600, now() + interval '1 hour')`,
      [sessionId, market.marketId, market.tenantId, accountId, randomBytes(32)],
    );
    return testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId,
        sessionId,
        sellerId: null,
      }),
      `db-seller-map-${randomUUID()}`,
    );
  }
  const auditRows = async (accountId: string) =>
    (
      await owner.query<{ target_id: string; after: unknown }>(
        `SELECT target_id, after FROM platform.audit_log
         WHERE market_id = $1 AND action = 'sellers.seller-map.postcode-opened' AND actor_id = $2
         ORDER BY occurred_at, id`,
        [market.marketId, accountId],
      )
    ).rows;

  it('reads the approved and the submitted revision of each seller of this Market', async () => {
    const approved = await seller('approved');
    await revision(approved, 'onboarding', 'approved', here);
    // A change of address under review: the shop has not moved.
    await revision(approved, 'identity-change', 'pending', null);
    const waiting = await seller('pending');
    await revision(waiting, 'onboarding', 'rejected', here);
    await revision(waiting, 'onboarding', 'pending', null);
    const foreign = await seller('approved', { target: other });
    await revision(foreign, 'onboarding', 'approved', there, other);

    const rows = await read(() => reader.revisions(market));

    const of = (id: string) =>
      rows
        .filter(({ sellerId }) => sellerId === id)
        .map(({ status, operatingPostcode, submittedAt }) => [
          status,
          operatingPostcode,
          submittedAt.toString(),
        ]);
    expect(of(approved)).toEqual([['approved', here, later(5).toString()]]);
    expect(of(waiting)).toEqual([['pending', null, later(5).toString()]]);
    expect(of(foreign)).toEqual([]);

    const onlyHere = await read(() => reader.revisions(market, here));
    expect(onlyHere.some(({ sellerId }) => sellerId === approved)).toBe(true);
    expect(onlyHere.every(({ operatingPostcode }) => operatingPostcode === here)).toBe(true);
  });

  it('reads the carriers of an activity, main or extra, and the name each shop goes by', async () => {
    const meat: string = newId<'BusinessActivity'>();
    const main = await seller('approved');
    await revision(main, 'onboarding', 'approved', here);
    const extra = await seller('pending');
    const none = await seller('approved');
    await activity(main, meat, true);
    await activity(extra, meat, false);

    expect(
      await read(() => reader.sellersInActivity(market, meat as Id<'BusinessActivity'>)),
    ).toEqual(new Set([main, extra]));
    const foreign = await seller('approved', { target: other });
    const names = await read(() => reader.names(market, [main, extra, none, foreign]));
    expect(names.get(main)).toEqual({
      storeName: `Public ${main.slice(-6)}`,
      mainActivityId: meat,
    });
    expect(names.get(extra)).toEqual({
      storeName: `Draft ${extra.slice(-6)}`,
      mainActivityId: null,
    });
    expect(names.has(none)).toBe(true);
    expect(names.has(foreign)).toBe(false);
  });

  it("answers identity's states of registered sellers that are not rejected, of this Market", async () => {
    const states = {
      pending: await seller('pending'),
      approved: await seller('approved'),
      suspended: await seller('suspended'),
    };
    const absent = [
      await seller('rejected'),
      await seller('pending', { registered: false }),
      await seller('approved', { target: other }),
    ];
    const answer = await access.sellerAccessStates(await adminWith('viewer'));
    if (!answer.ok) throw new Error(answer.error.code);
    const found = new Map(answer.value.map((entry) => [entry.sellerId as string, entry]));
    for (const [state, id] of Object.entries(states)) {
      expect(found.get(id)).toMatchObject({ state });
      expect(found.get(id)!.stateChangedAt.equals(T0)).toBe(true);
    }
    for (const id of absent) expect(found.has(id)).toBe(false);
  });

  it('places the sellers for a Viewer, who may not open a postcode', async () => {
    const mine = await seller('approved');
    await revision(mine, 'onboarding', 'approved', here);
    const viewer = await adminWith('viewer');
    const page = await app
      .get(ViewSellerMapTotals, { strict: false })
      .execute(viewer, { period: '30d', scope: { region: null, area: null }, activityId: null });
    if (!page.ok) throw new Error(page.error.code);
    expect(page.value.total.counts.approved).toBeGreaterThanOrEqual(1);
    // The Viewer role holds every key of the page but the one of business details: no postcode, and
    // money by the small-group rule only.
    expect(page.value).toMatchObject({ money: { status: 'ok' }, postcodes: null });
    expect(page.value.selling).not.toBe('hidden');

    const answer = await sellers.sellerMapSellers(viewer, { activityId: null });
    if (!answer.ok) throw new Error(answer.error.code);
    expect(answer.value.sellers.find(({ sellerId }) => sellerId === mine)).toMatchObject({
      standing: 'approved',
      postcode: here,
    });
    await expect(
      sellers.openSellerMapPostcode(viewer, { postcode: here, activityId: null, page: 1 }),
    ).resolves.toEqual({ ok: false, error: { code: 'access.denied' } });
    expect(await auditRows((viewer.actor as { accountId: string }).accountId)).toEqual([]);
  });

  it('lists the sellers of a postcode in the Sellers list, each answer in the audit log', async () => {
    // A postcode of this Market that no other file gives a seller: the number is this test's own.
    const [mine, waiting] = [await seller('approved'), await seller('pending')];
    const gone = await seller('rejected');
    const alone = ALONE[code]!;
    await revision(mine, 'onboarding', 'approved', alone);
    await revision(waiting, 'onboarding', 'pending', alone);
    await revision(gone, 'onboarding', 'rejected', alone);
    const input = {
      filter: {
        status: null,
        reason: null,
        region: null,
        area: null,
        selection: null,
        postcode: alone,
      },
      period: '30d' as const,
      list: {},
    };
    const list = app.get(ListMapSellers, { strict: false });
    const admin = await adminWith('onboarding-compliance');
    const answer = await list.execute(admin, input);
    if (!answer.ok) throw new Error(answer.error.code);
    expect(answer.value.page.total).toBe(2);
    const rows = new Map(answer.value.page.items.map((row) => [row.sellerId, row]));
    expect([...rows.keys()].sort()).toEqual([mine, waiting].sort());
    expect(rows.get(mine)).toMatchObject({ status: 'approved' });
    expect(JSON.stringify(answer.value.page.items)).not.toContain(`"${alone}"`);

    // With an activity, main or extra, the list still opens as many as the map says.
    const meat: string = newId<'BusinessActivity'>();
    const extra = await seller('approved');
    await revision(extra, 'onboarding', 'approved', here);
    await activity(mine, meat, true);
    await activity(extra, meat, false);
    const everywhere = { region: null, area: null };
    const totals = await app
      .get(ViewSellerMapTotals, { strict: false })
      .execute(admin, { period: '30d', scope: everywhere, activityId: meat });
    if (!totals.ok) throw new Error(totals.error.code);
    expect(totals.value.total.counts.approved).toBe(2);
    const approved = await list.execute(admin, {
      ...input,
      filter: { ...input.filter, status: 'approved', postcode: null },
      list: { activityId: meat },
    });
    expect(approved).toMatchObject({ ok: true, value: { page: { total: 2 } } });

    const file = await app
      .get(ExportMapSellers, { strict: false })
      .execute(admin, { ...input, list: { format: 'csv', ids: mine } });
    expect(file.ok).toBe(true);
    const opened = (sellerCount: number) => ({
      target_id: 'seller-map',
      after: { postcode: alone, sellerCount },
    });
    expect(await auditRows((admin.actor as { accountId: string }).accountId)).toEqual([
      opened(2),
      opened(1),
    ]);

    const viewer = await adminWith('viewer');
    const denied = { ok: false, error: { code: 'access.denied' } };
    await expect(list.execute(viewer, input)).resolves.toEqual(denied);
    expect(await auditRows((viewer.actor as { accountId: string }).accountId)).toEqual([]);
    const logged = JSON.stringify(logs.flatMap((spy) => spy.mock.calls as unknown[]));
    expect(logged).not.toContain(`"${alone}"`);
  });

  it('writes who opened which postcode, with a number and no name', async () => {
    const meat: string = newId<'BusinessActivity'>();
    const mine = await seller('approved');
    await revision(mine, 'onboarding', 'approved', here);
    await activity(mine, meat, true);
    const admin = await adminWith('onboarding-compliance');
    const answer = await sellers.openSellerMapPostcode(admin, {
      postcode: here,
      activityId: meat,
      page: 1,
    });
    if (!answer.ok) throw new Error(answer.error.code);
    expect(answer.value.rows).toMatchObject([
      { sellerId: mine, storeName: `Public ${mine.slice(-6)}`, mainActivityId: meat },
    ]);
    expect(await auditRows((admin.actor as { accountId: string }).accountId)).toEqual([
      { target_id: 'seller-map', after: { postcode: here, sellerCount: 1 } },
    ]);
    const logged = JSON.stringify(logs.flatMap((spy) => spy.mock.calls as unknown[]));
    expect(logged).not.toContain(`"${here}"`);
  });
});
