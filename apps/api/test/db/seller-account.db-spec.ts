import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import request from 'supertest';
import { PurgeExpired } from '../../src/modules/identity/application/use-cases/purge-expired.use-case';
import { PurgeUnverifiedAccounts } from '../../src/modules/identity/application/use-cases/purge-unverified-accounts.use-case';
import { SeedRoles } from '../../src/modules/identity/application/use-cases/seed-roles.use-case';
import { CheckedInRoleSeed } from '../../src/modules/identity/infrastructure/seed/checked-in-role-seed';
import {
  SELLER_ACCESS_CONTRACT,
  type SellerAccessContract,
} from '../../src/modules/identity/contracts/seller-access.contract';
import { IdentityModule } from '../../src/modules/identity/identity.module';
import {
  AUDIT_WRITER,
  AuditWriteRefusedError,
  type AuditWriter,
} from '../../src/platform/audit/audit-writer';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { OUTBOX_RELAY, type OutboxRelay } from '../../src/platform/events/event-bus';
import { EVENT_DISPATCHER, type EventDispatcher } from '../../src/platform/events/event-delivery';
import {
  MAIL_TRANSPORT,
  type MailMessage,
  type MailTransport,
} from '../../src/platform/mail/mail-transport';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { createTestApp } from '../support/test-app';
import { panelHeaders, TEST_MARKETS } from '../support/test-config';
import { marketOf } from './persistence-support';
import { sellerTestDatabaseUrl } from './test-database';

// Seller self-registration, confirmation, limited sign-in, the facade reads, the welcome mail and
// the purge on PostgreSQL (identity design 3.1, 3.3, 5.5, 5.6, 6.1 to 6.4, 6.7, 8.1, 8.2, 9; data
// design 3.9; slice 5), for both Market fixtures: the real application with its controllers,
// use cases, repositories, relay, in-process bus, dispatcher and mail handlers, as the
// application role. Only the clock is fixed and the mail transport captures what it is given.
// This file runs on its own copy of the run database (global-setup.ts): the relay and the
// dispatcher claim every due row of a Market.

const PASSWORD = 'correct horse battery staple';
const NAME = 'Amina Rahman';
const TOKEN_IN_URL = /#(ml1_[A-Za-z0-9_-]{43})$/m;

class CapturingTransport implements MailTransport {
  readonly sent: MailMessage[] = [];

  send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }

  to(address: string): MailMessage[] {
    return this.sent.filter((mail) => mail.to === address);
  }
}

const tokenOf = (mail: MailMessage): string => {
  const match = TOKEN_IN_URL.exec(mail.text);
  if (match === null) throw new Error('the mail carries no link token');
  return match[1]!;
};

