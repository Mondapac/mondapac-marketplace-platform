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
} from '../../src/modules/identity/application/ports/access-decision.repository';
import {
  INVITATION_REPOSITORY,
  type InvitationRepository,
} from '../../src/modules/identity/application/ports/invitation.repository';
import {
  INVITATION_TOKENS,
  type OpaqueTokens,
} from '../../src/modules/identity/application/ports/second-factor-tokens';
import {
  SELLER_ACCESS_REPOSITORY,
  type SellerAccessRepository,
} from '../../src/modules/identity/application/ports/seller-access.repository';
import {
  SELLER_ACCOUNT_READER,
  type SellerAccountReader,
} from '../../src/modules/identity/application/ports/seller-account-reader';
import { AcceptSellerInvitation } from '../../src/modules/identity/application/use-cases/accept-seller-invitation.use-case';
import { ApproveSellerAccess } from '../../src/modules/identity/application/use-cases/approve-seller-access.use-case';
import { InviteSeller } from '../../src/modules/identity/application/use-cases/invite-seller.use-case';
import { ReapplySellerAccess } from '../../src/modules/identity/application/use-cases/reapply-seller-access.use-case';
import { RegisterSeller } from '../../src/modules/identity/application/use-cases/register-seller.use-case';
import { RejectSellerAccess } from '../../src/modules/identity/application/use-cases/reject-seller-access.use-case';
import { SeedRoles } from '../../src/modules/identity/application/use-cases/seed-roles.use-case';
import { SignInSeller } from '../../src/modules/identity/application/use-cases/sign-in-seller.use-case';
import {
  SELLER_ACCESS_CONTRACT,
  type SellerAccessContract,
} from '../../src/modules/identity/contracts/seller-access.contract';
import { parseEmailAddress } from '../../src/modules/identity/domain/email-address';
import { Invitation } from '../../src/modules/identity/domain/invitation';
import { SellerAccess } from '../../src/modules/identity/domain/seller-access';
import { SELLER_SIGN_UP_SWITCH } from '../../src/platform/market-config/seller-sign-up-switch';
import { UNIT_OF_WORK, type UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import { createTestApp } from '../support/test-app';
import { TEST_MARKETS } from '../support/test-config';
import { marketOf, otherMarketOf } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The erasure of a seller that was never approved on PostgreSQL (sellers design R-9; Hassan M7;
// identity data design 3.9; seller sign-up journey 0.6a), for both Market fixtures, as the
// application role on the run's throwaway database: which rows and keys are gone and which stay,
// the CHECK, the reads that no longer know the seller, and the races with every write that could
// bring something back: an approval, a re-application, an acceptance, an invitation, a sign-in and
// a second erasure.

const PASSWORD = 'correct horse battery staple';
const PASSWORD_HASH = '$argon2id$v=19$m=65536,t=3,p=1$c2FsdHNhbHRzYWx0c2FsdA$dGFn';
const REASON = 'Canary reason: the licence number does not match';
const ID_PREFIX = '01990000-0000-7000-8000-';
const newId = <T extends string>(): Id<T> =>
  `${ID_PREFIX}${randomBytes(6).toString('hex')}` as Id<T>;
/** A client of its own per call, so the origin counters of sign-in and acceptance never trip. */
const client = () => {
  const address = `10.${[...randomBytes(3)].join('.')}`;
  return { origin: address, address };
};

describe.each(TEST_MARKETS)('erasing a never-approved seller in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let app: NestExpressApplication;
  let sql: Client;
  let unitOfWork: UnitOfWork;
  let sellers: SellerAccessRepository;
  let decisions: AccessDecisionRepository;
  let invitations: InvitationRepository;
  let reader: SellerAccountReader;
  let tokens: OpaqueTokens;
  let contract: SellerAccessContract;
  let logs: jest.SpyInstance[];

  beforeAll(async () => {
    ({ app } = await createTestApp({
      env: { DATABASE_URL: testDatabaseUrl() },
      // An erased person signs up again below. AU's checked-in start is closed, so this suite opens
      // sign-up in both Markets; the switch has its own suite (seller-sign-up-switch.e2e.spec.ts).
      override: (builder) =>
        builder
          .overrideProvider(SELLER_SIGN_UP_SWITCH)
          .useValue({ isOpen: () => Promise.resolve(true) }),
    }));
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    unitOfWork = app.get(UNIT_OF_WORK, { strict: false });
    sellers = app.get(SELLER_ACCESS_REPOSITORY, { strict: false });
    decisions = app.get(ACCESS_DECISION_REPOSITORY, { strict: false });
    invitations = app.get(INVITATION_REPOSITORY, { strict: false });
    reader = app.get(SELLER_ACCOUNT_READER, { strict: false });
    tokens = app.get(INVITATION_TOKENS, { strict: false });
    contract = app.get(SELLER_ACCESS_CONTRACT, { strict: false });
    await app
      .get(SeedRoles)
      .execute(testCallContext(market, 'system', `db-erasure-${randomUUID()}`), {});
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
  const system = (m: MarketContext = market) =>
    testCallContext(m, 'system', `db-erasure-${randomUUID()}`);
  const erase = (sellerId: Id<'Seller'>, m: MarketContext = market) =>
    contract.eraseSellerAccess(system(m), sellerId);
  const codeOf = (result: { ok: true; value: { code: string } } | { ok: false; error: object }) =>
    result.ok ? result.value.code : (result.error as { code: string }).code;

  const roleId = async (scope: string, seedCode: string): Promise<Id<'Role'>> => {
    const { rows } = await sql.query<{ id: Id<'Role'> }>(
      `SELECT id FROM identity.roles WHERE market_id = $1 AND scope = $2 AND seed_code = $3`,
      [code, scope, seedCode],
    );
    return rows[0]!.id;
  };

  /** An active, verified admin who may invite and decide, as a call context. */
  async function admin() {
    const id = newId<'Account'>();
    const email = `admin.${id}@erasure.example`;
    await sql.query(
      `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
       email_normalized, display_name, status, email_verified_at, signed_up_at, version,
       created_at)
       VALUES ($1, $2, 'default', 'admin', $3, $3, 'Admin', 'active', now(), now(), 1, now())`,
      [id, code, email],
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
      [newId(), code, id, await roleId('platform', 'onboarding-compliance')],
    );
    return testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: id,
        sessionId: newId<'Session'>(),
        sellerId: null,
      }),
      `db-erasure-${randomUUID()}`,
    );
  }

  /** A pending seller without members, with a dispatched owner invitation. */
  async function invited() {
    const inviter = (await admin()).actor;
    if (inviter.kind !== 'authenticated') throw new Error('fixture admin');
    const now = Temporal.Now.instant();
    const email = `owner.${randomUUID()}@erasure.example`;
    const access = SellerAccess.forInvitation({
      sellerId: newId<'Seller'>(),
      marketId: market.marketId,
      approvalRequired: true,
      now,
    });
    const parsed = parseEmailAddress(email);
    if (!parsed.ok) throw new Error('fixture address');
    const invitation = Invitation.issue({
      id: newId<'Invitation'>(),
      marketId: market.marketId,
      kind: 'seller-owner',
      email: parsed.value,
      displayName: 'Amina Rahman',
      roleId: await roleId('seller', 'seller-owner'),
      sellerId: access.state.sellerId,
      invitedByAccountId: inviter.accountId,
      now,
    });
    await inUnit(market, async () => {
      await sellers.add(market, access);
      await invitations.add(market, invitation);
    });
    const issued = tokens.issue();
    await inUnit(market, async () => {
      const stored = (await invitations.findById(market, invitation.state.id))!;
      if (!stored.dispatch(issued.tokenHash, now, 60).ok) throw new Error('dispatch');
      await invitations.save(market, stored);
    });
    return { sellerId: access.state.sellerId, email, token: issued.token };
  }

  const accept = (token: string) =>
    app.get(AcceptSellerInvitation).execute(testCallContext(market, 'anonymous'), {
      token,
      password: PASSWORD,
      client: client(),
    });
  const signIn = (email: string) =>
    app.get(SignInSeller).execute(testCallContext(market, 'anonymous'), {
      email,
      password: PASSWORD,
      keepSignedIn: false,
      client: client(),
    });

  /** A pending seller whose owner accepted, with the owner's account id. */
  async function owned() {
    const seller = await invited();
    const accepted = await accept(seller.token);
    if (!accepted.ok) throw new Error(`fixture acceptance: ${codeOf(accepted)}`);
    const { rows } = await sql.query<{ id: Id<'Account'> }>(
      `SELECT id FROM identity.accounts
        WHERE market_id = $1 AND population = 'seller' AND email_normalized = $2`,
      [code, seller.email],
    );
    return { ...seller, owner: rows[0]!.id };
  }

  const reject = async (sellerId: Id<'Seller'>) => {
    const rejected = await app
      .get(RejectSellerAccess)
      .execute(await admin(), { sellerId, reason: REASON, basisId: null });
    if (!rejected.ok) throw new Error('fixture rejection');
  };

  const one = async (text: string, values: unknown[]) =>
    (await sql.query<{ n: number }>(text, values)).rows[0]!.n;
  /** Every row that holds something about a seller's people, by address and seller id. */
  async function left(sellerId: Id<'Seller'>, email: string) {
    const by = [code, sellerId];
    const count = (table: string) =>
      one(
        `SELECT count(*)::int AS n FROM identity.${table} WHERE market_id = $1 AND seller_id = $2`,
        by,
      );
    return {
      accounts: await one(
        `SELECT count(*)::int AS n FROM identity.accounts
          WHERE market_id = $1 AND population = 'seller' AND email_normalized = $2`,
        [code, email],
      ),
      memberships: await count('seller_memberships'),
      sessions: await count('sessions'),
      invitations: await count('invitations'),
    };
  }
  const CHILD_TABLES = [
    'password_credentials',
    'role_assignments',
    'one_time_links',
    'second_factors',
    'sign_in_challenges',
  ] as const;
  /** How many rows each table keeps about one account. */
  async function childRowsOf(accountId: Id<'Account'>) {
    const counts: Partial<Record<(typeof CHILD_TABLES)[number], number>> = {};
    for (const table of CHILD_TABLES) {
      counts[table] = await one(
        `SELECT count(*)::int AS n FROM identity.${table} WHERE market_id = $1 AND account_id = $2`,
        [code, accountId],
      );
    }
    return counts;
  }
  /** A reset link, an active second factor with a recovery code, and an open challenge. */
  async function linkFactorAndChallengeOf(accountId: Id<'Account'>) {
    const factorId = newId();
    await sql.query(
      `INSERT INTO identity.one_time_links (id, market_id, tenant_id, account_id, purpose,
       requested_at, version) VALUES ($1, $2, 'default', $3, 'reset-password', now(), 1)`,
      [newId(), code, accountId],
    );
    await sql.query(
      `INSERT INTO identity.second_factors (id, market_id, tenant_id, account_id, state,
       secret_ciphertext, activated_at, created_at, version)
       VALUES ($1, $2, 'default', $3, 'active', 'sealed', now(), now(), 1)`,
      [factorId, code, accountId],
    );
    await sql.query(
      `INSERT INTO identity.recovery_codes (market_id, tenant_id, second_factor_id, position,
       code_hash) VALUES ($1, 'default', $2, 1, $3)`,
      [code, factorId, randomBytes(32)],
    );
    await sql.query(
      `INSERT INTO identity.sign_in_challenges (id, market_id, tenant_id, account_id, purpose,
       token_hash, attempts, credential_changed_at, expires_at, created_at)
       VALUES ($1, $2, 'default', $3, 'second-factor', $4, 0, now(), now() + interval '5 minutes',
               now())`,
      [newId(), code, accountId, randomBytes(32)],
    );
    return factorId;
  }
  const NOTHING = { accounts: 0, memberships: 0, sessions: 0, invitations: 0 };
  const keyIsLive = async (subjectId: string) =>
    (
      await sql.query<{ live: boolean }>(
        `SELECT wrapped_key IS NOT NULL AS live FROM platform.subject_keys
          WHERE market_id = $1 AND subject_id = $2`,
        [code, subjectId],
      )
    ).rows[0]!.live;
  const stored = async (sellerId: Id<'Seller'>) =>
    (
      await sql.query<{ state: string; erased: boolean; version: number }>(
        `SELECT state, erased_at IS NOT NULL AS erased, version FROM identity.seller_access
          WHERE market_id = $1 AND seller_id = $2`,
        [code, sellerId],
      )
    ).rows[0]!;

  it('deletes the account, credential, role, session and invitation; keeps the decision', async () => {
    const { sellerId, email, owner } = await owned();
    const neighbour = await owned();
    await reject(sellerId);
    expect((await signIn(email)).ok).toBe(true);
    expect(await left(sellerId, email)).toMatchObject({ accounts: 1, sessions: 1 });
    const factorId = await linkFactorAndChallengeOf(owner);
    expect(await childRowsOf(owner)).toEqual({
      password_credentials: 1,
      role_assignments: 1,
      one_time_links: 1,
      second_factors: 1,
      sign_in_challenges: 1,
    });

    expect(await erase(sellerId)).toEqual({
      ok: true,
      value: { code: 'seller-access.erased', sellerId },
    });

    expect(await left(sellerId, email)).toEqual(NOTHING);
    expect(await childRowsOf(owner)).toEqual({
      password_credentials: 0,
      role_assignments: 0,
      one_time_links: 0,
      second_factors: 0,
      sign_in_challenges: 0,
    });
    expect(
      await one(
        `SELECT count(*)::int AS n FROM identity.recovery_codes
          WHERE market_id = $1 AND second_factor_id = $2`,
        [code, factorId],
      ),
    ).toBe(0);
    expect(await keyIsLive(owner)).toBe(false);
    expect(await keyIsLive(sellerId)).toBe(false);
    expect(await stored(sellerId)).toMatchObject({ state: 'rejected', erased: true });
    const latest = await inUnit(market, () => decisions.latestOf(market, sellerId));
    expect(latest).toMatchObject({ decision: 'rejected', reason: null, reasonErased: true });
    expect(await left(neighbour.sellerId, neighbour.email)).toMatchObject({
      accounts: 1,
      memberships: 1,
    });
    expect(await keyIsLive(neighbour.sellerId)).toBe(true);

    // Again: the same end, nothing written.
    const before = await stored(sellerId);
    expect(codeOf(await erase(sellerId))).toBe('seller-access.already-erased');
    expect(await stored(sellerId)).toEqual(before);
    // The person can start again with the same address; the old account does not open.
    expect((await signIn(email)).ok).toBe(false);
    const again = await app.get(RegisterSeller).execute(testCallContext(market, 'anonymous'), {
      displayName: 'Amina Rahman',
      email,
      password: PASSWORD,
      origin: client().origin,
    });
    expect(codeOf(again as never)).toBe('sign-up.accepted');
    const { rows } = await sql.query<{ id: string; seller_id: string }>(
      `SELECT a.id, m.seller_id FROM identity.accounts a
         JOIN identity.seller_memberships m ON m.market_id = a.market_id AND m.account_id = a.id
        WHERE a.market_id = $1 AND a.population = 'seller' AND a.email_normalized = $2`,
      [code, email],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).not.toBe(owner);
    expect(rows[0]!.seller_id).not.toBe(sellerId);
  });

  it('is unknown to every read and every decision afterwards', async () => {
    const { sellerId } = await owned();
    const waiting = await invited();
    const old = await invited();
    await inUnit(market, () => invitations.removeAllOfSeller(market, waiting.sellerId));
    const kept = await owned();
    const counts = () => inUnit(market, () => reader.stateCounts(market));
    const before = await counts();
    const page = { after: null, limit: 500 };
    const ownerless = async () =>
      (await inUnit(market, () => reader.ownerlessSellers(market, page))).map((s) => s.sellerId);
    expect(await ownerless()).toContain(waiting.sellerId);

    expect((await erase(sellerId)).ok).toBe(true);
    expect((await erase(waiting.sellerId)).ok).toBe(true);
    // The link of an invitation sent before opens nothing any more.
    expect((await erase(old.sellerId)).ok).toBe(true);
    expect(codeOf(await accept(old.token))).toBe('invitation.rejected');

    const ids = [sellerId, waiting.sellerId, kept.sellerId];
    const seen = await inUnit(market, async () => ({
      registered: (await sellers.findRegistered(market, ids)).map((s) => s.state.sellerId),
      summaries: (await reader.summariesOf(market, ids)).map((s) => s.sellerId),
      owned: (
        await reader.ownedSellers(market, {
          state: null,
          sellerIds: ids,
          ownerAccountId: null,
          after: null,
          limit: 10,
        })
      ).map((s) => s.sellerId),
      inState: await reader.sellerIdsInState(market, {
        state: 'pending',
        before: null,
        limit: 500,
        reapply: null,
      }),
      listed: (await sellers.listRegistered(market, null, 500)).map((s) => s.sellerId),
    }));
    for (const found of Object.values(seen)) {
      expect(found).toContain(kept.sellerId);
      expect(found).not.toContain(sellerId);
      expect(found).not.toContain(waiting.sellerId);
    }
    expect(await ownerless()).not.toContain(waiting.sellerId);
    expect((await counts()).pending).toBe(before.pending - 3);
    const by = await admin();
    expect(
      codeOf(await app.get(ApproveSellerAccess).execute(by, { sellerId, basisId: null })),
    ).toBe('seller.unknown');
    const invite = await app.get(InviteSeller).execute(by, {
      email: `late.${randomUUID()}@erasure.example`,
      displayName: 'Amina Rahman',
      sellerId,
      origin: client().origin,
    });
    expect(codeOf(invite as never)).toBe('seller.unknown');
  });

  it('refuses an approved seller, and does not see a seller of another Market', async () => {
    const { sellerId, email } = await owned();

    expect(codeOf(await erase(sellerId, other))).toBe('seller.unknown');
    const approved = await app
      .get(ApproveSellerAccess)
      .execute(await admin(), { sellerId, basisId: null });
    expect(approved.ok).toBe(true);
    expect(codeOf(await erase(sellerId))).toBe('seller-access.not-erasable');

    expect(await left(sellerId, email)).toMatchObject({ accounts: 1, memberships: 1 });
    expect(await keyIsLive(sellerId)).toBe(true);
    expect(await stored(sellerId)).toMatchObject({ state: 'approved', erased: false });
  });

  it('keeps the mark off an approved, a suspended and an unregistered seller (the CHECK)', async () => {
    const { sellerId } = await invited();
    const set = (assignments: string) =>
      sql.query(
        `UPDATE identity.seller_access SET ${assignments} WHERE market_id = $1 AND seller_id = $2`,
        [code, sellerId],
      );
    const violation = { code: '23514', constraint: 'seller_access_erased_check' };

    await expect(set(`erased_at = now(), state = 'approved'`)).rejects.toMatchObject(violation);
    await expect(set(`erased_at = now(), state = 'suspended'`)).rejects.toMatchObject(violation);
    await expect(set(`erased_at = now(), registered_at = NULL`)).rejects.toMatchObject(violation);
    await set(`erased_at = now()`);
    // Nothing moves an erased seller on, whatever a caller tries.
    await expect(set(`state = 'approved'`)).rejects.toMatchObject(violation);
  });

  describe.each(['the erasure', 'the other'] as const)('races, %s first in the queue', (head) => {
    /**
     * Holds the seller's row, starts both units one after the other, waits until both queue behind
     * the row, and lets go: they overlap for certain, in the order of `head`.
     */
    async function race<T>(sellerId: Id<'Seller'>, other: () => Promise<T>) {
      const holder = new Client({ connectionString: testDatabaseUrl() });
      await holder.connect();
      try {
        const { rows } = await holder.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
        await holder.query('BEGIN');
        await holder.query(
          `SELECT 1 FROM identity.seller_access WHERE market_id = $1 AND seller_id = $2 FOR UPDATE`,
          [code, sellerId],
        );
        const queued = async (n: number) => {
          const deadline = Date.now() + 2500;
          for (;;) {
            const waiting = await one(
              `WITH RECURSIVE waiting(pid) AS (
                 SELECT $1::int
                 UNION
                 SELECT a.pid FROM pg_stat_activity a
                   JOIN waiting w ON w.pid = ANY (pg_blocking_pids(a.pid)))
               SELECT count(*)::int - 1 AS n FROM waiting`,
              [rows[0]!.pid],
            );
            if (waiting >= n) return;
            if (Date.now() > deadline) throw new Error(`${waiting} of ${n} units queued`);
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
        };
        const both = async <A, B>(first: () => Promise<A>, second: () => Promise<B>) => {
          const a = first();
          await queued(1);
          const b = second();
          await queued(2);
          await holder.query('COMMIT');
          return Promise.all([a, b]);
        };
        if (head === 'the erasure') return await both(() => erase(sellerId), other);
        const [answer, erased] = await both(other, () => erase(sellerId));
        return [erased, answer] as const;
      } finally {
        await holder.end();
      }
    }

    it('with an approval: exactly one of the two wins', async () => {
      const { sellerId, email } = await owned();
      const by = await admin();

      const [erased, approved] = await race(sellerId, () =>
        app.get(ApproveSellerAccess).execute(by, { sellerId, basisId: null }),
      );

      expect([
        ['seller-access.erased', 'seller.unknown'],
        ['seller-access.not-erasable', 'seller-access.approved'],
      ]).toContainEqual([codeOf(erased), codeOf(approved)]);
      if (approved.ok) {
        expect(await left(sellerId, email)).toMatchObject({ accounts: 1, memberships: 1 });
        expect(await keyIsLive(sellerId)).toBe(true);
      } else {
        expect(await left(sellerId, email)).toEqual(NOTHING);
        expect(await stored(sellerId)).toMatchObject({ state: 'pending', erased: true });
      }
    });

    it('with a re-application: the seller ends erased', async () => {
      const { sellerId, email, owner } = await owned();
      await reject(sellerId);
      const as = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: owner,
          sessionId: newId<'Session'>(),
          sellerId,
        }),
      );

      const [erased] = await race(sellerId, () =>
        app.get(ReapplySellerAccess).execute(as, { sellerId }),
      );

      expect(codeOf(erased)).toBe('seller-access.erased');
      expect(await left(sellerId, email)).toEqual(NOTHING);
      expect((await stored(sellerId)).erased).toBe(true);
    });

    it('with an acceptance: no account survives', async () => {
      const { sellerId, email, token } = await invited();

      const [erased] = await race(sellerId, () => accept(token));

      expect(codeOf(erased)).toBe('seller-access.erased');
      expect(await left(sellerId, email)).toEqual(NOTHING);
    });

    it('with a new invitation: none is left behind', async () => {
      const { sellerId, email } = await invited();
      await inUnit(market, () => invitations.removeAllOfSeller(market, sellerId));
      const by = await admin();

      const [erased] = await race(sellerId, () =>
        app.get(InviteSeller).execute(by, {
          email,
          displayName: 'Amina Rahman',
          sellerId,
          origin: client().origin,
        }),
      );

      expect(codeOf(erased)).toBe('seller-access.erased');
      expect(await left(sellerId, email)).toEqual(NOTHING);
    });

    it('with a sign-in: no session survives', async () => {
      const { sellerId, email } = await owned();

      const [erased] = await race(sellerId, () => signIn(email));

      expect(codeOf(erased)).toBe('seller-access.erased');
      expect(await left(sellerId, email)).toEqual(NOTHING);
    });

    it('with a second erasure: one erases, the other finds it done', async () => {
      const { sellerId } = await owned();

      const codes = (await race(sellerId, () => erase(sellerId))).map(codeOf).sort();

      expect(codes).toEqual(['seller-access.already-erased', 'seller-access.erased']);
      const audits = await one(
        `SELECT count(*)::int AS n FROM platform.audit_log
          WHERE market_id = $1 AND target_id = $2 AND action = 'identity.seller-access.erased'`,
        [code, sellerId],
      );
      expect(audits).toBe(1);
    });
  });
});
