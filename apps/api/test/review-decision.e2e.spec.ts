import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { BUSINESS_FILE_REVISION_REPOSITORY } from '../src/modules/sellers/application/ports/business-file-revision.repository';
import { REGISTER_CHECK_REPOSITORY } from '../src/modules/sellers/application/ports/register-check.repository';
import { TAX_REGISTRATION_STORE } from '../src/modules/sellers/application/ports/tax-registration.store';
import { ReviewRegisterRelookup } from '../src/modules/sellers/application/use-cases/review-register-relookup.use-case';
import { REVISION_CONTENT_SEALER } from '../src/modules/sellers/application/ports/revision-content-sealer';
import { SELLER_ACCESS_READER } from '../src/modules/sellers/application/ports/seller-access-reader';
import { SELLER_FILE_REPOSITORY } from '../src/modules/sellers/application/ports/seller-file.repository';
import { ADMIN_FLAG_REPOSITORY } from '../src/modules/sellers/application/ports/admin-flag.repository';
import { IDENTIFIER_CLAIM_REPOSITORY } from '../src/modules/sellers/application/ports/identifier-claim.repository';
import { SELLER_ACTIVITY_REQUEST_REPOSITORY } from '../src/modules/sellers/application/ports/seller-activity-request.repository';
import { SELLER_BUSINESS_ACTIVITY_REPOSITORY } from '../src/modules/sellers/application/ports/seller-business-activity.repository';
import { REVIEW_CHECK_REPOSITORY } from '../src/modules/sellers/application/ports/review-check.repository';
import { SELLER_ACCESS_DECIDER } from '../src/modules/sellers/application/ports/seller-access-decider';
import { SHOP_SLUG_REPOSITORY } from '../src/modules/sellers/application/ports/shop-slug.repository';
import { BUSINESS_ACTIVITY_CHECKLISTS } from '../src/modules/sellers/application/ports/business-activity-directory';
import { parseStoreName } from '../src/modules/sellers/domain/store-name';
import {
  newPendingRevision,
  type BusinessFileContent,
} from '../src/modules/sellers/domain/business-file-revision';
import { SellerFile } from '../src/modules/sellers/domain/seller-file';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { CHANGE_NOTE_CIPHER } from '../src/modules/sellers/application/ports/change-note-cipher';
import { CHANGES_REQUEST_REPOSITORY } from '../src/modules/sellers/application/ports/changes-request.repository';
import { TAX_PROFILE_REPOSITORY } from '../src/modules/sellers/application/ports/tax-profile.repository';
import { InMemoryRegisterChecks, InMemoryTaxProfiles } from './support/sellers-register-fakes';
import {
  FakeAccess,
  FakeChangeNoteCipher,
  FakeDecider,
  FakeSealer,
  InMemoryChangesRequests,
  InMemoryClaims,
  InMemoryFiles,
  InMemoryFlags,
  InMemoryReviewChecks,
  InMemoryRevisions,
  InMemorySlugs,
} from './support/sellers-submit-fakes';
import { SERVICE_AREAS } from '../src/modules/sellers/application/ports/seller-market-formats';
import { SERVICE_AREA_SET_LOCK } from '../src/modules/sellers/application/ports/service-area-set-lock';
import { InMemoryTaxRegistrations } from './support/sellers-tax-registration-fakes';
import { createTestApp, type LogLine } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';
import { TAX_CONTROLS } from '../src/modules/sellers/application/ports/tax-controls';
import { FakeTaxControls } from './support/tax-controls-fakes';
import { TEST_AGREEMENT } from './support/seller-agreement';

// The reviewer's decision over HTTP (sellers design 3.1, 6.2, 7.3, 8.3; slice 7a-decide): approve,
// reject and the manual register check under `/sellers/admin/:sellerId/review/…`, with the real
// guards, CSRF and origin checks, controller, gate, default roles and use cases on both Market
// fixtures. `identity`'s decision is the scripted fake decider (identity's own side of the contract
// has its own suites); the sellers stores are in-memory fakes (their SQL is covered by the db specs).