describe.each(TEST_MARKETS)('seller accounts in market %s (database integration)', (code) => {
  const market = marketOf(code);
  const clock = new FixedClock(Temporal.Instant.from('2026-10-08T00:00:00Z'));
  const transport = new CapturingTransport();
  let app: NestExpressApplication;
  let sql: Client;
  let relay: OutboxRelay;
  let dispatcher: EventDispatcher;
  let logs: jest.SpyInstance[];

  beforeEach(async () => {
    ({ app } = await createTestApp({
      env: { DATABASE_URL: sellerTestDatabaseUrl() },
      // Seller routes need the seller panel's origin on the list (identity design 6.4).
      panelOrigins: true,
      override: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(MAIL_TRANSPORT)
          .useValue(transport),
    }));
    relay = app.get<OutboxRelay>(OUTBOX_RELAY);
    dispatcher = app.get<EventDispatcher>(EVENT_DISPATCHER);
    await app.get(SeedRoles).execute(systemContext(), {});
  });
  afterEach(async () => {
    await app.close();
  });

  beforeAll(async () => {
    sql = new Client({ connectionString: sellerTestDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
  });

  beforeEach(() => {
    // A new day per test: the mail and sign-in counters of an earlier test have expired.
    clock.advance(Temporal.Duration.from({ hours: 25 }));
    logs = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
  });
  afterEach(() => logs.forEach((spy) => spy.mockRestore()));

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    http()
      .post(`/identity/seller/${path}`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'seller'), ...headers })
      .send(body);
  const signUp = (email: string) =>
    post('sign-up', { displayName: NAME, email, password: PASSWORD });
  const systemContext = () => testCallContext(market, 'system', `db-seller-${randomUUID()}`);
  const newAddress = () => `Seller.Owner+${randomUUID()}@Example.com`;
  const identity = () => app.get(MarketRegistry).get(market.marketId).identity;
  const expectedState = () =>
    (app.get(MarketRegistry).get(market.marketId).sellers?.approvalRequired ?? true)
      ? 'pending'
      : 'approved';

  async function settle(): Promise<void> {
    for (;;) {
      const published = (await relay.runOnce()).published;
      const claimed = (await dispatcher.runOnce()).claimed;
      if (published === 0 && claimed === 0) return;
    }
  }

  /** The seller rows of an owner's address, read as the application role. */
  async function rowsOf(email: string) {
    const account = (
      await sql.query<{ id: string; email_verified_at: Date | null; display_name: string }>(
        `SELECT id, email_verified_at, display_name FROM identity.accounts
          WHERE market_id = $1 AND population = 'seller' AND email_normalized = $2`,
        [code, email.toLowerCase()],
      )
    ).rows[0];
    if (account === undefined) return undefined;
    const membership = (
      await sql.query<{ seller_id: string; state: string }>(
        'SELECT seller_id, state FROM identity.seller_memberships WHERE market_id = $1 AND account_id = $2',
        [code, account.id],
      )
    ).rows;
    const sellerId = membership[0]?.seller_id;
    const access = (
      await sql.query<{ state: string; origin: string; registered_at: Date | null }>(
        'SELECT state, origin, registered_at FROM identity.seller_access WHERE market_id = $1 AND seller_id = $2',
        [code, sellerId ?? '00000000-0000-0000-0000-000000000000'],
      )
    ).rows[0];
    const assignment = (
      await sql.query<{ scope: string; kind: string; assigned_by_account_id: string | null }>(
        `SELECT r.scope, r.kind, a.assigned_by_account_id
          FROM identity.role_assignments a JOIN identity.roles r ON r.id = a.role_id
          WHERE a.market_id = $1 AND a.account_id = $2`,
        [code, account.id],
      )
    ).rows;
    return { account, membership, sellerId, access, assignment };
  }

  /**
   * The audit rows of this Market naming `subject` as target or in `after` (slice 6b), by
   * action: rows of one unit share their `occurred_at`, and ids are random below the millisecond.
   */
  async function auditRowsOf(subject: string) {
    const { rows } = await sql.query<{
      action: string;
      actor_type: string;
      actor_id: string | null;
      target_type: string;
      target_id: string;
      before: unknown;
      after: Record<string, unknown> | null;
    }>(
      `SELECT action, actor_type, actor_id, target_type, target_id, before, after
         FROM platform.audit_log
        WHERE market_id = $1
          AND (target_id = $2 OR after->>'sellerId' = $2 OR after->>'accountId' = $2)
        ORDER BY action`,
      [code, subject],
    );
    return rows;
  }

  const keyOf = async (subject: string) =>
    (
      await sql.query<{ destroyed_at: Date | null }>(
        'SELECT destroyed_at FROM platform.subject_keys WHERE subject_id = $1',
        [subject],
      )
    ).rows[0];

  /** Signs up and confirms by the mailed link; answers the address and the confirmation. */
  async function registered() {
    const email = newAddress();
    expect((await signUp(email)).status).toBe(202);
    await settle();
    const confirmed = await post('confirm-email', {
      token: tokenOf(transport.to(email)[0]!),
      password: PASSWORD,
    });
    expect(confirmed.status).toBe(200);
    return { email, confirmed };
  }

  it('seeds one system role per scope and the default roles, idempotently', async () => {
    await app.get(SeedRoles).execute(systemContext(), {});

    const { rows } = await sql.query<{ scope: string; seed_code: string }>(
      `SELECT scope, seed_code FROM identity.roles WHERE market_id = $1 AND kind = 'system'
        ORDER BY scope`,
      [code],
    );
    expect(rows).toEqual([
      { scope: 'platform', seed_code: 'platform-administrator' },
      { scope: 'seller', seed_code: 'seller-owner' },
    ]);

    // identity.role.seeded once per role, by the run that created it; every later run (each
    // test seeds again) writes none (slice 6b; platform-audit.md 5 row 1). Since slice 8a-1 the
    // seed also holds the default roles of 5.6, each seeded once as well.
    const { rows: everySeeded } = await sql.query<{ target_id: string }>(
      `SELECT target_id FROM platform.audit_log
        WHERE market_id = $1 AND action = 'identity.role.seeded'`,
      [code],
    );
    const { rows: everyRole } = await sql.query<{ id: string }>(
      `SELECT id FROM identity.roles WHERE market_id = $1 AND seed_code IS NOT NULL`,
      [code],
    );
    expect(everyRole).toHaveLength(new CheckedInRoleSeed().roles().length);
    expect(everySeeded.map((r) => r.target_id).sort()).toEqual(everyRole.map((r) => r.id).sort());

    const { rows: seeded } = await sql.query<{
      target_id: string;
      actor_type: string;
      after: unknown;
    }>(
      `SELECT target_id, actor_type, after FROM platform.audit_log
        WHERE market_id = $1 AND action = 'identity.role.seeded' AND after->>'kind' = 'system'
        ORDER BY after->>'scope'`,
      [code],
    );
    const { rows: roles } = await sql.query<{ id: string }>(
      `SELECT id FROM identity.roles WHERE market_id = $1 AND kind = 'system' ORDER BY scope`,
      [code],
    );
    expect(seeded).toEqual([
      {
        target_id: roles[0]!.id,
        actor_type: 'SYSTEM',
        after: { scope: 'platform', kind: 'system', seedVersion: expect.any(Number) as unknown },
      },
      {
        target_id: roles[1]!.id,
        actor_type: 'SYSTEM',
        after: { scope: 'seller', kind: 'system', seedVersion: expect.any(Number) as unknown },
      },
    ]);
  });

  it('signs up the founding rows, mails the seller link, and confirming registers the seller once', async () => {
    const email = newAddress();
    expect((await signUp(email)).status).toBe(202);

    const before = (await rowsOf(email))!;
    expect(before.account).toMatchObject({ email_verified_at: null, display_name: NAME });
    expect(before.membership).toEqual([{ seller_id: before.sellerId, state: 'active' }]);
    expect(before.access).toEqual({ state: expectedState(), origin: 'self', registered_at: null });
    expect(before.assignment).toEqual([
      { scope: 'seller', kind: 'system', assigned_by_account_id: null },
    ]);
    expect(await keyOf(before.sellerId!)).toEqual({ destroyed_at: null });
    // No founding row before the email is verified (identity design 5.5).
    expect(await auditRowsOf(before.sellerId!)).toEqual([]);

    await settle();
    const [mail] = transport.to(email);
    // A failed verification (a wrong password) writes no audit row either.
    const refused = await post('confirm-email', {
      token: tokenOf(mail!),
      password: `${PASSWORD}!`,
    });
    expect(refused.status).not.toBe(200);
    expect(await auditRowsOf(before.sellerId!)).toEqual([]);
    expect(mail!.text).toContain(`${identity().links.targets.seller!['verify-email']}#ml1_`);

    const confirmed = await post('confirm-email', { token: tokenOf(mail!), password: PASSWORD });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toMatchObject({ sellerAccess: expectedState() });
    expect((confirmed.headers['set-cookie'] as unknown as string[])[0]).toMatch(
      new RegExp(`^__Host-session-seller-${code}=ms1_[^;]+; Path=/`),
    );
    const after = (await rowsOf(email))!;
    expect(after.access!.registered_at).not.toBeNull();
    const { rows: events } = await sql.query<{ payload: unknown }>(
      `SELECT payload FROM identity.outbox WHERE market_id = $1 AND aggregate_id = $2
        AND type = 'identity.seller-registered.v1'`,
      [code, after.sellerId],
    );
    expect(events).toEqual([
      {
        payload: {
          sellerId: after.sellerId,
          ownerAccountId: after.account.id,
          origin: 'self',
          accessState: expectedState(),
        },
      },
    ]);
    const { rows: sessions } = await sql.query<{ seller_id: string; population: string }>(
      'SELECT seller_id, population FROM identity.sessions WHERE market_id = $1 AND account_id = $2',
      [code, after.account.id],
    );
    expect(sessions).toEqual([{ seller_id: after.sellerId, population: 'seller' }]);

    // The three founding rows, in the unit of the verification (slice 6b; identity design 5.5).
    const { rows: ownerRole } = await sql.query<{ role_id: string }>(
      'SELECT role_id FROM identity.role_assignments WHERE market_id = $1 AND account_id = $2',
      [code, after.account.id],
    );
    const named = {
      sellerId: after.sellerId,
      accountId: after.account.id,
      boundSubjectId: after.account.id,
    };
    const founding = await auditRowsOf(after.sellerId!);
    expect(founding).toEqual([
      {
        action: 'identity.account-role.assigned',
        actor_type: 'ANONYMOUS',
        actor_id: null,
        target_type: 'identity.account',
        target_id: after.account.id,
        before: null,
        after: { ...named, roleId: ownerRole[0]!.role_id, scope: 'seller', founding: true },
      },
      {
        action: 'identity.seller-access.founded',
        actor_type: 'ANONYMOUS',
        actor_id: null,
        target_type: 'identity.seller-access',
        target_id: after.sellerId,
        before: null,
        after: { ...named, state: expectedState(), origin: 'self' },
      },
      {
        action: 'identity.seller-member.added',
        actor_type: 'ANONYMOUS',
        actor_id: null,
        target_type: 'identity.seller-access',
        target_id: after.sellerId,
        before: null,
        after: { ...named, roleId: ownerRole[0]!.role_id, founding: true },
      },
    ]);
    // AC 12: no address, name or free text in any audit row of the Market.
    const { rows: everything } = await sql.query<{ text: string }>(
      'SELECT row_to_json(a)::text AS text FROM platform.audit_log a WHERE market_id = $1',
      [code],
    );
    for (const { text } of everything) {
      expect(text.toLowerCase()).not.toContain(email.toLowerCase());
      expect(text).not.toContain(NAME);
      expect(text).not.toContain(PASSWORD);
    }

    // The welcome mail goes out once the event is dispatched; the link mail had the token.
    await settle();
    const mails = transport.to(email);
    expect(mails).toHaveLength(2);
    expect(mails[1]!.text).not.toContain('ml1_');
    expect(mails[1]!.text).toContain(identity().links.targets.seller!['sign-in']);
  });

  it('a refused founding row rolls back the whole verification: no registration, session, event or row (Sajad L5)', async () => {
    const email = newAddress();
    expect((await signUp(email)).status).toBe(202);
    await settle();
    const token = tokenOf(transport.to(email)[0]!);
    // The writer refuses the second founding row: the first one must roll back with it.
    const writer = app.select(IdentityModule).get<AuditWriter>(AUDIT_WRITER, { strict: true });
    const record = writer.record.bind(writer);
    const refusing = jest
      .spyOn(writer, 'record')
      .mockImplementation(
        (
          context: Parameters<AuditWriter['record']>[0],
          entry: Parameters<AuditWriter['record']>[1],
        ) => {
          if (entry.action === 'identity.seller-member.added') {
            return Promise.reject(new AuditWriteRefusedError('entry-invalid', 'after'));
          }
          return record(context, entry);
        },
      );

    const refused = await post('confirm-email', { token, password: PASSWORD });

    expect(refused.status).not.toBe(200);
    const rows = (await rowsOf(email))!;
    expect(rows.account.email_verified_at).toBeNull();
    expect(rows.access!.registered_at).toBeNull();
    expect(await auditRowsOf(rows.sellerId!)).toEqual([]);
    const { rows: sessions } = await sql.query(
      'SELECT 1 FROM identity.sessions WHERE market_id = $1 AND account_id = $2',
      [code, rows.account.id],
    );
    expect(sessions).toEqual([]);
    const { rows: events } = await sql.query(
      `SELECT 1 FROM identity.outbox WHERE market_id = $1 AND aggregate_id = $2
        AND type = 'identity.seller-registered.v1'`,
      [code, rows.sellerId],
    );
    expect(events).toEqual([]);

    // With the writer back, the same link verifies and founds once.
    refusing.mockRestore();
    expect((await post('confirm-email', { token, password: PASSWORD })).status).toBe(200);
    expect(await auditRowsOf(rows.sellerId!)).toHaveLength(3);
  });

  it('signs in with "keep me signed in", reads the session and status, then the facade answers', async () => {
    const { email } = await registered();
    const { sellerId } = (await rowsOf(email))!;

    const signedIn = await post('sign-in', { email, password: PASSWORD, keepSignedIn: true });
    expect(signedIn.status).toBe(200);
    const [setCookie] = signedIn.headers['set-cookie'] as unknown as string[];
    expect(setCookie).toMatch(/; Max-Age=\d+; /);
    const cookie = setCookie!.split(';', 1)[0]!;

    const session = await http()
      .get('/identity/seller/session')
      .set({ 'x-market-id': code, cookie });
    const status = await http().get('/identity/seller/status').set({ 'x-market-id': code, cookie });
    expect(session.status).toBe(200);
    expect(session.body).toMatchObject({ sellerId, sellerAccessState: expectedState() });
    expect(session.body).toHaveProperty('roleId', expect.any(String));
    expect(status.body).toMatchObject({ sellerId, state: expectedState(), reason: null });

    const facade = app.get<SellerAccessContract>(SELLER_ACCESS_CONTRACT);
    await expect(
      facade.sellerAccessOf(systemContext(), [sellerId as Id<'Seller'>]),
    ).resolves.toEqual({
      ok: true,
      value: [expect.objectContaining({ sellerId, state: expectedState() })],
    });
    const items: unknown[] = [];
    let after: Id<'Seller'> | null = null;
    for (;;) {
      const page = await facade.listRegisteredSellers(systemContext(), { after, limit: 500 });
      if (!page.ok) throw new Error('listRegisteredSellers failed');
      items.push(...page.value.items);
      if (page.value.next === null) break;
      after = page.value.next;
    }
    expect(items).toContainEqual({ sellerId, origin: 'self' });
  });

  it('a suspended seller cannot sign in, and its open session stops', async () => {
    const { email, confirmed } = await registered();
    const { sellerId } = (await rowsOf(email))!;
    const cookie = (confirmed.headers['set-cookie'] as unknown as string[])[0]!.split(';', 1)[0]!;
    // Decisions arrive with slice 9; the test sets the state as the owner of the database.
    const owner = new Client({ connectionString: process.env.TEST_SELLER_OWNER_DATABASE_URL });
    await owner.connect();
    try {
      await owner.query(
        `UPDATE identity.seller_access SET state = 'suspended', version = version + 1
          WHERE market_id = $1 AND seller_id = $2`,
        [code, sellerId],
      );
    } finally {
      await owner.end();
    }

    const signIn = await post('sign-in', { email, password: PASSWORD });
    const session = await http()
      .get('/identity/seller/session')
      .set({ 'x-market-id': code, cookie });

    expect(signIn.body).toEqual({ statusCode: 403, code: 'seller-access.suspended' });
    expect(session.body).toEqual({ statusCode: 401, code: 'session.invalid' });
  });

  it('two sign-ups of one new address at once make one seller', async () => {
    const email = newAddress();

    const answers = await Promise.all([signUp(email), signUp(email)]);

    // Under load both serializable units can lose to each other until the last attempt
    // (platform persistence design 3.1 row 7): the platform then answers `conflict.retry`, which
    // tells the client to repeat the request. That is a valid answer; two sellers never are.
    // An answer other than 202 is that 409 and nothing else, and repeating it is accepted.
    for (const answer of answers.filter((a) => a.status !== 202)) {
      expect(answer.body).toEqual({ statusCode: 409, code: 'conflict.retry' });
      expect((await signUp(email)).status).toBe(202);
    }
    const rows = (await rowsOf(email))!;
    expect(rows.membership).toHaveLength(1);
    const { rows: owned } = await sql.query(
      `SELECT 1 FROM identity.accounts WHERE market_id = $1 AND population = 'seller'
        AND email_normalized = $2`,
      [code, email.toLowerCase()],
    );
    expect(owned).toHaveLength(1);
  });

  describe('sign-up with an emailed code (ADR-0071 decision 6)', () => {
    /** Name and email, the reference opened by a browser, the mailed code entered. */
    async function codeEntered(email: string): Promise<string> {
      const started = await post('sign-up/code', { displayName: NAME, email });
      expect(started.status).toBe(202);
      const opened = await post('sign-up/code/open', {
        reference: (started.body as { reference: string }).reference,
      });
      expect(opened.status).toBe(200);
      const cookie = opened.headers['set-cookie']![0]!.split(';', 1)[0]!;
      await settle();
      const digits = /\n(\d{6})\n/.exec(transport.to(email).at(-1)!.text)![1]!;
      const verified = await post('sign-up/code/verify', { code: digits }, { cookie });
      expect(verified.body).toMatchObject({ code: 'password-required' });
      return cookie;
    }
    const setPassword = (cookie: string, password = PASSWORD) =>
      post('sign-up/code/password', { password }, { cookie });
    const requestRow = async (email: string) =>
      (
        await sql.query<{ completed_at: Date | null }>(
          `SELECT completed_at FROM identity.seller_sign_up_requests
            WHERE market_id = $1 AND email_normalized = $2`,
          [code, email.toLowerCase()],
        )
      ).rows[0];

    it('creates a confirmed, registered seller once, even when the password is sent twice', async () => {
      const email = newAddress();
      const cookie = await codeEntered(email);
      expect(await rowsOf(email)).toBeUndefined();

      const answers = await Promise.all([setPassword(cookie), setPassword(cookie)]);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 400]);

      await settle();
      const rows = (await rowsOf(email))!;
      expect(rows.account).toMatchObject({ display_name: NAME });
      expect(rows.account.email_verified_at).not.toBeNull();
      expect(rows.membership).toEqual([{ seller_id: rows.sellerId, state: 'active' }]);
      expect(rows.access).toMatchObject({ state: expectedState(), origin: 'self' });
      expect(rows.access!.registered_at).not.toBeNull();
      expect(rows.assignment).toEqual([
        { scope: 'seller', kind: 'system', assigned_by_account_id: null },
      ]);
      expect((await auditRowsOf(rows.sellerId!)).map((row) => row.action)).toEqual([
        'identity.account-role.assigned',
        'identity.seller-access.founded',
        'identity.seller-member.added',
      ]);
      expect((await requestRow(email))!.completed_at).not.toBeNull();
      // The code, then the welcome mail; no link to confirm.
      expect(transport.to(email)).toHaveLength(2);
      expect(transport.to(email).some((mail) => TOKEN_IN_URL.test(mail.text))).toBe(false);
      expect((await post('sign-in', { email, password: PASSWORD })).status).toBe(200);
    });

    it('claims an unconfirmed sign-up: its password and its mailed link stop working', async () => {
      const email = newAddress();
      const theirs = 'an earlier visitor password';
      expect(
        (await post('sign-up', { displayName: 'Someone Else', email, password: theirs })).status,
      ).toBe(202);
      await settle();
      const link = tokenOf(transport.to(email)[0]!);
      const before = (await rowsOf(email))!;

      const cookie = await codeEntered(email);
      const done = await setPassword(cookie);
      expect(done.status).toBe(200);
      const session = done.headers['set-cookie']![0]!.split(';', 1)[0]!;
      const me = await http()
        .get('/identity/seller/session')
        .set({ 'x-market-id': code, cookie: session });
      expect(me.status).toBe(200);
      await settle();

      const after = (await rowsOf(email))!;
      expect(after.account).toMatchObject({ id: before.account.id, display_name: NAME });
      expect(after.account.email_verified_at).not.toBeNull();
      expect(after.sellerId).toBe(before.sellerId);
      expect(after.access!.registered_at).not.toBeNull();
      const confirmed = await post('confirm-email', { token: link, password: theirs });
      expect(confirmed.status).toBe(400);
      expect((await post('sign-in', { email, password: theirs })).status).toBe(401);
      expect((await post('sign-in', { email, password: PASSWORD })).status).toBe(200);
      const { rows: open } = await sql.query(
        `SELECT 1 FROM identity.sessions
          WHERE market_id = $1 AND account_id = $2 AND revoked_at IS NULL`,
        [code, after.account.id],
      );
      // The session of the claim and the sign-in above.
      expect(open).toHaveLength(2);
      // The link, the code and the welcome mail: no "you already have an account" mail.
      expect(transport.to(email)).toHaveLength(3);
    });

    it('is purged once its window ended, and not before', async () => {
      const [old, live] = [newAddress(), newAddress()];
      await post('sign-up/code', { displayName: NAME, email: old });
      clock.advance(Temporal.Duration.from({ hours: 2 }));
      await post('sign-up/code', { displayName: NAME, email: live });

      const purged = await app.get(PurgeExpired).execute(systemContext(), {});

      expect(purged.ok).toBe(true);
      expect(await requestRow(old)).toBeUndefined();
      expect(await requestRow(live)).toBeDefined();
    });

    it('confirming by the older link and setting the password at once make one owner', async () => {
      const email = newAddress();
      const theirs = 'an earlier visitor password';
      await post('sign-up', { displayName: 'Someone Else', email, password: theirs });
      await settle();
      const token = tokenOf(transport.to(email)[0]!);
      const cookie = await codeEntered(email);

      const [claim, link] = await Promise.all([
        setPassword(cookie),
        post('confirm-email', { token, password: theirs }),
      ]);

      expect([claim.status, link.status].filter((status) => status === 200)).toHaveLength(1);
      const [works, refused] = claim.status === 200 ? [PASSWORD, theirs] : [theirs, PASSWORD];
      expect((await post('sign-in', { email, password: works })).status).toBe(200);
      expect((await post('sign-in', { email, password: refused })).status).toBe(401);
      const { sellerId } = (await rowsOf(email))!;
      expect(await auditRowsOf(sellerId!)).toHaveLength(3);
    });

    it('rolls everything back when a founding row is refused, and the password can be sent again', async () => {
      const email = newAddress();
      const cookie = await codeEntered(email);
      const writer = app.select(IdentityModule).get<AuditWriter>(AUDIT_WRITER, { strict: true });
      const refusing = jest
        .spyOn(writer, 'record')
        .mockRejectedValueOnce(new AuditWriteRefusedError('entry-invalid', 'after'));

      expect((await setPassword(cookie)).status).toBeGreaterThanOrEqual(500);
      refusing.mockRestore();
      expect(await rowsOf(email)).toBeUndefined();
      expect((await requestRow(email))!.completed_at).toBeNull();
      expect((await setPassword(cookie)).status).toBe(200);
    });
  });

  it('purges a never-verified owner with its membership, assignment and unregistered seller', async () => {
    const email = newAddress();
    await signUp(email);
    const { account, sellerId } = (await rowsOf(email))!;
    const { email: kept } = await registered();

    clock.advance(Temporal.Duration.from({ hours: 31 * 24 }));
    const purged = await app.get(PurgeUnverifiedAccounts).execute(systemContext(), {});

    expect(purged.ok && purged.value.deleted).toBeGreaterThanOrEqual(1);
    expect(await rowsOf(email)).toBeUndefined();
    const { rows: left } = await sql.query(
      `SELECT 1 FROM identity.seller_access WHERE market_id = $1 AND seller_id = $2
        UNION ALL SELECT 1 FROM identity.seller_team_access WHERE market_id = $1 AND seller_id = $2
        UNION ALL SELECT 1 FROM identity.role_assignments WHERE market_id = $1 AND account_id = $3`,
      [code, sellerId, account.id],
    );
    expect(left).toEqual([]);
    expect((await keyOf(sellerId!))!.destroyed_at).not.toBeNull();
    expect((await keyOf(account.id))!.destroyed_at).not.toBeNull();
    // The never-verified owner was never founded, so the purge leaves and writes no audit row.
    expect(await auditRowsOf(sellerId!)).toEqual([]);
    expect(await auditRowsOf(account.id)).toEqual([]);
    // A registered seller and its owner stay.
    expect((await rowsOf(kept))!.access!.registered_at).not.toBeNull();
  });
});
