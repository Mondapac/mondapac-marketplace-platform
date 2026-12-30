import { randomBytes, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import {
  SESSION_REPOSITORY,
  type SessionRepository,
} from '../../src/modules/identity/application/ports/session.repository';
import {
  STEP_UP_REPOSITORY,
  type StepUpRepository,
} from '../../src/modules/identity/application/ports/step-up.repository';
import { SeedRoles } from '../../src/modules/identity/application/use-cases/seed-roles.use-case';
import { openSession } from '../../src/modules/identity/domain/session';
import {
  ADMIN_CREDIT_LIST_READER,
  type AdminCreditListReader,
} from '../../src/modules/wallet/application/ports/admin-credit-list.reader';
import { ExportAdminCreditRequests } from '../../src/modules/wallet/application/use-cases/export-admin-credit-requests.use-case';
import { ListAdminCreditRequests } from '../../src/modules/wallet/application/use-cases/list-admin-credit-requests.use-case';
import {
  CREDIT_SORT_KEYS,
  type CreditListFilter,
} from '../../src/modules/wallet/domain/admin-credit-list';
import { MemoryAdminCreditList } from '../support/wallet-credit-list-fakes';
import { ApproveAdminCredit } from '../../src/modules/wallet/application/use-cases/approve-admin-credit.use-case';
import { ExpireAdminCreditRequests } from '../../src/modules/wallet/application/use-cases/expire-admin-credit-requests.use-case';
import { IssueAdminCredit } from '../../src/modules/wallet/application/use-cases/issue-admin-credit.use-case';
import { RejectAdminCredit } from '../../src/modules/wallet/application/use-cases/reject-admin-credit.use-case';
import { ApproveSettlement } from '../../src/modules/wallet/application/use-cases/approve-settlement.use-case';
import { ExpireSettlements } from '../../src/modules/wallet/application/use-cases/expire-settlements.use-case';
import { ListWaitingSettlements } from '../../src/modules/wallet/application/use-cases/list-waiting-settlements.use-case';
import { RejectSettlement } from '../../src/modules/wallet/application/use-cases/reject-settlement.use-case';
import { SettleCredit } from '../../src/modules/wallet/application/use-cases/settle-credit.use-case';
import { TakeBackCredit } from '../../src/modules/wallet/application/use-cases/take-back-credit.use-case';
import { ViewCreditSummary } from '../../src/modules/wallet/application/use-cases/view-credit-summary.use-case';
import { ViewTakeBack } from '../../src/modules/wallet/application/use-cases/view-take-back.use-case';
import { ViewCustomerWallet } from '../../src/modules/wallet/application/use-cases/view-customer-wallet.use-case';
import { localDayOf } from '../../src/modules/wallet/domain/admin-credit';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import {
  WALLET_FACADE,
  WALLET_REPORTING_FACADE,
  WALLET_SETTLEMENT_FACADE,
  type WalletFacade,
  type WalletReportingFacade,
  type WalletSettlementFacade,
} from '../../src/modules/wallet';
import { createTestApp } from '../support/test-app';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { marketOf } from './persistence-support';
import { walletCreditOwnerTestDatabaseUrl, walletCreditTestDatabaseUrl } from './test-database';

// Admin credit issuance with maker-checker on PostgreSQL (customer wallet package 2a), for both
// Market fixtures, as the application role on a copy of the run database of this file alone
// (global-setup.ts: the file moves each Market's wallet switch). The real application: Platform
// Administrators with stored two-step proofs of their own sessions; the real use cases, gate,
// identity's proof consumer, ledger and audit writer. It proves the single use of each proof,
// maker-checker in the use case and in a CHECK, the daily cap under two parallel issues, the
// tables' guards, the switch fence and the expiry sweep.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const CREATED = '2026-10-25T00:00:00Z';
const PASSWORD_HASH = '$argon2id$v=19$m=65536,t=3,p=1$c2FsdHNhbHRzYWx0c2FsdA$dGFn';
const ISSUE = 'wallet.credit.issue';
const APPROVE = 'wallet.credit.approve';
const CHECK = '23514';
const RESTRICT = '23001';
const NO_PRIVILEGE = '42501';
/** Values as text, so instants and bigints compare. */
const plain = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v)));
const newId = <T extends string>(): Id<T> =>
  `01990000-0000-7000-8000-${randomBytes(6).toString('hex')}` as Id<T>;