const START = Temporal.Instant.from('2026-10-09T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };

const id = <T extends string>(text: string): Id<T> => {
  const parsed = parseId(text);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const n12 = (n: number) => String(n).padStart(12, '0');
const accountId = (n: number) => id<'Account'>(`01990000-0000-7000-8000-${n12(0xb000 + n)}`);
const SELLER = id<'Seller'>(`01990000-0000-7000-8000-${n12(0xc001)}`);
const ROOT = accountId(1);
const VIEWER = accountId(2);
const CUSTOMER = accountId(3);
const COMPLIANCE = accountId(4);
const MODERATOR = accountId(5);

const CONTENT: BusinessFileContent = {
  schemaVersion: 1,
  storeName: 'Al Noor Grocer',
  businessName: 'Al Noor Pty Ltd',
  phone: '+61 7 3000 0000',
  contactEmail: 'shop@example.com',
  address: { line1: '1 George St', suburb: 'Brisbane' },
  registeredAddress: null,
  identifier: { scheme: 'abn', value: '51824753556' },
  registeredForIndirectTax: true,
};

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
let clock: FixedClock;

describe('the reviewer decision over HTTP (integration, slice 7a-decide)', () => {
  let app: NestExpressApplication;
  let logLines: LogLine[];
  let files: InMemoryFiles;
  let revisions: InMemoryRevisions;
  let access: FakeAccess;
  let decider: FakeDecider;
  let reviewChecks: InMemoryReviewChecks;
  let changesRequests: InMemoryChangesRequests;
  const sealer = new FakeSealer();
  /** The review checklist items of 'activity-main' (business activities v2, phase 5). */
  let checklistItems: { id: string; text: string }[] = [];
  let carried: { mainActivityId: string; extraActivityIds: readonly string[] } | null = null;
  let asked: {
    mainActivityId: string;
    extraActivityIds: readonly string[];
    requestedAt: unknown;
  } | null = null;
  const checks = new InMemoryRegisterChecks();
  const http = () => request(app.getHttpServer());

  /** `relookup` stands in for the re-lookup use case; the real one runs without it. */
  async function boot(relookup: { execute: jest.Mock } | null = null) {
    ({ app, logLines } = await createTestApp({
      env: { LOG_LEVEL: 'info' },
      panelOrigins: true,
      override: (builder) => {
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(SELLER_FILE_REPOSITORY)
          .useValue(files)
          .overrideProvider(BUSINESS_FILE_REVISION_REPOSITORY)
          .useValue(revisions)
          .overrideProvider(REVISION_CONTENT_SEALER)
          .useValue(sealer)
          .overrideProvider(REGISTER_CHECK_REPOSITORY)
          .useValue(checks)
          .overrideProvider(TAX_CONTROLS)
          .useValue(new FakeTaxControls())
          .overrideProvider(TAX_REGISTRATION_STORE)
          .useValue(new InMemoryTaxRegistrations())
          .overrideProvider(SELLER_ACCESS_READER)
          .useValue(access)
          .overrideProvider(SELLER_ACCESS_DECIDER)
          .useValue(decider)
          .overrideProvider(REVIEW_CHECK_REPOSITORY)
          .useValue(reviewChecks)
          .overrideProvider(SELLER_BUSINESS_ACTIVITY_REPOSITORY)
          .useValue({
            // The sellers of this file carry a main activity, unless a test takes it away.
            find: (_market: unknown, ids: readonly string[]) =>
              Promise.resolve(new Map(carried === null ? [] : ids.map((id) => [id, carried]))),
            lock: () => Promise.resolve(true),
            replace: (_market: unknown, _seller: string, next: typeof carried) => {
              carried = next;
              return Promise.resolve();
            },
            appendChange: () => Promise.resolve(),
          })
          .overrideProvider(SELLER_ACTIVITY_REQUEST_REPOSITORY)
          .useValue({ find: () => Promise.resolve(asked) })
          .overrideProvider(BUSINESS_ACTIVITY_CHECKLISTS)
          .useValue({
            checklistsOf: (_context: unknown, ids: readonly string[]) =>
              Promise.resolve({
                ok: true,
                value: new Map(
                  ids.map((id) => [
                    id,
                    { code: 'main', name: 'Main', active: true, items: checklistItems },
                  ]),
                ),
              }),
          })
          .overrideProvider(IDENTIFIER_CLAIM_REPOSITORY)
          .useValue(new InMemoryClaims())
          .overrideProvider(ADMIN_FLAG_REPOSITORY)
          .useValue(new InMemoryFlags())
          .overrideProvider(CHANGES_REQUEST_REPOSITORY)
          .useValue(changesRequests)
          .overrideProvider(CHANGE_NOTE_CIPHER)
          .useValue(new FakeChangeNoteCipher())
          .overrideProvider(TAX_PROFILE_REPOSITORY)
          .useValue(new InMemoryTaxProfiles())
          .overrideProvider(SHOP_SLUG_REPOSITORY)
          .useValue(new InMemorySlugs())
          // ADR-0060 decision 7: an approval takes the area-set lock and places the revision's
          // postcode; here every postcode falls in one open area.
          .overrideProvider(SERVICE_AREA_SET_LOCK)
          .useValue({ lock: () => Promise.resolve() })
          .overrideProvider(SERVICE_AREAS)
          .useValue({
            areaFor: () => Promise.resolve({ code: 'area-1', sellerOnboardingEnabled: true }),
            lookup: () =>
              Promise.resolve(() => ({ code: 'area-1', sellerOnboardingEnabled: true })),
          });
        return relookup === null
          ? builder
          : builder.overrideProvider(ReviewRegisterRelookup).useValue(relookup);
      },
    }));
  }

  const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);
  const roleOf = (code: string, seedCode: string) =>
    [...fakes.roles.values()].find(
      (r) => r.marketId === code && r.scope === 'platform' && r.seedCode === seedCode,
    )!.id;

  async function seeded(code: string) {
    await app.get(SeedRoles).execute(testCallContext(marketOf(code), 'system', 'review-0001'), {});
    const marketId = code as AccountState['marketId'];
    const account = (n: number, idOf: Id<'Account'>, population: AccountState['population']) =>
      fakes.seedAccount({
        id: idOf,
        marketId,
        population,
        email: { typed: `Person${n}@Example.com`, normalized: `person${n}@example.com` },
        displayName: population === 'customer' ? null : `Person ${n}`,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
    const admin = (n: number, idOf: Id<'Account'>, seedCode: string) => {
      account(n, idOf, 'admin');
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(`01990000-0000-7000-8000-${n12(0xe200 + n)}`),
        marketId,
        accountId: idOf,
        roleId: roleOf(code, seedCode),
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
    };
    admin(1, ROOT, 'platform-administrator');
    admin(2, VIEWER, 'viewer');
    admin(4, COMPLIANCE, 'onboarding-compliance');
    admin(5, MODERATOR, 'catalogue-moderator');
    account(3, CUSTOMER, 'customer');

    // One seller of this Market with a pending onboarding revision.
    const created = SellerFile.create({
      sellerId: SELLER,
      marketId,
      origin: 'self',
      approvalRequiredAtRegistration: true,
      now: START,
    });
    const storeName = parseStoreName(CONTENT.storeName);
    if (!storeName.ok) throw new Error('store name');
    files.add(
      SellerFile.restore({
        ...created.state,
        draft: { ...created.state.draft, storeName: storeName.value },
      }),
    );
    const sealed = await sealer.seal(marketOf(code), SELLER, CONTENT);
    if (!sealed.ok) throw new Error('seal');
    await revisions.add(
      marketOf(code),
      newPendingRevision({
        id: id<'BusinessFileRevision'>(`01990000-0000-7000-8000-${n12(0xd001)}`),
        sellerId: SELLER,
        kind: 'onboarding',
        revisionNo: 1,
        authorKind: 'seller',
        authorAccountId: accountId(9),
        snapshot: {
          operatingTimezone: 'Australia/Brisbane',
          serviceAreaCode: 'open',
          addressTimezone: 'Australia/Brisbane',
          identifierIndex: null,
          businessNameFromRegister: false,
          taxRegistration: null,
        },
        contentHash: sealed.value.contentHash,
        register: { outcome: 'not-performed', mismatches: [], checkedAt: null },
        operatingPostcode: '4109',
        agreement: TEST_AGREEMENT,
        reviewDueAt: null,
        now: START,
      }),
      sealed.value,
    );
    access.set(SELLER, 'pending');
  }

  function sessionHeaders(
    code: string,
    account: Id<'Account'>,
    n: number,
    population: 'admin' | 'customer' = 'admin',
  ) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(`01990000-0000-7000-8000-${n12(0xf200 + n)}`),
        marketId: code as AccountState['marketId'],
        accountId: account,
        population,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-${population}-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  const REVISION = `01990000-0000-7000-8000-${n12(0xd001)}`;
  const REASON = 'The licence number does not match';
  const send = (
    method: 'post' | 'put',
    code: string,
    path: string,
    body: unknown,
    headers: Record<string, string> | null,
  ) => {
    const call = http()
      [method](`/sellers/admin/${SELLER}/review/${path}`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') });
    if (headers !== null) call.set(headers);
    return call.send(body as object);
  };

  beforeEach(() => {
    checklistItems = [];
    carried = { mainActivityId: 'activity-main', extraActivityIds: [] };
    asked = null;
    fakes.reset();
    clock = new FixedClock(START);
    files = new InMemoryFiles();
    revisions = new InMemoryRevisions();
    access = new FakeAccess();
    decider = new FakeDecider();
    reviewChecks = new InMemoryReviewChecks();
    changesRequests = new InMemoryChangesRequests();
  });
  afterEach(async () => {
    await app.close();
  });

  it('documents the routes in OpenAPI', async () => {
    ({ app, logLines } = await createTestApp({
      env: { LOG_LEVEL: 'info', API_DOCS_ENABLED: 'true' },
      panelOrigins: true,
      override: (builder) => fakes.override(builder),
    }));

    const document = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, unknown>;
      components: { schemas: Record<string, unknown> };
    };

    for (const path of ['approve', 'reject', 'request-changes', 'manual-register-check']) {
      expect(document.paths[`/sellers/admin/{sellerId}/review/${path}`]).toBeDefined();
    }
    expect(document.paths['/sellers/admin/{sellerId}/register-check']).toHaveProperty('post');
    expect(document.paths['/sellers/admin/{sellerId}/register-name/remove']).toHaveProperty('post');
    expect(document.components.schemas).toHaveProperty(['ReviewDecidedBody']);
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('lets the platform administrator approve, no-store, with the revision id', async () => {
      await boot();
      await seeded(code);

      const approved = await send(
        'post',
        code,
        'approve',
        { revisionId: REVISION },
        sessionHeaders(code, ROOT, 1),
      );

      expect(approved.status).toBe(200);
      expect(approved.headers['cache-control']).toBe('no-store');
      expect(approved.body).toEqual({ decision: 'approved', revisionId: REVISION });
      expect(decider.calls).toEqual([{ kind: 'approve', sellerId: SELLER, basisId: REVISION }]);
      expect((await revisions.findById(marketOf(code), SELLER, REVISION as never))?.status).toBe(
        'approved',
      );
    });

    it('reads the review checklist and approves only with every item ticked', async () => {
      const item = `01990000-0000-7000-8000-${n12(0xe001)}`;
      checklistItems = [{ id: item, text: 'Food business registration seen' }];
      await boot();
      await seeded(code);
      const headers = sessionHeaders(code, ROOT, 1);

      const list = await http()
        .get(`/sellers/admin/${SELLER}/review/checklist?revisionId=${REVISION}`)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });
      expect(list.status).toBe(200);
      expect(list.headers['cache-control']).toBe('no-store');
      expect(list.body).toEqual({
        activities: [
          {
            activityId: 'activity-main',
            code: 'main',
            name: 'Main',
            active: true,
            main: true,
            items: [{ id: item, text: 'Food business registration seen', ticked: null }],
          },
        ],
        required: 1,
        source: 'assigned',
        requestDiffers: false,
      });

      const refused = await send('post', code, 'approve', { revisionId: REVISION }, headers);
      expect(refused.status).toBe(409);
      expect(refused.body).toEqual({
        statusCode: 409,
        code: 'review.checklist-incomplete',
        details: { missing: [item] },
      });
      const badTicks = await send(
        'post',
        code,
        'approve',
        { revisionId: REVISION, checklistItemIds: 'all' },
        headers,
      );
      expect(badTicks.status).toBe(400);
      expect(decider.calls).toEqual([]);

      const approved = await send(
        'post',
        code,
        'approve',
        { revisionId: REVISION, checklistItemIds: [item] },
        headers,
      );
      expect(approved.status).toBe(200);
      const ticked = await http()
        .get(`/sellers/admin/${SELLER}/review/checklist?revisionId=${REVISION}`)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });
      const tickedBody = ticked.body as {
        activities: { items: { ticked: unknown }[] }[];
      };
      expect(tickedBody.activities[0]!.items[0]!.ticked).toEqual({
        byAccountId: ROOT,
        at: START.toString(),
      });
    });

    it('assigns what the seller asked for within the approval, with no extra code', async () => {
      const main = `01990000-0000-7000-8000-${n12(0xa001)}`;
      carried = null;
      asked = { mainActivityId: main, extraActivityIds: [], requestedAt: START };
      await boot();
      await seeded(code);
      const headers = sessionHeaders(code, ROOT, 1);
      const approve = (body: object) =>
        send('post', code, 'approve', { revisionId: REVISION, ...body }, headers);

      const list = await http()
        .get(`/sellers/admin/${SELLER}/review/checklist?revisionId=${REVISION}`)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });
      expect(list.body).toMatchObject({
        source: 'requested',
        activities: [{ activityId: main, main: true }],
      });

      expect((await approve({ requestedActivities: 'all' })).status).toBe(400);
      expect(carried).toBeNull();

      const approved = await approve({
        requestedActivities: { mainActivityId: main, extraActivityIds: [] },
      });
      expect(approved.status).toBe(200);
      expect(carried).toMatchObject({ mainActivityId: main, extraActivityIds: [], by: ROOT });
    });

    it('lets the Onboarding and Compliance role reject; the reason is never logged', async () => {
      await boot();
      await seeded(code);

      const rejected = await send(
        'post',
        code,
        'reject',
        { revisionId: REVISION, reason: REASON },
        sessionHeaders(code, COMPLIANCE, 2),
      );

      expect(rejected.status).toBe(200);
      expect(rejected.body).toEqual({ decision: 'rejected', revisionId: REVISION });
      expect(logLines.some((l) => l.msg === 'sellers.review-reject')).toBe(true);
      expect(JSON.stringify(logLines)).not.toContain('licence');
    });

    it('lets the Onboarding and Compliance role ask for changes; the text is never answered or logged', async () => {
      await boot();
      await seeded(code);
      const headers = sessionHeaders(code, COMPLIANCE, 20);
      const NOTE = 'Canary note about the name';
      const body = {
        revisionId: REVISION,
        changes: [
          { part: 'business-name', reason: 'other', note: NOTE },
          { part: 'phone', reason: 'incorrect' },
        ],
      };

      const asked = await send('post', code, 'request-changes', body, headers);

      expect(asked.status).toBe(200);
      expect(asked.headers['cache-control']).toBe('no-store');
      expect(asked.body).toEqual({ decision: 'changes-requested', revisionId: REVISION });
      expect(decider.calls).toEqual([]);
      expect(changesRequests.rows.size).toBe(1);
      expect((await send('post', code, 'request-changes', body, headers)).status).toBe(200);
      const other = await send(
        'post',
        code,
        'request-changes',
        body,
        sessionHeaders(code, ROOT, 21),
      );
      expect([other.status, other.body]).toEqual([
        409,
        { statusCode: 409, code: 'conflict.stale' },
      ]);
      expect(JSON.stringify(logLines)).not.toContain('Canary');
    });

    it('refuses a changes request without the permission or CSRF, and a bad body by path only', async () => {
      await boot();
      await seeded(code);
      const good = { revisionId: REVISION, changes: [{ part: 'slug', reason: 'unclear' }] };
      const statusOf = async (headers: Record<string, string> | null) =>
        (await send('post', code, 'request-changes', good, headers)).status;

      expect(await statusOf(null)).toBe(401);
      expect(await statusOf(sessionHeaders(code, CUSTOMER, 22, 'customer'))).toBe(401);
      expect(await statusOf(sessionHeaders(code, VIEWER, 23))).toBe(403);
      expect(await statusOf(sessionHeaders(code, MODERATOR, 24))).toBe(403);
      const { cookie } = sessionHeaders(code, ROOT, 25);
      expect(await statusOf({ cookie })).toBe(403);

      const headers = sessionHeaders(code, ROOT, 26);
      for (const [bad, fields] of [
        [{ ...good, reason: 'x' }, [{ path: 'reason', code: 'unknown-field' }]],
        [
          { ...good, changes: [{ part: 'Canary', reason: 'unclear' }] },
          [{ path: 'changes.0.part', code: 'enum' }],
        ],
        [{ ...good, changes: [] }, [{ path: 'changes', code: 'length' }]],
      ] as const) {
        const refused = await send('post', code, 'request-changes', bad, headers);
        expect(refused.status).toBe(400);
        expect(refused.body).toMatchObject({ code: 'validation.failed' });
        expect(JSON.stringify(refused.body)).toContain(JSON.stringify(fields[0]));
        expect(JSON.stringify(refused.body)).not.toContain('Canary');
      }
      expect(changesRequests.rows.size).toBe(0);
    });

    it('answers 202 in-progress when identity does not answer in time', async () => {
      await boot();
      await seeded(code);
      decider.script.push('throw');

      const pending = await send(
        'post',
        code,
        'approve',
        { revisionId: REVISION },
        sessionHeaders(code, ROOT, 3),
      );

      expect(pending.status).toBe(202);
      expect(pending.body).toEqual({ decision: 'in-progress', revisionId: REVISION });
      const again = await send(
        'post',
        code,
        'reject',
        { revisionId: REVISION, reason: REASON },
        sessionHeaders(code, ROOT, 4),
      );
      expect(again.status).toBe(409);
      expect(again.body).toEqual({ statusCode: 409, code: 'file.decision-in-progress' });
    });

    it('records a manual register check, audited', async () => {
      await boot();
      await seeded(code);

      const recorded = await send(
        'put',
        code,
        'manual-register-check',
        { revisionId: REVISION, observedOutcome: 'active' },
        sessionHeaders(code, COMPLIANCE, 5),
      );

      expect(recorded.status).toBe(200);
      expect(recorded.body).toEqual({ revisionId: REVISION, observedOutcome: 'active' });
      expect(
        fakes.audits.filter((a) => a.action === 'sellers.register.manual-check-recorded'),
      ).toEqual([
        expect.objectContaining({ actor: 'authenticated', marketId: code, targetId: SELLER }),
      ]);
    });

    describe('asking the register again (seller sign-up PR 2.1b)', () => {
      const ask = (headers: Record<string, string> | null, body: object | string = {}) => {
        const call = http()
          .post(`/sellers/admin/${SELLER}/register-check`)
          .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') });
        if (headers !== null) call.set(headers);
        return typeof body === 'string' ? call.type('text/plain').send(body) : call.send(body);
      };

      it('answers the register state and the limits, no-store', async () => {
        const execute = jest.fn();
        await boot({ execute });
        await seeded(code);
        execute.mockResolvedValueOnce({ ok: true, value: { answer: 'active', state: 'active' } });
        const asked = await ask(sessionHeaders(code, COMPLIANCE, 5));
        expect(asked.status).toBe(200);
        expect(asked.headers['cache-control']).toBe('no-store');
        expect(asked.body).toEqual({ answer: 'active', state: 'active' });
        expect(execute).toHaveBeenCalledWith(expect.anything(), { sellerId: SELLER });

        for (const refusal of ['lookup.limit', 'request.throttled'] as const) {
          execute.mockResolvedValueOnce({
            ok: false,
            error: { code: refusal, retryAfterSeconds: 3600 },
          });
          const refused = await ask(sessionHeaders(code, COMPLIANCE, 5));
          expect(refused.status).toBe(429);
          expect(refused.headers['retry-after']).toBe('3600');
          expect(refused.body).toMatchObject({ code: refusal });
        }
      });

      it('reaches the real use case: AU has no lookup, ZZ has one but the file has no number', async () => {
        await boot();
        await seeded(code);
        const refused = await ask(sessionHeaders(code, COMPLIANCE, 5));
        expect(refused.status).toBe(409);
        expect(refused.body).toMatchObject({
          code: code === 'AU' ? 'review.no-register-lookup' : 'file.incomplete',
        });
      });

      it('refuses a visitor, a customer, a role without the permission and a request without CSRF', async () => {
        await boot();
        await seeded(code);

        expect((await ask(null)).status).toBe(401);
        expect((await ask(sessionHeaders(code, CUSTOMER, 3, 'customer'))).status).toBe(401);
        for (const [n, account] of [
          [6, VIEWER],
          [7, MODERATOR],
        ] as const) {
          const denied = await ask(sessionHeaders(code, account, n));
          expect(denied.body).toEqual({ statusCode: 403, code: 'access.denied' });
        }
        const allowed = sessionHeaders(code, COMPLIANCE, 8);
        const noCsrf = await ask({ ...allowed, 'x-csrf-token': '' });
        expect(noCsrf.body).toEqual({ statusCode: 403, code: 'request.csrf' });
      });

      it('takes an empty JSON body only', async () => {
        const execute = jest.fn();
        await boot({ execute });
        await seeded(code);
        const allowed = sessionHeaders(code, COMPLIANCE, 8);

        const extra = await ask(allowed, { identifier: '51824753556' });
        expect(extra.status).toBe(400);
        expect(extra.body).toMatchObject({ code: 'validation.failed' });
        expect(JSON.stringify([extra.body, logLines])).not.toContain('51824753556');
        const text = await ask(allowed, 'x');
        expect(text.status).toBe(415);
        expect(execute).not.toHaveBeenCalled();
      });
    });

    describe('deleting the registered name (seller sign-up PR 2.2)', () => {
      const remove = (headers: Record<string, string> | null, body: object = {}) => {
        const call = http()
          .post(`/sellers/admin/${SELLER}/register-name/remove`)
          .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') });
        if (headers !== null) call.set(headers);
        return call.send(body);
      };

      it('reaches the real use case: nothing of this seller holds such a name', async () => {
        await boot();
        await seeded(code);
        const refused = await remove(sessionHeaders(code, COMPLIANCE, 5));
        expect(refused.status).toBe(409);
        expect(refused.headers['cache-control']).toBe('no-store');
        expect(refused.body).toEqual({ statusCode: 409, code: 'review.no-register-name' });
        expect(fakes.audits.filter((a) => a.action === 'sellers.register.name-removed')).toEqual(
          [],
        );
      });

      it('refuses a visitor, a role without the permission, a request without CSRF and any field', async () => {
        await boot();
        await seeded(code);
        expect((await remove(null)).status).toBe(401);
        for (const [n, account] of [
          [6, VIEWER],
          [7, MODERATOR],
        ] as const) {
          const denied = await remove(sessionHeaders(code, account, n));
          expect(denied.body).toEqual({ statusCode: 403, code: 'access.denied' });
        }
        const allowed = sessionHeaders(code, COMPLIANCE, 8);
        const noCsrf = await remove({ ...allowed, 'x-csrf-token': '' });
        expect(noCsrf.body).toEqual({ statusCode: 403, code: 'request.csrf' });
        const extra = await remove(allowed, { name: 'x' });
        expect(extra.status).toBe(400);
      });
    });

    it('refuses a visitor, the Viewer and the Catalogue Moderator, a request without CSRF, and a bad body', async () => {
      await boot();
      await seeded(code);
      const body = { revisionId: REVISION };

      expect((await send('post', code, 'approve', body, null)).status).toBe(401);
      const viewer = await send('post', code, 'approve', body, sessionHeaders(code, VIEWER, 6));
      expect(viewer.body).toEqual({ statusCode: 403, code: 'access.denied' });
      const moderator = await send(
        'put',
        code,
        'manual-register-check',
        { ...body, observedOutcome: 'active' },
        sessionHeaders(code, MODERATOR, 7),
      );
      expect(moderator.body).toEqual({ statusCode: 403, code: 'access.denied' });
      const noCsrf = await send('post', code, 'approve', body, {
        ...sessionHeaders(code, ROOT, 8),
        'x-csrf-token': '',
      });
      expect(noCsrf.body).toEqual({ statusCode: 403, code: 'request.csrf' });
      const extra = await send(
        'post',
        code,
        'approve',
        { ...body, extra: 1 },
        sessionHeaders(code, ROOT, 9),
      );
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({ code: 'validation.failed' });
      const wrong = await send(
        'post',
        code,
        'approve',
        { revisionId: `01990000-0000-7000-8000-${n12(0xd999)}` },
        sessionHeaders(code, ROOT, 10),
      );
      expect(wrong.body).toEqual({ statusCode: 409, code: 'review.not-current-revision' });
      expect(decider.calls).toEqual([]);
    });

    it('answers a seller of the other Market as unknown, a non-JSON body 415, and passes identity on', async () => {
      await boot();
      await seeded(code);
      const other = TEST_MARKETS.find((m) => m !== code)!;
      const foreign = `01990000-0000-7000-8000-${n12(0xc555)}`;
      files.add(
        SellerFile.create({
          sellerId: id<'Seller'>(foreign),
          marketId: other as AccountState['marketId'],
          origin: 'self',
          approvalRequiredAtRegistration: true,
          now: START,
        }),
      );
      const crossMarket = await http()
        .post(`/sellers/admin/${foreign}/review/approve`)
        .set({
          'x-market-id': code,
          ...panelHeaders(code, 'admin'),
          ...sessionHeaders(code, ROOT, 11),
        })
        .send({ revisionId: REVISION });
      expect(crossMarket.body).toEqual({ statusCode: 404, code: 'file.not-found' });

      const text = await http()
        .post(`/sellers/admin/${SELLER}/review/approve`)
        .set({
          'x-market-id': code,
          ...panelHeaders(code, 'admin'),
          ...sessionHeaders(code, ROOT, 12),
        })
        .set('content-type', 'text/plain')
        .send('revisionId');
      expect(text.status).toBe(415);

      const blank = await send(
        'post',
        code,
        'reject',
        { revisionId: REVISION, reason: '  ' },
        sessionHeaders(code, ROOT, 13),
      );
      expect(blank.body).toEqual({ statusCode: 400, code: 'seller-access.reason-required' });

      decider.script.push('seller-access.owner-unverified');
      const unverified = await send(
        'post',
        code,
        'approve',
        { revisionId: REVISION },
        sessionHeaders(code, ROOT, 14),
      );
      expect(unverified.body).toEqual({ statusCode: 409, code: 'seller-access.owner-unverified' });
      expect(decider.calls).toHaveLength(1);
    });
  });
});
