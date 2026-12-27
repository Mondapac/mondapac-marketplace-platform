import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import request from 'supertest';
import { SeedRoles } from '../../src/modules/identity/application/use-cases/seed-roles.use-case';
import { SELLERS_FACADE, type SellersFacade } from '../../src/modules/sellers';
import { REVIEWER_NOTIFIER } from '../../src/modules/sellers/application/ports/reviewer-notifier';
import {
  SERVICE_AREAS,
  type ServiceAreas,
} from '../../src/modules/sellers/application/ports/seller-market-formats';
import { MyFileRead } from '../../src/modules/sellers/application/use-cases/my-file-read.use-case';
import { MyFileSaveAddress } from '../../src/modules/sellers/application/use-cases/my-file-save-address.use-case';
import { MyFileActivitiesSave } from '../../src/modules/sellers/application/use-cases/my-file-activities-save.use-case';
import { MyFileSaveGeneral } from '../../src/modules/sellers/application/use-cases/my-file-save-general.use-case';
import { MyFileSaveIdentifier } from '../../src/modules/sellers/application/use-cases/my-file-save-identifier.use-case';
import { MyFileSaveSlug } from '../../src/modules/sellers/application/use-cases/my-file-save-slug.use-case';
import { MyFileSaveTaxRegistration } from '../../src/modules/sellers/application/use-cases/my-file-save-tax-registration.use-case';
import { LEGAL_PAGE_VERSIONS } from '../../src/modules/legal';
import { MyFileSubmit } from '../../src/modules/sellers/application/use-cases/my-file-submit.use-case';
import { MyFileWithdraw } from '../../src/modules/sellers/application/use-cases/my-file-withdraw.use-case';
import { ReconcileDecisions } from '../../src/modules/sellers/application/use-cases/reconcile-decisions.use-case';
import { ReviewApprove } from '../../src/modules/sellers/application/use-cases/review-approve.use-case';
import { ReviewChecklistRead } from '../../src/modules/sellers/application/use-cases/review-checklist-read.use-case';
import { ReviewRecordManualCheck } from '../../src/modules/sellers/application/use-cases/review-record-manual-check.use-case';
import { ReviewRequestChanges } from '../../src/modules/sellers/application/use-cases/review-request-changes.use-case';
import { ReviewReject } from '../../src/modules/sellers/application/use-cases/review-reject.use-case';
import {
  ADMIN_FLAG_REPOSITORY,
  type AdminFlagRepository,
} from '../../src/modules/sellers/application/ports/admin-flag.repository';
import { UNIT_OF_WORK, type UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import {
  APPROVED_SELLER_ZONES,
  type ApprovedSellerZonesReader,
} from '../../src/modules/sellers/contracts/approved-seller-zones.contract';
import { BUSINESS_REGISTER_LOOKUPS } from '../../src/modules/sellers/application/ports/business-register-lookup';
import { REGISTER_LOOKUP_POLICY } from '../../src/modules/sellers/application/ports/register-lookup-policy';
import { MarketConfigRegisterLookups } from '../../src/modules/sellers/infrastructure/register-lookups';
import {
  FAKE_REGISTER_ADAPTER,
  FakeRegisterLookup,
} from '../../src/modules/sellers/infrastructure/register-lookups/fake';
import { AUTHORISATION_CHECK, type AuthorisationCheck } from '../../src/platform/authz';
import {
  REVIEW_ANSWER_POLICY,
  type ReviewAnswerPolicy,
} from '../../src/modules/sellers/application/ports/review-answer-policy';
import { reviewDueAt } from '../../src/modules/sellers/domain/review-due-time';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { OUTBOX_RELAY, type OutboxRelay } from '../../src/platform/events/event-bus';
import { EVENT_DISPATCHER, type EventDispatcher } from '../../src/platform/events/event-delivery';
import {
  MAIL_TRANSPORT,
  type MailMessage,
  type MailTransport,
} from '../../src/platform/mail/mail-transport';
import { FakeNotifier } from '../support/sellers-submit-fakes';
import { FixedRegisterLookupPolicy, validIdentifiers } from '../support/sellers-register-fakes';
import { abnScheme } from '../../src/modules/sellers/infrastructure/identifier-schemes/abn';
import { zzCorpNoScheme } from '../../src/modules/sellers/infrastructure/identifier-schemes/zz-corp-no';
import { createTestApp } from '../support/test-app';
import { panelHeaders, TEST_MARKETS } from '../support/test-config';
import { marketOf } from './persistence-support';
import { sellerSubmitOwnerTestDatabaseUrl, sellerSubmitTestDatabaseUrl } from './test-database';
import { AGREED, PublishedSellerTerms } from '../support/seller-agreement';

const ACTIVITY_PART_MIGRATION = join(
  __dirname,
  '../../../../prisma/migrations/20261225185520_sellers_activity_part',
);
/** A version 7 UUID: catalog reads activity ids only in that form. */
const v7 = (): string => uuidV7(Date.now(), randomBytes(10));

// Sellers slice 5b on PostgreSQL (sellers design 3.1, 6.2, 7.3 to 7.5; data design 3.2, 3.11, 22),
// for both Market fixtures: the real use cases through the real unit of work. What the in-memory
// suite (my-file-submit.use-case.spec.ts) shows with fakes is shown here with row locks, the
// unique keys and real concurrency: the submission and its event, the withdrawal, the withdrawal
// by an edit, the races of Hassan's review, the reviewer notice and its counters, and the approved
// zone read. This file runs on its own copy of the run database (global-setup.ts): the relay and
// the dispatcher claim every due row of a Market.

const PASSWORD = 'correct horse battery staple';
const TOKEN_IN_URL = /#(ml1_[A-Za-z0-9_-]{43})$/m;
const ORIGIN = '203.0.113.7';

class CapturingTransport implements MailTransport {
  readonly sent: MailMessage[] = [];

  send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}

const tokenOf = (mail: MailMessage): string => {
  const match = TOKEN_IN_URL.exec(mail.text);
  if (match === null) throw new Error('the mail carries no link token');
  return match[1]!;
};

/** Admits an authenticated seller (or admin) under a permission rule; sellers' own logic is tested. */
const sellerOwnerCheck: AuthorisationCheck = {
  check: (context, declaration) =>
    Promise.resolve(
      context.actor.kind === 'authenticated' &&
        ((context.actor.population === 'seller' && context.actor.sellerId !== null) ||
          context.actor.population === 'admin') &&
        declaration.rule.kind === 'permissions'
        ? { allowed: true }
        : { allowed: false, denial: { code: 'access.denied' } },
    ),
};

describe.each(TEST_MARKETS)('sellers submission in market %s (database integration)', (code) => {
  const market = marketOf(code);
  const other = code === 'AU' ? 'ZZ' : 'AU';
  const clock = new FixedClock(Temporal.Instant.from('2026-10-08T00:00:00Z'));
  const transport = new CapturingTransport();
  const ids = new SequenceIdGenerator(clock);
  let app: NestExpressApplication;
  let sql: Client;
  let owner: Client;
  let relay: OutboxRelay;
  let dispatcher: EventDispatcher;
  let logs: jest.SpyInstance[];
  let notifier: FakeNotifier;
  let fakeRegister: FakeRegisterLookup;
  const registerPolicy = new FixedRegisterLookupPolicy();
  const area = { open: true };
  const terms = new PublishedSellerTerms();
  const areas: ServiceAreas = {
    areaFor: () => Promise.resolve({ code: 'test-area', sellerOnboardingEnabled: area.open }),
    lookup: () =>
      Promise.resolve(() => ({ code: 'test-area', sellerOnboardingEnabled: area.open })),
  };

  const FIXTURE = {
    AU: {
      address: { line1: '1 George St', suburb: 'Brisbane', state: 'QLD', postcode: '4000' },
      editLine: 'line1',
      identifier: '51 824 753 556',
      zone: 'Australia/Brisbane',
    },
    ZZ: {
      address: { street: '1 Main', district: 'Central', prefecture: 'ZB', postalCode: '1000001' },
      editLine: 'street',
      identifier: '123-456-782',
      zone: 'Pacific/Auckland',
    },
  }[code];
  const GENERAL = {
    storeName: 'Al Noor Grocer',
    businessName: 'Al Noor Trading Pty Ltd',
    phone: '+61 7 3000 0000',
    contactEmail: 'shop.canary@example.com',
  };

  beforeAll(async () => {
    sql = new Client({ connectionString: sellerSubmitTestDatabaseUrl() });
    await sql.connect();
    owner = new Client({ connectionString: sellerSubmitOwnerTestDatabaseUrl() });
    await owner.connect();
  });
  afterAll(async () => {
    await sql.end();
    await owner.end();
  });

  beforeEach(async () => {
    // A new application and a new day per test: the rate limits of an earlier test do not carry over.
    notifier = new FakeNotifier();
    fakeRegister = new FakeRegisterLookup();
    registerPolicy.set(code, { kind: 'none' });
    area.open = true;
    clock.advance(Temporal.Duration.from({ hours: 25 }));
    logs = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
    ({ app } = await createTestApp({
      env: { DATABASE_URL: sellerSubmitTestDatabaseUrl() },
      panelOrigins: true,
      override: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(MAIL_TRANSPORT)
          .useValue(transport)
          .overrideProvider(AUTHORISATION_CHECK)
          .useValue(sellerOwnerCheck)
          .overrideProvider(LEGAL_PAGE_VERSIONS)
          .useValue(terms)
          .overrideProvider(SERVICE_AREAS)
          .useValue(areas)
          .overrideProvider(REVIEWER_NOTIFIER)
          .useValue(notifier)
          .overrideProvider(REGISTER_LOOKUP_POLICY)
          .useValue(registerPolicy)
          .overrideProvider(BUSINESS_REGISTER_LOOKUPS)
          .useValue(
            new MarketConfigRegisterLookups(
              registerPolicy,
              new Map([[FAKE_REGISTER_ADAPTER, fakeRegister]]),
            ),
          ),
    }));
    relay = app.get<OutboxRelay>(OUTBOX_RELAY);
    dispatcher = app.get<EventDispatcher>(EVENT_DISPATCHER);
    await app
      .get(SeedRoles)
      .execute(testCallContext(market, 'system', `db-submit-${randomUUID()}`), {});
    // Events an earlier test left undelivered are handled now, before this test counts anything.
    await settle();
    notifier.calls.length = 0;
    await owner.query('DELETE FROM sellers.rate_counters WHERE market_id = $1', [code]);
  });
  afterEach(async () => {
    await app.close();
    logs.forEach((spy) => spy.mockRestore());
  });

  async function settle(): Promise<void> {
    for (;;) {
      const published = (await relay.runOnce()).published;
      const claimed = (await dispatcher.runOnce()).claimed;
      if (published === 0 && claimed === 0) return;
    }
  }

  async function signUpSeller(): Promise<{
    sellerId: Id<'Seller'>;
    headers: Record<string, string>;
  }> {
    const email = `Seller.Owner+${randomUUID()}@Example.com`;
    const post = (path: string, body: object) =>
      request(app.getHttpServer())
        .post(`/identity/seller/${path}`)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'seller') })
        .send(body);
    expect(
      (await post('sign-up', { displayName: 'Amina Rahman', email, password: PASSWORD })).status,
    ).toBe(202);
    await settle();
    const mail = transport.sent.filter((message) => message.to === email)[0]!;
    const confirmed = await post('confirm-email', { token: tokenOf(mail), password: PASSWORD });
    expect(confirmed.status).toBe(200);
    await settle();
    const { rows } = await sql.query<{ seller_id: string }>(
      `SELECT m.seller_id FROM identity.seller_memberships m
         JOIN identity.accounts a ON a.market_id = m.market_id AND a.id = m.account_id
        WHERE a.market_id = $1 AND a.email_normalized = $2`,
      [code, email.toLowerCase()],
    );
    const [cookie] = (confirmed.headers['set-cookie'] as unknown as string[])[0]!.split(';', 1);
    return {
      sellerId: rows[0]!.seller_id as Id<'Seller'>,
      headers: {
        'x-market-id': code,
        ...panelHeaders(code, 'seller'),
        cookie: cookie!,
        'x-csrf-token': (confirmed.body as { csrfToken: string }).csrfToken,
      },
    };
  }

  async function contextOf(marketCode: string, sellerId: string): Promise<CallContext> {
    const { rows } = await sql.query<{ account_id: string }>(
      'SELECT account_id FROM identity.seller_memberships WHERE seller_id = $1',
      [sellerId],
    );
    const m = marketOf(marketCode);
    return testCallContext(
      m,
      testAuthenticatedActor(m, {
        population: 'seller',
        accountId: rows[0]!.account_id as Id<'Account'>,
        sessionId: ids.next<'Session'>(),
        sellerId: sellerId as Id<'Seller'>,
      }),
      `db-submit-${randomUUID()}`,
    );
  }

  /** The seller's own choice of activities (plain ids, no foreign key), as the activity step stores it. */
  const chooseActivity = (sellerId: string, main: string = v7(), extras: string[] = []) =>
    owner.query(
      `INSERT INTO sellers.seller_activity_requests
         (market_id, tenant_id, seller_id, main_activity_id, extra_activity_ids, requested_by, requested_at)
       SELECT market_id, tenant_id, seller_id, $3::uuid, $4::uuid[], $5::uuid, now()
         FROM sellers.seller_files WHERE market_id = $1 AND seller_id = $2
       ON CONFLICT (market_id, seller_id) DO UPDATE
         SET main_activity_id = excluded.main_activity_id,
             extra_activity_ids = excluded.extra_activity_ids`,
      [code, sellerId, main, extras, randomUUID()],
    );
  const forgetActivity = (sellerId: string) =>
    owner.query(
      'DELETE FROM sellers.seller_activity_requests WHERE market_id = $1 AND seller_id = $2',
      [code, sellerId],
    );

  const activeActivity = (activityId: string) =>
    owner.query(
      `INSERT INTO catalog.business_activities
         (id, market_id, tenant_id, code, status, created_by, created_at, updated_at, version,
          review_checklist)
       VALUES ($1, $2, 'default', $3, 'active', $4, now(), now(), 1, '[]'::jsonb)`,
      [activityId, code, `ask-${activityId.slice(-12)}`, randomUUID()],
    );

  /** A registered seller whose identity state is `pending` (ZZ registers as approved), complete. */
  async function readySeller(
    slug = `shop-${randomUUID().slice(0, 8)}`,
    identifier = FIXTURE.identifier,
  ) {
    const { sellerId, headers } = await signUpSeller();
    await owner.query(
      `UPDATE identity.seller_access SET state = 'pending' WHERE market_id = $1 AND seller_id = $2`,
      [code, sellerId],
    );
    const context = await contextOf(code, sellerId);
    await chooseActivity(sellerId);
    for (const step of [
      await app.get(MyFileSaveGeneral).execute(context, GENERAL),
      await app.get(MyFileSaveAddress).execute(context, { address: FIXTURE.address }),
      await app.get(MyFileSaveSlug).execute(context, { slug }),
      await answerTax(context, sellerId),
      await app.get(MyFileSaveIdentifier).execute(context, { identifier, origin: ORIGIN }),
    ]) {
      expect(step.ok).toBe(true);
    }
    return { sellerId, headers, context, slug };
  }

  /** The seller's tax answer over the version the file has now: registered since July 2024. */
  const answerTax = async (context: CallContext, sellerId: string, registered = true) =>
    app.get(MyFileSaveTaxRegistration).execute(context, {
      registered,
      effectiveFrom: registered ? '2024-07-01' : null,
      expectedVersion: await fileVersion(sellerId),
    });
  const periods = async (sellerId: string) =>
    (
      await sql.query<Record<string, unknown>>(
        `SELECT id, registered_for_indirect_tax AS registered, effective_from_local::text AS from_local,
                effective_zone, valid_from, valid_to, recorded_by_kind, recorded_by_account_id
           FROM sellers.tax_registration_periods
          WHERE market_id = $1 AND seller_id = $2 ORDER BY valid_from`,
        [code, sellerId],
      )
    ).rows;
  const openFlags = async (sellerId: string) =>
    (
      await sql.query<{ code: string }>(
        `SELECT code FROM sellers.admin_flags
          WHERE market_id = $1 AND seller_id = $2 AND cleared_at IS NULL`,
        [code, sellerId],
      )
    ).rows.map((flag) => flag.code);

  const submit = (context: CallContext) =>
    app.get(MyFileSubmit).execute(context, { agreed: AGREED, origin: ORIGIN });
  const withdraw = (context: CallContext) => app.get(MyFileWithdraw).execute(context, {});

  const revisions = async (sellerId: string) =>
    (
      await sql.query<Record<string, unknown>>(
        `SELECT id, kind, revision_no, status, author_kind, register_outcome, register_checked_at,
                operating_timezone, address_timezone, service_area_code, content_ciphertext,
                identifier_index IS NOT NULL AS has_index, withdraw_cause, withdrawn_by_kind,
                withdrawn_at
           FROM sellers.business_file_revisions
          WHERE market_id = $1 AND seller_id = $2 ORDER BY revision_no`,
        [code, sellerId],
      )
    ).rows;
  /** What the revision names, joined to what `legal` recorded. */
  const agreements = async (sellerId: string) =>
    (
      await owner.query<Record<string, unknown>>(
        `SELECT r.details_statement_version_no AS details, r.author_account_id AS submitted_by,
                t.document AS terms, t.version_no AS terms_version, t.account_id AS accepted_by,
                l.document AS licence, l.version_no AS licence_version
           FROM sellers.business_file_revisions r
           LEFT JOIN legal.seller_acceptances t
             ON t.id = r.seller_terms_acceptance_id AND t.seller_id = r.seller_id
           LEFT JOIN legal.seller_acceptances l
             ON l.id = r.licence_statement_acceptance_id AND l.seller_id = r.seller_id
          WHERE r.market_id = $1 AND r.seller_id = $2 ORDER BY r.revision_no`,
        [code, sellerId],
      )
    ).rows;
  const acceptanceCount = async (sellerId: string) =>
    (
      await owner.query(
        'SELECT 1 FROM legal.seller_acceptances WHERE market_id = $1 AND seller_id = $2',
        [code, sellerId],
      )
    ).rowCount;
  const fileVersion = async (sellerId: string) =>
    (
      await sql.query<{ version: number }>(
        'SELECT version FROM sellers.seller_files WHERE market_id = $1 AND seller_id = $2',
        [code, sellerId],
      )
    ).rows[0]!.version;
  const events = async (sellerId: string) =>
    (
      await sql.query<{
        type: string;
        aggregate_version: number;
        payload: Record<string, unknown>;
      }>(
        `SELECT type, aggregate_version, payload FROM sellers.outbox
          WHERE market_id = $1 AND aggregate_id = $2 AND type LIKE 'sellers.business-file-%'
          ORDER BY aggregate_version`,
        [code, sellerId],
      )
    ).rows;
  const slugRows = async (sellerId: string) =>
    (
      await sql.query<{ slug: string; state: string }>(
        'SELECT slug, state FROM sellers.shop_slugs WHERE market_id = $1 AND seller_id = $2',
        [code, sellerId],
      )
    ).rows;
  const noticeCounts = async () =>
    (
      await sql.query<{ kind: string; count: number }>(
        `SELECT kind, count FROM sellers.rate_counters
          WHERE market_id = $1 AND kind LIKE 'reviewer-notice.%' ORDER BY kind`,
        [code],
      )
    ).rows;

  it('refuses a submission without a choice of activities, naming the part', async () => {
    const { sellerId, context } = await readySeller();
    await forgetActivity(sellerId);

    expect(await submit(context)).toEqual({
      ok: false,
      error: { code: 'file.incomplete', missing: ['activity'] },
    });
    expect(await revisions(sellerId)).toEqual([]);

    await chooseActivity(sellerId);
    expect((await submit(context)).ok).toBe(true);
  });

  it('refuses a submission without the tax answer, and the panel’s old version of the file', async () => {
    const { sellerId, context } = await readySeller();
    await owner.query(
      `UPDATE sellers.seller_files
          SET registered_for_indirect_tax = NULL, tax_effective_from_local = NULL
        WHERE market_id = $1 AND seller_id = $2`,
      [code, sellerId],
    );
    expect(await submit(context)).toEqual({
      ok: false,
      error: { code: 'file.incomplete', missing: ['taxRegistration'] },
    });
    expect(await revisions(sellerId)).toEqual([]);
    expect(
      await app.get(MyFileSaveTaxRegistration).execute(context, {
        registered: false,
        effectiveFrom: null,
        expectedVersion: (await fileVersion(sellerId)) - 1,
      }),
    ).toEqual({ ok: false, error: { code: 'conflict.stale' } });

    expect((await answerTax(context, sellerId, false)).ok).toBe(true);
    expect((await submit(context)).ok).toBe(true);
    // The first period belongs to the approval: the submission writes none.
    expect(await periods(sellerId)).toEqual([]);
  });

  it('names what the seller agreed to in the revision; a second submission names the same acceptances', async () => {
    const { sellerId, context } = await readySeller();
    const actor = context.actor as { readonly accountId: string };
    const agreement = {
      details: 1,
      submitted_by: actor.accountId,
      terms: 'seller-terms',
      terms_version: 1,
      accepted_by: actor.accountId,
      licence: 'licence-statement',
      licence_version: 1,
    };

    expect((await submit(context)).ok).toBe(true);
    expect(await agreements(sellerId)).toEqual([agreement]);

    expect((await withdraw(context)).ok).toBe(true);
    expect((await submit(context)).ok).toBe(true);
    expect(await agreements(sellerId)).toEqual([agreement, agreement]);
    expect(await acceptanceCount(sellerId)).toBe(2);
  });

  it('stores by when it is answered; the time stays when the admin changes the days', async () => {
    const { sellerId, context } = await readySeller();
    const sentAt = clock.now();
    const dueTimes = async () => {
      const { rows } = await owner.query<{ due: Date | null }>(
        `SELECT review_due_at AS due FROM sellers.business_file_revisions
          WHERE seller_id = $1 ORDER BY revision_no`,
        [sellerId],
      );
      return rows.map(({ due }) => due?.toISOString() ?? null);
    };
    const dueWith = async (days: number) => {
      const rule = await app.get<ReviewAnswerPolicy>(REVIEW_ANSWER_POLICY).ruleOf(context);
      expect(rule?.days).toBe(days);
      return new Date(reviewDueAt(sentAt, rule!)!.epochMilliseconds).toISOString();
    };

    expect((await submit(context)).ok).toBe(true);
    const first = await dueWith(code === 'AU' ? 2 : 3);
    expect(await dueTimes()).toEqual([first]);

    await owner.query(
      `INSERT INTO settings.market_settings
         (market_id, tenant_id, code, value, version, updated_at, updated_by_account_id)
       VALUES ($1, $2, 'seller-application-answer-days', '5', 1, now(), $3)`,
      [code, market.tenantId, randomUUID()],
    );
    expect(await dueTimes()).toEqual([first]);
    expect((await withdraw(context)).ok).toBe(true);
    expect((await submit(context)).ok).toBe(true);
    expect(await dueTimes()).toEqual([first, await dueWith(5)]);
  });

  it('sends nothing without published Seller terms or for an old version', async () => {
    const { sellerId, context } = await readySeller();
    const published = terms.published!;
    try {
      terms.published = null;
      expect(await submit(context)).toEqual({ ok: false, error: { code: 'terms.unavailable' } });

      terms.published = { ...published, versionNo: 2 };
      expect(await submit(context)).toEqual({
        ok: false,
        error: { code: 'terms.outdated', document: 'seller-terms', currentVersionNo: 2 },
      });
      expect(await acceptanceCount(sellerId)).toBe(0);
    } finally {
      terms.published = published;
    }
    expect(await revisions(sellerId)).toEqual([]);
    expect(await slugRows(sellerId)).toEqual([]);
  });

  it('completes the draft with the first choice of activities, and leaves the file alone after it', async () => {
    const { sellerId, context } = await readySeller();
    await forgetActivity(sellerId);
    // A save without a choice: the draft reads incomplete.
    expect((await app.get(MyFileSaveGeneral).execute(context, GENERAL)).ok).toBe(true);
    const complete = async () =>
      (
        await sql.query<{ draft_complete: boolean }>(
          'SELECT draft_complete FROM sellers.seller_files WHERE market_id = $1 AND seller_id = $2',
          [code, sellerId],
        )
      ).rows[0]!.draft_complete;
    expect(await complete()).toBe(false);
    const before = await fileVersion(sellerId);
    const [first, second] = [v7(), v7()];
    for (const activityId of [first, second]) await activeActivity(activityId);
    const choose = (mainActivityId: string) =>
      app
        .get(MyFileActivitiesSave)
        .execute(context, { body: { mainActivityId, extraActivityIds: [] } });

    expect(await choose(first)).toMatchObject({ ok: true, value: { changed: true } });
    expect(await complete()).toBe(true);
    expect(await fileVersion(sellerId)).toBe(before + 1);

    expect(await choose(second)).toMatchObject({ ok: true, value: { mainActivityId: second } });
    expect(await fileVersion(sellerId)).toBe(before + 1);
  });

  it('submits: the revision, the sealed content, the held slug, the event and the file version', async () => {
    const { sellerId, context, slug } = await readySeller();
    const before = await fileVersion(sellerId);

    const result = await submit(context);

    expect(result).toMatchObject({
      ok: true,
      value: { revisionNo: 1, version: before + 1, resubmission: false },
    });
    expect(await fileVersion(sellerId)).toBe(before + 1);
    const [revision, ...rest] = await revisions(sellerId);
    expect(rest).toEqual([]);
    expect(revision).toMatchObject({
      kind: 'onboarding',
      revision_no: 1,
      status: 'pending',
      author_kind: 'seller',
      register_outcome: 'not-performed',
      register_checked_at: null,
      operating_timezone: FIXTURE.zone,
      address_timezone: FIXTURE.zone,
      service_area_code: 'test-area',
      has_index: true,
    });
    // The content is ciphertext: no value of the draft is in the row.
    const text = JSON.stringify(revision);
    for (const value of ['Al Noor', GENERAL.phone, GENERAL.contactEmail, FIXTURE.identifier]) {
      expect(text).not.toContain(value);
    }
    expect(await slugRows(sellerId)).toEqual([{ slug, state: 'held' }]);
    expect(await events(sellerId)).toEqual([
      {
        type: 'sellers.business-file-submitted.v1',
        aggregate_version: before + 1,
        payload: {
          sellerId,
          revisionId: revision!.id,
          kind: 'onboarding',
          authorKind: 'seller',
          resubmission: false,
        },
      },
    ]);
  });

  it('tells the reviewers once after a submission and keeps both coalescing reservations', async () => {
    const { sellerId, context } = await readySeller();
    await submit(context);

    await settle();

    expect(notifier.calls).toEqual([sellerId]);
    expect(await noticeCounts()).toEqual([
      { kind: 'reviewer-notice.market', count: 1 },
      { kind: 'reviewer-notice.seller', count: 1 },
    ]);
    const { rows } = await sql.query(
      `SELECT 1 FROM sellers.inbox WHERE market_id = $1 AND handler = 'sellers.after-submission'`,
      [code],
    );
    expect(rows.length).toBeGreaterThanOrEqual(1);
    await settle();
    expect(notifier.calls).toHaveLength(1);
  });

  it('sends the owner one receipt per submission, and none once it was withdrawn', async () => {
    const receipts = () =>
      transport.sent.filter(
        (message) => message.subject === 'We have your Mondapac seller application',
      );
    const changes = () =>
      transport.sent.filter(
        (message) => message.subject === 'We have your Mondapac seller application again',
      );
    const before = receipts().length;
    const changesBefore = changes().length;
    const { sellerId, context } = await readySeller();
    // The sign-up alone sends no receipt.
    expect(receipts()).toHaveLength(before);
    const { rows } = await sql.query<{ email_normalized: string }>(
      `SELECT a.email_normalized FROM identity.seller_memberships m
         JOIN identity.accounts a ON a.market_id = m.market_id AND a.id = m.account_id
        WHERE m.market_id = $1 AND m.seller_id = $2`,
      [code, sellerId],
    );

    expect((await submit(context)).ok).toBe(true);
    await settle();
    await settle();

    const sent = receipts().slice(before);
    expect(sent.map((message) => message.to.toLowerCase())).toEqual([rows[0]!.email_normalized]);

    // Withdrawn before the handler ran: the receipt would tell an outdated state.
    expect((await withdraw(context)).ok).toBe(true);
    expect((await submit(context)).ok).toBe(true);
    expect((await withdraw(context)).ok).toBe(true);
    await settle();
    expect(receipts()).toHaveLength(before + 1);
    expect(changes()).toHaveLength(changesBefore);

    // Submitted again and left pending: the second text, once.
    expect((await submit(context)).ok).toBe(true);
    await settle();
    await settle();
    expect(receipts()).toHaveLength(before + 1);
    expect(changes()).toHaveLength(changesBefore + 1);
  });

  it('releases both reservations when identity skips the notice (the guarded decrement)', async () => {
    const { context } = await readySeller();
    notifier.answers = ['skipped'];
    await submit(context);

    await settle();

    expect(notifier.calls).toHaveLength(1);
    expect(await noticeCounts()).toEqual([
      { kind: 'reviewer-notice.market', count: 0 },
      { kind: 'reviewer-notice.seller', count: 0 },
    ]);
  });

  it('coalesces a second seller into the Market window, keeping both counters', async () => {
    const first = await readySeller();
    const second = await readySeller();
    await submit(first.context);
    await settle();
    await submit(second.context);
    await settle();

    expect(notifier.calls).toEqual([first.sellerId]);
  });

  it('withdraws: the revision closed as cancelled, the draft kept, the event at the next version', async () => {
    const { sellerId, context } = await readySeller();
    await submit(context);
    const submitted = await fileVersion(sellerId);

    const result = await withdraw(context);

    expect(result).toEqual({ ok: true, value: { version: submitted + 1 } });
    expect(await revisions(sellerId)).toEqual([
      expect.objectContaining({
        status: 'withdrawn',
        withdraw_cause: 'cancelled',
        withdrawn_by_kind: 'seller',
        withdrawn_at: expect.any(Date) as Date,
      }),
    ]);
    expect((await events(sellerId)).map((e) => [e.type, e.aggregate_version])).toEqual([
      ['sellers.business-file-submitted.v1', submitted],
      ['sellers.business-file-withdrawn.v1', submitted + 1],
    ]);
    expect(await withdraw(context)).toEqual({
      ok: false,
      error: { code: 'file.nothing-to-withdraw' },
    });
    // A new submission after a withdrawal is a resubmission with the next number.
    const again = await submit(context);
    expect(again).toMatchObject({ ok: true, value: { revisionNo: 2, resubmission: true } });
    expect((await revisions(sellerId)).map((r) => r.status)).toEqual(['withdrawn', 'pending']);
  });

  it('withdraws the submission when the draft is edited, in the same unit and at the edit version', async () => {
    const { sellerId, context } = await readySeller();
    const edits = [
      () =>
        app.get(MyFileSaveGeneral).execute(context, { ...GENERAL, businessName: 'Other Trading' }),
      () =>
        app
          .get(MyFileSaveAddress)
          .execute(context, { address: { ...FIXTURE.address, [FIXTURE.editLine]: '2 Other Rd' } }),
      () =>
        app.get(MyFileSaveSlug).execute(context, { slug: `edited-${randomUUID().slice(0, 6)}` }),
    ];
    for (const edit of edits) {
      clock.advance(Temporal.Duration.from({ hours: 25 }));
      expect((await submit(context)).ok).toBe(true);

      const saved = await edit();

      expect(saved).toMatchObject({ ok: true, value: { submissionWithdrawn: true } });
      const latest = (await revisions(sellerId)).at(-1)!;
      expect(latest).toMatchObject({ status: 'withdrawn', withdraw_cause: 'edited' });
      const version = (saved as { value: { version: number } }).value.version;
      expect(await fileVersion(sellerId)).toBe(version);
      expect((await events(sellerId)).at(-1)).toMatchObject({
        type: 'sellers.business-file-withdrawn.v1',
        aggregate_version: version,
      });
    }
    // Every event of the file is at a version of its own (the unique key held throughout).
    const versions = (await events(sellerId)).map((e) => e.aggregate_version);
    expect(new Set(versions).size).toBe(versions.length);
    // The slug changed after a first submission: the old hold went with the edit.
    expect(await slugRows(sellerId)).toEqual([]);
  });

  it('takes the saves of a setup step over a waiting application, each over the version before it', async () => {
    const { sellerId, context } = await readySeller();
    clock.advance(Temporal.Duration.from({ hours: 25 }));
    expect((await submit(context)).ok).toBe(true);

    const general = await app.get(MyFileSaveGeneral).execute(context, {
      ...GENERAL,
      storeName: 'Chained Store',
      expectedVersion: await fileVersion(sellerId),
    });
    expect(general).toMatchObject({ ok: true, value: { submissionWithdrawn: true } });
    const slug = await app.get(MyFileSaveSlug).execute(context, {
      slug: `chained-${randomUUID().slice(0, 6)}`,
      expectedVersion: general.ok ? general.value.version : 0,
    });
    expect(slug).toMatchObject({ ok: true, value: { submissionWithdrawn: false } });
    expect(await fileVersion(sellerId)).toBe(slug.ok ? slug.value.version : 0);
    expect((await revisions(sellerId)).map((row) => row.status)).toEqual(['withdrawn']);

    // A page that still shows the version from before is refused.
    expect(
      await app
        .get(MyFileSaveGeneral)
        .execute(context, { ...GENERAL, expectedVersion: general.ok ? general.value.version : 0 }),
    ).toEqual({ ok: false, error: { code: 'conflict.stale' } });
  });

  it('keeps one winner when a submission races a save: never a pending revision of a draft that changed', async () => {
    const { sellerId, context } = await readySeller();
    let current = GENERAL.businessName;
    for (let round = 0; round < 6; round += 1) {
      clock.advance(Temporal.Duration.from({ hours: 25 }));
      const name = `Race Trading ${round}`;

      const [submitted, saved] = await Promise.all([
        submit(context),
        app.get(MyFileSaveGeneral).execute(context, { ...GENERAL, businessName: name }),
      ]);

      // Each answered with a result, never an error: the loser of a version race says
      // conflict.stale, and the two cannot both lose (one of them wrote at the version read).
      if (!submitted.ok) expect(submitted.error.code).toBe('conflict.stale');
      if (!saved.ok) expect(saved.error.code).toBe('conflict.stale');
      expect(submitted.ok || saved.ok).toBe(true);
      if (saved.ok) current = name;
      const rows = await revisions(sellerId);
      const pending = rows.filter((row) => row.status === 'pending');
      expect(pending.length).toBeLessThanOrEqual(1);
      const read = await app.get(MyFileRead).execute(context, {});
      expect(read.ok && read.value.general.businessName).toBe(current);
      if (pending.length === 1) {
        // The submission that stands judged the draft as it is now (the save came first, or lost).
        expect(submitted.ok).toBe(true);
        expect(read.ok && read.value.status).toBe('awaiting-review');
        if (saved.ok) expect(saved.value.submissionWithdrawn).toBe(false);
        expect((await withdraw(context)).ok).toBe(true);
      } else if (submitted.ok) {
        // The save came after the submission: it withdrew what it found.
        expect(saved.ok && saved.value.submissionWithdrawn).toBe(true);
        expect(rows.at(-1)).toMatchObject({ status: 'withdrawn', withdraw_cause: 'edited' });
      }
      const versions = (await events(sellerId)).map((e) => e.aggregate_version);
      expect(new Set(versions).size).toBe(versions.length);
    }
  });

  it('orders a submission and a save both ways: submit first is withdrawn by the save, save first stands', async () => {
    // The two branches the race above may reach in either proportion, forced here in order.
    const { sellerId, context } = await readySeller();
    clock.advance(Temporal.Duration.from({ hours: 25 }));

    expect((await submit(context)).ok).toBe(true);
    const saved = await app
      .get(MyFileSaveGeneral)
      .execute(context, { ...GENERAL, businessName: 'Ordered One' });
    expect(saved).toMatchObject({ ok: true, value: { submissionWithdrawn: true } });
    expect((await revisions(sellerId)).at(-1)).toMatchObject({
      status: 'withdrawn',
      withdraw_cause: 'edited',
    });

    clock.advance(Temporal.Duration.from({ hours: 25 }));
    const savedFirst = await app
      .get(MyFileSaveGeneral)
      .execute(context, { ...GENERAL, businessName: 'Ordered Two' });
    expect(savedFirst).toMatchObject({ ok: true, value: { submissionWithdrawn: false } });
    expect((await submit(context)).ok).toBe(true);
    const rows = await revisions(sellerId);
    expect(rows.map((row) => row.status)).toEqual(['withdrawn', 'pending']);
    const read = await app.get(MyFileRead).execute(context, {});
    expect(read.ok && read.value.general.businessName).toBe('Ordered Two');
  });

  it('keeps one pending revision when two submissions race', async () => {
    const { sellerId, context } = await readySeller();

    const results = await Promise.all([submit(context), submit(context), submit(context)]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    for (const result of results) {
      if (!result.ok) {
        expect(['file.already-submitted', 'conflict.stale']).toContain(result.error.code);
      }
    }
    expect(await revisions(sellerId)).toHaveLength(1);
    expect((await events(sellerId)).filter((e) => e.type.endsWith('submitted.v1'))).toHaveLength(1);
  });

  it('lets one of two sellers hold a slug; the loser leaves nothing behind', async () => {
    const slug = `both-${randomUUID().slice(0, 8)}`;
    const first = await readySeller(slug);
    const second = await readySeller(slug);
    const versions = [await fileVersion(first.sellerId), await fileVersion(second.sellerId)];

    const results = await Promise.all([submit(first.context), submit(second.context)]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    const loserIndex = results[0].ok ? 1 : 0;
    const loser = [first, second][loserIndex]!;
    expect(results[loserIndex]).toEqual({ ok: false, error: { code: 'slug.taken' } });
    expect(await revisions(loser.sellerId)).toEqual([]);
    expect(await slugRows(loser.sellerId)).toEqual([]);
    expect(await fileVersion(loser.sellerId)).toBe(versions[loserIndex]);
    expect(await events(loser.sellerId)).toEqual([]);
    const { rows } = await sql.query(
      'SELECT 1 FROM sellers.shop_slugs WHERE market_id = $1 AND slug = $2',
      [code, slug],
    );
    expect(rows).toHaveLength(1);
  });

  it('asks the register in the submission when there is no current result, and refuses a definite negative', async () => {
    registerPolicy.set(code, {
      kind: 'configured',
      adapter: FAKE_REGISTER_ADAPTER,
      maxResultAgeDays: 30,
      perAccountLimit: 5,
      perOriginLimit: 30,
      marketDailyBudget: 1000,
      legalSuffixes: [],
      showsRegisteredName: false,
    });
    const active = await readySeller(undefined, activeNumber());
    // The number was saved with the register on: the result is current for the version submitted.
    expect(fakeRegister.calls).toHaveLength(1);
    await submit(active.context);
    expect(fakeRegister.calls).toHaveLength(1);
    expect((await revisions(active.sellerId))[0]).toMatchObject({ register_outcome: 'active' });

    // A negative number: the save stores the definite negative, the submission refuses it.
    const refused = await readySeller();
    await app
      .get(MyFileSaveIdentifier)
      .execute(refused.context, { identifier: negativeNumber(), origin: ORIGIN });
    expect(await submit(refused.context)).toEqual({
      ok: false,
      error: { code: 'identifier.not-matched' },
    });
    expect(await revisions(refused.sellerId)).toEqual([]);
    expect(await slugRows(refused.sellerId)).toEqual([]);
    // What the seller agreed to stands by itself: the acceptance was recorded before the refusal.
    expect(await acceptanceCount(refused.sellerId)).toBe(2);
  });

  /** A valid number of the Market's scheme that the fake register answers "active" (ends in 3 to 9). */
  const activeNumber = (): string =>
    code === 'AU'
      ? validIdentifiers(abnScheme, 11, 1, ['3'])[0]!
      : validIdentifiers(zzCorpNoScheme, 9, 1, ['3'])[0]!;

  /** A valid number of the Market's scheme that the fake register answers "not found" (ends in 0). */
  const negativeNumber = (): string =>
    code === 'AU'
      ? validIdentifiers(abnScheme, 11, 1, ['0'])[0]!
      : validIdentifiers(zzCorpNoScheme, 9, 1, ['0'])[0]!;

  it('refuses another seller, another Market and a state identity does not allow', async () => {
    const { sellerId, context } = await readySeller();
    const foreign = await contextOf(other, sellerId);

    expect(await submit(foreign)).toEqual({ ok: false, error: { code: 'file.not-found' } });
    expect(await withdraw(foreign)).toEqual({ ok: false, error: { code: 'file.not-found' } });
    expect(await revisions(sellerId)).toEqual([]);

    await owner.query(
      `UPDATE identity.seller_access SET state = 'suspended' WHERE market_id = $1 AND seller_id = $2`,
      [code, sellerId],
    );
    expect(await submit(context)).toEqual({
      ok: false,
      error: { code: 'seller-access.wrong-state' },
    });
    expect(await revisions(sellerId)).toEqual([]);
  });

  it('refuses an address in an area that no longer takes new sellers, writing nothing', async () => {
    const { sellerId, context } = await readySeller();
    area.open = false;

    expect(await submit(context)).toEqual({
      ok: false,
      error: { code: 'address.outside-service-area' },
    });
    expect(await revisions(sellerId)).toEqual([]);
    expect(await slugRows(sellerId)).toEqual([]);
  });

  it('serves submit, status and withdraw over HTTP with the real use cases', async () => {
    const { sellerId, headers } = await readySeller();
    const http = () => request(app.getHttpServer());

    const submitted = await http().post('/sellers/my-file/submit').set(headers).send(AGREED);
    expect(submitted.status).toBe(200);
    expect(submitted.headers['cache-control']).toBe('no-store');
    expect(submitted.body).toMatchObject({ revisionNo: 1, resubmission: false });
    expect(typeof (submitted.body as { submittedAt: string }).submittedAt).toBe('string');

    const read = await http().get('/sellers/my-file').set(headers);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({
      status: 'awaiting-review',
      submission: { revisionNo: 1 },
      latestWithdrawal: null,
    });
    expect((read.body as { onboardingSteps: { state: string }[] }).onboardingSteps).toHaveLength(6);

    const again = await http().post('/sellers/my-file/submit').set(headers).send(AGREED);
    expect(again.status).toBe(409);
    expect(again.body).toEqual({ statusCode: 409, code: 'file.already-submitted' });

    const withdrawn = await http().post('/sellers/my-file/withdraw').set(headers).send({});
    expect(withdrawn.status).toBe(200);
    const after = await http().get('/sellers/my-file').set(headers);
    expect(after.body).toMatchObject({
      status: 'ready-to-submit',
      submission: null,
      latestWithdrawal: { cause: 'cancelled', byKind: 'seller' },
    });
    const nothing = await http().post('/sellers/my-file/withdraw').set(headers);
    expect(nothing.status).toBe(409);
    expect(await revisions(sellerId)).toHaveLength(1);
  });

  describe('the reviewer decision (slice 7a-decide; design 3.1, 3.6, 7.3)', () => {
    let reviewer: Id<'Account'> | null = null;
    /** An active, verified admin of this Market holding the platform administrator role. */
    const admin = (): CallContext =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: reviewer!,
          sessionId: ids.next<'Session'>(),
          sellerId: null,
        }),
        `db-decide-${randomUUID()}`,
      );
    beforeEach(async () => {
      const id = `01990000-0000-7000-8000-${randomUUID().slice(-12)}` as Id<'Account'>;
      const email = `reviewer.${id}@decide.example`;
      await owner.query(
        `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
           email_normalized, display_name, status, email_verified_at, signed_up_at, version, created_at)
         VALUES ($1, $2, 'default', 'admin', $3, $3, 'Reviewer', 'active', now(), now(), 1, now())`,
        [id, code, email],
      );
      await owner.query(
        `INSERT INTO identity.password_credentials (market_id, tenant_id, account_id, password_hash, changed_at)
         VALUES ($1, 'default', $2, '$argon2id$v=19$m=65536,t=3,p=1$c2FsdHNhbHRzYWx0c2FsdA$dGFn', now())`,
        [code, id],
      );
      await owner.query(
        `INSERT INTO identity.role_assignments (id, market_id, tenant_id, account_id, role_id,
           assigned_by_account_id, assigned_at, version)
         SELECT $3::uuid, market_id, tenant_id, $2::uuid, id, NULL, now(), 1 FROM identity.roles
          WHERE market_id = $1 AND scope = 'platform' AND seed_code = 'platform-administrator'`,
        [code, id, randomUUID()],
      );
      reviewer = id;
    });
    const submitted = async (identifier?: string) => {
      const ready = await readySeller(undefined, identifier);
      expect((await submit(ready.context)).ok).toBe(true);
      const [revision] = await revisions(ready.sellerId);
      await giveMainActivity(ready.sellerId);
      return { ...ready, revisionId: revision!.id as string };
    };
    /** ADR-0040 decision 4: an approval needs the seller's main activity (a plain id, no foreign key). */
    const giveMainActivity = async (sellerId: string, activityId: string = v7()) => {
      await owner.query(
        `DELETE FROM sellers.seller_business_activities WHERE market_id = $1 AND seller_id = $2`,
        [code, sellerId],
      );
      await owner.query(
        `INSERT INTO sellers.seller_business_activities
           (market_id, tenant_id, seller_id, activity_id, is_main, assigned_by, assigned_at)
         SELECT market_id, tenant_id, seller_id, $3::uuid, true, $4::uuid, now()
           FROM sellers.seller_files WHERE market_id = $1 AND seller_id = $2`,
        [code, sellerId, activityId, randomUUID()],
      );
    };
    /** The nth number of the scheme: an approval holds its identifier for the rest of the file. */
    const ownIdentifier = (n: number): string =>
      code === 'AU'
        ? validIdentifiers(abnScheme, 11, 1, ['8'], n)[0]!
        : validIdentifiers(zzCorpNoScheme, 9, 1, ['8'], n)[0]!;
    const fileRow = async (sellerId: string) =>
      (
        await sql.query<Record<string, unknown>>(
          `SELECT approved_revision_id, public_store_name, decision_intent, decision_revision_id
             FROM sellers.seller_files WHERE market_id = $1 AND seller_id = $2`,
          [code, sellerId],
        )
      ).rows[0]!;
    const manualActive = (sellerId: string, revisionId: string) =>
      app.get(ReviewRecordManualCheck).execute(admin(), {
        sellerId,
        revisionId,
        observedOutcome: 'active',
      });

    it('approves through identity: revision, pointer, public name, claim, public slug and identity state', async () => {
      const { sellerId, revisionId, slug } = await submitted();

      expect(await app.get(ReviewApprove).execute(admin(), { sellerId, revisionId })).toEqual({
        ok: false,
        error: { code: 'review.manual-register-check-required' },
      });
      expect((await manualActive(sellerId, revisionId)).ok).toBe(true);
      expect(await app.get(ReviewApprove).execute(admin(), { sellerId, revisionId })).toEqual({
        ok: true,
        value: { decision: 'approved', revisionId },
      });
      // identity's event reaches sellers.close-decision-approved, which finds it settled.
      await settle();

      // One tax period with the revision's id, from the date the seller gave (ADR-0071 decision 4).
      const { rows: authors } = await sql.query<{ author_account_id: string }>(
        'SELECT author_account_id FROM sellers.business_file_revisions WHERE id = $1',
        [revisionId],
      );
      expect(await periods(sellerId)).toEqual([
        {
          id: revisionId,
          registered: true,
          from_local: '2024-07-01',
          effective_zone: FIXTURE.zone,
          valid_from: expect.any(Date) as unknown,
          valid_to: null,
          recorded_by_kind: 'seller',
          recorded_by_account_id: authors[0]!.author_account_id,
        },
      ]);
      expect(await openFlags(sellerId)).toEqual([]);

      expect(await revisions(sellerId)).toMatchObject([{ id: revisionId, status: 'approved' }]);
      expect(await fileRow(sellerId)).toEqual({
        approved_revision_id: revisionId,
        public_store_name: GENERAL.storeName,
        decision_intent: null,
        decision_revision_id: null,
      });
      const { rows: access } = await sql.query<{ state: string }>(
        'SELECT state FROM identity.seller_access WHERE market_id = $1 AND seller_id = $2',
        [code, sellerId],
      );
      expect(access).toEqual([{ state: 'approved' }]);
      const { rows: claims } = await sql.query<{ revision_id: string }>(
        'SELECT revision_id FROM sellers.identifier_claims WHERE market_id = $1 AND seller_id = $2',
        [code, sellerId],
      );
      expect(claims).toEqual([{ revision_id: revisionId }]);
      const { rows: slugs } = await sql.query<{ slug: string; ever_public: boolean }>(
        'SELECT slug, ever_public FROM sellers.shop_slugs WHERE market_id = $1 AND seller_id = $2',
        [code, sellerId],
      );
      expect(slugs).toEqual([{ slug, ever_public: true }]);
      const { rows: dead } = await sql.query(
        `SELECT 1 FROM platform.event_delivery
          WHERE market_id = $1 AND subscriber LIKE 'sellers.close-decision%' AND status <> 'delivered'`,
        [code],
      );
      expect(dead).toEqual([]);
    });

    it("asks catalog for the review checklist of the seller's activity and records the ticks (phase 5)", async () => {
      // Its own number: an earlier test's approval holds the shared fixture identifier.
      const { sellerId, revisionId } = await submitted(
        code === 'AU'
          ? validIdentifiers(abnScheme, 11, 1, ['8'], 6)[0]!
          : validIdentifiers(zzCorpNoScheme, 9, 1, ['8'], 6)[0]!,
      );
      const activityId = v7();
      const item = v7();
      await owner.query(
        `INSERT INTO catalog.business_activities
           (id, market_id, tenant_id, code, status, created_by, created_at, updated_at, version,
            review_checklist)
         VALUES ($1, $2, 'default', $3, 'active', $4, now(), now(), 1, $5::jsonb)`,
        [
          activityId,
          code,
          `chk-${activityId.slice(-12)}`,
          randomUUID(),
          JSON.stringify([{ id: item, text: 'Food business registration seen' }]),
        ],
      );
      await giveMainActivity(sellerId, activityId);
      expect((await manualActive(sellerId, revisionId)).ok).toBe(true);

      expect(await app.get(ReviewApprove).execute(admin(), { sellerId, revisionId })).toEqual({
        ok: false,
        error: { code: 'review.checklist-incomplete', missing: [item] },
      });
      expect(
        await app
          .get(ReviewApprove)
          .execute(admin(), { sellerId, revisionId, checklistItemIds: [item] }),
      ).toEqual({ ok: true, value: { decision: 'approved', revisionId } });
      await settle();

      const { rows } = await sql.query<{ check_code: string; recorded_by_account_id: string }>(
        `SELECT check_code, recorded_by_account_id FROM sellers.review_checks
          WHERE market_id = $1 AND seller_id = $2 AND check_code LIKE 'checklist-%'`,
        [code, sellerId],
      );
      expect(rows).toEqual([{ check_code: `checklist-${item}`, recorded_by_account_id: reviewer }]);
      const read = await app.get(ReviewChecklistRead).execute(admin(), { sellerId, revisionId });
      expect(read.ok && read.value.activities[0]!.items[0]!.ticked?.byAccountId).toBe(reviewer);
    });

    it('assigns what the seller asked for in the approval itself, with its history and audit entry', async () => {
      const ready = await readySeller(undefined, ownIdentifier(12));
      const { sellerId } = ready;
      const [main, extra] = [v7(), v7()];
      for (const activityId of [main, extra]) await activeActivity(activityId);
      await chooseActivity(sellerId, main, [extra]);
      expect((await submit(ready.context)).ok).toBe(true);
      const revisionId = (await revisions(sellerId))[0]!.id as string;
      expect((await manualActive(sellerId, revisionId)).ok).toBe(true);
      const carried = async () =>
        (
          await sql.query<{ activity_id: string; is_main: boolean; assigned_by: string }>(
            `SELECT activity_id, is_main, assigned_by FROM sellers.seller_business_activities
              WHERE market_id = $1 AND seller_id = $2 ORDER BY is_main DESC`,
            [code, sellerId],
          )
        ).rows;

      // An approval that names nothing assigns nothing, and one that names another set is stale.
      expect(await app.get(ReviewApprove).execute(admin(), { sellerId, revisionId })).toEqual({
        ok: false,
        error: { code: 'review.activity-required' },
      });
      expect(
        await app.get(ReviewApprove).execute(admin(), {
          sellerId,
          revisionId,
          requestedActivities: { mainActivityId: extra, extraActivityIds: [] },
        }),
      ).toEqual({ ok: false, error: { code: 'review.checklist-changed' } });
      expect(await carried()).toEqual([]);

      expect(
        await app.get(ReviewApprove).execute(admin(), {
          sellerId,
          revisionId,
          requestedActivities: { mainActivityId: main, extraActivityIds: [extra] },
        }),
      ).toEqual({ ok: true, value: { decision: 'approved', revisionId } });
      await settle();

      expect(await carried()).toEqual([
        { activity_id: main, is_main: true, assigned_by: reviewer },
        { activity_id: extra, is_main: false, assigned_by: reviewer },
      ]);
      const { rows: changes } = await sql.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM sellers.seller_business_activity_changes
          WHERE market_id = $1 AND seller_id = $2`,
        [code, sellerId],
      );
      expect(changes).toEqual([{ n: 1 }]);
    });

    it('approves an application submitted before the choice of activities was mandatory', async () => {
      const { sellerId, revisionId } = await submitted(ownIdentifier(13));
      await forgetActivity(sellerId);
      await owner.query(
        'UPDATE sellers.seller_files SET draft_complete = false WHERE market_id = $1 AND seller_id = $2',
        [code, sellerId],
      );
      expect((await manualActive(sellerId, revisionId)).ok).toBe(true);
      expect(await app.get(ReviewApprove).execute(admin(), { sellerId, revisionId })).toEqual({
        ok: true,
        value: { decision: 'approved', revisionId },
      });
      await settle();
    });

    it('approves an application submitted before the seller had to agree to the terms', async () => {
      const { sellerId, revisionId } = await submitted(ownIdentifier(17));
      await owner.query(
        `UPDATE sellers.business_file_revisions
            SET seller_terms_acceptance_id = NULL, licence_statement_acceptance_id = NULL,
                details_statement_version_no = NULL
          WHERE id = $1`,
        [revisionId],
      );
      expect((await manualActive(sellerId, revisionId)).ok).toBe(true);
      expect(await app.get(ReviewApprove).execute(admin(), { sellerId, revisionId })).toEqual({
        ok: true,
        value: { decision: 'approved', revisionId },
      });
      await settle();
    });

    it('approves an application submitted before the tax question, writes no period and flags the seller', async () => {
      const { sellerId, revisionId } = await submitted(ownIdentifier(15));
      await owner.query(
        `UPDATE sellers.business_file_revisions
            SET registered_for_indirect_tax = NULL, tax_effective_from_local = NULL,
                tax_effective_zone = NULL
          WHERE id = $1`,
        [revisionId],
      );
      expect((await manualActive(sellerId, revisionId)).ok).toBe(true);
      expect(await app.get(ReviewApprove).execute(admin(), { sellerId, revisionId })).toEqual({
        ok: true,
        value: { decision: 'approved', revisionId },
      });
      await settle();
      expect(await periods(sellerId)).toEqual([]);
      expect(await openFlags(sellerId)).toEqual(['tax-registration-missing']);
    });

    it('recomputes `draft_complete` for the open drafts without a choice only (data migration)', async () => {
      const { sellerId: approved, revisionId } = await submitted(ownIdentifier(14));
      expect((await manualActive(approved, revisionId)).ok).toBe(true);
      expect(
        (await app.get(ReviewApprove).execute(admin(), { sellerId: approved, revisionId })).ok,
      ).toBe(true);
      await settle();
      const { sellerId: without } = await readySeller();
      const { sellerId: chosen } = await readySeller();
      await forgetActivity(approved);
      await forgetActivity(without);

      const run = (file: 'migration.sql' | 'down.sql') =>
        owner.query(readFileSync(join(ACTIVITY_PART_MIGRATION, file), 'utf8'));
      const complete = async () => {
        const { rows } = await owner.query<{ seller_id: string }>(
          'SELECT seller_id FROM sellers.seller_files WHERE seller_id = ANY($1) AND draft_complete',
          [[approved, without, chosen]],
        );
        return rows.map((row) => row.seller_id).sort();
      };
      expect(await complete()).toEqual([approved, without, chosen].sort());
      // Rolled back: the migration looks at every file of this database.
      await owner.query('BEGIN');
      try {
        await run('migration.sql');
        expect(await complete()).toEqual([approved, chosen].sort());
        await run('down.sql');
        expect(await complete()).toEqual([approved, without, chosen].sort());
      } finally {
        await owner.query('ROLLBACK');
      }
    });

    it('makes an approved seller eligible to sell, and narrows it on an open claim conflict (slice 9)', async () => {
      // Its own number: an earlier test's approval holds the shared fixture identifier.
      const { sellerId, revisionId } = await submitted(
        code === 'AU'
          ? validIdentifiers(abnScheme, 11, 1, ['8'], 9)[0]!
          : validIdentifiers(zzCorpNoScheme, 9, 1, ['8'], 9)[0]!,
      );
      const facade = () => app.get<SellersFacade>(SELLERS_FACADE);
      const contexts = () => [
        testCallContext(market, 'anonymous', `db-eligible-${randomUUID()}`),
        testCallContext(market, 'system', `db-eligible-${randomUUID()}`),
      ];
      const eligibility = async (sellerIds: Id<'Seller'>[]) => {
        const answers = [];
        for (const context of contexts()) {
          const result = await facade().sellingEligibility(context, sellerIds);
          answers.push(result.ok ? [...result.value].map(([, a]) => a.eligible) : result);
        }
        expect(answers[1]).toEqual(answers[0]);
        return answers[0];
      };
      const seller = sellerId;
      const unknown = ids.next<'Seller'>();

      // Pending: identity has not said approved and there is no approved revision.
      expect(await eligibility([seller, unknown])).toEqual([false, false]);
      for (const context of contexts()) {
        expect(await facade().allowedProductTypesOf(context, seller)).toEqual(ok('all'));
        expect((await facade().allowedProductTypesOf(context, unknown)).ok).toBe(false);
      }

      expect((await manualActive(sellerId, revisionId)).ok).toBe(true);
      expect((await app.get(ReviewApprove).execute(admin(), { sellerId, revisionId })).ok).toBe(
        true,
      );
      await settle();
      expect(await eligibility([seller, unknown])).toEqual([true, false]);

      // Never across Markets.
      const elsewhere = await facade().sellingEligibility(
        testCallContext(marketOf(other), 'system', `db-eligible-${randomUUID()}`),
        [seller],
      );
      expect(elsewhere.ok && [...elsewhere.value]).toEqual([
        [seller, { eligible: false, approved: false }],
      ]);
      expect(
        (
          await facade().allowedProductTypesOf(
            testCallContext(marketOf(other), 'system', `db-eligible-${randomUUID()}`),
            seller,
          )
        ).ok,
      ).toBe(false);

      // An open identifier-claim-conflict flag narrows the yes until an admin clears it.
      const flagId = randomUUID();
      await sql.query(
        `INSERT INTO sellers.admin_flags (id, market_id, tenant_id, seller_id, code, raised_at)
         VALUES ($1, $2, 'default', $3, 'identifier-claim-conflict', now())`,
        [flagId, code, sellerId],
      );
      expect(await eligibility([seller])).toEqual([false]);
      await sql.query(
        `UPDATE sellers.admin_flags SET cleared_at = now(), cleared_by_account_id = $2 WHERE id = $1`,
        [flagId, reviewer],
      );
      expect(await eligibility([seller])).toEqual([true]);

      // identity's no wins over sellers' yes.
      await owner.query(
        "UPDATE identity.seller_access SET state = 'suspended' WHERE market_id = $1 AND seller_id = $2",
        [code, sellerId],
      );
      expect(await eligibility([seller])).toEqual([false]);
    });

    it('refuses a second seller with the same business number (AC 21)', async () => {
      const first = await submitted();
      await manualActive(first.sellerId, first.revisionId);
      await app.get(ReviewApprove).execute(admin(), first);
      const second = await submitted();
      await manualActive(second.sellerId, second.revisionId);

      expect(await app.get(ReviewApprove).execute(admin(), second)).toEqual({
        ok: false,
        error: { code: 'review.identifier-claimed' },
      });
      expect(await fileRow(second.sellerId)).toMatchObject({ decision_intent: null });
    });

    it('rejects through identity; the reason is kept by identity only', async () => {
      const { sellerId, revisionId } = await submitted();
      const reason = 'Reason canary 7a-decide';

      expect(
        await app.get(ReviewReject).execute(admin(), { sellerId, revisionId, reason }),
      ).toEqual({ ok: true, value: { decision: 'rejected', revisionId } });
      await settle();

      expect(await revisions(sellerId)).toMatchObject([{ status: 'rejected' }]);
      const { rows } = await owner.query<{ hit: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM sellers.seller_files WHERE seller_id = $1 AND row_to_json(seller_files)::text LIKE '%canary%')
             OR EXISTS (SELECT 1 FROM sellers.outbox WHERE payload::text LIKE '%canary%') AS hit`,
        [sellerId],
      );
      expect(rows).toEqual([{ hit: false }]);
    });

    it('asks for changes: the marks sealed, one mail without them, a new submission, one more in the limit', async () => {
      const { sellerId, revisionId, context } = await submitted();
      const NOTE = 'Note canary 2.3: use the name on the certificate';
      const reviewerContext = admin();
      const ask = (context: CallContext = reviewerContext) =>
        app.get(ReviewRequestChanges).execute(context, {
          sellerId,
          revisionId,
          changes: [
            { part: 'business-name', reason: 'incorrect', note: NOTE },
            { part: 'slug', reason: 'unclear' },
          ],
        });
      await settle();
      transport.sent.length = 0;

      // Two clicks at once: one request.
      const clicks = await Promise.all([ask(), ask()]);
      const done = { ok: true, value: { decision: 'changes-requested', revisionId } };
      expect([...clicks, await ask()]).toEqual([done, done, done]);
      await settle();

      expect(await revisions(sellerId)).toMatchObject([{ status: 'changes-requested' }]);
      const { rows: stored } = await owner.query<{ note: string | null; hit: boolean }>(
        `SELECT m.note_ciphertext AS note,
                EXISTS (SELECT 1 FROM sellers.outbox WHERE payload::text LIKE '%canary 2.3%')
             OR EXISTS (SELECT 1 FROM platform.audit_log WHERE row_to_json(audit_log)::text LIKE '%canary 2.3%') AS hit
           FROM sellers.change_request_marks m WHERE m.seller_id = $1 ORDER BY m.part_code`,
        [sellerId],
      );
      expect(stored).toHaveLength(2);
      expect(stored[0]).toMatchObject({ note: expect.any(String) as unknown, hit: false });
      expect(stored[0]!.note).not.toContain('canary');
      expect(stored[1]!.note).toBeNull();
      const asked = transport.sent.filter(({ subject }) => subject.includes('needs changes'));
      expect(asked).toHaveLength(1);
      expect(asked[0]!.text).not.toMatch(/canary|business name|incorrect/i);
      const { rows: state } = await owner.query<{ state: string }>(
        'SELECT state FROM identity.seller_access WHERE market_id = $1 AND seller_id = $2',
        [code, sellerId],
      );
      expect(state).toEqual([{ state: 'pending' }]);

      const read = await app.get(MyFileRead).execute(context, {});
      expect(read.ok && read.value).toMatchObject({
        status: 'changes-needed',
        changesRequested: {
          changes: [
            { part: 'business-name', reason: 'incorrect', note: NOTE, changed: false },
            { part: 'slug', reason: 'unclear', note: null, changed: false },
          ],
        },
      });

      // One submission is counted; four more and the one the request adds. A withdrawal adds none.
      for (let n = 2; n <= 6; n += 1) {
        expect([n, (await submit(context)).ok]).toEqual([n, true]);
        expect((await withdraw(context)).ok).toBe(true);
      }
      expect(await submit(context)).toMatchObject({
        ok: false,
        error: { code: 'request.throttled' },
      });
    });

    it('approves the application that answers a changes request, and closes the request', async () => {
      const { sellerId, revisionId, context } = await submitted(ownIdentifier(23));
      const asked = await app.get(ReviewRequestChanges).execute(admin(), {
        sellerId,
        revisionId,
        changes: [{ part: 'slug', reason: 'unclear' }],
      });
      expect(asked.ok).toBe(true);
      const pointer = async () =>
        (
          await sql.query<{ changes_revision_id: string | null }>(
            'SELECT changes_revision_id FROM sellers.seller_files WHERE market_id = $1 AND seller_id = $2',
            [code, sellerId],
          )
        ).rows[0]!.changes_revision_id;
      expect(await pointer()).toBe(revisionId);
      expect((await submit(context)).ok).toBe(true);
      expect(await pointer()).toBe(revisionId);
      const next = (await revisions(sellerId))[1]!.id as string;
      await manualActive(sellerId, next);
      const reviewer = admin();

      const approved = await app
        .get(ReviewApprove)
        .execute(reviewer, { sellerId, revisionId: next });

      expect(approved).toMatchObject({ ok: true, value: { decision: 'approved' } });
      expect(await pointer()).toBeNull();
      expect(await revisions(sellerId)).toMatchObject([
        { status: 'changes-requested' },
        { status: 'approved' },
      ]);
    });

    it('keeps one winner when a changes request races a rejection and a withdrawal', async () => {
      const against = async (
        rival: (t: { sellerId: string; revisionId: string; context: CallContext }) => Promise<{
          ok: boolean;
        }>,
        rivalStatus: string,
      ) => {
        const t = await submitted();
        const [asked, other] = await Promise.all([
          app.get(ReviewRequestChanges).execute(admin(), {
            sellerId: t.sellerId,
            revisionId: t.revisionId,
            changes: [{ part: 'slug', reason: 'unclear' }],
          }),
          rival(t),
        ]);
        expect([asked.ok, other.ok].filter(Boolean)).toHaveLength(1);
        expect(await revisions(t.sellerId)).toMatchObject([
          { status: asked.ok ? 'changes-requested' : rivalStatus },
        ]);
        const { rows } = await sql.query(
          'SELECT 1 FROM sellers.change_requests WHERE market_id = $1 AND seller_id = $2',
          [code, t.sellerId],
        );
        expect(rows).toHaveLength(asked.ok ? 1 : 0);
      };
      await against(
        ({ sellerId, revisionId }) =>
          app.get(ReviewReject).execute(admin(), { sellerId, revisionId, reason: 'No' }),
        'rejected',
      );
      await against(({ context }) => withdraw(context), 'withdrawn');
    });

    it('lets the job release an intent identity never decided, and the draft can be edited again', async () => {
      const { sellerId, revisionId, context } = await submitted();
      await owner.query(
        `UPDATE sellers.seller_files
            SET decision_intent = 'reject-requested', decision_attempt_id = $3,
                decision_revision_id = $4, decision_intent_since = $5, version = version + 1
          WHERE market_id = $1 AND seller_id = $2`,
        [
          code,
          sellerId,
          randomUUID(),
          revisionId,
          new Date(clock.now().subtract({ minutes: 6 }).epochMilliseconds),
        ],
      );
      expect(await withdraw(context)).toEqual({
        ok: false,
        error: { code: 'file.decision-in-progress' },
      });

      const run = await app
        .get(ReconcileDecisions)
        .execute(testCallContext(market, 'system', `db-reconcile-${randomUUID()}`), {});

      expect(run).toEqual({ ok: true, value: { settled: 0, released: 1, left: 0 } });
      expect(await fileRow(sellerId)).toMatchObject({ decision_intent: null });
      expect(await revisions(sellerId)).toMatchObject([{ status: 'pending' }]);
      expect((await withdraw(context)).ok).toBe(true);
    });

    it('releases the claim when identity refuses the approval (owner not verified)', async () => {
      // Its own number: an earlier test's approval holds the shared fixture identifier.
      const { sellerId, revisionId } = await submitted(
        code === 'AU'
          ? validIdentifiers(abnScheme, 11, 1, ['8'], 4)[0]!
          : validIdentifiers(zzCorpNoScheme, 9, 1, ['8'], 4)[0]!,
      );
      await manualActive(sellerId, revisionId);
      await owner.query(
        `UPDATE identity.accounts SET email_verified_at = NULL
          WHERE market_id = $1 AND id IN (SELECT account_id FROM identity.seller_memberships
                                           WHERE market_id = $1 AND seller_id = $2)`,
        [code, sellerId],
      );

      expect(await app.get(ReviewApprove).execute(admin(), { sellerId, revisionId })).toEqual({
        ok: false,
        error: { code: 'seller-access.owner-unverified' },
      });
      const { rows } = await sql.query(
        'SELECT 1 FROM sellers.identifier_claims WHERE market_id = $1 AND seller_id = $2',
        [code, sellerId],
      );
      expect(rows).toEqual([]);
      expect(await fileRow(sellerId)).toMatchObject({ decision_intent: null });
      expect(await revisions(sellerId)).toMatchObject([{ status: 'pending' }]);
    });

    it('keeps one open conflict flag per seller (the partial unique key)', async () => {
      const { sellerId } = await submitted();
      const flags = app.get<AdminFlagRepository>(ADMIN_FLAG_REPOSITORY);
      const raise = () =>
        app.get<UnitOfWork>(UNIT_OF_WORK).run(market, async () =>
          ok(
            await flags.raise(market, {
              id: `01990000-0000-7000-8000-${randomUUID().slice(-12)}` as Id,
              sellerId,
              code: 'identifier-claim-conflict',
              now: clock.now(),
            }),
          ),
        );

      expect(await raise()).toEqual({ ok: true, value: 'raised' });
      expect(await raise()).toEqual({ ok: true, value: 'already-open' });
      const { rows } = await sql.query(
        'SELECT code FROM sellers.admin_flags WHERE market_id = $1 AND seller_id = $2',
        [code, sellerId],
      );
      expect(rows).toEqual([{ code: 'identifier-claim-conflict' }]);
    });

    it('holds the CHECKs of the new tables', async () => {
      const { sellerId, revisionId } = await submitted();
      // The tax answer: a date exactly for a yes, a plausible one, and always a zone on a revision.
      for (const set of [
        'registered_for_indirect_tax = false',
        'registered_for_indirect_tax = NULL',
        'tax_effective_from_local = NULL',
        `tax_effective_from_local = DATE '1969-12-31'`,
      ]) {
        for (const table of ['seller_files', 'business_file_revisions']) {
          await expect(
            owner.query(
              `UPDATE sellers.${table} SET ${set} WHERE market_id = $1 AND seller_id = $2`,
              [code, sellerId],
            ),
          ).rejects.toMatchObject({ code: '23514' });
        }
      }
      for (const zone of ['NULL', `'not a zone'`]) {
        await expect(
          owner.query(
            `UPDATE sellers.business_file_revisions SET tax_effective_zone = ${zone} WHERE id = $1`,
            [revisionId],
          ),
        ).rejects.toMatchObject({ code: '23514' });
      }
      await expect(
        owner.query(
          `INSERT INTO sellers.review_checks (market_id, tenant_id, seller_id, revision_id, check_code, result, recorded_by_account_id, recorded_at)
           SELECT market_id, tenant_id, seller_id, $3, 'manual-register-check', 'done', $4, now()
             FROM sellers.seller_files WHERE market_id = $1 AND seller_id = $2`,
          [code, sellerId, revisionId, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        owner.query(
          `UPDATE sellers.seller_files SET decision_intent = 'approve-requested'
            WHERE market_id = $1 AND seller_id = $2`,
          [code, sellerId],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    });
  });

  describe('approvedSellerZones (sellers design 7.1a; data design A18)', () => {
    const reader = () => app.get<ApprovedSellerZonesReader>(APPROVED_SELLER_ZONES);
    const system = () => testCallContext(market, 'system', `db-submit-${randomUUID()}`);
    const anonymous = () => testCallContext(market, 'anonymous', `db-submit-${randomUUID()}`);

    /** Makes the seller's pending revision the approved one, the way a decision will (slice 7). */
    async function approve(sellerId: string) {
      const [revision] = await revisions(sellerId);
      await sql.query(
        `UPDATE sellers.business_file_revisions SET status = 'approved', status_changed_at = now(), decided_at = now()
          WHERE market_id = $1 AND id = $2`,
        [code, revision!.id],
      );
      await sql.query(
        "UPDATE sellers.seller_files SET approved_revision_id = $3, public_store_name = 'Al Noor Grocer' WHERE market_id = $1 AND seller_id = $2",
        [code, sellerId, revision!.id],
      );
    }

    it('answers the zones of the approved revision, and nulls for everyone else', async () => {
      const approved = await readySeller();
      await submit(approved.context);
      await approve(approved.sellerId);
      const pending = await readySeller();
      await submit(pending.context);
      const draftOnly = await readySeller();
      // An identity-approved seller with no revision at all (ZZ registers that way) answers null.
      const never = (await signUpSeller()).sellerId;
      const unknown = ids.next<'Seller'>();
      const batch = [never, approved.sellerId, pending.sellerId, draftOnly.sellerId, unknown];

      for (const context of [system(), anonymous()]) {
        const result = await reader().approvedSellerZones(context, batch);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect([...result.value]).toEqual([
          [never, { zone: null, addressZone: null }],
          [approved.sellerId, { zone: FIXTURE.zone, addressZone: FIXTURE.zone }],
          [pending.sellerId, { zone: null, addressZone: null }],
          [draftOnly.sellerId, { zone: null, addressZone: null }],
          [unknown, { zone: null, addressZone: null }],
        ]);
      }
    });

    it('never answers a seller of the other Market', async () => {
      const approved = await readySeller();
      await submit(approved.context);
      await approve(approved.sellerId);

      const elsewhere = await reader().approvedSellerZones(
        testCallContext(marketOf(other), 'system', `db-submit-${randomUUID()}`),
        [approved.sellerId],
      );

      expect(elsewhere.ok && [...elsewhere.value]).toEqual([
        [approved.sellerId, { zone: null, addressZone: null }],
      ]);
    });
  });
});
