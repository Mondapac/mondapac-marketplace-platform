import { randomBytes, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import {
  ACCESS_DECISION_REPOSITORY,
  type AccessDecisionRepository,
  type StoredAccessDecision,
} from '../../src/modules/identity/application/ports/access-decision.repository';
import {
  REAPPLY_ALLOWANCE_REPOSITORY,
  type ReapplyAllowanceRepository,
} from '../../src/modules/identity/application/ports/reapply-allowance.repository';
import {
  SELLER_ACCESS_REPOSITORY,
  type SellerAccessRepository,
} from '../../src/modules/identity/application/ports/seller-access.repository';
import {
  SELLER_MEMBERSHIP_REPOSITORY,
  type SellerMembershipRepository,
} from '../../src/modules/identity/application/ports/seller-team.repository';
import {
  SESSION_REPOSITORY,
  type SessionRepository,
} from '../../src/modules/identity/application/ports/session.repository';
import { ApproveSellerAccess } from '../../src/modules/identity/application/use-cases/approve-seller-access.use-case';
import { RejectSellerAccess } from '../../src/modules/identity/application/use-cases/reject-seller-access.use-case';
import { SeedRoles } from '../../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccessDecision } from '../../src/modules/identity/domain/access-decision';
import { SellerAccess } from '../../src/modules/identity/domain/seller-access';
import { openSession } from '../../src/modules/identity/domain/session';
import {
  SUBJECT_KEY_SERVICE,
  type SubjectKeyService,
} from '../../src/platform/subject-keys/subject-key-service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import { createTestApp } from '../support/test-app';
import { TEST_MARKETS } from '../support/test-config';
import { marketOf, otherMarketOf } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Identity slice 9 on PostgreSQL (data design 3.11, 7, 8.1 migration #9; identity design 3.3,
// decision 9, HF13), for both Market fixtures, as the application role on the run database: the
// access decisions with their reasons encrypted under the seller's subject key, read back, the
// latest one per seller, a reason erased with the key; the table's CHECKs, foreign key and
// append-only privileges; and the new reads and writes of the slice (every session of a seller
// ends; a seller's active members).

const PASSWORD_HASH = '$argon2id$v=19$m=65536,t=3,p=1$c2FsdHNhbHRzYWx0c2FsdA$dGFn';
const REASON = 'Canary reason: the licence number does not match';
const ID_PREFIX = '01990000-0000-7000-8000-';
const newId = <T extends string>(): Id<T> =>
  `${ID_PREFIX}${randomBytes(6).toString('hex')}` as Id<T>;
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };

describe.each(TEST_MARKETS)('access decisions in market %s (database, slice 9)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let app: NestExpressApplication;
  let sql: Client;
  let unitOfWork: UnitOfWork;
  let sellers: SellerAccessRepository;
  let decisions: AccessDecisionRepository;
  let sessions: SessionRepository;
  let memberships: SellerMembershipRepository;
  let keys: SubjectKeyService;
  let logs: jest.SpyInstance[];

  beforeAll(async () => {
    ({ app } = await createTestApp({ env: { DATABASE_URL: testDatabaseUrl() } }));
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    unitOfWork = app.get(UNIT_OF_WORK, { strict: false });
    sellers = app.get(SELLER_ACCESS_REPOSITORY, { strict: false });
    decisions = app.get(ACCESS_DECISION_REPOSITORY, { strict: false });
    sessions = app.get(SESSION_REPOSITORY, { strict: false });
    memberships = app.get(SELLER_MEMBERSHIP_REPOSITORY, { strict: false });
    keys = app.get(SUBJECT_KEY_SERVICE, { strict: false });
    await app
      .get(SeedRoles)
      .execute(testCallContext(market, 'system', `db-decisions-${randomUUID()}`), {});
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
  });
  beforeEach(() => {
    logs = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
  });
  afterEach(() => logs.forEach((spy) => spy.mockRestore()));

  const inUnit = <T>(m: MarketContext, work: () => Promise<T>): Promise<T> =>
    unitOfWork
      .run(m, async () => ok(await work()))
      .then((result) => (result as { ok: true; value: T }).value);

  /** A seller created by an invitation (registered, waiting for approval), with its key. */
  async function seller(m: MarketContext = market): Promise<Id<'Seller'>> {
    const access = SellerAccess.forInvitation({
      sellerId: newId<'Seller'>(),
      marketId: m.marketId,
      approvalRequired: true,
      now: Temporal.Now.instant(),
    });
    await inUnit(m, () => sellers.add(m, access));
    return access.state.sellerId;
  }

  /** Applies one decision to the stored seller and records it, as the use cases do. */
  async function decide(
    sellerId: Id<'Seller'>,
    make: (access: SellerAccess, decisionId: Id<'AccessDecision'>) => AccessDecision,
  ): Promise<Id<'AccessDecision'>> {
    const decisionId = newId<'AccessDecision'>();
    await inUnit(market, async () => {
      const access = (await sellers.findById(market, sellerId))!;
      const decision = make(access, decisionId);
      await sellers.save(market, access);
      await decisions.add(market, decision);
    });
    return decisionId;
  }

  const read = (id: Id<'AccessDecision'>, m: MarketContext = market) =>
    inUnit(m, () => decisions.findById(m, id));
  const unwrap = <T>(result: { ok: boolean; value?: T }): T => {
    if (!result.ok) throw new Error('refused');
    return result.value as T;
  };

  it('stores a rejection reason only encrypted and reads it back; the approval carries none', async () => {
    const sellerId = await seller();
    const admin = newId<'Account'>();
    const basisId = newId();
    const t1 = Temporal.Now.instant();
    const rejected = await decide(sellerId, (access, decisionId) =>
      unwrap(access.reject({ decisionId, decidedBy: admin, now: t1, basisId, reason: REASON })),
    );

    const { rows } = await sql.query<{ reason_ciphertext: string; basis_id: string }>(
      `SELECT reason_ciphertext, basis_id FROM identity.access_decisions WHERE id = $1`,
      [rejected],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.reason_ciphertext).not.toContain('licence');
    expect(rows[0]!.basis_id).toBe(basisId);
    await expect(read(rejected)).resolves.toEqual<StoredAccessDecision>({
      id: rejected,
      sellerId,
      decision: 'rejected',
      reason: REASON,
      reasonErased: false,
      basisId,
      decidedByAccountId: admin,
      decidedAt: expect.any(Temporal.Instant) as Temporal.Instant,
    });
    // Another Market never reads it (the Market guard).
    await expect(read(rejected, other)).resolves.toBeNull();
  });

  it('answers the latest decision of a seller, and an erased reason once the key is destroyed', async () => {
    const sellerId = await seller();
    const t0 = Temporal.Now.instant();
    await decide(sellerId, (access, decisionId) =>
      unwrap(access.approve({ decisionId, decidedBy: null, now: t0, basisId: null })),
    );
    const suspended = await decide(sellerId, (access, decisionId) =>
      unwrap(
        access.suspend({
          decisionId,
          decidedBy: null,
          now: t0.add({ seconds: 1 }),
          reason: REASON,
        }),
      ),
    );

    await expect(inUnit(market, () => decisions.latestOf(market, sellerId))).resolves.toMatchObject(
      { id: suspended, decision: 'suspended', reason: REASON },
    );
    await inUnit(market, () => keys.destroyKey(market, sellerId));
    await expect(read(suspended)).resolves.toMatchObject({ reason: null, reasonErased: true });
  });

  it('refuses a row that breaks the reason CHECK, an unknown seller, an update and a delete', async () => {
    const sellerId = await seller();
    const insert = (decision: string, cipher: string | null, sellerOf: string = sellerId) =>
      sql.query(
        `INSERT INTO identity.access_decisions (id, market_id, tenant_id, seller_id, decision,
         reason_ciphertext, basis_id, decided_by_account_id, decided_at)
         VALUES ($1, $2, 'default', $3, $4, $5, NULL, NULL, now())`,
        [randomUUID(), code, sellerOf, decision, cipher],
      );

    await expect(insert('approved', 'x')).rejects.toMatchObject({ code: '23514' });
    await expect(insert('rejected', null)).rejects.toMatchObject({ code: '23514' });
    await expect(insert('revoked', null)).rejects.toMatchObject({ code: '23514' });
    await expect(insert('approved', null, randomUUID())).rejects.toMatchObject({ code: '23503' });
    await insert('approved', null);
    await expect(
      sql.query(`UPDATE identity.access_decisions SET decision = 'approved' WHERE seller_id = $1`, [
        sellerId,
      ]),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      sql.query(`DELETE FROM identity.access_decisions WHERE seller_id = $1`, [sellerId]),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('stores one more application: the limit on the seller, the note sealed, append-only', async () => {
    const allowances = app.get<ReapplyAllowanceRepository>(REAPPLY_ALLOWANCE_REPOSITORY, {
      strict: false,
    });
    const sellerId = await seller();
    const admin = newId<'Account'>();
    await decide(sellerId, (access, decisionId) =>
      unwrap(
        access.reject({
          decisionId,
          decidedBy: admin,
          now: Temporal.Now.instant(),
          basisId: null,
          reason: REASON,
        }),
      ),
    );
    await sql.query(`UPDATE identity.seller_access SET reapply_count = 3 WHERE seller_id = $1`, [
      sellerId,
    ]);
    const id = newId<'ReapplyAllowance'>();
    await inUnit(market, async () => {
      const access = (await sellers.findById(market, sellerId))!;
      expect(access.state.extraReapply).toBe(false);
      unwrap(access.allowReapply(id, Temporal.Now.instant(), 3));
      await sellers.save(market, access);
      await allowances.add(market, {
        id,
        sellerId,
        reason: REASON,
        allowedByAccountId: admin,
        allowedAt: Temporal.Now.instant(),
      });
    });
    const stored = await inUnit(market, () => sellers.findById(market, sellerId));
    expect(stored?.state).toMatchObject({ reapplyCount: 3, extraReapply: true });

    // An extra application is only ever open on a rejected seller.
    await expect(
      sql.query(`UPDATE identity.seller_access SET state = 'approved' WHERE seller_id = $1`, [
        sellerId,
      ]),
    ).rejects.toMatchObject({ code: '23514' });

    const list = (m: MarketContext) => inUnit(m, () => allowances.listOf(m, sellerId, 50));
    await expect(list(market)).resolves.toMatchObject([
      { id, reason: REASON, allowedByAccountId: admin },
    ]);
    await expect(list(other)).resolves.toEqual([]);
    const { rows } = await sql.query<{ text: string }>(
      `SELECT to_jsonb(a)::text AS text FROM identity.reapply_allowances a WHERE id = $1`,
      [id],
    );
    expect(rows[0]!.text).not.toContain('Canary');

    for (const statement of [
      `UPDATE identity.reapply_allowances SET allowed_at = now() WHERE seller_id = $1`,
      `DELETE FROM identity.reapply_allowances WHERE seller_id = $1`,
    ]) {
      await expect(sql.query(statement, [sellerId])).rejects.toMatchObject({ code: '42501' });
    }
    await inUnit(market, () => keys.destroyKey(market, sellerId));
    await expect(list(market)).resolves.toMatchObject([{ id, reason: null }]);
  });

  it("ends every live session of the seller's accounts, once; reads the active members", async () => {
    const sellerId = await seller();
    const otherSellerId = await seller();
    const account = async (): Promise<Id<'Account'>> => {
      const id = newId<'Account'>();
      const email = `member.${id}@seller.example`;
      await sql.query(
        `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
         email_normalized, display_name, status, email_verified_at, signed_up_at, version,
         created_at)
         VALUES ($1, $2, 'default', 'seller', $3, $3, 'Member', 'active', now(), now(), 1, now())`,
        [id, code, email],
      );
      await sql.query(
        `INSERT INTO identity.password_credentials
           (market_id, tenant_id, account_id, password_hash, changed_at)
         VALUES ($1, 'default', $2, $3, now())`,
        [code, id, PASSWORD_HASH],
      );
      return id;
    };
    const member = async (accountId: Id<'Account'>, of: Id<'Seller'>, state = 'active') =>
      sql.query(
        `INSERT INTO identity.seller_memberships (id, market_id, tenant_id, account_id, seller_id,
         state, removed_at, version, created_at)
         VALUES ($1, $2, 'default', $3, $4, $5, $6, 1, now())`,
        [newId(), code, accountId, of, state, state === 'removed' ? new Date() : null],
      );
    const session = (accountId: Id<'Account'>, of: Id<'Seller'>) =>
      inUnit(market, () =>
        sessions.add(
          market,
          openSession({
            id: newId<'Session'>(),
            marketId: market.marketId,
            accountId,
            population: 'seller',
            sellerId: of,
            transport: 'cookie',
            lifetime: LIFETIME,
            now: Temporal.Now.instant(),
          }),
          randomBytes(32),
        ),
      );
    const [owner, staff, gone, outsider] = [
      await account(),
      await account(),
      await account(),
      await account(),
    ];
    await member(owner, sellerId);
    await member(staff, sellerId);
    await member(gone, sellerId, 'removed');
    await member(outsider, otherSellerId);
    await session(owner, sellerId);
    await session(staff, sellerId);
    await session(outsider, otherSellerId);

    await expect(
      inUnit(market, () => memberships.activeMembersOf(market, sellerId)).then((ids) =>
        [...ids].sort(),
      ),
    ).resolves.toEqual([owner, staff].sort());
    const now = Temporal.Now.instant();
    await expect(
      inUnit(market, () =>
        sessions.revokeAllOfSeller(
          testCallContext(market, 'system'),
          sellerId,
          'seller-suspended',
          now,
        ),
      ),
    ).resolves.toBe(2);
    await expect(
      inUnit(market, () =>
        sessions.revokeAllOfSeller(
          testCallContext(market, 'system'),
          sellerId,
          'seller-suspended',
          now,
        ),
      ),
    ).resolves.toBe(0);
    const { rows } = await sql.query<{ account_id: string; revoked_reason: string | null }>(
      `SELECT account_id, revoked_reason FROM identity.sessions WHERE account_id = ANY($1)`,
      [[owner, staff, outsider]],
    );
    expect(Object.fromEntries(rows.map((r) => [r.account_id, r.revoked_reason]))).toEqual({
      [owner]: 'seller-suspended',
      [staff]: 'seller-suspended',
      [outsider]: null,
    });
  });

  it('records a bulk end on the account even when no session was live, and reads it back (M-585-1)', async () => {
    const sellerId = await seller();
    const id = newId<'Account'>();
    await sql.query(
      `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
       email_normalized, display_name, status, email_verified_at, signed_up_at, version,
       created_at)
       VALUES ($1, $2, 'default', 'seller', $3, $3, 'Member', 'active', now(), now(), 1, now())`,
      [id, code, `bulk-end.${id}@seller.example`],
    );
    const sessionId = newId<'Session'>();
    await inUnit(market, () =>
      sessions.add(
        market,
        openSession({
          id: sessionId,
          marketId: market.marketId,
          accountId: id,
          population: 'seller',
          sellerId,
          transport: 'cookie',
          lifetime: LIFETIME,
          now: Temporal.Now.instant().subtract({ seconds: 60 }),
        }),
        randomBytes(32),
      ),
    );
    await expect(
      inUnit(market, () => sessions.sessionsInvalidatedAt(market, id)),
    ).resolves.toBeNull();
    const signedOutAt = Temporal.Now.instant().subtract({ seconds: 30 });
    await inUnit(market, () =>
      sessions.revoke(testCallContext(market, 'system'), sessionId, id, 'sign-out', signedOutAt),
    );
    const at = Temporal.Now.instant();
    await expect(
      inUnit(market, () =>
        sessions.revokeAllOf(testCallContext(market, 'system'), id, 'password-reset', at, null),
      ),
    ).resolves.toBe(0);
    await expect(inUnit(market, () => sessions.sessionsInvalidatedAt(market, id))).resolves.toEqual(
      Temporal.Instant.fromEpochMilliseconds(at.epochMilliseconds),
    );
    // The signed-out session keeps its own reason; the account carries the later bulk end.
    const { rows } = await sql.query<{ revoked_reason: string }>(
      `SELECT revoked_reason FROM identity.sessions WHERE id = $1`,
      [sessionId],
    );
    expect(rows[0]!.revoked_reason).toBe('sign-out');
    // Another account is not marked.
    await expect(
      inUnit(market, () => sessions.sessionsInvalidatedAt(market, newId<'Account'>())),
    ).resolves.toBeNull();
  });

  // Hassan I-585-7: the stamp never goes backwards.
  it('keeps the greater of the stored and the new stamp when a later revocation has an earlier clock', async () => {
    const id = newId<'Account'>();
    await sql.query(
      `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
       email_normalized, display_name, status, email_verified_at, signed_up_at, version,
       created_at)
       VALUES ($1, $2, 'default', 'seller', $3, $3, 'Member', 'active', now(), now(), 1, now())`,
      [id, code, `stamp-max.${id}@seller.example`],
    );
    const later = Temporal.Now.instant();
    const earlier = later.subtract({ seconds: 5 });
    const evenLater = later.add({ seconds: 5 });
    const stamp = () => inUnit(market, () => sessions.sessionsInvalidatedAt(market, id));
    const ms = (i: Temporal.Instant) => Temporal.Instant.fromEpochMilliseconds(i.epochMilliseconds);

    await inUnit(market, () =>
      sessions.revokeAllOf(testCallContext(market, 'system'), id, 'password-reset', later, null),
    );
    await expect(stamp()).resolves.toEqual(ms(later));
    // A revocation stamped by a slower clock leaves the stamp where it was.
    await inUnit(market, () =>
      sessions.revokeAllOf(testCallContext(market, 'system'), id, 'password-reset', earlier, null),
    );
    await expect(stamp()).resolves.toEqual(ms(later));
    // The same instant again changes nothing.
    await inUnit(market, () =>
      sessions.revokeAllOf(testCallContext(market, 'system'), id, 'password-reset', later, null),
    );
    await expect(stamp()).resolves.toEqual(ms(later));
    // A later one moves it forward.
    await inUnit(market, () =>
      sessions.revokeAllOf(
        testCallContext(market, 'system'),
        id,
        'password-reset',
        evenLater,
        null,
      ),
    );
    await expect(stamp()).resolves.toEqual(ms(evenLater));
  });

  // Round 1 of PR #204 (Sajad 7, 8; Mohammad ask 2).

  it('breaks a tie on decided_at by id: the latest is the greatest id', async () => {
    const sellerId = await seller();
    const at = '2026-10-09T00:00:00Z';
    const [low, high] = [randomUUID(), randomUUID()].sort() as [string, string];
    const insert = (decisionId: string, decision: string) =>
      sql.query(
        `INSERT INTO identity.access_decisions (id, market_id, tenant_id, seller_id, decision,
         reason_ciphertext, basis_id, decided_by_account_id, decided_at)
         VALUES ($1, $2, 'default', $3, $4, NULL, NULL, NULL, $5)`,
        [decisionId, code, sellerId, decision, at],
      );
    await insert(high, 'reinstated');
    await insert(low, 'approved');

    await expect(inUnit(market, () => decisions.latestOf(market, sellerId))).resolves.toMatchObject(
      { id: high, decision: 'reinstated' },
    );
  });

  it('reads the decisions of several sellers in the order they were taken, without their reasons', async () => {
    const [one, two] = [await seller(), await seller()];
    const at = Temporal.Instant.from('2026-07-01T00:00:00Z');
    const day = (n: number) => at.add({ hours: n * 24 });
    const insert = (sellerId: string, decision: string, decidedAt: Temporal.Instant) =>
      sql.query(
        `INSERT INTO identity.access_decisions (id, market_id, tenant_id, seller_id, decision,
           decided_at, reason_ciphertext)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          newId<'AccessDecision'>(),
          market.marketId,
          market.tenantId,
          sellerId,
          decision,
          new Date(decidedAt.epochMilliseconds),
          decision === 'suspended' ? 'x' : null,
        ],
      );
    await insert(one, 'reinstated', day(9));
    await insert(one, 'approved', day(1));
    await insert(two, 'approved', day(5));
    await insert(one, 'suspended', day(6));
    const steps = (m = market, ids = [one, two, newId<'Seller'>()]) =>
      inUnit(m, () => decisions.stepsOf(m, ids));
    expect(await steps()).toEqual([
      { sellerId: one, decision: 'approved', decidedAt: day(1) },
      { sellerId: two, decision: 'approved', decidedAt: day(5) },
      { sellerId: one, decision: 'suspended', decidedAt: day(6) },
      { sellerId: one, decision: 'reinstated', decidedAt: day(9) },
    ]);
    expect(await steps(other)).toEqual([]);
    expect(await steps(market, [])).toEqual([]);
  });

  it('refuses a malformed Market or tenant; RESTRICT keeps a decided seller; no TRUNCATE or REFERENCES', async () => {
    const sellerId = await seller();
    const insert = (marketId: string, tenantId: string) =>
      sql.query(
        `INSERT INTO identity.access_decisions (id, market_id, tenant_id, seller_id, decision,
         reason_ciphertext, basis_id, decided_by_account_id, decided_at)
         VALUES ($1, $2, $3, $4, 'approved', NULL, NULL, NULL, now())`,
        [randomUUID(), marketId, tenantId, sellerId],
      );
    await expect(insert(code.toLowerCase(), 'default')).rejects.toMatchObject({
      code: '23514',
      constraint: 'access_decisions_market_id_check',
    });
    await expect(insert(code, 'Not A Tenant')).rejects.toMatchObject({
      code: '23514',
      constraint: 'access_decisions_tenant_id_check',
    });
    await insert(code, 'default');
    await expect(
      sql.query(`DELETE FROM identity.seller_access WHERE market_id = $1 AND seller_id = $2`, [
        code,
        sellerId,
      ]),
    ).rejects.toMatchObject({
      code: '23503',
      constraint: 'access_decisions_market_id_seller_id_fkey',
    });
    const { rows } = await sql.query<{ truncate: boolean; references: boolean }>(
      `SELECT has_table_privilege('mondapac_app', 'identity.access_decisions', 'TRUNCATE') AS truncate,
              has_table_privilege('mondapac_app', 'identity.access_decisions', 'REFERENCES') AS references`,
    );
    expect(rows[0]).toEqual({ truncate: false, references: false });
  });

  it('lets one of an approve and a reject racing on one pending seller win; the other is wrong-state', async () => {
    const roleId = async (scope: string, seedCode: string) => {
      const { rows } = await sql.query<{ id: string }>(
        `SELECT id FROM identity.roles WHERE market_id = $1 AND scope = $2 AND seed_code = $3`,
        [code, scope, seedCode],
      );
      return rows[0]!.id;
    };
    const account = async (population: 'admin' | 'seller', role: string) => {
      const id = newId<'Account'>();
      const email = `racer.${id}@decisions.example`;
      await sql.query(
        `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
         email_normalized, display_name, status, email_verified_at, signed_up_at, version,
         created_at)
         VALUES ($1, $2, 'default', $3, $4, $4, 'Racer', 'active', now(), now(), 1, now())`,
        [id, code, population, email],
      );
      await sql.query(
        `INSERT INTO identity.password_credentials
           (market_id, tenant_id, account_id, password_hash, changed_at)
         VALUES ($1, 'default', $2, $3, now())`,
        [code, id, PASSWORD_HASH],
      );
      await sql.query(
        `INSERT INTO identity.role_assignments (id, market_id, tenant_id, account_id, role_id,
         assigned_by_account_id, assigned_at, version)
         VALUES ($1, $2, 'default', $3, $4, NULL, now(), 1)`,
        [newId(), code, id, role],
      );
      return id;
    };
    const sellerId = await seller();
    const owner = await account('seller', await roleId('seller', 'seller-owner'));
    await sql.query(
      `INSERT INTO identity.seller_memberships (id, market_id, tenant_id, account_id, seller_id,
       state, removed_at, version, created_at)
       VALUES ($1, $2, 'default', $3, $4, 'active', NULL, 1, now())`,
      [newId(), code, owner, sellerId],
    );
    const adminOf = async () => {
      const id = await account('admin', await roleId('platform', 'onboarding-compliance'));
      return testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: id,
          sessionId: newId<'Session'>(),
          sellerId: null,
        }),
        `db-race-${randomUUID()}`,
      );
    };
    const [first, second] = [await adminOf(), await adminOf()];

    const results = await Promise.all([
      app.get(ApproveSellerAccess).execute(first, { sellerId, basisId: null }),
      app.get(RejectSellerAccess).execute(second, { sellerId, reason: REASON, basisId: null }),
    ]);

    const codes = results.map((r) => (r.ok ? r.value.code : r.error.code)).sort();
    expect([
      ['seller-access.approved', 'seller-access.wrong-state'],
      ['seller-access.rejected', 'seller-access.wrong-state'],
    ]).toContainEqual(codes);
    const { rows } = await sql.query<{ n: string }>(
      `SELECT count(*) AS n FROM identity.access_decisions WHERE market_id = $1 AND seller_id = $2`,
      [code, sellerId],
    );
    expect(rows[0]!.n).toBe('1');
  });
});