describe.each(TEST_MARKETS)('admin credit in market %s (database)', (code) => {
  const market = marketOf(code);
  const config = markets.get(market.marketId);
  const currency = config.defaultCurrency;
  const issueCap = BigInt(config.wallet!.adminIssueCapMinor);
  const dailyCap = BigInt(config.wallet!.adminDailyCapMinor);
  const amount = (minor: bigint) => money(minor, currency);
  let app: NestExpressApplication;
  let sql: Client;
  let owner: Client;
  let logs: jest.SpyInstance[];

  const setSwitch = (status: 'active' | 'paused', marketCode: string = code) =>
    owner.query(
      `INSERT INTO wallet.market_settings (market_id, tenant_id, status, reason_code, updated_at, updated_by_account_id)
       VALUES ($1, 'default', $2, $3, now(), $4)
       ON CONFLICT (market_id) DO UPDATE SET status = EXCLUDED.status, reason_code = EXCLUDED.reason_code`,
      [marketCode, status, status === 'paused' ? 'maintenance' : null, newId()],
    );

  beforeAll(async () => {
    ({ app } = await createTestApp({ env: { DATABASE_URL: walletCreditTestDatabaseUrl() } }));
    sql = new Client({ connectionString: walletCreditTestDatabaseUrl() });
    await sql.connect();
    owner = new Client({ connectionString: walletCreditOwnerTestDatabaseUrl() });
    await owner.connect();
    await app
      .get(SeedRoles)
      .execute(testCallContext(market, 'system', `db-admin-credit-${randomUUID()}`), {});
  });
  afterAll(async () => {
    await sql.end();
    await owner.end();
    await app.close();
  });
  beforeEach(async () => {
    logs = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
    await setSwitch('active');
  });
  afterEach(() => logs.forEach((spy) => spy.mockRestore()));

  const units = () => app.get<UnitOfWork>(UNIT_OF_WORK);
  const inUnit = <T>(work: () => Promise<T>, of = market): Promise<T> =>
    units()
      .run(of, async () => ok(await work()))
      .then((result) => {
        if (!result.ok) throw new Error('unit refused');
        return result.value;
      });
  const code_ = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );

  /** A Platform Administrator with an active factor (no secret needed: proofs are stored). */
  async function administrator(marketCode: string = code): Promise<Id<'Account'>> {
    const accountId = newId<'Account'>();
    const email = `Admin.${accountId}@Admin.example`;
    await sql.query(
      `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
       email_normalized, display_name, status, email_verified_at, signed_up_at, version, created_at)
       VALUES ($1, $2, 'default', 'admin', $3, $4, 'Admin', 'active', $5, $5, 1, $5)`,
      [accountId, marketCode, email, email.toLowerCase(), CREATED],
    );
    await sql.query(
      `INSERT INTO identity.password_credentials
         (market_id, tenant_id, account_id, password_hash, changed_at)
       VALUES ($1, 'default', $2, $3, $4)`,
      [marketCode, accountId, PASSWORD_HASH, CREATED],
    );
    const { rows } = await sql.query<{ id: string }>(
      `SELECT id FROM identity.roles WHERE market_id = $1 AND scope = 'platform'
       AND seed_code = 'platform-administrator'`,
      [marketCode],
    );
    await sql.query(
      `INSERT INTO identity.role_assignments (id, market_id, tenant_id, account_id, role_id,
       assigned_by_account_id, assigned_at, version)
       VALUES ($1, $2, 'default', $3, $4, NULL, $5, 1)`,
      [newId(), marketCode, accountId, rows[0]!.id, CREATED],
    );
    const factorId = newId<'SecondFactor'>();
    await sql.query(
      `INSERT INTO identity.second_factors (id, market_id, tenant_id, account_id, state,
       secret_ciphertext, pending_secret_ciphertext, last_accepted_step, activated_at,
       created_at, version) VALUES ($1, $2, 'default', $3, 'active', $4, NULL, NULL, $5, $5, 1)`,
      [factorId, marketCode, accountId, randomBytes(48).toString('base64'), CREATED],
    );
    for (let position = 1; position <= 10; position += 1) {
      await sql.query(
        `INSERT INTO identity.recovery_codes (market_id, tenant_id, second_factor_id, position,
         code_hash) VALUES ($1, 'default', $2, $3, $4)`,
        [marketCode, factorId, position, randomBytes(32)],
      );
    }
    return accountId;
  }

  /** A signed-in admin session of the account, as the call context the guards would mint. */
  async function sessionOf(accountId: Id<'Account'>, of = market): Promise<CallContext> {
    const sessionId = newId<'Session'>();
    await inUnit(
      () =>
        app.get<SessionRepository>(SESSION_REPOSITORY).add(
          of,
          openSession({
            id: sessionId,
            marketId: of.marketId,
            accountId,
            population: 'admin',
            transport: 'cookie',
            lifetime: { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 },
            now: Temporal.Now.instant(),
          }),
          new Uint8Array(randomBytes(32)),
        ),
      of,
    );
    return testCallContext(
      of,
      testAuthenticatedActor(of, { population: 'admin', accountId, sessionId, sellerId: null }),
      `db-admin-credit-${randomUUID()}`,
    );
  }

  /** An account of `population` in `marketCode` (default: this Market's active customer). */
  async function customerAccount(
    options: {
      population?: 'customer' | 'seller' | 'admin';
      marketCode?: string;
      status?: 'active' | 'disabled';
    } = {},
  ): Promise<Id<'Account'>> {
    const accountId = newId<'Account'>();
    const email = `Buyer.${accountId}@Buyer.example`;
    await sql.query(
      `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
       email_normalized, display_name, status, email_verified_at, signed_up_at, version, created_at)
       VALUES ($1, $2, 'default', $3, $4, $5, $6, $7, $8, $8, 1, $8)`,
      [
        accountId,
        options.marketCode ?? code,
        options.population ?? 'customer',
        email,
        email.toLowerCase(),
        (options.population ?? 'customer') === 'customer' ? null : 'Team Member',
        options.status ?? 'active',
        CREATED,
      ],
    );
    return accountId;
  }

  const sessionIdOf = (context: CallContext): Id<'Session'> =>
    (context.actor as { sessionId: Id<'Session'> }).sessionId;
  const prove = (context: CallContext, action: string, subject?: string) =>
    inUnit(() =>
      app
        .get<StepUpRepository>(STEP_UP_REPOSITORY)
        .recordProof(market, sessionIdOf(context), action, Temporal.Now.instant(), subject),
    );
  const proofs = async (context: CallContext) =>
    Number(
      (
        await sql.query<{ n: string }>(
          `SELECT count(*) AS n FROM identity.step_up_proofs WHERE market_id = $1 AND session_id = $2`,
          [code, sessionIdOf(context)],
        )
      ).rows[0]!.n,
    );
  const issue = async (
    context: CallContext,
    minor: bigint,
    customerAccountId?: Id<'Account'>,
    idempotencyKey = `db-issue-${randomUUID()}`,
  ) =>
    app.get(IssueAdminCredit).execute(context, {
      customerAccountId: customerAccountId ?? (await customerAccount()),
      amount: amount(minor),
      reasonCode: 'goodwill',
      note: 'late parcel',
      idempotencyKey,
    });
  const requestRow = async (id: string) =>
    (
      await sql.query<Record<string, unknown>>(
        `SELECT status, journal_id, decided_by_account_id, requested_by_account_id, note
         FROM wallet.admin_credit_requests WHERE market_id = $1 AND id = $2`,
        [code, id],
      )
    ).rows[0];
  const auditsOf = async (targetId: string) =>
    (
      await sql.query<{ action: string; actor_id: string | null; after: Record<string, unknown> }>(
        `SELECT action, actor_id, after FROM platform.audit_log WHERE market_id = $1
         AND target_id = $2 ORDER BY occurred_at, action`,
        [code, targetId],
      )
    ).rows;
  /** A pending request of `admin`, made at `requestedAt`, written as the application role. */
  const pendingRow = async (
    admin: Id<'Account'>,
    minor: bigint,
    requestedAt: Temporal.Instant = Temporal.Now.instant(),
    days = 7,
  ) => {
    const id = newId<'WalletCreditRequest'>();
    await sql.query(
      `INSERT INTO wallet.admin_credit_requests (id, market_id, tenant_id, customer_account_id,
       amount_minor, currency, reason_code, note, status, approval_reason, requested_by_account_id,
       requested_at, local_day, expires_at, idempotency_key, fingerprint)
       VALUES ($1, $2, 'default', $3, $4, $5, 'goodwill', NULL, 'pending', 'daily-cap', $6, $7, $8,
       $9, $10, 'fp')`,
      [
        id,
        code,
        newId(),
        minor,
        currency,
        admin,
        requestedAt.toString(),
        localDayOf(requestedAt, config.timezone),
        requestedAt.add({ hours: days * 24 }).toString(),
        `db-row-${randomUUID()}`,
      ],
    );
    return id;
  };

  it('grants within the caps with a fresh proof, spends it once, and audits the issue', async () => {
    const admin = await administrator();
    const context = await sessionOf(admin);
    expect(await issue(context, 1n)).toEqual({
      ok: false,
      error: { code: 'second-factor.required', actionKey: ISSUE },
    });
    await prove(context, ISSUE);
    const customer = await customerAccount();
    const granted = await issue(context, issueCap, customer);
    expect(granted).toMatchObject({ ok: true, value: { status: 'granted', amount: issueCap } });
    if (!granted.ok) return;
    expect(await proofs(context)).toBe(0);
    // The proof served one issue only.
    expect(await issue(context, 1n)).toEqual({
      ok: false,
      error: { code: 'second-factor.required', actionKey: ISSUE },
    });
    expect(await requestRow(granted.value.id)).toMatchObject({
      status: 'granted',
      journal_id: granted.value.journalId,
      note: 'late parcel',
    });
    const { rows: journals } = await sql.query<{ kind: string; actor_id: string }>(
      `SELECT kind, actor_id FROM wallet.journals WHERE market_id = $1 AND id = $2`,
      [code, granted.value.journalId],
    );
    expect(journals).toEqual([{ kind: 'grant-promo', actor_id: admin }]);
    const audits = await auditsOf(granted.value.id);
    expect(audits.map((a) => [a.action, a.actor_id])).toEqual([
      ['wallet.admin-credit.issued', admin],
    ]);
    expect(audits[0]!.after).toMatchObject({
      status: 'granted',
      amount: { amount: issueCap.toString(), currency },
      stepUpSessionId: sessionIdOf(context),
    });
    expect(JSON.stringify(audits)).not.toContain('late parcel');
  });

  it('lets only a second admin decide, each with a proof of wallet.credit.approve spent once', async () => {
    const maker = await administrator();
    const checker = await administrator();
    const makerCtx = await sessionOf(maker);
    const checkerCtx = await sessionOf(checker);
    await prove(makerCtx, ISSUE);
    const asked = await issue(makerCtx, issueCap + 1n);
    expect(asked).toMatchObject({
      ok: true,
      value: { status: 'pending', approvalReason: 'issue-cap' },
    });
    if (!asked.ok) return;
    expect(
      Number(
        (
          await sql.query<{ n: string }>(
            `SELECT count(*) AS n FROM wallet.journals WHERE market_id = $1 AND idempotency_key = $2`,
            [code, `wallet:admin-credit:${asked.value.id}`],
          )
        ).rows[0]!.n,
      ),
    ).toBe(0);

    await prove(makerCtx, APPROVE);
    expect(
      await app.get(ApproveAdminCredit).execute(makerCtx, { requestId: asked.value.id }),
    ).toEqual({ ok: false, error: { code: 'wallet.approver-is-requester' } });
    expect(await proofs(makerCtx)).toBe(1);

    expect(
      await app.get(ApproveAdminCredit).execute(checkerCtx, { requestId: asked.value.id }),
    ).toEqual({ ok: false, error: { code: 'second-factor.required', actionKey: APPROVE } });
    await prove(checkerCtx, APPROVE);
    const approved = await app
      .get(ApproveAdminCredit)
      .execute(checkerCtx, { requestId: asked.value.id });
    expect(approved).toMatchObject({ ok: true, value: { status: 'approved', decidedBy: checker } });
    expect(await proofs(checkerCtx)).toBe(0);
    expect(await requestRow(asked.value.id)).toMatchObject({
      status: 'approved',
      decided_by_account_id: checker,
    });
    expect((await auditsOf(asked.value.id)).map((a) => [a.action, a.actor_id])).toEqual([
      ['wallet.admin-credit.requested', maker],
      ['wallet.admin-credit.approved', checker],
    ]);

    // Reject spends the approve proof too, once.
    await prove(makerCtx, ISSUE);
    const second = await issue(makerCtx, issueCap + 1n);
    if (!second.ok) throw new Error(second.error.code);
    await prove(checkerCtx, APPROVE);
    expect(
      await app
        .get(RejectAdminCredit)
        .execute(checkerCtx, { requestId: second.value.id, reasonCode: 'duplicate' }),
    ).toMatchObject({ ok: true, value: { status: 'rejected' } });
    expect(await proofs(checkerCtx)).toBe(0);
    expect(
      await app
        .get(RejectAdminCredit)
        .execute(checkerCtx, { requestId: second.value.id, reasonCode: 'duplicate' }),
    ).toEqual({ ok: false, error: { code: 'wallet.credit-request-decided' } });
  });

  it('publishes a given credit once and answers it to reporting, never a pending, rejected or other grant (Net revenue PR 1.2)', async () => {
    const makerCtx = await sessionOf(await administrator());
    const checkerCtx = await sessionOf(await administrator());
    const asSystem = testCallContext(market, 'system', `db-admin-credit-${randomUUID()}`);
    const facade = app.get<WalletReportingFacade>(WALLET_REPORTING_FACADE, { strict: false });
    const made = async (minor: bigint) => {
      await prove(makerCtx, ISSUE);
      const result = await issue(makerCtx, minor);
      if (!result.ok) throw new Error(result.error.code);
      return result.value;
    };
    const from = Temporal.Now.instant();
    const granted = await made(5n);
    const approved = await made(issueCap + 1n);
    const rejected = await made(issueCap + 2n);
    const pending = await made(issueCap + 3n);
    await prove(checkerCtx, APPROVE);
    const decided = await app
      .get(ApproveAdminCredit)
      .execute(checkerCtx, { requestId: approved.id });
    if (!decided.ok) throw new Error(decided.error.code);
    await prove(checkerCtx, APPROVE);
    await app
      .get(RejectAdminCredit)
      .execute(checkerCtx, { requestId: rejected.id, reasonCode: 'duplicate' });
    // A promotion's reward reaches the wallet as a grant too: it is not an admin credit.
    const reward = await app
      .get<WalletFacade>(WALLET_FACADE, { strict: false })
      .grantCredit(asSystem, {
        customerAccountId: await customerAccount(),
        source: 'promo',
        amount: amount(7n),
        reasonCode: 'cashback',
        idempotencyKey: `promotions:cashback:${randomUUID()}`,
      });
    expect(reward.ok).toBe(true);

    const all = [granted.id, approved.id, rejected.id, pending.id];
    const { rows: events } = await sql.query<Record<string, unknown>>(
      `SELECT type, market_id, aggregate_version, payload FROM wallet.outbox
        WHERE aggregate_id = ANY($1) ORDER BY aggregate_id`,
      [all],
    );
    expect(events).toEqual(
      [granted.id, approved.id].sort().map((creditId) => ({
        type: 'wallet.admin-credit-given.v1',
        market_id: code,
        aggregate_version: 1,
        payload: { creditId },
      })),
    );

    // The switch does not matter to what was already given.
    await setSwitch('paused');
    const row = (creditId: string, minor: bigint, givenAt: Temporal.Instant) => ({
      creditId,
      amount: minor,
      currency,
      givenAt,
      takenBack: 0n,
    });
    const expected = [
      row(granted.id, 5n, granted.requestedAt),
      row(approved.id, issueCap + 1n, decided.value.decidedAt!),
    ].sort((a, b) => (a.creditId < b.creditId ? -1 : 1));
    const byId = await facade.adminCredits(asSystem, { creditIds: all });
    if (!byId.ok) throw new Error(byId.error.code);
    expect(plain(byId.value)).toEqual(plain(expected));

    // The window follows the day given, a page at a time.
    const window = { from, to: Temporal.Now.instant().add({ seconds: 1 }) };
    const seen: unknown[] = [];
    let after: string | null = null;
    do {
      const page = await facade.adminCreditsGiven(asSystem, { window, after, limit: 1 });
      if (!page.ok) throw new Error(page.error.code);
      expect(page.value.credits.length).toBeLessThanOrEqual(1);
      seen.push(...page.value.credits);
      after = page.value.next;
    } while (after !== null);
    expect(plain(seen)).toEqual(plain(expected));
    const before = await facade.adminCreditsGiven(asSystem, {
      window: { from: from.subtract({ hours: 1 }), to: granted.requestedAt },
      after: null,
      limit: 500,
    });
    expect(before.ok && before.value.credits.map((c) => c.creditId)).not.toContain(granted.id);

    // Another Market sees none of them.
    const other = marketOf(TEST_MARKETS.find((m) => m !== code)!);
    expect(
      await facade.adminCredits(testCallContext(other, 'system', `db-${randomUUID()}`), {
        creditIds: all,
      }),
    ).toEqual({ ok: true, value: [] });
  });

  it('issues only to an active customer of this Market: a miss spends no proof and writes nothing (S1)', async () => {
    const admin = await administrator();
    const context = await sessionOf(admin);
    const other = TEST_MARKETS.find((m) => m !== code)!;
    await prove(context, ISSUE);
    const misses = [
      newId<'Account'>(),
      await customerAccount({ population: 'seller' }),
      admin,
      await customerAccount({ marketCode: other }),
      await customerAccount({ status: 'disabled' }),
    ];
    for (const customer of misses) {
      expect(
        await app.get(ViewCustomerWallet).execute(context, { customerAccountId: customer }),
      ).toEqual({ ok: false, error: { code: 'wallet.customer-not-found' } });
      for (const minor of [1n, issueCap + 1n]) {
        expect(await issue(context, minor, customer)).toEqual({
          ok: false,
          error: { code: 'wallet.customer-not-found' },
        });
      }
    }
    expect(await proofs(context)).toBe(1);
    const { rows } = await sql.query<{ n: string }>(
      `SELECT count(*) AS n FROM wallet.admin_credit_requests WHERE market_id = $1
       AND requested_by_account_id = $2`,
      [code, admin],
    );
    expect(Number(rows[0]!.n)).toBe(0);
    // The stored fingerprint is a SHA-256 of the fields, never the note (S2).
    const granted = await issue(context, 1n);
    if (!granted.ok) throw new Error(granted.error.code);
    const { rows: stored } = await sql.query<{ fingerprint: string }>(
      `SELECT fingerprint FROM wallet.admin_credit_requests WHERE market_id = $1 AND id = $2`,
      [code, granted.value.id],
    );
    expect(stored[0]!.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('checks the customer again at approval: closed since, the request stays pending (S1)', async () => {
    const maker = await administrator();
    const checker = await administrator();
    const makerCtx = await sessionOf(maker);
    const checkerCtx = await sessionOf(checker);
    const customer = await customerAccount();
    await prove(makerCtx, ISSUE);
    const asked = await issue(makerCtx, issueCap + 1n, customer);
    if (!asked.ok) throw new Error(asked.error.code);
    await owner.query(
      `UPDATE identity.accounts SET status = 'disabled', version = version + 1
       WHERE market_id = $1 AND id = $2`,
      [code, customer],
    );
    await prove(checkerCtx, APPROVE);
    expect(
      await app.get(ApproveAdminCredit).execute(checkerCtx, { requestId: asked.value.id }),
    ).toEqual({ ok: false, error: { code: 'wallet.customer-not-found' } });
    expect(await proofs(checkerCtx)).toBe(1);
    expect(await requestRow(asked.value.id)).toMatchObject({ status: 'pending', journal_id: null });
    expect(
      await app
        .get(RejectAdminCredit)
        .execute(checkerCtx, { requestId: asked.value.id, reasonCode: 'wrong-customer' }),
    ).toMatchObject({ ok: true, value: { status: 'rejected' } });
  });

  it('keeps the daily cap under two parallel issues straddling it: one granted, one pending', async () => {
    for (let round = 0; round < 3; round += 1) {
      const admin = await administrator();
      // The day already counts all but one per-issue cap of room.
      await pendingRow(admin, dailyCap - issueCap);
      const first = await sessionOf(admin);
      const second = await sessionOf(admin);
      await prove(first, ISSUE);
      await prove(second, ISSUE);
      const results = await Promise.all([issue(first, issueCap), issue(second, issueCap)]);
      const statuses = results.map((r) => (r.ok ? r.value.status : r.error.code)).sort();
      expect(statuses).toEqual(['granted', 'pending']);
      const pending = results.find((r) => r.ok && r.value.status === 'pending');
      expect(pending).toMatchObject({ value: { approvalReason: 'daily-cap' } });
      const { rows } = await sql.query<{ total: string }>(
        `SELECT COALESCE(sum(amount_minor), 0) AS total FROM wallet.admin_credit_requests
         WHERE market_id = $1 AND requested_by_account_id = $2 AND status = 'granted'`,
        [code, admin],
      );
      expect(BigInt(rows[0]!.total)).toBe(issueCap);
    }
  });

  it('replays one key, refuses it for another request, and lets one of two admins have it', async () => {
    const a = await administrator();
    const b = await administrator();
    const aCtx = await sessionOf(a);
    const bCtx = await sessionOf(b);
    await prove(aCtx, ISSUE);
    const customer = await customerAccount();
    const key = `db-same-${randomUUID()}`;
    const first = await issue(aCtx, 10n, customer, key);
    expect(await issue(aCtx, 10n, customer, key)).toEqual(first);
    expect(await issue(aCtx, 11n, customer, key)).toEqual({
      ok: false,
      error: { code: 'idempotency.key-reused' },
    });
    await prove(aCtx, ISSUE);
    await prove(bCtx, ISSUE);
    const shared = `db-shared-${randomUUID()}`;
    const raced = await Promise.all([
      issue(aCtx, 10n, customer, shared),
      issue(bCtx, 10n, customer, shared),
    ]);
    expect(raced.filter((r) => r.ok)).toHaveLength(1);
    expect(raced.filter((r) => !r.ok)).toEqual([
      { ok: false, error: { code: 'idempotency.key-reused' } },
    ]);
  });

  it('refuses issues while the wallet is paused, in the use case and at the table', async () => {
    const admin = await administrator();
    const context = await sessionOf(admin);
    await prove(context, ISSUE);
    await setSwitch('paused');
    expect(await issue(context, 1n)).toEqual({ ok: false, error: { code: 'wallet.paused' } });
    expect(await proofs(context)).toBe(1);
    expect(await code_(pendingRow(admin, 1n))).toBe(RESTRICT);
  });

  it('expires undecided requests in the sweep, audited, and never twice', async () => {
    const admin = await administrator();
    const old = Temporal.Now.instant().subtract({ hours: 24 * 10 });
    const id = await pendingRow(admin, 7n, old);
    const system = testCallContext(market, 'system', `db-admin-credit-${randomUUID()}`);
    const swept = await app.get(ExpireAdminCreditRequests).execute(system, {});
    expect(swept).toMatchObject({ ok: true, value: { failed: [] } });
    expect(swept.ok && swept.value.expired).toBeGreaterThanOrEqual(1);
    expect(await requestRow(id)).toMatchObject({ status: 'expired', decided_by_account_id: null });
    expect((await auditsOf(id)).map((a) => [a.action, a.actor_id])).toEqual([
      ['wallet.admin-credit.expired', null],
    ]);
    await app.get(ExpireAdminCreditRequests).execute(system, {});
    expect(await auditsOf(id)).toHaveLength(1);
  });

  describe('the Credit requests list (super list 24)', () => {
    const reader = () => app.get<AdminCreditListReader>(ADMIN_CREDIT_LIST_READER);
    const readOnly = <T>(work: () => Promise<T>, target = market): Promise<T> =>
      units()
        .run(target, async () => ok(await work()), { readOnly: true })
        .then((result) => {
          if (!result.ok) throw new Error('unit refused');
          return result.value;
        });
    const filterOf = (fields: Partial<CreditListFilter>): CreditListFilter => ({
      statuses: null,
      status: null,
      reason: null,
      approvalReason: null,
      requestOrCustomerId: null,
      customerIds: null,
      requestedBy: null,
      from: null,
      to: null,
      minAmount: null,
      maxAmount: null,
      ...fields,
    });
    /** Rejects a pending row as `by`, at `at`. */
    const rejectRow = (id: string, by: string, at: Temporal.Instant) =>
      sql.query(
        `UPDATE wallet.admin_credit_requests SET status = 'rejected', decided_by_account_id = $3,
         decided_at = $4, decision_reason_code = 'duplicate' WHERE market_id = $1 AND id = $2`,
        [code, id, by, at.toString()],
      );

    it('reads through the real module: views, counts, actions, page numbers and the export', async () => {
      const maker = await administrator();
      const checker = await administrator();
      const base = Temporal.Instant.from('2026-11-04T00:00:00Z');
      const now = Temporal.Now.instant();
      const a = await pendingRow(maker, 5n, now.subtract({ minutes: 2 }));
      const b = await pendingRow(maker, 9n, now.subtract({ minutes: 1 }));
      const decided = await pendingRow(maker, 7n, base);
      await rejectRow(decided, checker, base.add({ minutes: 5 }));
      const context = await sessionOf(checker);
      const list = await app
        .get(ListAdminCreditRequests)
        .execute(context, { view: 'all', requestedBy: maker });
      expect(list.ok).toBe(true);
      if (!list.ok) return;
      expect(list.value.entries.map((row) => row.id)).toEqual([b, a, decided]);
      expect(list.value.total).toBe(3);
      expect(list.value.entries.map((row) => row.actions)).toEqual([
        ['open', 'approve', 'reject'],
        ['open', 'approve', 'reject'],
        ['open'],
      ]);
      expect(list.value.counts.all).toBeGreaterThanOrEqual(3);
      // The maker never sees a decision on their own request.
      const own = await app
        .get(ListAdminCreditRequests)
        .execute(await sessionOf(maker), { requestedBy: 'me' });
      expect(own.ok && own.value.entries.map((row) => [row.id, row.actions])).toEqual([
        [b, ['open']],
        [a, ['open']],
      ]);
      const file = await app
        .get(ExportAdminCreditRequests)
        .execute(context, { ids: `${decided},${a}`, columns: 'decision-reason' });
      expect(file.ok).toBe(true);
      if (!file.ok) return;
      let text = '';
      for await (const chunk of file.value.chunks) text += typeof chunk === 'string' ? chunk : '';
      const lines = text.split('\r\n').filter(Boolean);
      expect(lines.slice(1).map((line) => line.split(',')[0])).toEqual([decided, a]);
      expect(lines[1]!.endsWith(',Rejected,' + maker + ',' + base.toString() + ',Duplicate')).toBe(
        true,
      );
    });

    it('matches the in-memory reader on every sort, both directions, with nulls and ties', async () => {
      const maker = await administrator();
      const checker = await administrator();
      const at = Temporal.Instant.from('2026-11-05T00:00:00Z');
      const ids = [
        await pendingRow(maker, 5n, at),
        await pendingRow(maker, 5n, at),
        await pendingRow(maker, 9n, at.add({ minutes: 1 }), 2),
        await pendingRow(maker, 1n, at.add({ minutes: 2 })),
      ];
      await rejectRow(ids[2]!, checker, at.add({ hours: 1 }));
      const filter = filterOf({ requestedBy: maker });
      const rows = await readOnly(() => reader().byIds(market, ids));
      const memory = new MemoryAdminCreditList(() => rows);
      for (const key of CREDIT_SORT_KEYS) {
        for (const direction of ['asc', 'desc'] as const) {
          const sort = { key, direction };
          const real = await readOnly(() => reader().idsPage(market, filter, sort, 10));
          expect({ key, direction, ids: real }).toEqual({
            key,
            direction,
            ids: await memory.idsPage(market, filter, sort, 10),
          });
        }
      }
      expect(await readOnly(() => reader().count(market, filter))).toBe(4);
      expect(
        await readOnly(() =>
          reader().count(market, filterOf({ requestedBy: maker, minAmount: 5n, maxAmount: 5n })),
        ),
      ).toBe(2);
      expect(
        await readOnly(() =>
          reader().count(
            market,
            filterOf({ requestedBy: maker, statuses: ['pending'], status: 'rejected' }),
          ),
        ),
      ).toBe(0);
    });

    it('walks the Previous/Next cursor newest first across a tie and keeps to the Market', async () => {
      const maker = await administrator();
      const at = Temporal.Instant.from('2026-11-06T00:00:00Z');
      const older = await pendingRow(maker, 5n, at.subtract({ minutes: 1 }));
      const tied = [await pendingRow(maker, 5n, at), await pendingRow(maker, 5n, at)].sort(
        (x, y) => (x < y ? 1 : -1),
      );
      const filter = filterOf({ requestedBy: maker });
      const newest = { key: 'requested', direction: 'desc' } as const;
      const first = await readOnly(() => reader().page(market, filter, newest, 0, 1));
      expect(first.map((row) => row.id)).toEqual([tied[0]]);
      const second = await readOnly(() =>
        reader().page(market, filter, newest, 0, 5, { requestedAt: at, id: first[0]!.id }),
      );
      expect(second.map((row) => row.id)).toEqual([tied[1], older]);
      const counts = await readOnly(() => reader().countByStatus(market));
      expect(counts.pending).toBeGreaterThanOrEqual(3);
      // Another Market's unit never sees these requests.
      const other = marketOf(code === 'AU' ? 'ZZ' : 'AU');
      expect(await readOnly(() => reader().byIds(other, [older]), other)).toEqual([]);
      expect(await readOnly(() => reader().count(other, filter), other)).toBe(0);
    });
  });

  describe('the tables', () => {
    it('refuses a decision by the requester, a second decision and any other change', async () => {
      const admin = await administrator();
      const other = newId<'Account'>();
      const id = await pendingRow(admin, 5n);
      const decide = (by: string, status = 'rejected') =>
        sql.query(
          `UPDATE wallet.admin_credit_requests SET status = $3, decided_by_account_id = $4,
           decided_at = now(), decision_reason_code = 'duplicate' WHERE market_id = $1 AND id = $2`,
          [code, id, status, by],
        );
      expect(await code_(decide(admin))).toBe(CHECK);
      expect(await code_(decide(other))).toBe('allowed');
      expect(await code_(decide(newId()))).toBe(RESTRICT);
      expect(
        await code_(
          sql.query(`UPDATE wallet.admin_credit_requests SET amount_minor = 1 WHERE id = $1`, [id]),
        ),
      ).toBe(NO_PRIVILEGE);
      expect(
        await code_(
          owner.query(`UPDATE wallet.admin_credit_requests SET note = 'x' WHERE id = $1`, [id]),
        ),
      ).toBe(RESTRICT);
    });

    it('refuses a request born decided, granted without its own grant journal, or deleted', async () => {
      const admin = await administrator();
      const insert = (status: string, journalId: string | null, expires: boolean) =>
        sql.query(
          `INSERT INTO wallet.admin_credit_requests (id, market_id, tenant_id, customer_account_id,
           amount_minor, currency, reason_code, status, approval_reason, requested_by_account_id,
           requested_at, local_day, expires_at, idempotency_key, fingerprint, journal_id)
           VALUES ($1, $2, 'default', $3, 5, $4, 'goodwill', $5, $6, $7, now(), current_date,
           $8, $9, 'fp', $10)`,
          [
            newId(),
            code,
            newId(),
            currency,
            status,
            status === 'granted' ? null : 'issue-cap',
            admin,
            expires ? Temporal.Now.instant().add({ hours: 1 }).toString() : null,
            `db-bad-${randomUUID()}`,
            journalId,
          ],
        );
      // A granted request names a journal: the grant of this very request, written in this
      // transaction. A made-up one, or another existing grant, fails the guard.
      expect(await code_(insert('granted', null, false))).toBe(CHECK);
      expect(await code_(insert('granted', newId(), false))).toBe(RESTRICT);
      const { rows } = await sql.query<{ id: string }>(
        `SELECT id FROM wallet.journals WHERE market_id = $1 AND kind = 'grant-promo' LIMIT 1`,
        [code],
      );
      expect(await code_(insert('granted', rows[0]!.id, false))).toBe(RESTRICT);
      expect(await code_(insert('approved', rows[0]!.id, true))).not.toBe('allowed');
      const id = await pendingRow(admin, 5n);
      expect(
        await code_(sql.query(`DELETE FROM wallet.admin_credit_requests WHERE id = $1`, [id])),
      ).toBe(NO_PRIVILEGE);
      expect(
        // CASCADE: the take-backs reference the requests, which would refuse it before the guard.
        await code_(
          owner.query(`TRUNCATE wallet.admin_credit_requests, wallet.admin_credit_days CASCADE`),
        ),
      ).toBe(RESTRICT);
      expect(await code_(sql.query(`DELETE FROM wallet.admin_credit_days`))).toBe(NO_PRIVILEGE);
    });
  });

  describe("settling a customer's credit before their account is deleted", () => {
    const SETTLE = 'wallet.credit.settle';
    const facade = () => app.get<WalletFacade>(WALLET_FACADE, { strict: false });
    const asSystem = () => testCallContext(market, 'system', `db-settle-${randomUUID()}`);
    const credit = async (customer: Id<'Account'>, source: 'promo' | 'refund', minor: bigint) => {
      const given = await facade().grantCredit(asSystem(), {
        customerAccountId: customer,
        source,
        amount: amount(minor),
        reasonCode: 'goodwill',
        idempotencyKey: `db-settle-grant-${randomUUID()}`,
      });
      if (!given.ok) throw new Error(given.error.code);
    };
    const settle = (
      context: CallContext,
      customer: Id<'Account'>,
      promo: bigint,
      refund: bigint,
      more: Record<string, unknown> = {},
    ) => app.get(SettleCredit).execute(context, settlementOf(customer, promo, refund, more));
    /** The same with a code given for exactly this settlement. */
    const proven = async (
      context: CallContext,
      customer: Id<'Account'>,
      promo: bigint,
      refund: bigint,
      more: Record<string, unknown> = {},
    ) => {
      const same = { idempotencyKey: `db-settle-${randomUUID()}`, ...more };
      const refused = await settle(context, customer, promo, refund, same);
      if (refused.ok || refused.error.code !== 'second-factor.required') return refused;
      await prove(context, SETTLE, refused.error.subject);
      return settle(context, customer, promo, refund, same);
    };
    const settlementOf = (
      customer: Id<'Account'>,
      promo: bigint,
      refund: bigint,
      more: Record<string, unknown>,
    ) => ({
      customerAccountId: customer,
      promo: promo.toString(),
      refund: refund.toString(),
      currency,
      ticketRef: 'SUP-1042',
      customerAgreed: true,
      idempotencyKey: `db-settle-${randomUUID()}`,
      ...more,
    });
    const approve = (context: CallContext, settlementId: string) =>
      app.get(ApproveSettlement).execute(context, { settlementId });
    /** What each kind of account got from the settlement journals of a customer. */
    const movedTo = async (customer: Id<'Account'>) =>
      Object.fromEntries(
        (
          await sql.query<{ kind: string; total: string }>(
            `SELECT a.kind, sum(p.amount_minor)::text AS total FROM wallet.journals j
               JOIN wallet.accounts w ON w.market_id = j.market_id AND w.id = j.wallet_account_id
               JOIN wallet.postings p ON p.market_id = j.market_id AND p.journal_id = j.id
               JOIN wallet.accounts a ON a.market_id = p.market_id AND a.id = p.account_id
              WHERE j.market_id = $1 AND j.kind = 'settle' AND w.customer_account_id = $2
              GROUP BY a.kind`,
            [code, customer],
          )
        ).rows.map(({ kind, total }) => [kind, total]),
      );

    it('empties the wallet to the right accounts with one proof, and answers a repeat the same', async () => {
      const context = await sessionOf(await administrator());
      const customer = await customerAccount();
      await credit(customer, 'promo', 5n);
      await credit(customer, 'promo', 7n);
      await credit(customer, 'refund', 20n);
      const more = {
        refundOutcome: 'paid-back',
        paymentReference: 're_3Nx9',
        idempotencyKey: `db-settle-${randomUUID()}`,
      };
      const first = await settle(context, customer, 12n, 20n, more);
      const subject = !first.ok && 'subject' in first.error ? first.error.subject : undefined;
      expect(subject).toMatch(new RegExp(`^${customer}:[0-9a-f]{64}$`));
      expect(first).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: SETTLE, subject },
      });
      // A code given for another settlement, or for none, does not serve.
      await prove(context, SETTLE, `${newId()}:${'a'.repeat(64)}`);
      expect((await settle(context, customer, 12n, 20n, more)).ok).toBe(false);
      await prove(context, SETTLE, subject);
      const settled = await settle(context, customer, 12n, 20n, more);
      expect(settled).toMatchObject({ ok: true, value: { promo: 12n, refund: 20n } });
      if (!settled.ok) return;
      expect(await proofs(context)).toBe(0);
      expect(plain(await settle(context, customer, 12n, 20n, more))).toEqual(
        // Stored to the millisecond, as every instant of the wallet.
        plain({
          ok: true,
          value: { ...settled.value, requestedAt: settled.value.requestedAt.round('millisecond') },
        }),
      );
      expect(await movedTo(customer)).toEqual({
        credit_liability: '-32',
        breakage_income: '12',
        refund_clearing: '20',
      });
      const left = await facade().balanceOf(asSystem(), customer);
      expect(left).toMatchObject({
        ok: true,
        value: { available: amount(0n), held: amount(0n) },
      });
      const audits = await auditsOf(settled.value.id);
      expect(audits.map((a) => a.action)).toEqual(['wallet.customer-credit.settled']);
      expect(JSON.stringify(audits)).not.toContain('re_3Nx9');
      // New credit after it is a new balance, settled by a new request.
      await credit(customer, 'promo', 3n);
      expect(await proven(context, customer, 3n, 0n)).toMatchObject({ ok: true });
    });

    it('settles once when two admins press at the same moment', async () => {
      const contexts = [
        await sessionOf(await administrator()),
        await sessionOf(await administrator()),
      ];
      const customer = await customerAccount();
      await credit(customer, 'promo', 9n);
      const answers = await Promise.all(contexts.map((c) => proven(c, customer, 9n, 0n)));
      expect(answers.map((a) => (a.ok ? 'settled' : a.error.code)).sort()).toEqual([
        'settled',
        'wallet.balance-changed',
      ]);
      expect(await movedTo(customer)).toEqual({ credit_liability: '-9', breakage_income: '9' });
    });

    it('refuses at commit a settlement whose journals do not add up, and any change of one', async () => {
      const context = await sessionOf(await administrator());
      const customer = await customerAccount();
      await credit(customer, 'refund', 9n);
      const { rows } = await sql.query<{ id: string }>(
        `SELECT id FROM wallet.accounts WHERE market_id = $1 AND customer_account_id = $2`,
        [code, customer],
      );
      const insert = (
        columns: {
          promo?: number;
          refund?: number;
          outcome?: string | null;
          reference?: string | null;
          customer?: string;
          ticket?: string;
        } = {},
      ) =>
        sql.query(
          // The settlement with its request, so that only the journals are missing.
          `WITH asked AS (
             INSERT INTO wallet.credit_settlement_requests (id, market_id, tenant_id,
             wallet_account_id, customer_account_id, currency, promo_minor, refund_minor,
             refund_outcome, payment_reference, payment_reference_key, ticket_ref, status,
             requested_by_account_id, requested_at, local_day, idempotency_key, fingerprint)
             VALUES ($1, $2, 'default', $3, $4, $5, $6, $7, $8, $9, regexp_replace(lower($9), '[^a-z0-9]', '', 'g'), 'SUP-1', 'settled',
             $10, now(), current_date, $11, $12))
           INSERT INTO wallet.credit_settlements (id, market_id, tenant_id, wallet_account_id,
           customer_account_id, currency, promo_minor, refund_minor, refund_outcome,
           payment_reference, ticket_ref, settled_by_account_id, settled_at, idempotency_key,
           fingerprint)
           VALUES ($1, $2, 'default', $3, $4, $5, $6, $7, $8, $9, $13, $10, now(), $11, $12)`,
          [
            newId(),
            code,
            rows[0]!.id,
            columns.customer ?? customer,
            currency,
            columns.promo ?? 0,
            columns.refund ?? 9,
            columns.outcome === undefined ? 'given-up' : columns.outcome,
            columns.reference ?? null,
            newId(),
            `db-settle-${randomUUID()}`,
            'a'.repeat(64),
            columns.ticket ?? 'SUP-1',
          ],
        );
      // Immediate CHECKs name themselves; the row alone would fail only at commit.
      await expect(insert({ ticket: 'SUP-0640-0012-3456' })).rejects.toMatchObject({
        constraint: 'credit_settlements_ticket_ref_check',
      });
      // The row alone: no credit left the wallet.
      expect(await code_(insert())).toBe(CHECK);
      expect(await code_(insert({ customer: newId() }))).toBe(CHECK);
      expect(await code_(insert({ refund: 0, outcome: null }))).toBe(CHECK);
      expect(await code_(insert({ outcome: null }))).toBe(CHECK);
      expect(await code_(insert({ promo: 9, refund: 0 }))).toBe(CHECK);
      expect(await code_(insert({ outcome: 'paid-back' }))).toBe(CHECK);
      expect(await code_(insert({ outcome: 'paid-back', reference: 'BSB064-000/12345678' }))).toBe(
        CHECK,
      );

      const done = await proven(context, customer, 0n, 9n, { refundOutcome: 'given-up' });
      if (!done.ok) throw new Error(done.error.code);
      // A journal added to it later, or one of a settlement without naming it.
      const journal = (settlementId: string | null) =>
        sql.query(
          `INSERT INTO wallet.journals (id, market_id, tenant_id, kind, idempotency_key,
           fingerprint, actor_kind, reason_code, wallet_account_id, lot_id, settlement_id, result,
           created_at)
           SELECT $1, l.market_id, 'default', 'settle', $3, 'fp', 'system', 'credit-given-up',
                  l.wallet_account_id, l.id, $4, '{}', now()
             FROM wallet.lots l WHERE l.market_id = $2 AND l.wallet_account_id = $5`,
          [newId(), code, `db-settle-${randomUUID()}`, settlementId, rows[0]!.id],
        );
      expect(await code_(journal(null))).toBe(CHECK);
      expect(await code_(journal(done.value.id))).toBe(CHECK);
      const update = `UPDATE wallet.credit_settlements SET ticket_ref = 'x' WHERE id = $1`;
      const remove = `DELETE FROM wallet.credit_settlements WHERE id = $1`;
      for (const change of [update, remove]) {
        expect(await code_(sql.query(change, [done.value.id]))).toBe(NO_PRIVILEGE);
        expect(await code_(owner.query(change, [done.value.id]))).toBe(RESTRICT);
      }
    });

    it('waits above the per-issue cap, and one of two second admins empties the wallet', async () => {
      const maker = await sessionOf(await administrator());
      const checkers = [
        await sessionOf(await administrator()),
        await sessionOf(await administrator()),
      ];
      const customer = await customerAccount();
      const refund = issueCap + 1n;
      await credit(customer, 'refund', refund);
      // Letters only: a UUID can hold twelve digits in a row, which the domain refuses as an account number.
      const unique = randomUUID().replace(/\d/g, (digit) => 'ghijklmnop'[Number(digit)]!);
      const more = { refundOutcome: 'paid-back', paymentReference: `Re_${unique}` };
      const filed = await proven(maker, customer, 0n, refund, more);
      expect(filed).toMatchObject({
        ok: true,
        value: { status: 'pending', approvalReason: 'issue-cap' },
      });
      if (!filed.ok) return;
      const id = filed.value.id;
      expect(await movedTo(customer)).toEqual({});
      expect(await proven(checkers[0]!, customer, 0n, refund, more)).toEqual({
        ok: false,
        error: { code: 'wallet.settlement-pending' },
      });
      const shown = await app.get(ListWaitingSettlements).execute(checkers[0]!, {});
      expect(shown.ok && shown.value.entries.find((row) => row.id === id)).toMatchObject({
        own: false,
        canDecide: true,
        refund,
      });

      await prove(maker, SETTLE, `approve:${id}`);
      expect(await approve(maker, id)).toEqual({
        ok: false,
        error: { code: 'wallet.approver-is-requester' },
      });
      for (const checker of checkers) await prove(checker, SETTLE, `approve:${id}`);
      const answers = await Promise.all(checkers.map((checker) => approve(checker, id)));
      const codes = answers.map((a) => (a.ok ? a.value.status : a.error.code));
      expect(codes.filter((c) => c === 'approved')).toHaveLength(1);
      expect(codes.filter((c) => c !== 'approved')).toEqual(['wallet.settlement-decided']);
      expect(await movedTo(customer)).toEqual({
        credit_liability: `-${refund}`,
        refund_clearing: `${refund}`,
      });
      expect((await auditsOf(id)).map((a) => a.action).sort()).toEqual([
        'wallet.credit-settlement.approved',
        'wallet.credit-settlement.requested',
      ]);
      const { rows } = await sql.query<{ n: string }>(
        `SELECT count(*) AS n FROM wallet.outbox WHERE market_id = $1 AND aggregate_id = $2`,
        [code, id],
      );
      expect(rows[0]!.n).toBe('1');
      // The payment is spent, whatever its letters' case.
      const other = await customerAccount();
      await credit(other, 'refund', 5n);
      expect(
        await proven(maker, other, 0n, 5n, {
          ...more,
          paymentReference: more.paymentReference.toUpperCase(),
        }),
      ).toEqual({ ok: false, error: { code: 'wallet.payment-reference-used' } });
    });

    it('keeps the daily cap when one admin settles two customers at the same moment', async () => {
      // Two sessions of the same admin: a session holds one code of an action at a time.
      const maker = await administrator();
      const customers = [await customerAccount(), await customerAccount()];
      const half = dailyCap / 2n + 1n;
      const filed = [];
      for (const customer of customers) {
        const context = await sessionOf(maker);
        await credit(customer, 'promo', half);
        const more = { idempotencyKey: `db-settle-${randomUUID()}` };
        const refused = await settle(context, customer, half, 0n, more);
        if (refused.ok || !('subject' in refused.error)) throw new Error('no subject');
        await prove(context, SETTLE, refused.error.subject);
        filed.push({ context, customer, more });
      }
      const answers = await Promise.all(
        filed.map(({ context, customer, more }) => settle(context, customer, half, 0n, more)),
      );
      expect(answers.map((a) => (a.ok ? a.value.status : a.error.code)).sort()).toEqual([
        'pending',
        'settled',
      ]);
    });

    it('leaves the credit when it is rejected or nobody decides', async () => {
      const maker = await sessionOf(await administrator());
      const checker = await sessionOf(await administrator());
      const customer = await customerAccount();
      const refund = issueCap + 1n;
      await credit(customer, 'refund', refund);
      const file = async () => {
        const filed = await proven(maker, customer, 0n, refund, { refundOutcome: 'given-up' });
        if (!filed.ok) throw new Error(filed.error.code);
        return filed.value.id;
      };
      const rejected = await file();
      await prove(checker, SETTLE, `reject:${rejected}`);
      expect(
        await app
          .get(RejectSettlement)
          .execute(checker, { settlementId: rejected, reasonCode: 'no-agreement' }),
      ).toMatchObject({ ok: true, value: { status: 'rejected' } });

      // One that is past its expiry, written as the application role.
      const { rows } = await sql.query<{ id: string }>(
        `INSERT INTO wallet.credit_settlement_requests (id, market_id, tenant_id, wallet_account_id,
         customer_account_id, currency, promo_minor, refund_minor, refund_outcome, ticket_ref, status,
         approval_reason, requested_by_account_id, requested_at, local_day, expires_at,
         idempotency_key, fingerprint)
         SELECT $1, market_id, tenant_id, wallet_account_id, customer_account_id, currency,
                promo_minor, refund_minor, refund_outcome, ticket_ref, 'pending', approval_reason,
                requested_by_account_id, requested_at - interval '8 days', local_day - 8,
                requested_at - interval '1 day', $2, fingerprint
           FROM wallet.credit_settlement_requests WHERE market_id = $3 AND id = $4 RETURNING id`,
        [newId(), `db-settle-${randomUUID()}`, code, rejected],
      );
      const late = rows[0]!.id;
      await prove(checker, SETTLE, `approve:${late}`);
      expect(await approve(checker, late)).toEqual({
        ok: false,
        error: { code: 'wallet.settlement-expired' },
      });
      const swept = await app.get(ExpireSettlements).execute(asSystem(), {});
      expect(swept).toMatchObject({ ok: true, value: { failed: [] } });
      expect(swept.ok && swept.value.expired).toBeGreaterThanOrEqual(1);
      expect((await auditsOf(late)).map((a) => a.action)).toEqual([
        'wallet.credit-settlement.expired',
      ]);
      expect(await movedTo(customer)).toEqual({});
      expect(await file()).toBeDefined();
    });

    it('refuses in the tables what goes past the second admin', async () => {
      const maker = await administrator();
      const customer = await customerAccount();
      const refund = issueCap + 1n;
      await credit(customer, 'refund', refund);
      const context = await sessionOf(maker);
      const filed = await proven(context, customer, 0n, refund, { refundOutcome: 'given-up' });
      if (!filed.ok) throw new Error(filed.error.code);
      const id = filed.value.id;
      const decide = (status: string, by: string) =>
        sql.query(
          `UPDATE wallet.credit_settlement_requests SET status = $3, decided_by_account_id = $4,
           decided_at = now(), decision_reason_code = CASE WHEN $3 = 'rejected' THEN 'policy' END
           WHERE market_id = $1 AND id = $2`,
          [code, id, status, by],
        );
      // By the requester; approved without the credit leaving the wallet; settled at once later.
      expect(await code_(decide('rejected', maker))).toBe(CHECK);
      expect(await code_(decide('approved', newId()))).toBe(CHECK);
      expect(await code_(decide('settled', newId()))).toBe(RESTRICT);
      // Carried out while its request still waits.
      expect(
        await code_(
          sql.query(
            `INSERT INTO wallet.credit_settlements (id, market_id, tenant_id, wallet_account_id,
             customer_account_id, currency, promo_minor, refund_minor, refund_outcome, ticket_ref,
             settled_by_account_id, settled_at, idempotency_key, fingerprint)
             SELECT id, market_id, tenant_id, wallet_account_id, customer_account_id, currency,
                    promo_minor, refund_minor, refund_outcome, ticket_ref, requested_by_account_id,
                    now(), idempotency_key, fingerprint
               FROM wallet.credit_settlement_requests WHERE market_id = $1 AND id = $2`,
            [code, id],
          ),
        ),
      ).toBe(CHECK);
      const other = `UPDATE wallet.credit_settlement_requests SET refund_minor = 1 WHERE id = $1`;
      const remove = `DELETE FROM wallet.credit_settlement_requests WHERE id = $1`;
      for (const change of [other, remove]) {
        expect(await code_(sql.query(change, [id]))).toBe(NO_PRIVILEGE);
        expect(await code_(owner.query(change, [id]))).toBe(RESTRICT);
      }
      expect(await code_(decide('rejected', newId()))).toBe('allowed');
      expect(await code_(decide('rejected', newId()))).toBe(RESTRICT);
    });

    it('takes no posting into a journal of an earlier transaction', async () => {
      const customer = await customerAccount();
      await credit(customer, 'promo', 5n);
      const again = `INSERT INTO wallet.postings
        SELECT (jsonb_populate_record(p, jsonb_build_object('id', $3::text))).*
          FROM wallet.postings p JOIN wallet.accounts a ON a.id = p.account_id
         WHERE p.market_id = $1 AND a.customer_account_id = $2 LIMIT 1`;
      expect(await code_(sql.query(again, [code, customer, newId()]))).toBe(CHECK);
    });
  });

  describe('taking back a wrong credit that an admin gave', () => {
    const SETTLE = 'wallet.credit.settle';
    const facade = () => app.get<WalletFacade>(WALLET_FACADE, { strict: false });
    const reports = () =>
      app.get<WalletReportingFacade>(WALLET_REPORTING_FACADE, { strict: false });
    const asSystem = () => testCallContext(market, 'system', `db-take-back-${randomUUID()}`);
    /** A credit within the caps, given by an admin of its own (each admin has a daily cap). */
    const given = async (customer: Id<'Account'>, minor: bigint) => {
      const context = await sessionOf(await administrator());
      await prove(context, ISSUE);
      const credit = await issue(context, minor, customer);
      if (!credit.ok) throw new Error(credit.error.code);
      expect(credit.value.status).toBe('granted');
      return credit.value.id;
    };
    const ask = (context: CallContext, credit: string, minor: bigint, key: string) =>
      app.get(TakeBackCredit).execute(context, {
        creditRequestId: credit,
        amount: minor.toString(),
        currency,
        reasonCode: 'wrong-customer',
        ticketRef: 'SUP-2042',
        idempotencyKey: key,
      });
    /** The same with a code given for exactly this take-back. */
    const takeBack = async (
      context: CallContext,
      credit: string,
      minor: bigint,
      key = `db-take-back-${randomUUID()}`,
    ) => {
      const refused = await ask(context, credit, minor, key);
      if (refused.ok || refused.error.code !== 'second-factor.required') return refused;
      if (!('subject' in refused.error)) throw new Error('no subject');
      await prove(context, SETTLE, refused.error.subject);
      return ask(context, credit, minor, key);
    };
    const view = async (context: CallContext, credit: string) => {
      const read = await app.get(ViewTakeBack).execute(context, { creditRequestId: credit });
      if (!read.ok) throw new Error(read.error.code);
      return read.value;
    };
    const summary = async (context: CallContext) => {
      const read = await app.get(ViewCreditSummary).execute(context, {});
      if (!read.ok) throw new Error(read.error.code);
      return read.value;
    };
    const lotOf = async (credit: string) =>
      (
        await sql.query<{ id: string; wallet_account_id: string }>(
          `SELECT l.id, l.wallet_account_id FROM wallet.lots l
             JOIN wallet.admin_credit_requests c
               ON c.market_id = l.market_id AND c.journal_id = l.journal_id
            WHERE c.market_id = $1 AND c.id = $2`,
          [code, credit],
        )
      ).rows[0]!;
    /** What a constraint trigger says when it is checked inside one unit that is rolled back. */
    const saidBy = async (trigger: string, work: () => Promise<unknown>) => {
      await sql.query('BEGIN');
      try {
        await work();
        await sql.query(`SET CONSTRAINTS wallet."${trigger}" IMMEDIATE`);
        return 'allowed';
      } catch (error) {
        return (error as Error).message;
      } finally {
        await sql.query('ROLLBACK');
      }
    };
    const insertRequest = (
      id: string,
      credit: string,
      walletId: string,
      customer: string,
      minor: bigint,
      status = 'settled',
    ) =>
      sql.query(
        `INSERT INTO wallet.credit_settlement_requests (id, market_id, tenant_id,
         wallet_account_id, customer_account_id, currency, promo_minor, refund_minor, kind,
         credit_request_id, take_back_reason, status, approval_reason, requested_by_account_id,
         requested_at, local_day, expires_at, idempotency_key, fingerprint)
         VALUES ($1, $2, 'default', $3, $4, $5, $6, 0, 'take-back', $7, 'misuse', $8,
         CASE WHEN $8 = 'pending' THEN 'issue-cap' END, $9, now(), current_date,
         CASE WHEN $8 = 'pending' THEN now() + interval '7 days' END, $10, $11)`,
        [
          id,
          code,
          walletId,
          customer,
          currency,
          minor,
          credit,
          status,
          newId(),
          `db-take-back-${randomUUID()}`,
          'a'.repeat(64),
        ],
      );
    /** A clawback journal of a lot with its two postings, as the ledger writes one. */
    const insertJournal = async (
      key: string,
      lot: { id: string; wallet_account_id: string },
      minor: bigint,
    ) => {
      const id = newId();
      await sql.query(
        `INSERT INTO wallet.journals (id, market_id, tenant_id, kind, idempotency_key, fingerprint,
         actor_kind, reason_code, wallet_account_id, lot_id, result, created_at)
         VALUES ($1, $2, 'default', 'clawback', $3, 'fp', 'system', 'credit-taken-back', $4, $5,
         '{}', now())`,
        [id, code, key, lot.wallet_account_id, lot.id],
      );
      await sql.query(
        `INSERT INTO wallet.postings (id, market_id, tenant_id, journal_id, account_id,
         wallet_account_id, amount_minor, currency)
         SELECT v.id::uuid, $1, 'default', $2, v.account::uuid, $5::uuid, v.amount, $3
           FROM (VALUES ($4, $5, -$6::bigint),
                        ($7, (SELECT a.id::text FROM wallet.accounts a
                               WHERE a.market_id = $1 AND a.kind = 'promo_expense'), $6::bigint))
             AS v (id, account, amount)`,
        [code, id, currency, newId(), lot.wallet_account_id, minor, newId()],
      );
    };

    it('takes a part of one credit only, reports it, and answers a repeat the same', async () => {
      const context = await sessionOf(await administrator());
      const customer = await customerAccount();
      const wrong = await given(customer, 30n);
      const right = await given(customer, 40n);
      const before = await summary(context);
      const key = `db-take-back-${randomUUID()}`;
      const done = await takeBack(context, wrong, 20n, key);
      expect(done).toMatchObject({
        ok: true,
        value: { kind: 'take-back', status: 'settled', creditRequestId: wrong, promo: 20n },
      });
      if (!done.ok) return;
      expect(await proofs(context)).toBe(0);
      expect(plain(await ask(context, wrong, 20n, key))).toEqual(
        // Stored to the millisecond, as every instant of the wallet.
        plain({
          ok: true,
          value: { ...done.value, requestedAt: done.value.requestedAt.round('millisecond') },
        }),
      );
      expect(await view(context, wrong)).toMatchObject({ amount: 30n, takenBack: 20n, left: 10n });
      expect(await view(context, right)).toMatchObject({ amount: 40n, takenBack: 0n, left: 40n });
      expect(await facade().balanceOf(asSystem(), customer)).toMatchObject({
        ok: true,
        value: { available: amount(50n) },
      });
      const after = await summary(context);
      expect(before.owed - after.owed).toBe(20n);
      expect(await requestRow(wrong)).toMatchObject({ status: 'granted' });
      const reported = await reports().adminCredits(asSystem(), { creditIds: [wrong] });
      expect(reported).toMatchObject({
        ok: true,
        value: [{ creditId: wrong, amount: 30n, takenBack: 20n }],
      });
      expect((await auditsOf(wrong)).map((a) => a.action)).toContain(
        'wallet.admin-credit.taken-back',
      );
      const { rows } = await sql.query<{ payload: unknown }>(
        `SELECT payload FROM wallet.outbox WHERE market_id = $1 AND aggregate_id = $2`,
        [code, done.value.id],
      );
      expect(JSON.stringify(rows)).toContain(wrong);
      expect(JSON.stringify(rows)).not.toContain('SUP-2042');
      // The list shows how both stand; more than is left is refused.
      const listed = await app
        .get(ListAdminCreditRequests)
        .execute(context, { view: 'all', q: customer });
      expect(
        listed.ok && listed.value.entries.map(({ id, left, takenBack }) => [id, left, takenBack]),
      ).toEqual(
        expect.arrayContaining([
          [wrong, 10n, 20n],
          [right, 40n, 0n],
        ]),
      );
      expect(await takeBack(context, wrong, 11n)).toMatchObject({
        error: { code: 'wallet.balance-changed' },
      });
    });

    it('is not opened by a code for a settlement, nor a settlement by a code for a take-back', async () => {
      const customer = await customerAccount();
      const credit = await given(customer, 9n);
      const settlement = {
        customerAccountId: customer,
        promo: '9',
        refund: '0',
        currency,
        ticketRef: 'SUP-1042',
        customerAgreed: true,
        idempotencyKey: `db-settle-${randomUUID()}`,
      };
      const key = `db-take-back-${randomUUID()}`;
      const settling = (context: CallContext) => app.get(SettleCredit).execute(context, settlement);
      const taking = (context: CallContext) => ask(context, credit, 9n, key);
      for (const [wanted, other] of [
        [settling, taking],
        [taking, settling],
      ] as const) {
        const context = await sessionOf(await administrator());
        const refused = await wanted(context);
        if (refused.ok || !('subject' in refused.error)) throw new Error('no subject');
        await prove(context, SETTLE, refused.error.subject);
        expect(await other(context)).toMatchObject({
          ok: false,
          error: { code: 'second-factor.required' },
        });
        // The code is still there, for what it was given for.
        expect(await proofs(context)).toBe(1);
        expect(await view(context, credit)).toMatchObject({ takenBack: 0n, left: 9n });
      }
    });

    it('is not found from another Market', async () => {
      const credit = await given(await customerAccount(), 9n);
      const other = marketOf(code === 'AU' ? 'ZZ' : 'AU');
      await app.get(SeedRoles).execute(testCallContext(other, 'system'), {});
      await setSwitch('active', other.marketId);
      const context = await sessionOf(await administrator(other.marketId), other);
      const missing = { ok: false, error: { code: 'wallet.credit-request-not-found' } };
      expect(
        await app.get(ViewTakeBack).execute(context, { creditRequestId: credit }),
      ).toMatchObject(missing);
      expect(
        await app.get(TakeBackCredit).execute(context, {
          creditRequestId: credit,
          amount: '9',
          currency: markets.get(other.marketId).defaultCurrency,
          reasonCode: 'wrong-customer',
          idempotencyKey: `db-take-back-${randomUUID()}`,
        }),
      ).toMatchObject(missing);
    });

    it('takes no more than was given when two admins press at the same moment', async () => {
      const contexts = [
        await sessionOf(await administrator()),
        await sessionOf(await administrator()),
      ];
      const customer = await customerAccount();
      const credit = await given(customer, 9n);
      const answers = await Promise.all(contexts.map((c) => takeBack(c, credit, 9n)));
      expect(answers.map((a) => (a.ok ? a.value.status : a.error.code)).sort()).toEqual([
        'settled',
        'wallet.balance-changed',
      ]);
      expect(await view(contexts[0]!, credit)).toMatchObject({ takenBack: 9n, left: 0n });
    });

    it('asks a second admin once the parts pass the cap of one credit, and approves it by its kind', async () => {
      const maker = await sessionOf(await administrator());
      const other = await sessionOf(await administrator());
      const checker = await sessionOf(await administrator());
      const customer = await customerAccount();
      // Over the cap of one admin: the credit itself was approved by a second one.
      await prove(maker, ISSUE);
      const asked = await issue(maker, issueCap + 1n, customer);
      if (!asked.ok) throw new Error(asked.error.code);
      await prove(checker, APPROVE);
      expect(
        await app.get(ApproveAdminCredit).execute(checker, { requestId: asked.value.id }),
      ).toMatchObject({ ok: true });
      const credit = asked.value.id;
      expect(await takeBack(maker, credit, issueCap)).toMatchObject({
        value: { status: 'settled' },
      });
      const filed = await takeBack(other, credit, 1n);
      expect(filed).toMatchObject({
        ok: true,
        value: { status: 'pending', approvalReason: 'issue-cap' },
      });
      if (!filed.ok) return;
      const id = filed.value.id;
      const queue = await app.get(ListWaitingSettlements).execute(checker, {});
      expect(queue.ok && queue.value.entries.find((row) => row.id === id)).toMatchObject({
        kind: 'take-back',
        canDecide: true,
        credit: { given: issueCap + 1n, takenBack: issueCap, left: 1n },
      });
      // The release before this one approves without a kind, and could not carry it out.
      await prove(checker, SETTLE, `approve:${id}`);
      expect(await app.get(ApproveSettlement).execute(checker, { settlementId: id })).toMatchObject(
        { error: { code: 'validation.failed' } },
      );
      expect(
        await code_(
          sql.query(
            `UPDATE wallet.credit_settlement_requests SET status = 'approved',
             decided_by_account_id = $3, decided_at = now() WHERE market_id = $1 AND id = $2`,
            [code, id, newId()],
          ),
        ),
      ).toBe(CHECK);
      expect(
        await app.get(ApproveSettlement).execute(checker, { settlementId: id, kind: 'take-back' }),
      ).toMatchObject({ ok: true, value: { status: 'approved' } });
      expect(await view(maker, credit)).toMatchObject({ takenBack: issueCap + 1n, left: 0n });
      const { rows } = await sql.query(
        `SELECT 1 FROM wallet.credit_settlements WHERE market_id = $1 AND id = $2`,
        [code, id],
      );
      expect(rows).toHaveLength(0);
    });

    it('refuses in the tables a take-back and a journal that do not say the same', async () => {
      const customer = await customerAccount();
      const credit = await given(customer, 10n);
      const lot = await lotOf(credit);
      const otherLot = await lotOf(await given(customer, 10n));
      const wallet = lot.wallet_account_id;
      const CHECKED = 'credit_settlement_requests_check';
      const requestSays = (work: (id: string) => Promise<unknown>) => {
        const id = newId();
        return saidBy(CHECKED, () => work(id));
      };
      const notSame = /its credit or its journal does not say the same/;
      const insert = (id: string, minor = 4n, status = 'settled') =>
        insertRequest(id, credit, wallet, customer, minor, status);
      // As the application writes it, and waiting without a journal: both pass.
      expect(
        await requestSays(async (id) => {
          await insert(id);
          await insertJournal(`sys:take-back:${id}`, lot, 4n);
        }),
      ).toBe('allowed');
      expect(await requestSays((id) => insert(id, 4n, 'pending'))).toBe('allowed');
      // No journal; another amount; another credit's lot; carried out while it waits.
      expect(await requestSays((id) => insert(id))).toMatch(notSame);
      expect(
        await requestSays(async (id) => {
          await insert(id);
          await insertJournal(`sys:take-back:${id}`, lot, 3n);
        }),
      ).toMatch(notSame);
      expect(
        await requestSays(async (id) => {
          await insert(id);
          await insertJournal(`sys:take-back:${id}`, otherLot, 4n);
        }),
      ).toMatch(notSame);
      expect(
        await requestSays(async (id) => {
          await insert(id, 4n, 'pending');
          await insertJournal(`sys:take-back:${id}`, lot, 4n);
        }),
      ).toMatch(notSame);
      // Another customer than the credit's.
      const stranger = await customerAccount();
      const strange = await lotOf(await given(stranger, 10n));
      expect(
        await requestSays((id) =>
          insertRequest(id, credit, strange.wallet_account_id, stranger, 4n, 'pending'),
        ),
      ).toMatch(notSame);

      // A clawback of an admin's credit without its request, under any key.
      const byRequestOnly = /a credit is taken back by its request only/;
      for (const key of [`db-loose-${randomUUID()}`, `sys:take-back:${newId()}`]) {
        expect(await saidBy('journals_take_back', () => insertJournal(key, lot, 4n))).toMatch(
          byRequestOnly,
        );
      }
      // Credit of a promotion is clawed back as before, but never under that key.
      const promo = await facade().grantCredit(asSystem(), {
        customerAccountId: customer,
        source: 'promo',
        amount: amount(5n),
        reasonCode: 'goodwill',
        idempotencyKey: `db-take-back-promo-${randomUUID()}`,
      });
      if (!promo.ok) throw new Error(promo.error.code);
      const { rows } = await sql.query<{ id: string; wallet_account_id: string }>(
        `SELECT id, wallet_account_id FROM wallet.lots WHERE market_id = $1
           AND wallet_account_id = $2 AND original_minor = 5`,
        [code, wallet],
      );
      expect(
        await saidBy('journals_take_back', () =>
          insertJournal(`db-promo-${randomUUID()}`, rows[0]!, 4n),
        ),
      ).toBe('allowed');
      expect(
        await saidBy('journals_take_back', () =>
          insertJournal(`sys:take-back:${newId()}`, rows[0]!, 4n),
        ),
      ).toMatch(byRequestOnly);
    });

    describe('credit that a promotion gave', () => {
      /** Cashback as promotions grants it, with its lot. */
      const cashback = async (customer: Id<'Account'>, minor: bigint, reasonCode = 'promotion') => {
        const granted = await facade().grantCredit(asSystem(), {
          customerAccountId: customer,
          source: 'promo',
          amount: amount(minor),
          reasonCode,
          idempotencyKey: `db-cashback-${randomUUID()}`,
        });
        if (!granted.ok) throw new Error(granted.error.code);
        const { rows } = await sql.query<{ id: string; wallet_account_id: string }>(
          `SELECT id, wallet_account_id FROM wallet.lots WHERE market_id = $1 AND journal_id = $2`,
          [code, granted.value.journalId],
        );
        return { grant: granted.value.journalId, lot: rows[0]! };
      };
      const input = (grantJournalId: string, minor: bigint, idempotencyKey: string) => ({
        grantJournalId,
        amount: minor.toString(),
        currency,
        reasonCode: 'misuse',
        idempotencyKey,
      });
      const takeCashback = async (context: CallContext, grant: string, minor: bigint) => {
        const request = input(grant, minor, `db-take-back-${randomUUID()}`);
        const refused = await app.get(TakeBackCredit).execute(context, request);
        if (refused.ok || !('subject' in refused.error)) return refused;
        await prove(context, SETTLE, refused.error.subject);
        return app.get(TakeBackCredit).execute(context, request);
      };
      const viewed = (context: CallContext, grantJournalId: string) =>
        app.get(ViewTakeBack).execute(context, { grantJournalId });

      it('takes a part back, tells the system once, and never takes credit of another kind', async () => {
        const context = await sessionOf(await administrator());
        const customer = await customerAccount();
        const { grant } = await cashback(customer, 30n);
        const done = await takeCashback(context, grant, 20n);
        expect(done).toMatchObject({
          ok: true,
          value: { status: 'settled', creditRequestId: null, grantJournalId: grant, promo: 20n },
        });
        if (!done.ok) return;
        expect(await viewed(context, grant)).toMatchObject({
          value: { amount: 30n, takenBack: 20n, left: 10n },
        });
        const { rows } = await sql.query<{ type: string; payload: unknown }>(
          `SELECT type, payload FROM wallet.outbox WHERE market_id = $1 AND aggregate_id = $2`,
          [code, done.value.id],
        );
        expect(rows.map((row) => row.type)).toEqual(['wallet.credit-taken-back.v1']);
        const settlements = app.get<WalletSettlementFacade>(WALLET_SETTLEMENT_FACADE, {
          strict: false,
        });
        expect(await settlements.takenBack(asSystem(), done.value.id)).toMatchObject({
          ok: true,
          value: {
            customerAccountId: customer,
            amount: amount(20n),
            available: amount(10n),
            grantJournalId: grant,
          },
        });
        expect(await settlements.takenBackOfGrant(asSystem(), grant)).toEqual(ok(20n));
        expect(await takeCashback(context, grant, 11n)).toMatchObject({
          error: { code: 'wallet.balance-changed' },
        });
        const { rows: byAdmin } = await sql.query<{ journal_id: string }>(
          `SELECT journal_id FROM wallet.admin_credit_requests WHERE market_id = $1 AND id = $2`,
          [code, await given(customer, 9n)],
        );
        const points = await cashback(customer, 9n, 'points-reward');
        for (const other of [byAdmin[0]!.journal_id, points.grant]) {
          expect(await viewed(context, other)).toMatchObject({
            error: { code: 'wallet.credit-request-not-found' },
          });
        }
      });

      it('shows a second admin what is left of it', async () => {
        const maker = await sessionOf(await administrator());
        const checker = await sessionOf(await administrator());
        const { grant } = await cashback(await customerAccount(), issueCap + 1n);
        const filed = await takeCashback(maker, grant, issueCap + 1n);
        if (!filed.ok) throw new Error(filed.error.code);
        expect(filed.value.status).toBe('pending');
        const queue = await app.get(ListWaitingSettlements).execute(checker, {});
        expect(
          queue.ok && queue.value.entries.find((row) => row.id === filed.value.id),
        ).toMatchObject({ credit: { given: issueCap + 1n, takenBack: 0n, left: issueCap + 1n } });
        await prove(checker, SETTLE, `approve:${filed.value.id}`);
        expect(
          await app
            .get(ApproveSettlement)
            .execute(checker, { settlementId: filed.value.id, kind: 'take-back' }),
        ).toMatchObject({ ok: true, value: { status: 'approved' } });
        expect(await viewed(maker, grant)).toMatchObject({ value: { left: 0n } });
      });

      it('refuses in the tables one that does not fit its grant or its journal', async () => {
        const customer = await customerAccount();
        const { grant, lot } = await cashback(customer, 10n);
        const other = await cashback(customer, 10n);
        const points = await cashback(customer, 10n, 'points-reward');
        const admins = await given(customer, 10n);
        const stranger = await cashback(await customerAccount(), 10n);
        const insert = async (id: string, of: string, reason = 'misuse') => {
          await sql.query(
            `INSERT INTO wallet.credit_settlement_requests (id, market_id, tenant_id,
             wallet_account_id, customer_account_id, currency, promo_minor, refund_minor, kind,
             grant_journal_id, take_back_reason, status, requested_by_account_id, requested_at,
             local_day, idempotency_key, fingerprint)
             VALUES ($1, $2, 'default', $3, $4, $5, 4, 0, 'take-back', $6, $7, 'settled', $8, now(),
             current_date, $9, $10)`,
            [
              id,
              code,
              lot.wallet_account_id,
              customer,
              currency,
              of,
              reason,
              newId(),
              `db-take-back-${randomUUID()}`,
              'a'.repeat(64),
            ],
          );
        };
        const says = (of: string, from: typeof lot, reason?: string) => {
          const id = newId();
          return saidBy('credit_settlement_requests_check', async () => {
            await insert(id, of, reason);
            await insertJournal(`sys:take-back:${id}`, from, 4n);
          });
        };
        const notSame = /its credit or its journal does not say the same/;
        expect(await says(grant, lot)).toBe('allowed');
        // The lot of another grant; credit for points; another customer's; no grant at all.
        expect(await says(grant, other.lot)).toMatch(notSame);
        expect(await says(points.grant, points.lot)).toMatch(notSame);
        expect(await says(stranger.grant, stranger.lot)).toMatch(notSame);
        expect(await says(newId(), lot)).toMatch(notSame);
        expect(await says((await lotOf(admins)).id, lot)).toMatch(notSame);
        expect(await says(grant, lot, 'wrong-customer')).toMatch(/grant_reason_check/);
        // Its journal without the request, and with it.
        expect(
          await saidBy('journals_take_back', () =>
            insertJournal(`sys:take-back:${newId()}`, lot, 4n),
          ),
        ).toMatch(/a credit is taken back by its request only/);
        expect(
          await saidBy('journals_take_back', async () => {
            const id = newId();
            await insert(id, grant);
            await insertJournal(`sys:take-back:${id}`, lot, 4n);
          }),
        ).toBe('allowed');
      });
    });

    it('refuses in the table a take-back with a missing or a foreign part', async () => {
      const customer = await customerAccount();
      const credit = await given(customer, 10n);
      const { wallet_account_id: wallet } = await lotOf(credit);
      const refusedBy = async (columns: string, constraint: string) => {
        const names = columns.split(',').map((pair) => pair.split('=')[0]!.trim());
        await sql.query('BEGIN');
        try {
          await insertRequest(newId(), credit, wallet, customer, 4n, 'pending');
          await expect(
            sql.query(
              `INSERT INTO wallet.credit_settlement_requests
               SELECT (jsonb_populate_record(r, $3::jsonb || jsonb_build_object('id', $4::text,
                 'idempotency_key', $4::text))).*
                 FROM wallet.credit_settlement_requests r
                WHERE r.market_id = $1 AND r.credit_request_id = $2`,
              [
                code,
                credit,
                JSON.stringify(
                  Object.fromEntries(
                    columns.split(',').map((pair, at) => {
                      const value = pair.split('=')[1]!.trim();
                      return [names[at]!, value === 'null' ? null : value];
                    }),
                  ),
                ),
                newId(),
              ],
            ),
          ).rejects.toMatchObject({ constraint });
        } finally {
          await sql.query('ROLLBACK');
        }
      };
      const PARTS = 'credit_settlement_requests_take_back_check';
      await refusedBy('credit_request_id=null', PARTS);
      await refusedBy('take_back_reason=null', PARTS);
      // Both an admin's credit and a promotion's.
      await refusedBy(`grant_journal_id=${newId()}`, PARTS);
      await refusedBy('kind=settle', PARTS);
      await refusedBy('kind=other', 'credit_settlement_requests_kind_check');
      await refusedBy(
        'take_back_reason=other',
        'credit_settlement_requests_take_back_reason_check',
      );
    });
  });
});
