import { randomBytes, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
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
import { RejectSellerAccess } from '../../src/modules/identity/application/use-cases/reject-seller-access.use-case';
import { SeedRoles } from '../../src/modules/identity/application/use-cases/seed-roles.use-case';
import { decodeBase32Secret } from '../../src/modules/identity/domain/otpauth';
import { TOTP } from '../../src/modules/identity/domain/totp';
import { hotp } from '../../src/modules/identity/infrastructure/second-factor/totp';
import { MyFileWithdraw } from '../../src/modules/sellers/application/use-cases/my-file-withdraw.use-case';
import {
  MARKET_HOURS_SOURCE,
  type MarketHours,
} from '../../src/modules/sellers/application/ports/market-hours';
import { SELLERS_FACADE, type SellersFacade } from '../../src/modules/sellers/contracts';
import { weekOfBusinessHours } from '../../src/modules/sellers/domain/store-schedule';
import { REVIEWER_NOTIFIER } from '../../src/modules/sellers/application/ports/reviewer-notifier';
import {
  SERVICE_AREAS,
  type ServiceAreas,
} from '../../src/modules/sellers/application/ports/seller-market-formats';
import { BUSINESS_REGISTER_LOOKUPS } from '../../src/modules/sellers/application/ports/business-register-lookup';
import { REGISTER_LOOKUP_POLICY } from '../../src/modules/sellers/application/ports/register-lookup-policy';
import { abnScheme } from '../../src/modules/sellers/infrastructure/identifier-schemes/abn';
import { zzCorpNoScheme } from '../../src/modules/sellers/infrastructure/identifier-schemes/zz-corp-no';
import { MyFileSaveAddress } from '../../src/modules/sellers/application/use-cases/my-file-save-address.use-case';
import { MyFileSaveGeneral } from '../../src/modules/sellers/application/use-cases/my-file-save-general.use-case';
import { MyFileSaveIdentifier } from '../../src/modules/sellers/application/use-cases/my-file-save-identifier.use-case';
import { MyFileSaveSlug } from '../../src/modules/sellers/application/use-cases/my-file-save-slug.use-case';
import { MyFileSaveTaxRegistration } from '../../src/modules/sellers/application/use-cases/my-file-save-tax-registration.use-case';
import { LEGAL_PAGE_VERSIONS } from '../../src/modules/legal';
import { MyFileSubmit } from '../../src/modules/sellers/application/use-cases/my-file-submit.use-case';
import { ReviewApprove } from '../../src/modules/sellers/application/use-cases/review-approve.use-case';
import { ReviewRecordManualCheck } from '../../src/modules/sellers/application/use-cases/review-record-manual-check.use-case';
import { LateBoundStoreTextClaimCheck } from '../../src/modules/sellers/infrastructure/late-bound-store-text-claim-check';
import { MarketConfigRegisterLookups } from '../../src/modules/sellers/infrastructure/register-lookups';
import {
  FAKE_REGISTER_ADAPTER,
  FakeRegisterLookup,
} from '../../src/modules/sellers/infrastructure/register-lookups/fake';
import { OUTBOX_RELAY, type OutboxRelay } from '../../src/platform/events/event-bus';
import { EVENT_DISPATCHER, type EventDispatcher } from '../../src/platform/events/event-delivery';
import {
  MAIL_TRANSPORT,
  type MailMessage,
  type MailTransport,
} from '../../src/platform/mail/mail-transport';
import { MemoryObjectStore } from '../../src/platform/storage/disk-object-store';
import { OBJECT_STORE } from '../../src/platform/storage/object-store';
import { FakeNotifier } from '../support/sellers-submit-fakes';
import { FixedRegisterLookupPolicy, validIdentifiers } from '../support/sellers-register-fakes';
import { createTestApp } from '../support/test-app';
import { panelHeaders, TEST_MARKETS } from '../support/test-config';
import { marketOf } from './persistence-support';
import { storeProfileOwnerTestDatabaseUrl, storeProfileTestDatabaseUrl } from './test-database';
import { AGREED, PublishedSellerTerms } from '../support/seller-agreement';

/** A version 7 UUID: catalog reads activity ids only in that form. */
const v7 = (): string => uuidV7(Date.now(), randomBytes(10));

// The seller's store profile end to end on PostgreSQL (sellers slice 12 part 2), for both Market
// fixtures: the whole application over HTTP, real identity, real authorisation, real certification
// claim vocabulary and real repositories (only the mail transport, the reviewer notifier, the
// register and the object store are test doubles). One approved seller saves the About text,
// uploads a logo, reads their own image, is seen on the public store page and image route,
// replaces the logo (the old public image is gone at once) and removes it. The Hassan H3 wiring is
// proved here too: with the real `SellerStoreProfileModule` a text holding a seeded claim term is
// refused as `about.<locale>` `claim-term`, and an application where the binding never happened
// refuses the save (fail closed). Runs on its own copy of the run database (global-setup.ts).

const PASSWORD = 'correct horse battery staple';
const TOKEN_IN_URL = /#(ml1_[A-Za-z0-9_-]{43})$/m;
const ORIGIN = '203.0.113.7';
const T0 = '2026-10-08T00:00:00Z';

/** One published claim term per Market, in its default locale: never valid in the other Market. */
const CLAIM_TERM = { AU: 'ausealed', ZZ: 'zzsealed' } as const;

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

const png = (width: number, height: number, background = '#1a7a5a') =>
  sharp({ create: { width, height, channels: 3, background } })
    .png()
    .toBuffer();

describe.each(TEST_MARKETS)('store profile over HTTP on PostgreSQL in market %s', (code) => {
  const market = marketOf(code);
  const otherCode = code === 'AU' ? 'ZZ' : 'AU';
  const clock = new FixedClock(Temporal.Instant.from(T0));
  const transport = new CapturingTransport();
  const ids = new SequenceIdGenerator(clock);
  const registerPolicy = new FixedRegisterLookupPolicy();
  const areas: ServiceAreas = {
    areaFor: () => Promise.resolve({ code: 'test-area', sellerOnboardingEnabled: true }),
    lookup: () => Promise.resolve(() => ({ code: 'test-area', sellerOnboardingEnabled: true })),
  };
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
  const publicHeaders = { 'x-market-id': code };

  beforeAll(async () => {
    sql = new Client({ connectionString: storeProfileTestDatabaseUrl() });
    await sql.connect();
    owner = new Client({ connectionString: storeProfileOwnerTestDatabaseUrl() });
    await owner.connect();
    await seedClaimTerm();
  });
  afterAll(async () => {
    await sql.end();
    await owner.end();
  });

  /** Publishes a vocabulary of one claim term in this Market's default locale (as the seed would). */
  async function seedClaimTerm(): Promise<void> {
    const typeId = randomUUID();
    const revisionId = randomUUID();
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
        'UPDATE certification.certification_types SET published_revision_id = $1 WHERE id = $2',
        [revisionId, typeId],
      );
      await owner.query('COMMIT');
    } catch (error) {
      await owner.query('ROLLBACK');
      throw error;
    }
  }

  async function boot(drafting: 'on' | 'off' = 'off'): Promise<void> {
    logs = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
    registerPolicy.set(code, { kind: 'none' });
    store = new MemoryObjectStore();
    ({ app } = await createTestApp({
      env: {
        DATABASE_URL: storeProfileTestDatabaseUrl(),
        SELLER_DRAFTING_BEFORE_APPROVAL: drafting,
      },
      panelOrigins: true,
      override: (builder) =>
        builder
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
    // Every application of this file signs its sellers up from one address: each starts with the
    // whole sign-up allowance, so one part cannot use up another's.
    await owner.query('DELETE FROM identity.sign_in_throttles WHERE market_id = $1', [code]);
    relay = app.get<OutboxRelay>(OUTBOX_RELAY);
    dispatcher = app.get<EventDispatcher>(EVENT_DISPATCHER);
    await app
      .get(SeedRoles)
      .execute(testCallContext(market, 'system', `db-profile-${randomUUID()}`), {});
    reviewer = await newReviewer();
  }

  async function shutdown(): Promise<void> {
    await app.close();
    logs.forEach((spy) => spy.mockRestore());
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
    const email = `reviewer.${id}@profile.example`;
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
      `db-profile-${randomUUID()}`,
    );

  async function signUpSeller(): Promise<{
    sellerId: Id<'Seller'>;
    headers: Record<string, string>;
  }> {
    const email = `Seller.Owner+${randomUUID()}@Example.com`;
    const post = (path: string, body: object) =>
      http()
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
    const { rows } = await sql.query<{ seller_id: string; account_id: string }>(
      `SELECT m.seller_id, m.account_id FROM identity.seller_memberships m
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

  /** A seller whose file is complete and was sent, waiting for the reviewer. */
  async function waitingSeller(): Promise<{
    sellerId: Id<'Seller'>;
    headers: Record<string, string>;
    slug: string;
    revisionId: string;
    context: CallContext;
  }> {
    const { sellerId, headers } = await signUpSeller();
    await owner.query(
      `UPDATE identity.seller_access SET state = 'pending' WHERE market_id = $1 AND seller_id = $2`,
      [code, sellerId],
    );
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
      `db-profile-${randomUUID()}`,
    );
    const slug = `shop-${randomUUID().slice(0, 8)}`;
    // The mandatory choice of activities (plain ids, no foreign key).
    await owner.query(
      `INSERT INTO sellers.seller_activity_requests
         (market_id, tenant_id, seller_id, main_activity_id, extra_activity_ids, requested_by, requested_at)
       SELECT market_id, tenant_id, seller_id, $3::uuid, '{}', $4::uuid, now()
         FROM sellers.seller_files WHERE market_id = $1 AND seller_id = $2`,
      [code, sellerId, v7(), randomUUID()],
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
    return { sellerId, headers, slug, revisionId: revisions[0]!.id, context };
  }

  /** A seller whose file is complete, submitted and approved by a reviewer: a store that sells. */
  async function approvedSeller() {
    const seller = await waitingSeller();
    await approve(seller);
    return seller;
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

  const imageBody = async (width: number, height: number, background?: string) => ({
    data: (await png(width, height, background)).toString('base64'),
  });

  // ADR-0071 decision 2: what a waiting seller may prepare, with the real gate and real identity.
  describe('before the approval', () => {
    const HOURS = {
      expectedVersion: 0,
      week: [{ startDay: 1, startMinute: 600, lengthMinutes: 480 }],
      specialDays: [],
    };
    const PAGES = ['/sellers/store-profile', '/sellers/store-hours'];
    const get = (route: string, headers: Record<string, string>) => http().get(route).set(headers);
    const put = (route: string, headers: Record<string, string>, body: object) =>
      http().put(route).set(headers).send(body);
    const setState = async (sellerId: string, state: 'pending' | 'rejected' | 'suspended') => {
      await owner.query(
        `UPDATE identity.seller_access SET state = $3 WHERE market_id = $1 AND seller_id = $2`,
        [code, sellerId, state],
      );
    };
    const notApproved = (state: string) => ({
      status: 403,
      body: { code: 'access.seller-not-approved', details: { state } },
    });

    describe('with drafting on', () => {
      beforeAll(() => boot('on'));
      afterAll(shutdown);

      it('saves hours, text and logo that nobody else sees, and that show after the approval', async () => {
        const seller = await waitingSeller();
        const { sellerId, headers, slug, context } = seller;
        const facade = app.get<SellersFacade>(SELLERS_FACADE);
        expect(await facade.draftingEligibility(context)).toBe('drafting');

        const empty = await get('/sellers/store-profile', headers);
        expect(empty).toMatchObject({ status: 200, body: { version: 0, logo: null } });
        const { defaultLocale } = empty.body as { defaultLocale: string };
        const saved = await put('/sellers/store-profile', headers, {
          expectedVersion: 0,
          about: { [defaultLocale]: 'We bake bread.' },
          logo: await imageBody(300, 300),
        });
        expect(saved).toMatchObject({ status: 200, body: { version: 1, banner: null } });
        const { id: logoId } = (saved.body as { logo: { id: string } }).logo;
        expect((await get(`/sellers/store-profile/images/${logoId}/small`, headers)).status).toBe(
          200,
        );
        const hours = await put('/sellers/store-hours', headers, HOURS);
        expect(hours).toMatchObject({ status: 200, body: { version: 1, week: HOURS.week } });

        // Nothing is public, and nothing says that it may sell.
        for (const route of [
          `/sellers/stores/${slug}`,
          `/sellers/stores/${slug}/images/${logoId}/small`,
        ]) {
          const waiting = await get(route, publicHeaders);
          const unknown = await get(route.replace(slug, 'no-such-store'), publicHeaders);
          expect(waiting.status).toBe(404);
          expect(waiting.body).toEqual(unknown.body);
        }
        const list = await get('/sellers/stores', publicHeaders);
        expect(JSON.stringify(list.body)).not.toContain(slug);
        expect(await facade.sellingEligibility(context, [sellerId])).toEqual({
          ok: true,
          value: new Map([[sellerId, { eligible: false, approved: false }]]),
        });
        expect(await facade.storeSchedulesOf(context, [sellerId])).toEqual({
          ok: true,
          value: new Map([[sellerId, { kind: 'no-approved-seller' }]]),
        });

        // The banner and every other page of the store stay closed.
        const banner = await imageBody(1200, 300);
        expect(await put('/sellers/store-profile/banner', headers, banner)).toMatchObject(
          notApproved('pending'),
        );
        expect(
          await put('/sellers/store-profile', headers, {
            expectedVersion: 1,
            about: {},
            banner,
          }),
        ).toMatchObject(notApproved('pending'));
        for (const route of ['/sellers/store-settings', '/sellers/store-profile/history']) {
          expect(await get(route, headers)).toMatchObject(notApproved('pending'));
        }
        expect(
          await put('/sellers/store-profile/about', headers, { expectedVersion: 1, about: {} }),
        ).toMatchObject(notApproved('pending'));

        await approve(seller);
        expect(await facade.draftingEligibility(context)).toBe('approved');
        const page = await get(`/sellers/stores/${slug}`, publicHeaders);
        expect(page).toMatchObject({
          status: 200,
          body: { about: 'We bake bread.', logo: { id: logoId } },
        });
        expect(await get('/sellers/store-hours', headers)).toMatchObject({
          status: 200,
          body: { version: 1, week: HOURS.week },
        });
      });

      it('stays open after a withdrawal, and is closed when never sent, rejected or suspended', async () => {
        const unsent = await signUpSeller();
        await setState(unsent.sellerId, 'pending');
        for (const page of PAGES) {
          expect(await get(page, unsent.headers)).toMatchObject(notApproved('pending'));
        }

        const { sellerId, headers, context } = await waitingSeller();
        expect(await app.get(MyFileWithdraw).execute(context, {})).toMatchObject({ ok: true });
        for (const page of PAGES) expect((await get(page, headers)).status).toBe(200);

        await setState(sellerId, 'rejected');
        const facade = app.get<SellersFacade>(SELLERS_FACADE);
        expect(await facade.draftingEligibility(context)).toBe('closed');
        for (const page of PAGES) {
          expect(await get(page, headers)).toMatchObject(notApproved('rejected'));
        }
        expect(await put('/sellers/store-hours', headers, HOURS)).toMatchObject(
          notApproved('rejected'),
        );
        // A suspension ends the seller's sessions, so nothing answers at all.
        await setState(sellerId, 'suspended');
        expect(await facade.draftingEligibility(context)).toBe('closed');
        for (const page of PAGES) expect((await get(page, headers)).status).toBe(401);
      });
    });

    // PR 3.1b: the catalog's side of the same contract. Its own application, for the sign-up allowance.
    describe('product drafts', () => {
      const CAP = { AU: 20, ZZ: 2 }[code];
      const post = (route: string, headers: Record<string, string>, body: object) =>
        http().post(route).set(headers).send(body);
      const del = (route: string, headers: Record<string, string>) =>
        http().delete(route).set(headers);
      const PRODUCTS = '/catalog/seller/products';
      const form = (sellerSku: string) => ({
        typeCode: 'simple',
        sellerSku,
        conditionCode: 'new',
        description: {},
      });

      beforeAll(async () => {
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
      });
      afterEach(shutdown);

      it('lets a waiting seller create, edit, list, photograph and delete its drafts, and no more', async () => {
        await boot('on');
        const seller = await waitingSeller();
        const { headers } = seller;
        const options = await get(`${PRODUCTS}/options`, headers);
        expect(options).toMatchObject({
          status: 200,
          body: { beforeApproval: { products: 0, maxProducts: CAP } },
        });
        const locale = (options.body as { locales: { default: string } }).locales.default;

        const created = await post(PRODUCTS, headers, form('SKU-1'));
        expect(created.status).toBe(201);
        const { productId, offerId, variantIds } = created.body as {
          productId: string;
          offerId: string;
          variantIds: string[];
        };
        const own = `${PRODUCTS}/${productId}`;
        const saved = await put(`${own}/draft`, headers, {
          content: { texts: { [locale]: { name: 'Sourdough loaf' } } },
          variantIds,
        });
        expect(saved).toMatchObject({ status: 200, body: { refusedFields: [] } });
        const uploaded = await post(`${own}/images`, headers, await imageBody(600, 400));
        expect(uploaded.status).toBe(201);
        const { imageId } = uploaded.body as { imageId: string };
        expect(await get(own, headers)).toMatchObject({ status: 200, body: { status: 'draft' } });
        expect(await get(PRODUCTS, headers)).toMatchObject({
          status: 200,
          body: { items: [{ productId, draftName: 'Sourdough loaf' }] },
        });

        // Its price, only through pricing: as often as the seller likes, and nobody reviews it (3.1c).
        const prices = `/pricing/seller/offers/${offerId}/prices`;
        const regular = `/pricing/seller/offers/${offerId}/variants/${variantIds[0]!}/regular-price`;
        const unpriced = await get(prices, headers);
        expect(unpriced).toMatchObject({
          status: 200,
          body: { variants: [{ variantId: variantIds[0], seriesVersion: null, inForce: null }] },
        });
        const { currency } = unpriced.body as { currency: string };
        let expectedVersion: number | null = null;
        for (const amount of ['100', '90000']) {
          const priced = await put(regular, headers, { amount, currency, expectedVersion });
          expect(priced).toMatchObject({ status: 200, body: { status: 'accepted' } });
          expectedVersion = (priced.body as { seriesVersion: number }).seriesVersion;
        }
        expect(await get(prices, headers)).toMatchObject({
          body: { variants: [{ seriesVersion: expectedVersion, inForce: { amount: '90000' } }] },
        });
        const { rows: told } = await owner.query<{ type: string }>(
          `SELECT DISTINCT type FROM pricing.outbox WHERE payload->>'offerId' = $1`,
          [offerId],
        );
        expect(told).toEqual([{ type: 'pricing.effective-price-changed.v1' }]);

        // What needs an approved seller stays closed.
        for (const refused of [
          await post(`${own}/submit`, headers, { replacePending: false }),
          await put(`${own}/own-brand`, headers, { ownBrand: true }),
          await post(`/catalog/seller/offers/${offerId}/submit`, headers, {}),
          await del(`/catalog/seller/offers/${offerId}`, headers),
          await get(`/pricing/seller/offer-prices?offerIds=${offerId}`, headers),
          await get(`/pricing/seller/offers/${offerId}/typical-prices`, headers),
          await put(regular.replace('regular-price', 'special-price'), headers, {
            amount: '50',
            currency,
            endsAt: '2099-01-01T00:00:00Z',
            expectedVersion,
          }),
          await put(regular.replace('regular-price', 'cost'), headers, {
            cost: { amount: '50', currency },
            expectedVersion: null,
          }),
        ]) {
          expect(refused).toMatchObject({
            status: 403,
            body: { code: 'access.seller-not-approved' },
          });
        }
        // Nobody else finds it: not another waiting seller, not the public, not the review queue.
        const other = await waitingSeller();
        for (const missing of [
          await get(own, other.headers),
          await del(own, other.headers),
          await put(`${own}/draft`, other.headers, { content: {}, variantIds }),
          await get(`${own}/images/${imageId}/thumb`, other.headers),
          await get(prices, other.headers),
          await put(regular, other.headers, { amount: '1', currency, expectedVersion }),
        ]) {
          expect(missing.status).toBe(404);
        }
        expect(JSON.stringify((await get(PRODUCTS, other.headers)).body)).not.toContain(productId);
        for (const route of [
          `/search/product-detail/${productId}`,
          `/catalog/products/${productId}/images/${imageId}/thumb`,
        ]) {
          expect((await get(route, publicHeaders)).status).toBe(404);
        }
        const { rows } = await owner.query<{ status: string; pending: string | null }>(
          'SELECT status, pending_revision_id AS pending FROM catalog.products WHERE id = $1',
          [productId],
        );
        expect(rows).toEqual([{ status: 'draft', pending: null }]);

        // The Market's cap, counted by the server; a deleted draft gives its place back.
        for (let index = 2; index <= CAP; index += 1) {
          expect((await post(PRODUCTS, headers, form(`SKU-${index}`))).status).toBe(201);
        }
        const beyond = await post(PRODUCTS, headers, form('SKU-MORE'));
        expect(beyond).toMatchObject({
          status: 409,
          body: { code: 'product.before-approval-limit', details: { max: CAP } },
        });
        expect((await del(`${own}/images/${imageId}`, headers)).status).toBeLessThan(300);
        expect((await del(own, headers)).status).toBe(200);
        expect((await get(own, headers)).status).toBe(404);
        expect((await post(PRODUCTS, headers, form('SKU-1'))).status).toBe(201);

        // The approval ends the limit and keeps the drafts.
        await approve(seller);
        expect(await get(`${PRODUCTS}/options`, headers)).toMatchObject({
          status: 200,
          body: { beforeApproval: null },
        });
        expect((await post(PRODUCTS, headers, form('SKU-MORE'))).status).toBe(201);
      });

      it('is open after a withdrawal, and closed when never sent, rejected or suspended', async () => {
        await boot('on');
        const closed = async (headers: Record<string, string>, productId: string) => {
          for (const refused of [
            await post(PRODUCTS, headers, form(`SKU-${randomUUID().slice(0, 8)}`)),
            await put(`${PRODUCTS}/${productId}/draft`, headers, { content: {}, variantIds: [] }),
            await post(`${PRODUCTS}/${productId}/images`, headers, await imageBody(600, 400)),
            await del(`${PRODUCTS}/${productId}/images/${v7()}`, headers),
            await del(`${PRODUCTS}/${productId}`, headers),
            await get(`/pricing/seller/offers/${v7()}/prices`, headers),
            await put(`/pricing/seller/offers/${v7()}/variants/${v7()}/regular-price`, headers, {
              amount: '100',
              currency: { AU: 'AUD', ZZ: 'JPY' }[code],
              expectedVersion: null,
            }),
          ]) {
            expect(refused).toMatchObject({ status: 403, body: { code: 'seller.not-eligible' } });
          }
        };
        const unsent = await signUpSeller();
        await setState(unsent.sellerId, 'pending');
        await closed(unsent.headers, v7());

        const { sellerId, headers, context } = await waitingSeller();
        expect(await app.get(MyFileWithdraw).execute(context, {})).toMatchObject({ ok: true });
        const created = await post(PRODUCTS, headers, form('SKU-1'));
        expect(created.status).toBe(201);
        const { productId } = created.body as { productId: string };

        await setState(sellerId, 'rejected');
        await closed(headers, productId);
        expect(await get(`${PRODUCTS}/options`, headers)).toMatchObject({
          body: { beforeApproval: null },
        });
        // The rejection keeps the draft for the seller, readable and unchanged.
        expect(await get(`${PRODUCTS}/${productId}`, headers)).toMatchObject({ status: 200 });
        await setState(sellerId, 'suspended');
        expect((await post(PRODUCTS, headers, form('SKU-2'))).status).toBe(401);
      });

      it('is closed to a waiting seller with the switch off, as in every deployed environment', async () => {
        await boot();
        const { headers } = await waitingSeller();
        expect(await post(PRODUCTS, headers, form('SKU-1'))).toMatchObject({
          status: 403,
          body: { code: 'seller.not-eligible' },
        });
        expect(await get(`${PRODUCTS}/options`, headers)).toMatchObject({
          body: { beforeApproval: null },
        });
      });
    });

    // Its own application: a Market's sign-up allowance of one address is small.
    describe('two-step sign-in', () => {
      beforeAll(() => boot());
      afterAll(shutdown);

      it("a rejection ends an open two-step enrolment: the app's right code is refused", async () => {
        const post = (route: string, headers: Record<string, string>, body: object) =>
          http().post(`/identity/seller/second-factor/${route}`).set(headers).send(body);
        const factorsOf = async (accountId: string) =>
          (
            await sql.query<{ state: string }>(
              'SELECT state FROM identity.second_factors WHERE account_id = $1',
              [accountId],
            )
          ).rows.map((row) => row.state);
        const start = async () => {
          const seller = await waitingSeller();
          const started = await post('enrolment', seller.headers, { password: PASSWORD });
          expect(started.status).toBe(200);
          const { challengeToken, secret } = started.body as Record<string, string>;
          const { actor } = seller.context;
          if (actor.kind !== 'authenticated') throw new Error('a signed-in seller');
          const confirm = () =>
            post(
              'enrolment/confirm',
              { 'x-market-id': code, ...panelHeaders(code, 'seller') },
              {
                challengeToken,
                code: hotp(
                  decodeBase32Secret(secret!)!,
                  Math.floor(Date.now() / 1000 / TOTP.periodSeconds),
                ),
              },
            );
          return { sellerId: seller.sellerId, accountId: actor.accountId, confirm };
        };

        // The same steps without a decision work, so the refusal below is the decision's.
        const waiting = await start();
        expect((await waiting.confirm()).status).toBe(200);
        expect(await factorsOf(waiting.accountId)).toEqual(['active']);

        const rejected = await start();
        expect(
          await app.get(RejectSellerAccess).execute(admin(), {
            sellerId: rejected.sellerId,
            reason: 'The documents do not match.',
            basisId: null,
          }),
        ).toMatchObject({ ok: true });
        const refused = await rejected.confirm();
        expect([refused.status, refused.body]).toMatchObject([400, { code: 'challenge.rejected' }]);
        expect(await factorsOf(rejected.accountId)).not.toContain('active');
      });
    });

    describe('with drafting off, as in every deployed environment', () => {
      beforeAll(() => boot());
      afterAll(shutdown);

      it('keeps both pages closed to a waiting seller', async () => {
        const { headers, context } = await waitingSeller();
        expect(await app.get<SellersFacade>(SELLERS_FACADE).draftingEligibility(context)).toBe(
          'closed',
        );
        for (const page of PAGES) {
          expect(await get(page, headers)).toMatchObject(notApproved('pending'));
        }
        expect(await put('/sellers/store-hours', headers, HOURS)).toMatchObject(
          notApproved('pending'),
        );
      });
    });
  });

  describe('with the claim check bound (the real application)', () => {
    beforeAll(() => boot());
    afterAll(shutdown);

    it('runs the whole flow: About, logo, own image, public page, replace, remove', async () => {
      const { sellerId, headers, slug } = await approvedSeller();
      const text = 'Family bakery.\nWe bake bread and cakes every morning.';

      // An empty profile: version 0, no images, the limits and the Market locales.
      const empty = await http().get('/sellers/store-profile').set(headers);
      expect(empty.status).toBe(200);
      expect(empty.headers['cache-control']).toBe('no-store');
      const { defaultLocale, locales } = empty.body as { defaultLocale: string; locales: string[] };
      expect(empty.body).toMatchObject({ version: 0, logo: null, banner: null });
      expect(locales).toContain(defaultLocale);

      // The About text: saved at once as version 1; a second save with the old version is stale.
      const saved = await http()
        .put('/sellers/store-profile/about')
        .set(headers)
        .send({ expectedVersion: 0, about: { [defaultLocale]: text } });
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({ version: 1, about: { [defaultLocale]: text } });
      const stale = await http()
        .put('/sellers/store-profile/about')
        .set(headers)
        .send({ expectedVersion: 0, about: { [defaultLocale]: 'Other' } });
      expect(stale.status).toBe(409);
      expect(stale.body).toMatchObject({ code: 'conflict.stale' });

      // The logo: two renditions, the ref in the answer; the image routes are last-write-wins.
      const withVersion = await http()
        .put('/sellers/store-profile/logo')
        .set(headers)
        .send({ ...(await imageBody(600, 400)), expectedVersion: 1 });
      expect(withVersion.status).toBe(400);
      const logo = await http()
        .put('/sellers/store-profile/logo')
        .set(headers)
        .send(await imageBody(600, 400));
      expect(logo.status).toBe(200);
      const first = (logo.body as { logo: { id: string; width: number; height: number } }).logo;
      expect(first).toMatchObject({ width: 512, height: 512 });
      expect(store.objects.size).toBe(6);

      // The seller's own preview of both sizes, private; the public cannot use this route.
      const own = await http()
        .get(`/sellers/store-profile/images/${first.id}/small`)
        .set(headers)
        .buffer(true);
      expect(own.status).toBe(200);
      expect(own.headers['content-type']).toBe('image/jpeg');
      expect(own.headers['cache-control']).toBe('private, no-store');
      expect((await sharp(own.body as Buffer).metadata()).width).toBe(128);
      expect(
        (await http().get(`/sellers/store-profile/images/${first.id}/small`).set(publicHeaders))
          .status,
      ).toBe(401);

      // S6: an unknown size and an id that is not an id are the same 404.
      const unknownSize = await http()
        .get(`/sellers/store-profile/images/${first.id}/huge`)
        .set(headers);
      const notAnId = await http()
        .get('/sellers/store-profile/images/not-an-id/small')
        .set(headers);
      expect(unknownSize.status).toBe(404);
      expect(notAnId.status).toBe(404);
      expect(notAnId.body).toEqual(unknownSize.body);
      expect(unknownSize.body).toEqual({ statusCode: 404, code: 'image.not-found' });

      // The public store page shows the About text and the logo ref; no banner yet.
      const page = await http().get(`/sellers/stores/${slug}`).set(publicHeaders);
      expect(page.status).toBe(200);
      expect(page.body).toMatchObject({ about: text, logo: first, banner: null });
      const list = await http().get('/sellers/stores').set(publicHeaders);
      expect(JSON.stringify(list.body)).toContain(first.id);
      expect(JSON.stringify(list.body)).not.toContain('bake bread');

      // The public image bytes: cacheable, nosniff, nothing allowed by the CSP.
      const bytes = await http()
        .get(`/sellers/stores/${slug}/images/${first.id}/large`)
        .set(publicHeaders)
        .buffer(true);
      expect(bytes.status).toBe(200);
      expect(bytes.headers['content-type']).toBe('image/jpeg');
      expect(bytes.headers['cache-control']).toBe('public, max-age=300');
      expect(bytes.headers['x-content-type-options']).toBe('nosniff');
      expect(bytes.headers['content-security-policy']).toContain("default-src 'none'");
      expect((await sharp(bytes.body as Buffer).metadata()).width).toBe(512);

      // Another store's slug, an unknown slug, a size that does not exist and a wrong id are alike.
      const alike = [
        await http()
          .get(`/sellers/stores/no-such-store/images/${first.id}/large`)
          .set(publicHeaders),
        await http().get(`/sellers/stores/${slug}/images/${first.id}/huge`).set(publicHeaders),
        await http().get(`/sellers/stores/${slug}/images/not-an-id/large`).set(publicHeaders),
        await http()
          .get(`/sellers/stores/${slug}/images/0199dddd-0000-7000-8000-000000000999/large`)
          .set(publicHeaders),
      ];
      for (const answer of alike) {
        expect(answer.status).toBe(404);
        expect(answer.body).toEqual({ statusCode: 404, code: 'image.not-found' });
      }

      // Replace: the old public and own image are gone at once, the new one is served; the old
      // objects are deleted from the store.
      const replaced = await http()
        .put('/sellers/store-profile/logo')
        .set(headers)
        .send(await imageBody(300, 300, '#aa3322'));
      expect(replaced.status).toBe(200);
      const second = (replaced.body as { logo: { id: string } }).logo;
      expect(second.id).not.toBe(first.id);
      expect(store.objects.size).toBe(6);
      for (const route of [
        `/sellers/stores/${slug}/images/${first.id}/large`,
        `/sellers/stores/${slug}/images/${first.id}/small`,
      ]) {
        const gone = await http().get(route).set(publicHeaders);
        expect(gone.status).toBe(404);
        expect(gone.body).toEqual(alike[0]!.body);
      }
      expect(
        (await http().get(`/sellers/store-profile/images/${first.id}/small`).set(headers)).status,
      ).toBe(404);
      expect(
        (await http().get(`/sellers/stores/${slug}/images/${second.id}/small`).set(publicHeaders))
          .status,
      ).toBe(200);

      // A banner joins; then both are removed: the public routes stop at once.
      const banner = await http()
        .put('/sellers/store-profile/banner')
        .set(headers)
        .send(await imageBody(1600, 500));
      expect(banner.status).toBe(200);
      expect(banner.body).toMatchObject({ banner: { width: 1536, height: 384 } });
      expect(store.objects.size).toBe(12);
      const removed = await http().delete('/sellers/store-profile/logo').set(headers);
      expect(removed.status).toBe(200);
      expect(removed.body).toMatchObject({ logo: null });
      expect(
        (await http().get(`/sellers/stores/${slug}/images/${second.id}/small`).set(publicHeaders))
          .status,
      ).toBe(404);
      expect(
        ((await http().get(`/sellers/stores/${slug}`).set(publicHeaders)).body as { logo: unknown })
          .logo,
      ).toBeNull();
      expect(store.objects.size).toBe(6);
      // Removing what is not there is a quiet success.
      expect((await http().delete('/sellers/store-profile/logo').set(headers)).status).toBe(200);
      expect((await http().delete('/sellers/store-profile/banner').set(headers)).status).toBe(200);
      expect(store.objects.size).toBe(0);

      // A second About save (version 1 to 2) publishes a second event: it must not collide with
      // the first on the outbox key, and both share one store-profile aggregate id.
      const secondSave = await http()
        .put('/sellers/store-profile/about')
        .set(headers)
        .send({ expectedVersion: 1, about: { [defaultLocale]: 'Family bakery, open daily.' } });
      expect(secondSave.status).toBe(200);
      expect(secondSave.body).toMatchObject({ version: 2 });

      // The text is encrypted at rest and appears in no audit row, event or outbox payload.
      const { rows: revisions } = await sql.query(
        'SELECT content_ciphertext, content_hash FROM sellers.store_profile_revisions WHERE market_id = $1 AND seller_id = $2',
        [code, sellerId],
      );
      expect(revisions).toHaveLength(2);
      expect(JSON.stringify(revisions)).not.toContain('bake bread');
      const { rows: audit } = await sql.query(
        `SELECT action, before, after FROM platform.audit_log
          WHERE market_id = $1 AND target_id = $2 AND action LIKE 'sellers.store-%'
          ORDER BY occurred_at`,
        [code, sellerId],
      );
      expect(audit.map((row: { action: string }) => row.action)).toEqual([
        'sellers.store-profile.saved',
        'sellers.store-image.changed',
        'sellers.store-image.changed',
        'sellers.store-image.changed',
        'sellers.store-image.changed',
        'sellers.store-image.changed',
        'sellers.store-profile.saved',
      ]);
      expect(audit[0]).toMatchObject({
        after: { revisionId: expect.any(String) as unknown, revisionNo: 1 },
      });
      expect(JSON.stringify(audit)).not.toContain('bake bread');
      const { rows: events } = await sql.query(
        `SELECT aggregate_id, aggregate_version, payload FROM sellers.outbox
          WHERE market_id = $1 AND payload->>'sellerId' = $2 AND type = 'sellers.store-profile-published.v1'
          ORDER BY aggregate_version`,
        [code, sellerId],
      );
      expect(events).toHaveLength(2);
      expect(events.map((row: { aggregate_version: number }) => row.aggregate_version)).toEqual([
        1, 2,
      ]);
      const aggregateIds = new Set(events.map((row: { aggregate_id: string }) => row.aggregate_id));
      expect(aggregateIds.size).toBe(1);
      expect(aggregateIds.has(sellerId)).toBe(false);
      expect(JSON.stringify(events)).not.toContain('bake bread');
    });

    it('saves the text and both pictures as one versioned unit, and a refused picture saves nothing (one save bar)', async () => {
      const { headers } = await approvedSeller();
      const view = (await http().get('/sellers/store-profile').set(headers)).body as {
        defaultLocale: string;
      };
      const locale = view.defaultLocale;
      const objectsBefore = store.objects.size;

      // One request: the text, a logo and a banner; one new version; every part is current.
      const saved = await http()
        .put('/sellers/store-profile')
        .set(headers)
        .send({
          expectedVersion: 0,
          about: { [locale]: 'We bake bread daily.' },
          logo: await imageBody(600, 400),
          banner: await imageBody(1600, 500),
        });
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({
        version: 1,
        about: { [locale]: 'We bake bread daily.' },
        logo: { width: 512, height: 512 },
        banner: { width: 1536, height: 384 },
      });
      expect(store.objects.size).toBe(objectsBefore + 12);

      // A stale version refuses the whole save: the new picture is not current, no object is kept.
      const stale = await http()
        .put('/sellers/store-profile')
        .set(headers)
        .send({
          expectedVersion: 0,
          about: { [locale]: 'Stale text' },
          logo: await imageBody(700, 500),
        });
      expect(stale.status).toBe(409);
      expect(stale.body).toMatchObject({ code: 'conflict.stale' });
      expect(store.objects.size).toBe(objectsBefore + 12);
      const afterStale = (await http().get('/sellers/store-profile').set(headers)).body as {
        version: number;
        about: Record<string, string>;
        logo: { id: string };
      };
      expect(afterStale).toMatchObject({ version: 1, about: { [locale]: 'We bake bread daily.' } });
      expect(afterStale.logo.id).toBe((saved.body as { logo: { id: string } }).logo.id);

      // A refused picture names its kind, and the text and the other picture are not saved either.
      const refused = await http()
        .put('/sellers/store-profile')
        .set(headers)
        .send({
          expectedVersion: 1,
          about: { [locale]: 'Changed text' },
          logo: await imageBody(800, 600),
          banner: await imageBody(400, 100),
        });
      expect(refused.status).toBe(422);
      expect(refused.body).toMatchObject({ code: 'file.too-small', details: { kind: 'banner' } });
      expect(store.objects.size).toBe(objectsBefore + 12);
      const afterRefused = (await http().get('/sellers/store-profile').set(headers)).body as {
        version: number;
        about: Record<string, string>;
        logo: { id: string };
      };
      expect(afterRefused.version).toBe(1);
      expect(afterRefused.about[locale]).toBe('We bake bread daily.');
      expect(afterRefused.logo.id).toBe(afterStale.logo.id);

      // A picture-only change is a new revision with the text as it is; a removal frees its objects.
      const removed = await http()
        .put('/sellers/store-profile')
        .set(headers)
        .send({ expectedVersion: 1, about: { [locale]: 'We bake bread daily.' }, banner: null });
      expect(removed.status).toBe(200);
      expect(removed.body).toMatchObject({
        version: 2,
        about: { [locale]: 'We bake bread daily.' },
        banner: null,
      });
      expect(store.objects.size).toBe(objectsBefore + 6);

      // Nothing changed: the version stays.
      const same = await http()
        .put('/sellers/store-profile')
        .set(headers)
        .send({ expectedVersion: 2, about: { [locale]: 'We bake bread daily.' }, banner: null });
      expect(same.status).toBe(200);
      expect(same.body).toMatchObject({ version: 2 });

      // The claim guard still holds in the whole save: the text is refused and no picture is kept.
      const claimed = await http()
        .put('/sellers/store-profile')
        .set(headers)
        .send({
          expectedVersion: 2,
          about: { [locale]: `Our meat is ${CLAIM_TERM[code]} daily.` },
          logo: await imageBody(900, 700),
        });
      expect(claimed.status).toBe(400);
      expect(claimed.body).toMatchObject({
        details: { fields: [{ path: `about.${locale}`, code: 'claim-term' }] },
      });
      expect(store.objects.size).toBe(objectsBefore + 6);
    });

    it('refuses a text holding a seeded claim term as about.<locale> claim-term, and saves nothing (H3, S9)', async () => {
      const { headers } = await approvedSeller();
      const locale = (
        (await http().get('/sellers/store-profile').set(headers)).body as {
          defaultLocale: string;
        }
      ).defaultLocale;

      const refused = await http()
        .put('/sellers/store-profile/about')
        .set(headers)
        .send({
          expectedVersion: 0,
          about: { [locale]: `Our meat is ${CLAIM_TERM[code]} daily.` },
        });
      expect(refused.status).toBe(400);
      expect(refused.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: `about.${locale}`, code: 'claim-term' }] },
      });
      // The vocabulary is per Market: the other Market's term is only a word here.
      const other = await http()
        .put('/sellers/store-profile/about')
        .set(headers)
        .send({
          expectedVersion: 0,
          about: { [locale]: `Our meat is ${CLAIM_TERM[otherCode]} daily.` },
        });
      expect(other.status).toBe(200);
      expect(other.body).toMatchObject({ version: 1 });
    });

    it('lists the Market claim terms for the live warning: this Market only, no-store', async () => {
      const { headers } = await approvedSeller();

      const answer = await http().get('/sellers/store-profile/claim-terms').set(headers);

      expect(answer.status).toBe(200);
      expect(answer.headers['cache-control']).toBe('no-store');
      expect(answer.body).toEqual({ terms: [CLAIM_TERM[code]] });
      expect(JSON.stringify(answer.body)).not.toContain(CLAIM_TERM[otherCode]);
    });

    it('names only the locale that holds the term, whatever the other locales say', async () => {
      const { headers } = await approvedSeller();
      const view = (await http().get('/sellers/store-profile').set(headers)).body as {
        defaultLocale: string;
        locales: string[];
      };
      const second = view.locales.find((locale) => locale !== view.defaultLocale);
      const refused = await http()
        .put('/sellers/store-profile/about')
        .set(headers)
        .send({
          expectedVersion: 0,
          about: {
            [view.defaultLocale]: `Fresh ${CLAIM_TERM[code]}`,
            // AU offers one locale only; ZZ also writes its second locale, which is clean.
            ...(second === undefined ? {} : { [second]: 'Fresh bread' }),
          },
        });
      expect(refused.status).toBe(400);
      expect(refused.body).toMatchObject({
        details: { fields: [{ path: `about.${view.defaultLocale}`, code: 'claim-term' }] },
      });
    });
  });

  describe('with the claim check never bound (a wiring fault)', () => {
    let bind: jest.SpyInstance;
    beforeAll(async () => {
      bind = jest.spyOn(LateBoundStoreTextClaimCheck.prototype, 'bind').mockImplementation(() => {
        // The binding module's onModuleInit ran, but the real check was not installed.
      });
      await boot();
    });
    afterAll(async () => {
      await shutdown();
      bind.mockRestore();
    });

    it('answers the claim terms as 503, never an empty list', async () => {
      const { headers } = await approvedSeller();

      const answer = await http().get('/sellers/store-profile/claim-terms').set(headers);

      expect(answer.status).toBe(503);
      expect(answer.body).toMatchObject({ code: 'sellers.unavailable' });
    });

    it('fails closed: the save answers 503 sellers.unavailable and nothing is stored', async () => {
      const { sellerId, headers } = await approvedSeller();
      const view = (await http().get('/sellers/store-profile').set(headers)).body as {
        defaultLocale: string;
      };

      const refused = await http()
        .put('/sellers/store-profile/about')
        .set(headers)
        .send({ expectedVersion: 0, about: { [view.defaultLocale]: 'Fresh bread daily.' } });

      expect(bind).toHaveBeenCalled();
      expect(refused.status).toBe(503);
      expect(refused.body).toMatchObject({ code: 'sellers.unavailable' });
      const { rows } = await sql.query(
        'SELECT 1 FROM sellers.store_profile_revisions WHERE market_id = $1 AND seller_id = $2',
        [code, sellerId],
      );
      expect(rows).toHaveLength(0);
    });
  });
});
