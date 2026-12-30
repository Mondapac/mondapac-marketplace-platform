import { randomBytes, randomUUID } from 'node:crypto';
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
import sharp from 'sharp';
import request from 'supertest';
import { PurgeSellerDrafts } from '../../src/modules/catalog/application/use-cases/purge-seller-drafts.use-case';
import { PurgeSellerCertificates } from '../../src/modules/certification/application/use-cases/purge-seller-certificates.use-case';
import { AllowSellerReapply } from '../../src/modules/identity/application/use-cases/allow-seller-reapply.use-case';
import { InviteSeller } from '../../src/modules/identity/application/use-cases/invite-seller.use-case';
import { SeedRoles } from '../../src/modules/identity/application/use-cases/seed-roles.use-case';
import { MarketConfigIdentityPolicy } from '../../src/modules/identity/infrastructure/market-config-identity-policy';
import { LEGAL_PAGE_VERSIONS } from '../../src/modules/legal';
import { PurgeSellerPrices } from '../../src/modules/pricing/application/use-cases/purge-seller-prices.use-case';
import {
  ABANDONED_APPLICATION_STORE,
  APPLICATION_RETENTION_POLICY,
  type AbandonedApplicationStore,
  type ApplicationRetention,
} from '../../src/modules/sellers/application/ports/abandoned-applications';
import { BUSINESS_REGISTER_LOOKUPS } from '../../src/modules/sellers/application/ports/business-register-lookup';
import {
  MARKET_HOURS_SOURCE,
  type MarketHours,
} from '../../src/modules/sellers/application/ports/market-hours';
import { REGISTER_LOOKUP_POLICY } from '../../src/modules/sellers/application/ports/register-lookup-policy';
import { REVIEWER_NOTIFIER } from '../../src/modules/sellers/application/ports/reviewer-notifier';
import {
  SERVICE_AREAS,
  type ServiceAreas,
} from '../../src/modules/sellers/application/ports/seller-market-formats';
import { BackfillSellerFiles } from '../../src/modules/sellers/application/use-cases/backfill-seller-files.use-case';
import { ErasePurgedSellerAcceptances } from '../../src/modules/sellers/application/use-cases/erase-purged-seller-acceptances.use-case';
import { ErasePurgedSellerAccess } from '../../src/modules/sellers/application/use-cases/erase-purged-seller-access.use-case';
import { MyFileSaveAddress } from '../../src/modules/sellers/application/use-cases/my-file-save-address.use-case';
import { MyFileSaveGeneral } from '../../src/modules/sellers/application/use-cases/my-file-save-general.use-case';
import { MyFileSaveIdentifier } from '../../src/modules/sellers/application/use-cases/my-file-save-identifier.use-case';
import { MyFileSaveSlug } from '../../src/modules/sellers/application/use-cases/my-file-save-slug.use-case';
import { MyFileSaveTaxRegistration } from '../../src/modules/sellers/application/use-cases/my-file-save-tax-registration.use-case';
import { MyFileSubmit } from '../../src/modules/sellers/application/use-cases/my-file-submit.use-case';
import { MyFileWithdraw } from '../../src/modules/sellers/application/use-cases/my-file-withdraw.use-case';
import { PurgeAbandonedApplications } from '../../src/modules/sellers/application/use-cases/purge-abandoned-applications.use-case';
import { ReviewApprove } from '../../src/modules/sellers/application/use-cases/review-approve.use-case';
import { ReviewRecordManualCheck } from '../../src/modules/sellers/application/use-cases/review-record-manual-check.use-case';
import { StoreHoursSave } from '../../src/modules/sellers/application/use-cases/store-hours-save.use-case';
import { StoreProfileSave } from '../../src/modules/sellers/application/use-cases/store-profile-save.use-case';
import { ReviewReject } from '../../src/modules/sellers/application/use-cases/review-reject.use-case';
import { ReviewRequestChanges } from '../../src/modules/sellers/application/use-cases/review-request-changes.use-case';
import { weekOfBusinessHours } from '../../src/modules/sellers/domain/store-schedule';
import { abnScheme } from '../../src/modules/sellers/infrastructure/identifier-schemes/abn';
import { zzCorpNoScheme } from '../../src/modules/sellers/infrastructure/identifier-schemes/zz-corp-no';
import { MarketConfigRegisterLookups } from '../../src/modules/sellers/infrastructure/register-lookups';
import {
  FAKE_REGISTER_ADAPTER,
  FakeRegisterLookup,
} from '../../src/modules/sellers/infrastructure/register-lookups/fake';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { OUTBOX_RELAY, type OutboxRelay } from '../../src/platform/events/event-bus';
import { EVENT_DISPATCHER, type EventDispatcher } from '../../src/platform/events/event-delivery';
import {
  MAIL_TRANSPORT,
  type MailMessage,
  type MailTransport,
} from '../../src/platform/mail/mail-transport';
import { MemoryObjectStore } from '../../src/platform/storage/disk-object-store';
import { OBJECT_STORE } from '../../src/platform/storage/object-store';
import { RATE_LIMIT_COUNTERS } from '../../src/platform/rate-limit/rate-limit-counters';
import { UNIT_OF_WORK, type UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import type { MemoryRateLimitCounters } from '../support/memory-rate-limit-counters';
import { AGREED, PublishedSellerTerms } from '../support/seller-agreement';
import { FixedRegisterLookupPolicy, validIdentifiers } from '../support/sellers-register-fakes';
import { FakeNotifier } from '../support/sellers-submit-fakes';
import { createTestApp } from '../support/test-app';
import { panelHeaders, TEST_MARKETS } from '../support/test-config';
import { marketOf } from './persistence-support';
import { sellerPurgeOwnerTestDatabaseUrl, sellerPurgeTestDatabaseUrl } from './test-database';

/** A version 7 UUID: catalog reads activity ids only in that form. */
const v7 = (): string => uuidV7(Date.now(), randomBytes(10));

// The purge of applications that were never approved (sellers design 8.4; seller sign-up PR 0.6b) on
// PostgreSQL, for both Market fixtures, in the whole application: real sign-up, real submission and
// review, drafting on, and the events delivered to identity, legal, catalog, pricing and certification. It shows that
// everything of an abandoned application goes, table by table, and that nothing of a seller that is
// approved, suspended, waiting or being decided ever does, by the job or by the application's own SQL.
// The clock of the application moves; nothing waits. Runs on its own copy of the run database.

const PASSWORD = 'correct horse battery staple';
const TOKEN_IN_URL = /#(ml1_[A-Za-z0-9_-]{43})$/m;
const ORIGIN = '203.0.113.7';
const T0 = '2026-10-08T00:00:00Z';

/** One published claim term per Market: a store text is checked against the vocabulary. */
const CLAIM_TERM = { AU: 'ausealed', ZZ: 'zzsealed' } as const;

/** The shape of a sealed value, for rows this file writes itself. */
const ENVELOPE = `v1.${'A'.repeat(48)}`;

/** Store hours are on, with an ordinary week (the Market's switch starts off). */
const MARKET_HOURS: MarketHours = {
  enabled: true,
  week: weekOfBusinessHours({ days: [1, 2, 3, 4, 5], open: '09:00', close: '17:00' })!,
  acceptanceMinutes: 480,
};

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

describe.each(TEST_MARKETS)('purge of abandoned applications in market %s (database)', (code) => {
  const market = marketOf(code);
  const clock = new FixedClock(Temporal.Instant.from(T0));
  const transport = new CapturingTransport();
  const ids = new SequenceIdGenerator(clock);
  const registerPolicy = new FixedRegisterLookupPolicy();
  const areas: ServiceAreas = {
    areaFor: () => Promise.resolve({ code: 'test-area', sellerOnboardingEnabled: true }),
    lookup: () => Promise.resolve(() => ({ code: 'test-area', sellerOnboardingEnabled: true })),
  };
  const PERIODS: ApplicationRetention = { unfinished: 6, rejected: 12, evidenceHeld: false };
  let retention: ApplicationRetention | null = PERIODS;
  let app: NestExpressApplication;
  let sql: Client;
  let owner: Client;
  let relay: OutboxRelay;
  let dispatcher: EventDispatcher;
  let store: MemoryObjectStore;
  let reviewer: Id<'Account'>;
  let logs: jest.SpyInstance[];
  const http = () => request(app.getHttpServer());

  const FIXTURE = {
    AU: {
      address: { line1: '1 George St', suburb: 'Brisbane', state: 'QLD', postcode: '4000' },
      // Distinct valid numbers whose last digit the register fake answers `active` for.
      identifiers: validIdentifiers(abnScheme, 11, 24, ['3']),
    },
    ZZ: {
      address: { street: '1 Main', district: 'Central', prefecture: 'ZB', postalCode: '1000001' },
      identifiers: validIdentifiers(zzCorpNoScheme, 9, 24, ['3']),
    },
  }[code];
  let identifierNo = 0;
  const GENERAL = {
    storeName: 'Al Noor Grocer',
    businessName: 'Al Noor Trading Pty Ltd',
    phone: '+61 7 3000 0000',
    contactEmail: 'shop.canary@example.com',
  };

  beforeAll(async () => {
    sql = new Client({ connectionString: sellerPurgeTestDatabaseUrl() });
    await sql.connect();
    owner = new Client({ connectionString: sellerPurgeOwnerTestDatabaseUrl() });
    await owner.connect();
    logs = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
    registerPolicy.set(code, { kind: 'none' });
    store = new MemoryObjectStore();
    ({ app } = await createTestApp({
      env: {
        DATABASE_URL: sellerPurgeTestDatabaseUrl(),
        SELLER_DRAFTING_BEFORE_APPROVAL: 'on',
      },
      panelOrigins: true,
      override: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(APPLICATION_RETENTION_POLICY)
          .useValue({ retentionOf: () => Promise.resolve(retention) })
          .overrideProvider(MAIL_TRANSPORT)
          .useValue(transport)
          .overrideProvider(OBJECT_STORE)
          .useValue(store)
          .overrideProvider(LEGAL_PAGE_VERSIONS)
          .useValue(new PublishedSellerTerms())
          .overrideProvider(SERVICE_AREAS)
          .useValue(areas)
          .overrideProvider(MARKET_HOURS_SOURCE)
          .useValue({ read: () => Promise.resolve(MARKET_HOURS) })
          .overrideProvider(REVIEWER_NOTIFIER)
          .useValue(new FakeNotifier())
          .overrideProvider(REGISTER_LOOKUP_POLICY)
          .useValue(registerPolicy)
          .overrideProvider(BUSINESS_REGISTER_LOOKUPS)
          .useValue(
            new MarketConfigRegisterLookups(
              registerPolicy,
              new Map([[FAKE_REGISTER_ADAPTER, new FakeRegisterLookup()]]),
            ),
          ),
    }));
    relay = app.get<OutboxRelay>(OUTBOX_RELAY);
    dispatcher = app.get<EventDispatcher>(EVENT_DISPATCHER);
    await app
      .get(SeedRoles)
      .execute(testCallContext(market, 'system', `db-purge-${randomUUID()}`), {});
    reviewer = await newReviewer();
    await seedFamily();
    await seedClaimTerm();
  });
  afterAll(async () => {
    await app.close();
    await sql.end();
    await owner.end();
    logs.forEach((spy) => spy.mockRestore());
  });
  beforeEach(() => {
    // ZZ approves at sign-up; here every seller of both Markets waits, as in a Market that reviews.
    jest
      .spyOn(MarketConfigIdentityPolicy.prototype, 'sellerApprovalRequired')
      .mockReturnValue(true);
    retention = PERIODS;
  });

  /** The certificate type of this Market, with one question to the seller, and one issuer of it. */
  const [typeId, revisionId, issuerId, channelId] = [v7(), v7(), v7(), v7()];

  /** Publishes a vocabulary of one claim term in this Market's default locale (as the seed would). */
  async function seedClaimTerm(): Promise<void> {
    const scope = [code, 'default'];
    const locale = code === 'AU' ? 'en' : 'ja';
    await owner.query('BEGIN');
    try {
      await owner.query(
        `INSERT INTO certification.certification_types
           (id, market_id, tenant_id, code, verification_mode, status, published_revision_id, version, created_at)
         VALUES ($1, $2, $3, 'sp-claim', 'THIRD_PARTY_DOCUMENT', 'active', NULL, 1, $4)`,
        [typeId, ...scope, T0],
      );
      await owner.query(
        `INSERT INTO certification.certification_type_revisions
           (id, market_id, tenant_id, type_id, revision_no, verification_mode, requires_issuer_registry,
            requires_document, requires_expiry, default_basis, auto_approve_self_declaration,
            badge_icon_key, author_account_id, created_at)
         VALUES ($1, $2, $3, $4, 1, 'THIRD_PARTY_DOCUMENT', true, true, true, 'SELLER_REQUIRED', false,
                 'halal', $5, $6)`,
        [revisionId, ...scope, typeId, randomUUID(), T0],
      );
      await owner.query(
        `INSERT INTO certification.type_revision_texts
           (market_id, tenant_id, type_revision_id, locale, name, customer_description)
         VALUES ($1, $2, $3, $4, 'Name', 'Description')`,
        [...scope, revisionId, locale],
      );
      await owner.query(
        `INSERT INTO certification.claim_terms (market_id, tenant_id, type_revision_id, locale, phrase)
         VALUES ($1, $2, $3, $4, $5)`,
        [...scope, revisionId, locale, CLAIM_TERM[code]],
      );
      await owner.query(
        `INSERT INTO certification.type_requirements
           (market_id, tenant_id, type_revision_id, requirement_key, kind, required, position)
         VALUES ($1, $2, $3, 'scope', 'confirmation', false, 1)`,
        [...scope, revisionId],
      );
      await owner.query(
        `INSERT INTO certification.type_requirement_texts
           (market_id, tenant_id, type_revision_id, requirement_key, locale, title)
         VALUES ($1, $2, $3, 'scope', $4, 'Covers the kitchen')`,
        [...scope, revisionId, locale],
      );
      await owner.query(
        'UPDATE certification.certification_types SET published_revision_id = $1 WHERE id = $2',
        [revisionId, typeId],
      );
      await owner.query(
        `INSERT INTO certification.issuers
           (id, market_id, tenant_id, type_id, display_name, display_name_key, state,
            expert_reference_ciphertext, state_changed_at, state_changed_by_kind, version, created_at)
         VALUES ($1, $2, $3, $4, 'Authority', 'authority', 'active', $5, $6, 'seed', 1, $6)`,
        [issuerId, ...scope, typeId, ENVELOPE, T0],
      );
      await owner.query(
        `INSERT INTO certification.issuer_contact_channels (id, market_id, tenant_id, issuer_id, kind, value, created_at)
         VALUES ($1, $2, $3, $4, 'web-page', 'https://authority.example.test', $5)`,
        [channelId, ...scope, issuerId, T0],
      );
      await owner.query('COMMIT');
    } catch (error) {
      await owner.query('ROLLBACK');
      throw error;
    }
  }

  /** The published attribute family a product form needs. */
  async function seedFamily(): Promise<void> {
    const [familyId, revisionId] = [v7(), v7()];
    await owner.query(
      `INSERT INTO catalog.attribute_families
         (id, market_id, tenant_id, code, status, created_by_kind, version, created_at)
       VALUES ($1, $2, 'default', 'default', 'active', 'seed', 1, now())`,
      [familyId, code],
    );
    await owner.query(
      `INSERT INTO catalog.attribute_family_revisions
         (id, market_id, tenant_id, family_id, revision_no, groups, author_kind, created_at)
       VALUES ($1, $2, 'default', $3, 1, '[]', 'seed', now())`,
      [revisionId, code, familyId],
    );
    await owner.query(
      'UPDATE catalog.attribute_families SET published_revision_id = $1 WHERE id = $2',
      [revisionId, familyId],
    );
  }

  async function settle(): Promise<void> {
    for (;;) {
      const published = (await relay.runOnce()).published;
      const claimed = (await dispatcher.runOnce()).claimed;
      if (published === 0 && claimed === 0) return;
    }
  }

  /** An active admin of this Market holding the platform administrator role. */
  async function newReviewer(): Promise<Id<'Account'>> {
    const id = `01990000-0000-7000-8000-${randomUUID().slice(-12)}` as Id<'Account'>;
    const email = `reviewer.${id}@purge.example`;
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
    return id;
  }

  const admin = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: reviewer,
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      `db-purge-${randomUUID()}`,
    );

  async function signUpSeller(email = `Seller.Owner+${randomUUID()}@Example.com`): Promise<{
    email: string;
    sellerId: Id<'Seller'>;
    headers: Record<string, string>;
  }> {
    const post = (path: string, body: object) =>
      http()
        .post(`/identity/seller/${path}`)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'seller') })
        .send(body);
    // Every sign-up of this file comes from one address: each starts with the whole allowance.
    await owner.query('DELETE FROM identity.sign_in_throttles WHERE market_id = $1', [code]);
    app.get<MemoryRateLimitCounters>(RATE_LIMIT_COUNTERS).reset();
    expect(
      (await post('sign-up', { displayName: 'Amina Rahman', email, password: PASSWORD })).status,
    ).toBe(202);
    await settle();
    const mail = transport.sent.filter((message) => message.to === email).at(-1)!;
    const confirmed = await post('confirm-email', { token: tokenOf(mail), password: PASSWORD });
    expect(confirmed.status).toBe(200);
    await settle();
    const { rows } = await sql.query<{ seller_id: string; account_id: string }>(
      `SELECT m.seller_id, m.account_id FROM identity.seller_memberships m
         JOIN identity.accounts a ON a.market_id = m.market_id AND a.id = m.account_id
        WHERE a.market_id = $1 AND a.email_normalized = $2 AND a.status = 'active'`,
      [code, email.toLowerCase()],
    );
    const [cookie] = (confirmed.headers['set-cookie'] as unknown as string[])[0]!.split(';', 1);
    return {
      email,
      sellerId: rows[0]!.seller_id as Id<'Seller'>,
      headers: {
        'x-market-id': code,
        ...panelHeaders(code, 'seller'),
        cookie: cookie!,
        'x-csrf-token': (confirmed.body as { csrfToken: string }).csrfToken,
      },
    };
  }

  /** A seller whose file is complete and was sent, waiting for the reviewer. */
  async function waitingSeller(
    given: { readonly email?: string; readonly slug?: string } = {},
  ): Promise<{
    email: string;
    sellerId: Id<'Seller'>;
    headers: Record<string, string>;
    slug: string;
    revisionId: string;
    context: CallContext;
  }> {
    const { email, sellerId, headers } = await signUpSeller(given.email);
    const { rows } = await sql.query<{ account_id: string }>(
      'SELECT account_id FROM identity.seller_memberships WHERE seller_id = $1',
      [sellerId],
    );
    const context = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: rows[0]!.account_id as Id<'Account'>,
        sessionId: ids.next<'Session'>(),
        sellerId,
      }),
      `db-purge-${randomUUID()}`,
    );
    const slug = given.slug ?? `shop-${randomUUID().slice(0, 8)}`;
    // The mandatory choice of activities (plain ids, no foreign key).
    await owner.query(
      `INSERT INTO sellers.seller_activity_requests
         (market_id, tenant_id, seller_id, main_activity_id, extra_activity_ids, requested_by, requested_at)
       SELECT market_id, tenant_id, seller_id, $3::uuid, '{}', $4::uuid, $5
         FROM sellers.seller_files WHERE market_id = $1 AND seller_id = $2`,
      [code, sellerId, v7(), randomUUID(), clock.now().toString()],
    );
    for (const step of [
      await app.get(MyFileSaveGeneral).execute(context, GENERAL),
      await app.get(MyFileSaveAddress).execute(context, { address: FIXTURE.address }),
      await app.get(MyFileSaveSlug).execute(context, { slug }),
      await app
        .get(MyFileSaveIdentifier)
        .execute(context, { identifier: FIXTURE.identifiers[identifierNo++]!, origin: ORIGIN }),
    ]) {
      expect(step.ok).toBe(true);
    }
    const { rows: files } = await sql.query<{ version: number }>(
      'SELECT version FROM sellers.seller_files WHERE market_id = $1 AND seller_id = $2',
      [code, sellerId],
    );
    const answered = await app.get(MyFileSaveTaxRegistration).execute(context, {
      registered: false,
      effectiveFrom: null,
      expectedVersion: files[0]!.version,
    });
    expect(answered.ok).toBe(true);
    expect(
      (await app.get(MyFileSubmit).execute(context, { agreed: AGREED, origin: ORIGIN })).ok,
    ).toBe(true);
    const { rows: revisions } = await sql.query<{ id: string }>(
      'SELECT id FROM sellers.business_file_revisions WHERE market_id = $1 AND seller_id = $2',
      [code, sellerId],
    );
    return { email, sellerId, headers, slug, revisionId: revisions[0]!.id, context };
  }

  async function approve({
    sellerId,
    revisionId,
  }: {
    readonly sellerId: Id<'Seller'>;
    readonly revisionId: string;
  }): Promise<void> {
    // ADR-0040 decision 4: an approval needs the seller's main activity (a plain id, no foreign key).
    await owner.query(
      `INSERT INTO sellers.seller_business_activities
         (market_id, tenant_id, seller_id, activity_id, is_main, assigned_by, assigned_at)
       SELECT market_id, tenant_id, seller_id, $3::uuid, true, $4::uuid, now()
         FROM sellers.seller_files WHERE market_id = $1 AND seller_id = $2`,
      [code, sellerId, v7(), randomUUID()],
    );
    const first = await app.get(ReviewApprove).execute(admin(), { sellerId, revisionId });
    if (!first.ok) {
      expect(first.error.code).toBe('review.manual-register-check-required');
      expect(
        (
          await app.get(ReviewRecordManualCheck).execute(admin(), {
            sellerId,
            revisionId,
            observedOutcome: 'active',
          })
        ).ok,
      ).toBe(true);
      const second = await app.get(ReviewApprove).execute(admin(), { sellerId, revisionId });
      expect(second).toMatchObject({ ok: true });
    }
    await settle();
  }

  const image = async (width: number, height: number) => ({
    data: (
      await sharp({ create: { width, height, channels: 3, background: '#1a7a5a' } })
        .png()
        .toBuffer()
    ).toString('base64'),
  });
  const system = () => testCallContext(market, 'system', `db-purge-${randomUUID()}`);
  const setState = (sellerId: string, state: string) =>
    owner.query(
      `UPDATE identity.seller_access SET state = $3 WHERE market_id = $1 AND seller_id = $2`,
      [code, sellerId, state],
    );
  const pass = (days: number) => clock.advance(Temporal.Duration.from({ hours: 24 * days }));
  const purge = async () => {
    const result = await app.get(PurgeAbandonedApplications).execute(system());
    if (!result.ok) throw new Error('refused');
    return result.value;
  };

  /** Every table with a uuid column whose name ends in `seller_id`, with the number of this seller's rows. */
  async function rowsOf(sellerId: string): Promise<Record<string, number>> {
    const { rows: columns } = await owner.query<{ name: string; col: string }>(
      `SELECT format('%I.%I', c.table_schema, c.table_name) AS name, c.column_name AS col
         FROM information_schema.columns c
         JOIN information_schema.tables t USING (table_schema, table_name)
        WHERE c.column_name LIKE '%seller\\_id' AND c.data_type = 'uuid'
          AND t.table_type = 'BASE TABLE' ORDER BY 1`,
    );
    const { rows } = await owner.query<{ name: string; n: number }>(
      columns
        .map(
          ({ name, col }) =>
            `SELECT '${name}' AS name, count(*)::int AS n FROM ${name} WHERE ${col} = $1`,
        )
        .join(' UNION ALL '),
      [sellerId],
    );
    const counts: Record<string, number> = {};
    rows.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const { name, n } of rows) if (n > 0) counts[name] = (counts[name] ?? 0) + n;
    return counts;
  }

  /** A culture request of today: a row of its own, the file does not change. */
  const askCulture = (sellerId: string) =>
    owner.query(
      `INSERT INTO sellers.seller_cultures (market_id, tenant_id, seller_id, culture_id, culture_code, status, requested_at, version, updated_at)
       VALUES ($1, 'default', $2, $3, 'afghan', 'requested', $4, 1, $4)`,
      [code, sellerId, v7(), clock.now().toString()],
    );

  /** Hours, a profile with a logo, and one priced product draft with a photo, over HTTP. */
  async function draftEverything({ headers }: { readonly headers: Record<string, string> }) {
    const send = (method: 'put' | 'post' | 'delete', route: string, body: object = {}) =>
      http()[method](route).set(headers).send(body);
    const page = await http().get('/sellers/store-profile').set(headers);
    const { defaultLocale } = page.body as { defaultLocale: string };
    const saved = await send('put', '/sellers/store-profile', {
      expectedVersion: 0,
      about: { [defaultLocale]: 'We bake bread.' },
      logo: await image(300, 300),
    });
    expect(saved.status).toBe(200);
    const hours = await send('put', '/sellers/store-hours', {
      expectedVersion: 0,
      week: [{ startDay: 1, startMinute: 600, lengthMinutes: 480 }],
      specialDays: [{ date: clockDate(30), periods: [] }],
    });
    expect(hours.status).toBe(200);
    const create = async (sellerSku: string) => {
      const created = await send('post', '/catalog/seller/products', {
        typeCode: 'simple',
        sellerSku,
        conditionCode: 'new',
        description: { [defaultLocale]: 'Canary condition' },
      });
      expect(created.status).toBe(201);
      return created.body as { productId: string; offerId: string; variantIds: string[] };
    };
    const { productId, offerId, variantIds } = await create('SKU-1');
    const named = await send('put', `/catalog/seller/products/${productId}/draft`, {
      content: { texts: { [defaultLocale]: { name: 'Sourdough loaf' } } },
      variantIds,
    });
    expect(named.status).toBe(200);
    const photo = await send(
      'post',
      `/catalog/seller/products/${productId}/images`,
      await image(600, 400),
    );
    expect(photo.status).toBe(201);
    const prices = `/pricing/seller/offers/${offerId}`;
    const { currency } = (await http().get(`${prices}/prices`).set(headers)).body as {
      currency: string;
    };
    let expectedVersion: number | null = null;
    for (const amount of ['100', '900']) {
      const priced = await send('put', `${prices}/variants/${variantIds[0]!}/regular-price`, {
        amount,
        currency,
        expectedVersion,
      });
      expect(priced.status).toBe(200);
      expectedVersion = (priced.body as { seriesVersion: number }).seriesVersion;
    }
    await settle();
    return { productId, offerId };
  }

  /** A certificate draft with a file, and a request for a missing issuer with a file, over HTTP. */
  async function draftCertificate({ headers }: { readonly headers: Record<string, string> }) {
    const send = (route: string, body: object) =>
      http().post(`/certification/seller/${route}`).set(headers).send(body);
    const created = await send('certificates', { typeCode: 'sp-claim' });
    expect(created.status).toBe(201);
    const { certificateId } = created.body as { certificateId: string };
    const file = await send(`certificates/${certificateId}/documents`, await image(400, 300));
    expect(file.status).toBe(201);
    const asked = await send('issuer-requests', {
      typeCode: 'sp-claim',
      issuerName: 'Canary Authority',
      ...(await image(300, 400)),
    });
    expect(asked.status).toBe(201);
    return certificateId;
  }

  /** What the review of that certificate leaves: one submission answered, a second one waiting. */
  async function reviewCertificate(sellerId: string, certificateId: string, outcome: string) {
    const at = clock.now().toString();
    const [answered, waiting] = [v7(), v7()];
    const run = (text: string, values: unknown[]) => owner.query(text, values);
    for (const [no, id] of [answered, waiting].entries()) {
      await run(
        `INSERT INTO certification.seller_certification_submissions
           (id, market_id, tenant_id, seller_certification_id, seller_id, type_id, type_revision_id,
            submission_no, kind, issuer_id, certificate_number_ciphertext, content_schema_version,
            content_hash, submitted_zone, submitted_at, submitted_by_account_id)
         VALUES ($1, $2, 'default', $3, $4, $5, $6, $7, 'initial', $8, $9, 1, $10, 'UTC', $11, $1)`,
        [
          id,
          code,
          certificateId,
          sellerId,
          typeId,
          revisionId,
          no + 1,
          issuerId,
          ENVELOPE,
          `hmac-sha256:${'a'.repeat(64)}`,
          at,
        ],
      );
      await run(
        `INSERT INTO certification.seller_submission_documents
           (market_id, tenant_id, submission_id, type_id, seller_id, document_id, position)
         SELECT market_id, tenant_id, $2, type_id, seller_id, document_id, position
           FROM certification.seller_certification_draft_documents WHERE seller_certification_id = $1`,
        [certificateId, id],
      );
      await run(
        `INSERT INTO certification.certificate_number_index (market_id, tenant_id, submission_id, seller_id, index_hmac)
         VALUES ($1, 'default', $2, $3, $4)`,
        [code, id, sellerId, randomBytes(32)],
      );
    }
    await run(
      `INSERT INTO certification.seller_certification_draft_answers
         (market_id, tenant_id, seller_certification_id, type_id, type_revision_id, requirement_key, kind, confirmed)
       VALUES ($1, 'default', $2, $3, $4, 'scope', 'confirmation', true)`,
      [code, certificateId, typeId, revisionId],
    );
    await run(
      `INSERT INTO certification.seller_submission_answers
         (market_id, tenant_id, submission_id, type_revision_id, requirement_key, kind, confirmed)
       VALUES ($1, 'default', $2, $3, 'scope', 'confirmation', true)`,
      [code, answered, revisionId],
    );
    await run(
      `INSERT INTO certification.submission_review_checks
         (id, market_id, tenant_id, submission_id, check_code, result, recorded_by_account_id, recorded_at)
       VALUES ($1, $2, 'default', $3, 'holder-name', 'problem', $1, $4)`,
      [v7(), code, answered, at],
    );
    await run(
      `INSERT INTO certification.submission_scope_readings
         (id, market_id, tenant_id, submission_id, location_ciphertext, scope_ciphertext, recorded_by_account_id, recorded_at)
       VALUES ($1, $2, 'default', $3, $4, $4, $1, $5)`,
      [v7(), code, answered, ENVELOPE, at],
    );
    await run(
      `INSERT INTO certification.seller_issuer_confirmations
         (market_id, tenant_id, submission_id, issuer_id, channel_id, confirmed_on, reference_ciphertext,
          confirms_number, confirms_holder, recorded_by_account_id, recorded_at)
       VALUES ($1, 'default', $2, $3, $4, '2026-10-08', $5, true, true, $3, $6)`,
      [code, answered, issuerId, channelId, ENVELOPE, at],
    );
    await run(
      `INSERT INTO certification.seller_submission_decisions
         (market_id, tenant_id, submission_id, outcome, approved_zone, reason_code, actor_kind, actor_account_id, decided_at)
       VALUES ($1, 'default', $2, $3, $4, $5, 'admin', $2, $6)`,
      [
        code,
        answered,
        outcome,
        outcome === 'approved' ? 'UTC' : null,
        outcome === 'approved' ? null : 'other',
        at,
      ],
    );
    await run(
      `INSERT INTO certification.seller_certification_history
         (id, market_id, tenant_id, seller_certification_id, from_status, to_status, submission_id, actor_kind, actor_account_id, occurred_at)
       VALUES ($1, $2, 'default', $3, 'draft', 'in-review', $4, 'seller', $1, $5)`,
      [v7(), code, certificateId, answered, at],
    );
    await run(
      `UPDATE certification.seller_certifications
          SET status = 'in-review', pending_submission_id = $2, version = version + 1 WHERE id = $1`,
      [certificateId, waiting],
    );
    return [answered, waiting];
  }

  /** The rows below the certificate and its submissions, whose tables hold no seller. */
  async function certificateRows(certificateId: string, submissions: readonly string[]) {
    const counts: Record<string, number> = {};
    for (const [table, column] of [
      ['seller_certification_draft_answers', 'seller_certification_id'],
      ['seller_certification_history', 'seller_certification_id'],
      ['seller_issuer_confirmations', 'submission_id'],
      ['seller_submission_answers', 'submission_id'],
      ['seller_submission_decisions', 'submission_id'],
      ['submission_review_checks', 'submission_id'],
      ['submission_scope_readings', 'submission_id'],
    ] as const) {
      const { rows } = await owner.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM certification.${table} WHERE ${column} = ANY($1::uuid[])`,
        [[certificateId, ...submissions]],
      );
      counts[table] = rows[0]!.n;
    }
    return counts;
  }

  /** A saved filter and a column choice, of a list of the store and of one that names only the account. */
  async function saveLists(sellerId: string, accountId: string) {
    for (const [listKey, scope] of [
      ['seller.catalog.products', sellerId],
      ['seller.ordering.orders', null],
    ]) {
      const row = [v7(), code, listKey, accountId, scope, clock.now().toString()];
      await owner.query(
        `INSERT INTO lists.saved_filters
           (id, market_id, tenant_id, list_key, owner_account_id, seller_id, visibility, name, payload, position, created_at, updated_at)
         VALUES ($1, $2, 'default', $3, $4, $5, 'me', 'Canary filter', '{}', 1, $6, $6)`,
        row,
      );
      await owner.query(
        `INSERT INTO lists.column_preferences
           (id, market_id, tenant_id, list_key, owner_account_id, seller_id, columns, created_at, updated_at)
         VALUES ($1, $2, 'default', $3, $4, $5, '["name"]', $6, $6)`,
        row,
      );
    }
  }
  const listRows = async (accountIds: readonly string[]) => {
    const { rows } = await owner.query<{ n: number }>(
      `SELECT (SELECT count(*)::int FROM lists.saved_filters WHERE owner_account_id = ANY($1::uuid[]))
              + (SELECT count(*)::int FROM lists.column_preferences WHERE owner_account_id = ANY($1::uuid[])) AS n`,
      [accountIds],
    );
    return rows[0]!.n;
  };

  /** The tables of `catalog` that still hold a text of {@link draftEverything}. */
  async function catalogTextsOf(ids: readonly string[]): Promise<string[]> {
    const { rows: tables } = await owner.query<{ name: string }>(
      `SELECT table_name AS name FROM information_schema.tables
        WHERE table_schema = 'catalog' AND table_type = 'BASE TABLE' ORDER BY 1`,
    );
    const { rows } = await owner.query<{ name: string }>(
      tables
        .map(
          ({ name }) =>
            `SELECT '${name}' AS name WHERE EXISTS (
               SELECT 1 FROM catalog.${name} t
                WHERE t::text ~* 'canary|sourdough|sku-1' AND t::text ~ $1)`,
        )
        .join(' UNION ALL '),
      [ids.join('|')],
    );
    return rows.map((row) => row.name).sort();
  }

  const clockDate = (days: number) =>
    clock
      .now()
      .add({ hours: 24 * days })
      .toZonedDateTimeISO('UTC')
      .toPlainDate()
      .toString();

  /**
   * The tables of `sellers` whose DELETE needs no mark: ordinary work deletes from them, they go with
   * their parent, or only an approved seller has a row (then the seller is kept).
   */
  const WITHOUT_THE_TRIGGER = [
    'change_request_marks',
    'change_requests',
    'identifier_claims',
    'offer_review_flag_changes',
    'payout_account_cases',
    'purged_applications',
    'review_checks',
    'seller_business_activities',
    'seller_health_days',
    'seller_health_requests',
    'seller_health_snapshots',
    'shop_slugs',
    'store_hours_periods',
    'store_image_renditions',
    'store_images',
    'store_special_day_periods',
    'store_special_days',
    'tax_evidence_files',
    'tax_registration_changes',
    'tax_registration_drafts',
    'tax_registration_periods',
    'tax_reports',
    'terms_requests',
  ];

  /** One more deleted Offer on a product: `$1` id, `$2` Market, `$3` seller, `$4` product. */
  const newOffer = `INSERT INTO catalog.offers
      (id, market_id, tenant_id, seller_id, product_id, seller_sku, condition_code, description, status,
       off_sale_type_not_allowed, off_sale_product_retired, off_sale_product_not_listed,
       off_sale_tag_suspended, off_sale_description_claim_text, off_sale_product_paused, listed,
       deleted_at, version, created_at)
    VALUES ($1, $2, 'default', $3, $4, 'LATE', 'new', '{}', 'deleted',
            false, false, false, false, false, false, false, now(), 1, now())`;

  /** Tables whose rows of a purged seller stay, each for a reason the data design gives. */
  const LEFT_AFTER_A_PURGE = [
    'catalog.offers',
    'catalog.products',
    'catalog.purged_sellers',
    'certification.purged_sellers',
    'legal.purged_sellers',
    'pricing.purged_sellers',
    'sellers.purged_applications',
  ];

  it('deletes everything of an application left with a changes request, in every module', async () => {
    const seller = await waitingSeller();
    const { sellerId, revisionId, slug, context, email } = seller;
    const { productId, offerId } = await draftEverything(seller);
    expect(await catalogTextsOf([sellerId, productId, offerId])).toEqual(
      expect.arrayContaining(['offer_history', 'offers', 'product_working_copies']),
    );
    const accountId = context.actor.kind === 'authenticated' ? context.actor.accountId : '';
    // Another person's lists stay, also those that name no store.
    const [otherSeller, otherAccount] = [v7(), v7()];
    await saveLists(sellerId, accountId);
    await saveLists(otherSeller, otherAccount);
    const certificateId = await draftCertificate(seller);
    const submissions = await reviewCertificate(sellerId, certificateId, 'changes-requested');
    expect(Object.values(await certificateRows(certificateId, submissions))).not.toContain(0);
    // A reminder of the time before the application was sent, stopped by the seller.
    await sql.query(
      `INSERT INTO sellers.application_reminders
         (seller_id, market_id, tenant_id, sent_count, last_sent_at, stopped_at)
       VALUES ($1, $2, 'default', 1, now(), now())`,
      [sellerId, code],
    );
    const files = () => [...store.objects.keys()].filter((key) => key.includes(sellerId));
    expect(files().filter((key) => key.startsWith('certification/'))).toHaveLength(2);
    expect(
      await app.get(ReviewRequestChanges).execute(admin(), {
        sellerId,
        revisionId,
        changes: [{ part: 'business-name', reason: 'incorrect', note: 'canary note' }],
      }),
    ).toMatchObject({ ok: true });
    await settle();
    const before = await rowsOf(sellerId);
    expect(Object.keys(before)).toEqual(
      expect.arrayContaining([
        'catalog.products',
        'certification.certificate_number_index',
        'certification.document_index',
        'certification.issuer_request_documents',
        'certification.issuer_requests',
        'certification.seller_certification_draft_documents',
        'certification.seller_certification_submissions',
        'certification.seller_certifications',
        'certification.seller_draft_quotas',
        'certification.seller_submission_documents',
        'certification.uploaded_documents',
        'identity.seller_memberships',
        'legal.seller_acceptances',
        'pricing.price_series',
        'sellers.application_reminders',
        'sellers.business_file_revisions',
        'sellers.change_requests',
        'sellers.seller_activity_requests',
        'sellers.shop_slugs',
        'sellers.store_hours',
        'sellers.store_images',
      ]),
    );
    expect(store.objects.size).toBeGreaterThan(0);

    // No period, or not yet over it: nothing changes at all.
    pass(179);
    expect(await purge()).toMatchObject({ unfinished: 0, rejected: 0 });
    // Six months are 184 days at most.
    pass(6);
    retention = null;
    expect(await purge()).toMatchObject({ unfinished: 0, rejected: 0, kept: 0 });
    expect(await rowsOf(sellerId)).toEqual(before);

    retention = PERIODS;
    expect(await purge()).toMatchObject({ unfinished: 1, rejected: 0, failed: 0 });
    // Until the events arrive the other modules still have theirs; the session opens no file.
    expect((await rowsOf(sellerId))['legal.seller_acceptances']).toBe(2);
    expect(await app.get(MyFileSaveGeneral).execute(context, GENERAL)).toMatchObject({ ok: false });
    await settle();

    const left = await rowsOf(sellerId);
    expect(Object.keys(left).filter((name) => !name.startsWith('identity.'))).toEqual(
      LEFT_AFTER_A_PURGE,
    );
    expect(left).not.toHaveProperty(['identity.seller_memberships']);
    expect(files()).toEqual([]);
    expect(new Set(Object.values(await certificateRows(certificateId, submissions)))).toEqual(
      new Set([0]),
    );
    expect([...store.objects.keys()].filter((key) => key.includes(productId))).toEqual([]);
    const { rows: shells } = await owner.query(
      `SELECT p.status, o.deleted_at IS NOT NULL AS deleted,
              (SELECT count(*)::int FROM catalog.product_working_copies w WHERE w.product_id = p.id)
              + (SELECT count(*)::int FROM catalog.product_images i WHERE i.product_id = p.id) AS content
         FROM catalog.products p JOIN catalog.offers o ON o.product_id = p.id WHERE p.id = $1`,
      [productId],
    );
    expect(shells).toEqual([{ status: 'discarded', deleted: true, content: 0 }]);
    expect(await catalogTextsOf([sellerId, productId, offerId])).toEqual([]);
    const { rows: offers } = await owner.query(
      `SELECT seller_sku, description,
              (SELECT count(*)::int FROM catalog.offer_history h WHERE h.offer_id = o.id) AS history
         FROM catalog.offers o WHERE id = $1`,
      [offerId],
    );
    expect(offers).toEqual([{ seller_sku: 'erased', description: {}, history: 0 }]);
    expect(await listRows([accountId])).toBe(0);
    expect(await listRows([otherAccount])).toBe(4);
    const { rows: marks } = await sql.query(
      `SELECT reason, access_erased_at IS NOT NULL AS erased FROM sellers.purged_applications
        WHERE market_id = $1 AND seller_id = $2`,
      [code, sellerId],
    );
    expect(marks).toEqual([{ reason: 'unfinished', erased: true }]);
    const { rows: audits } = await owner.query<{ after: unknown }>(
      `SELECT after FROM platform.audit_log WHERE action = 'sellers.seller-file.purged' AND target_id = $1`,
      [sellerId],
    );
    expect(audits).toMatchObject([{ after: { reason: 'unfinished', keptMonths: 6 } }]);
    expect(JSON.stringify(audits)).not.toMatch(/canary|noor/i);

    // Again, in any order: nothing more happens, and nothing brings the file back.
    expect(await purge()).toMatchObject({ unfinished: 0, rejected: 0, accessNotErased: 0 });
    const causeEventId = v7();
    for (const again of [
      await app.get(PurgeSellerPrices).execute(system(), { sellerId, causeEventId }),
      await app.get(PurgeSellerDrafts).execute(system(), { sellerId, causeEventId }),
      await app.get(PurgeSellerCertificates).execute(system(), { sellerId, causeEventId }),
      await app.get(ErasePurgedSellerAcceptances).execute(system(), { sellerId }),
      await app.get(ErasePurgedSellerAccess).execute(system(), { sellerId }),
      await app.get(BackfillSellerFiles).execute(system(), {}),
    ]) {
      expect(again.ok).toBe(true);
    }
    // A first price that commits after the purge is refused.
    await expect(
      owner.query(
        `INSERT INTO pricing.price_series
           (id, market_id, tenant_id, offer_id, variant_id, product_id, seller_id, currency, version, created_at)
         VALUES ($1, $2, 'default', $1, $1, $1, $3, 'AUD', 1, now())`,
        [v7(), code, sellerId],
      ),
    ).rejects.toMatchObject({ code: '23001' });
    // So is an Offer.
    await expect(sql.query(newOffer, [v7(), code, sellerId, productId])).rejects.toMatchObject({
      code: '23001',
    });
    // So is a certificate or a request for an issuer.
    for (const [table, columns, values] of [
      [
        'seller_certifications',
        'status, status_changed_at, last_changed_at',
        `'draft', now(), now()`,
      ],
      ['issuer_requests', 'typed_name_ciphertext, state', `'${ENVELOPE}', 'open'`],
    ]) {
      await expect(
        sql.query(
          `INSERT INTO certification.${table}
             (id, market_id, tenant_id, seller_id, type_id, version, created_at, ${columns})
           VALUES ($1, $2, 'default', $3, $4, 1, now(), ${values})`,
          [v7(), code, sellerId, typeId],
        ),
      ).rejects.toMatchObject({ code: '23001' });
    }
    await settle();
    expect(await rowsOf(sellerId)).toEqual(left);

    // The person starts again with the same address of mail and of the store.
    const fresh = await waitingSeller({ email, slug });
    expect(fresh.sellerId).not.toBe(sellerId);
  });

  it('never touches a seller that is approved, suspended, waiting, being decided or at work', async () => {
    const approved = await waitingSeller();
    await draftEverything(approved);
    await approve(approved);
    const suspended = await waitingSeller();
    await approve(suspended);
    await setState(suspended.sellerId, 'suspended');
    const waiting = await waitingSeller();
    // A decision began and identity has not answered; the pending revision is gone from the picture.
    const deciding = await waitingSeller();
    expect((await app.get(MyFileWithdraw).execute(deciding.context, {})).ok).toBe(true);
    await owner.query(
      `UPDATE sellers.seller_files
          SET decision_intent = 'reject-requested', decision_attempt_id = $3,
              decision_revision_id = $4, decision_intent_since = $5, version = version + 1
        WHERE market_id = $1 AND seller_id = $2`,
      [code, deciding.sellerId, v7(), deciding.revisionId, clock.now().toString()],
    );
    // Withdrawn, and at work on nothing but opening hours, or on nothing but a price.
    const working = await waitingSeller();
    expect((await app.get(MyFileWithdraw).execute(working.context, {})).ok).toBe(true);
    const pricing = await waitingSeller();
    await draftEverything(pricing);
    expect((await app.get(MyFileWithdraw).execute(pricing.context, {})).ok).toBe(true);
    // Or on nothing but a certificate, or a request for an issuer.
    const certifying = await waitingSeller();
    await draftCertificate(certifying);
    expect((await app.get(MyFileWithdraw).execute(certifying.context, {})).ok).toBe(true);
    const asking = await waitingSeller();
    await draftCertificate(asking);
    expect((await app.get(MyFileWithdraw).execute(asking.context, {})).ok).toBe(true);
    const all = [approved, suspended, waiting, deciding, working, pricing, certifying, asking];

    pass(3000);
    const at = clock.now().toString();
    await owner.query(
      `INSERT INTO sellers.store_hours (seller_id, market_id, tenant_id, version, hours_version, updated_at, updated_by_account_id)
       SELECT seller_id, market_id, tenant_id, 1, 1, $2, seller_id FROM sellers.seller_files WHERE seller_id = $1`,
      [working.sellerId, at],
    );
    await owner.query('UPDATE pricing.price_series SET created_at = $2 WHERE seller_id = $1', [
      pricing.sellerId,
      at,
    ]);
    await owner.query(
      'UPDATE certification.seller_certifications SET last_changed_at = $2 WHERE seller_id = $1',
      [certifying.sellerId, at],
    );
    await owner.query(
      `UPDATE certification.issuer_requests
          SET state = 'not-accepted', answer_reason_code = 'issuer-not-recognised', answered_at = $2,
              answered_by_account_id = id, version = 2 WHERE seller_id = $1`,
      [asking.sellerId, at],
    );
    const before = await Promise.all(all.map(({ sellerId }) => rowsOf(sellerId)));
    // Whatever identity says of them: the file itself keeps the approved, waiting and decided ones.
    for (const state of ['own', 'pending', 'rejected']) {
      if (state !== 'own') {
        for (const { sellerId } of [approved, suspended, waiting, deciding]) {
          await setState(sellerId, state);
        }
      }
      expect(await purge()).toMatchObject({ unfinished: 0, rejected: 0, failed: 0 });
    }
    await settle();
    expect(await Promise.all(all.map(({ sellerId }) => rowsOf(sellerId)))).toEqual(before);
  });

  it('is refused by the database for an approved, waiting or decided seller, and without the mark', async () => {
    const approved = await waitingSeller();
    const { offerId } = await draftEverything(approved);
    const certificateId = await draftCertificate(approved);
    const submissions = await reviewCertificate(approved.sellerId, certificateId, 'approved');
    await approve(approved);
    const waiting = await waitingSeller();
    const draft = await waitingSeller();
    await saveLists(approved.sellerId, approved.sellerId);
    expect((await app.get(MyFileWithdraw).execute(draft.context, {})).ok).toBe(true);
    const mark = (sellerId: string) =>
      `INSERT INTO sellers.purged_applications (seller_id, market_id, tenant_id, reason, purged_at)
       VALUES ('${sellerId}', '${code}', 'default', 'unfinished', now())`;
    const refused = { code: '23001' };
    for (const { sellerId } of [approved, waiting, { sellerId: v7() }]) {
      for (const client of [sql, owner]) {
        await expect(client.query(mark(sellerId))).rejects.toMatchObject(refused);
      }
    }

    const { rows: guarded } = await owner.query<{ name: string }>(
      `SELECT format('%I.%I', n.nspname, c.relname) AS name FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE t.tgname LIKE '%_delete_only_when_purged' ORDER BY 1`,
    );
    expect(guarded).toHaveLength(22);
    let met = 0;
    for (const { name } of guarded) {
      for (const { sellerId } of [approved, waiting, draft]) {
        const { rows } = await sql.query(`SELECT 1 FROM ${name} WHERE seller_id = $1`, [sellerId]);
        if (rows.length === 0) continue;
        met += 1;
        await expect(
          sql.query(`DELETE FROM ${name} WHERE seller_id = $1`, [sellerId]),
        ).rejects.toMatchObject(refused);
      }
    }
    expect(met).toBeGreaterThan(12);
    await expect(
      sql.query(
        `DELETE FROM pricing.regular_price_records r USING pricing.price_series s
          WHERE s.id = r.series_id AND s.seller_id = $1`,
        [approved.sellerId],
      ),
    ).rejects.toMatchObject(refused);
    for (const client of [sql, owner]) {
      await expect(
        client.query('DELETE FROM catalog.offer_history WHERE offer_id = $1', [offerId]),
      ).rejects.toMatchObject(refused);
    }
    // The rows of a submission, of its certificate and of a request, whatever they name.
    for (const [table, column] of [
      ['issuer_request_documents', 'seller_id'],
      ['seller_certification_submissions', 'seller_id'],
      ['seller_submission_documents', 'seller_id'],
      ['seller_certification_history', 'seller_certification_id'],
      ['seller_issuer_confirmations', 'submission_id'],
      ['seller_submission_answers', 'submission_id'],
      ['seller_submission_decisions', 'submission_id'],
      ['submission_review_checks', 'submission_id'],
      ['submission_scope_readings', 'submission_id'],
    ]) {
      for (const client of [sql, owner]) {
        await expect(
          client.query(`DELETE FROM certification.${table} WHERE ${column} = ANY($1::uuid[])`, [
            [approved.sellerId, certificateId, ...submissions],
          ]),
        ).rejects.toMatchObject(refused);
      }
    }
    // Another Market's mark opens nothing, and a mark is never taken back or moved.
    await expect(
      sql.query(mark(draft.sellerId).replace(`'${code}'`, `'${code === 'AU' ? 'ZZ' : 'AU'}'`)),
    ).rejects.toMatchObject(refused);
    for (const change of [
      'DELETE FROM sellers.purged_applications',
      `UPDATE sellers.purged_applications SET reason = 'rejected'`,
      'DELETE FROM pricing.purged_sellers',
      'DELETE FROM certification.purged_sellers',
      'DELETE FROM catalog.purged_sellers',
      'DELETE FROM legal.purged_sellers',
    ]) {
      await expect(sql.query(change)).rejects.toMatchObject({ code: '42501' });
    }

    // Without the mark of sellers the handlers of the other modules delete nothing either.
    const rows = await rowsOf(approved.sellerId);
    const { sellerId } = approved;
    expect(
      await app.get(PurgeSellerPrices).execute(system(), { sellerId, causeEventId: v7() }),
    ).toEqual({ ok: true, value: { code: 'not-purged' } });
    expect(
      await app.get(PurgeSellerCertificates).execute(system(), { sellerId, causeEventId: v7() }),
    ).toEqual({ ok: true, value: { code: 'not-purged' } });
    expect(
      (await app.get(PurgeSellerDrafts).execute(system(), { sellerId, causeEventId: v7() })).ok,
    ).toBe(true);
    await app.get(ErasePurgedSellerAcceptances).execute(system(), { sellerId });
    await app.get(ErasePurgedSellerAccess).execute(system(), { sellerId });
    expect(await rowsOf(sellerId)).toEqual(rows);

    // Catalog's own mark: refused while a product is a draft, and for an Offer that is not deleted, was
    // ever submitted or published, or stands on a platform product.
    const catalogMark = (id: string) =>
      sql.query(
        `INSERT INTO catalog.purged_sellers (seller_id, market_id, tenant_id, purged_at, cause_event_id)
         VALUES ($1, $2, 'default', now(), $3)`,
        [id, code, v7()],
      );
    await expect(catalogMark(sellerId)).rejects.toMatchObject(refused);
    const { rows: own } = await owner.query<{ product_id: string }>(
      'SELECT product_id FROM catalog.offers WHERE id = $1',
      [offerId],
    );
    for (const change of ['submitted_at', 'first_published_at', null]) {
      const other = v7();
      const offer = v7();
      await owner.query(newOffer, [offer, code, other, own[0]!.product_id]);
      await owner.query(
        change === null
          ? `UPDATE catalog.offers SET status = 'draft', deleted_at = NULL WHERE id = $1`
          : `UPDATE catalog.offers SET ${change} = now() WHERE id = $1`,
        [offer],
      );
      await expect(catalogMark(other)).rejects.toMatchObject(refused);
    }

    // Certification's own mark: refused once a certificate was approved, by its decision or its status.
    const certificationMark = (id: string) =>
      sql.query(
        `INSERT INTO certification.purged_sellers (seller_id, market_id, tenant_id, purged_at, cause_event_id)
         VALUES ($1, $2, 'default', now(), $3)`,
        [id, code, v7()],
      );
    await expect(certificationMark(sellerId)).rejects.toMatchObject(refused);
    await draftCertificate(draft);
    for (const status of ['approved', 'expired', 'revoked']) {
      await owner.query(
        'UPDATE certification.seller_certifications SET status = $2 WHERE seller_id = $1',
        [draft.sellerId, status],
      );
      await expect(certificationMark(draft.sellerId)).rejects.toMatchObject(refused);
    }

    // Pricing's own mark: refused once a price was measured against an earlier one, as after the approval.
    const { rows: series } = await owner.query<{ id: string; variant_id: string }>(
      'SELECT id, variant_id FROM pricing.price_series WHERE seller_id = $1',
      [sellerId],
    );
    const { currency } = (
      await http().get(`/pricing/seller/offers/${offerId}/prices`).set(approved.headers)
    ).body as { currency: string };
    const { rows: versions } = await owner.query<{ version: number }>(
      'SELECT version FROM pricing.price_series WHERE id = $1',
      [series[0]!.id],
    );
    const changed = await http()
      .put(`/pricing/seller/offers/${offerId}/variants/${series[0]!.variant_id}/regular-price`)
      .set(approved.headers)
      .send({ amount: '910', currency, expectedVersion: versions[0]!.version });
    expect(changed.status).toBe(200);
    await expect(
      sql.query(
        `INSERT INTO pricing.purged_sellers (seller_id, market_id, tenant_id, purged_at, cause_event_id)
         VALUES ($1, $2, 'default', now(), $3)`,
        [sellerId, code, v7()],
      ),
    ).rejects.toMatchObject(refused);
  });

  it('deletes no certificate of a purged seller that has an approved one, and reports it', async () => {
    const seller = await waitingSeller();
    const { sellerId, context } = seller;
    await draftCertificate(seller);
    expect((await app.get(MyFileWithdraw).execute(context, {})).ok).toBe(true);
    pass(200);
    // Cannot happen by the application: an approval needs an approved seller.
    const approvedStatus = (status: string) =>
      owner.query(
        'UPDATE certification.seller_certifications SET status = $2 WHERE seller_id = $1',
        [sellerId, status],
      );
    await approvedStatus('approved');
    expect(await purge()).toMatchObject({ failed: 0 });
    expect(await rowsOf(sellerId)).toHaveProperty(['sellers.seller_files']);
    await approvedStatus('draft');
    expect(await purge()).toMatchObject({ unfinished: 1, failed: 0 });
    await approvedStatus('approved');
    await settle();
    expect(await rowsOf(sellerId)).toMatchObject({
      'certification.seller_certifications': 1,
      'certification.issuer_requests': 1,
    });
    expect(
      await app.get(PurgeSellerCertificates).execute(system(), { sellerId, causeEventId: v7() }),
    ).toEqual({ ok: true, value: { code: 'beyond-draft' } });
  });

  it.each([
    'certification.seller_certifications',
    'certification.issuer_requests',
    'catalog.offers',
  ])(
    'a new row of %s and the purge wait for each other, and none is left behind',
    async (table) => {
      const [first, second] = [
        new Client({ connectionString: sellerPurgeTestDatabaseUrl() }),
        new Client({ connectionString: sellerPurgeTestDatabaseUrl() }),
      ];
      await Promise.all([first.connect(), second.connect()]);
      const [schema] = table.split('.');
      const { rows: products } = await owner.query<{ id: string }>(
        'SELECT id FROM catalog.products WHERE market_id = $1 LIMIT 1',
        [code],
      );
      const [columns, values] =
        table === 'certification.issuer_requests'
          ? ['typed_name_ciphertext, state', `'${ENVELOPE}', 'open'`]
          : ['status, status_changed_at, last_changed_at', `'draft', now(), now()`];
      const add = (client: Client, sellerId: string) =>
        table === 'catalog.offers'
          ? client.query(newOffer, [v7(), code, sellerId, products[0]!.id])
          : client.query(
              `INSERT INTO ${table}
                 (id, market_id, tenant_id, seller_id, type_id, version, created_at, ${columns})
               VALUES ($1, $2, 'default', $3, $4, 1, now(), ${values})`,
              [v7(), code, sellerId, typeId],
            );
      const mark = (client: Client, sellerId: string) =>
        client.query(
          `INSERT INTO ${schema}.purged_sellers (seller_id, market_id, tenant_id, purged_at, cause_event_id)
           VALUES ($1, $2, 'default', now(), $3)`,
          [sellerId, code, v7()],
        );
      /** Resolves once a connection waits for the lock of the sellers' marks. */
      const waits = async (client: Client) => {
        const { rows: own } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
        return async () => {
          for (;;) {
            const { rows } = await owner.query(
              `SELECT 1 FROM pg_locks WHERE pid = $1 AND locktype = 'advisory' AND NOT granted`,
              [own[0]!.pid],
            );
            if (rows.length > 0) return;
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
        };
      };
      try {
        const blocked = await waits(second);
        // The row first: the mark waits for it, and the statement after the mark sees it.
        const early = v7();
        await first.query('BEGIN');
        await add(first, early);
        await second.query('BEGIN');
        const marked = mark(second, early);
        await blocked();
        await first.query('COMMIT');
        await marked;
        const seen = await second.query(
          schema === 'catalog'
            ? `UPDATE ${table} SET seller_sku = 'erased' WHERE market_id = $1 AND seller_id = $2`
            : `DELETE FROM ${table} WHERE market_id = $1 AND seller_id = $2`,
          [code, early],
        );
        expect(seen.rowCount).toBe(1);
        await second.query('COMMIT');

        // The mark first: the row waits for it and is then refused.
        const late = v7();
        await first.query('BEGIN');
        await mark(first, late);
        const refused = expect(add(second, late)).rejects.toMatchObject({ code: '23001' });
        await blocked();
        await first.query('COMMIT');
        await refused;
      } finally {
        await Promise.all([first.end(), second.end()]);
      }
    },
  );

  it('has a reviewed answer for every table of sellers that names a seller', async () => {
    const { rows } = await owner.query<{ name: string }>(
      `SELECT DISTINCT c.table_name AS name FROM information_schema.columns c
         JOIN information_schema.tables t USING (table_schema, table_name)
        WHERE c.table_schema = 'sellers' AND c.column_name LIKE '%seller\\_id'
          AND t.table_type = 'BASE TABLE'
          AND NOT EXISTS (SELECT 1 FROM pg_trigger g
                           WHERE g.tgname = c.table_name || '_delete_only_when_purged')
        ORDER BY 1`,
    );
    // A new table gets the trigger and a delete in the purge, or a place in this list (data design 10.2).
    expect(rows.map((row) => row.name)).toEqual(WITHOUT_THE_TRIGGER);
  });

  it('lets the seller win when it acts between the selection and the deletion', async () => {
    const unitOfWork = app.get<UnitOfWork>(UNIT_OF_WORK, { strict: false });
    const abandoned = app.get<AbandonedApplicationStore>(ABANDONED_APPLICATION_STORE, {
      strict: false,
    });
    const seller = await waitingSeller();
    const { sellerId, context } = seller;
    expect((await app.get(MyFileWithdraw).execute(context, {})).ok).toBe(true);
    pass(200);
    const now = clock.now();
    const before = now.subtract({ hours: 24 * 180 });
    let held = false;
    const select = async () => {
      const page = await unitOfWork.run(market, async () =>
        ok(await abandoned.page(market, { before, now, evidenceHeld: held }, null, 100)),
      );
      return page.ok ? page.value.find((row) => row.sellerId === sellerId) : undefined;
    };
    const tryPurge = async (found: NonNullable<Awaited<ReturnType<typeof select>>>) => {
      const rows = await rowsOf(sellerId);
      const unit = await unitOfWork.run<void, 'kept'>(market, async () => {
        const purged = await abandoned.purge(market, found, 'unfinished', {
          ...{ before, now, evidenceHeld: held },
        });
        return purged === null ? { ok: false, error: 'kept' } : ok(undefined);
      });
      expect(unit).toEqual({ ok: false, error: 'kept' });
      expect(await rowsOf(sellerId)).toEqual(rows);
    };

    // Work that does not change the file: the check under the lock sees it.
    const found = (await select())!;
    await owner.query(
      `INSERT INTO sellers.store_hours (seller_id, market_id, tenant_id, version, hours_version, updated_at, updated_by_account_id)
       SELECT seller_id, market_id, tenant_id, 1, 1, $2, seller_id FROM sellers.seller_files WHERE seller_id = $1`,
      [sellerId, now.toString()],
    );
    await tryPurge(found);
    await owner.query('DELETE FROM sellers.store_hours WHERE seller_id = $1', [sellerId]);
    await askCulture(sellerId);
    await tryPurge(found);
    expect((await select())!.lastWorkAt.equals(now)).toBe(true);
    await owner.query('DELETE FROM sellers.seller_cultures WHERE seller_id = $1', [sellerId]);

    // GST evidence on legal hold: not selected, and refused when the hold came after the selection.
    const evidenceId = v7();
    await owner.query(
      `INSERT INTO sellers.tax_evidence_files (id, market_id, tenant_id, seller_id, object_key,
         data_key_envelope, stored_sha256, media_type, byte_size, uploaded_by, uploaded_at)
       SELECT $2, market_id, tenant_id, seller_id, $3, $4, decode(repeat('00', 32), 'hex'),
              'application/pdf', 10, seller_id, $5 FROM sellers.seller_files WHERE seller_id = $1`,
      [sellerId, evidenceId, `sellers/tax-evidence/${sellerId}/${evidenceId}`, ENVELOPE, T0],
    );
    const withEvidence = (await select())!;
    held = true;
    expect(await select()).toBeUndefined();
    await tryPurge(withEvidence);
    held = false;
    await owner.query('DELETE FROM sellers.tax_evidence_files WHERE id = $1', [evidenceId]);

    // A submission: the version of the selection is gone.
    const again = (await select())!;
    expect(
      (await app.get(MyFileSubmit).execute(context, { agreed: AGREED, origin: ORIGIN })).ok,
    ).toBe(true);
    await tryPurge(again);
    expect(await select()).toBeUndefined();
  });

  it('counts a culture request and what identity knows as work, then purges', async () => {
    const { sellerId, context } = await waitingSeller();
    expect((await app.get(MyFileWithdraw).execute(context, {})).ok).toBe(true);
    pass(200);
    const now = clock.now().toString();
    const purged = async () => {
      expect(await purge()).toMatchObject({ failed: 0 });
      const { rows } = await sql.query(
        'SELECT 1 FROM sellers.purged_applications WHERE seller_id = $1',
        [sellerId],
      );
      return rows.length === 1;
    };
    await askCulture(sellerId);
    expect(await purged()).toBe(false);
    // An old request goes with the file.
    await owner.query(`UPDATE sellers.seller_cultures SET requested_at = $2 WHERE seller_id = $1`, [
      sellerId,
      T0,
    ]);
    // A new application after a rejection, whose file did not change; then a member that joined.
    for (const [table, column] of [
      ['seller_access', 'state_changed_at'],
      ['seller_memberships', 'created_at'],
    ] as const) {
      const { rows } = await owner.query<{ was: string }>(
        `SELECT ${column}::text AS was FROM identity.${table} WHERE seller_id = $1`,
        [sellerId],
      );
      const set = (at: string) =>
        owner.query(`UPDATE identity.${table} SET ${column} = $2 WHERE seller_id = $1`, [
          sellerId,
          at,
        ]);
      await set(now);
      expect(await purged()).toBe(false);
      await set(rows[0]!.was);
    }
    const invitation = v7();
    await owner.query(
      `INSERT INTO identity.invitations (id, market_id, tenant_id, kind, role_id, seller_id, state, decided_at, version, created_at)
       VALUES ($1, $2, 'default', 'seller-owner', $1, $3, 'revoked', $4, 1, $4)`,
      [invitation, code, sellerId, now],
    );
    expect(await purged()).toBe(false);
    await owner.query('DELETE FROM identity.invitations WHERE id = $1', [invitation]);
    // One more application that an admin allowed (R-7).
    await owner.query(
      `INSERT INTO identity.reapply_allowances (id, market_id, tenant_id, seller_id, reason_ciphertext, allowed_by_account_id, allowed_at)
       VALUES ($1, $2, 'default', $3, 'sealed', $1, $4)`,
      [invitation, code, sellerId, now],
    );
    expect(await purged()).toBe(false);
    await owner.query('DELETE FROM identity.reapply_allowances WHERE id = $1', [invitation]);
    expect(await purged()).toBe(true);
    await settle();
  });

  it('one of a submission and the purge at the same moment wins, never both', async () => {
    const seller = await waitingSeller();
    const { sellerId, context } = seller;
    expect((await app.get(MyFileWithdraw).execute(context, {})).ok).toBe(true);
    pass(200);
    const [, sent] = await Promise.all([
      purge(),
      app
        .get(MyFileSubmit)
        .execute(context, { agreed: AGREED, origin: ORIGIN })
        .then(
          (result) => result.ok,
          () => false,
        ),
    ]);
    await settle();
    const { rows } = await sql.query(
      `SELECT (SELECT count(*)::int FROM sellers.seller_files WHERE seller_id = $1) AS files,
              (SELECT count(*)::int FROM sellers.purged_applications WHERE seller_id = $1) AS purged,
              (SELECT count(*)::int FROM sellers.business_file_revisions
                WHERE seller_id = $1 AND status = 'pending') AS pending`,
      [sellerId],
    );
    expect(rows).toEqual([{ files: Number(sent), purged: Number(!sent), pending: Number(sent) }]);
  });

  it.each(['hours', 'profile'] as const)(
    'one of a save of the %s and the purge at the same moment wins, never both',
    async (what) => {
      const seller = await waitingSeller();
      const { sellerId, context } = seller;
      await draftEverything(seller);
      expect((await app.get(MyFileWithdraw).execute(context, {})).ok).toBe(true);
      // A save of the profile adds a revision; one of the hours raises the version of their row.
      const [table, column] =
        what === 'hours'
          ? (['store_hours', 'version'] as const)
          : (['store_profile_revisions', 'revision_no'] as const);
      const versionOf = async () => {
        const { rows } = await owner.query<{ version: number }>(
          `SELECT max(${column}) AS version FROM sellers.${table} WHERE seller_id = $1`,
          [sellerId],
        );
        return rows[0]!.version;
      };
      const save = (expectedVersion: number, no: number) =>
        what === 'hours'
          ? app.get(StoreHoursSave).execute(context, {
              expectedVersion,
              week: [{ startDay: no, startMinute: 600, lengthMinutes: 480 }],
              specialDays: [],
            })
          : app.get(StoreProfileSave).execute(context, {
              expectedVersion,
              about: { [code === 'AU' ? 'en' : 'ja']: `We bake ${no} breads.` },
            });
      // Without the purge beside it this seller's save is accepted.
      expect(await save(await versionOf(), 2)).toMatchObject({ ok: true });
      pass(200);
      const expectedVersion = await versionOf();
      const [, saved] = await Promise.all([
        purge(),
        save(expectedVersion, 3).then(
          (result) => result.ok,
          () => false,
        ),
      ]);
      await settle();
      const { rows } = await sql.query(
        `SELECT (SELECT count(*)::int FROM sellers.seller_files WHERE seller_id = $1) AS files,
                (SELECT count(*)::int FROM sellers.purged_applications WHERE seller_id = $1) AS purged,
                (SELECT count(*)::int FROM sellers.${table}
                  WHERE seller_id = $1 AND ${column} = $2) AS saved`,
        [sellerId, expectedVersion + 1],
      );
      expect(rows).toEqual([
        { files: Number(saved), purged: Number(!saved), saved: Number(saved) },
      ]);
    },
  );

  it('keeps a rejected application for its own, longer period', async () => {
    const { sellerId, revisionId, slug } = await waitingSeller();
    expect(
      await app.get(ReviewReject).execute(admin(), { sellerId, revisionId, reason: 'No' }),
    ).toMatchObject({ ok: true });
    await settle();
    pass(364);
    expect(await purge()).toMatchObject({ rejected: 0 });
    pass(2);
    expect(await purge()).toMatchObject({ rejected: 1, failed: 0 });
    // Its access is not erased yet, and identity gives it nothing more all the same.
    const unknown = { ok: false, error: { code: 'seller.unknown' } };
    expect(
      await app.get(AllowSellerReapply).execute(admin(), { sellerId, reason: 'Late' }),
    ).toEqual(unknown);
    expect(
      await app.get(InviteSeller).execute(admin(), {
        email: 'late@example.com',
        displayName: 'Late Owner',
        sellerId,
        origin: 'test',
      }),
    ).toEqual(unknown);
    await settle();
    const left = await rowsOf(sellerId);
    expect(Object.keys(left).filter((name) => !name.startsWith('identity.'))).toEqual([
      'catalog.purged_sellers',
      'certification.purged_sellers',
      'legal.purged_sellers',
      'pricing.purged_sellers',
      'sellers.purged_applications',
    ]);
    const { rows } = await sql.query('SELECT 1 FROM sellers.shop_slugs WHERE slug = $1', [slug]);
    expect(rows).toEqual([]);
  });
});
