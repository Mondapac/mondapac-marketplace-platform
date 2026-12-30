import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { ADMIN_FLAG_REPOSITORY } from '../src/modules/sellers/application/ports/admin-flag.repository';
import { BUSINESS_FILE_REVISION_REPOSITORY } from '../src/modules/sellers/application/ports/business-file-revision.repository';
import { BUYING_GATE_POLICY } from '../src/modules/sellers/application/ports/buying-gate';
import { REGISTER_CHECK_REPOSITORY } from '../src/modules/sellers/application/ports/register-check.repository';
import { SELLER_FILE_REPOSITORY } from '../src/modules/sellers/application/ports/seller-file.repository';
import { SELLER_PLACED_ORDERS } from '../src/modules/sellers/application/ports/seller-placed-orders';
import {
  TAX_EVIDENCE_REPOSITORY,
  TAX_EVIDENCE_VAULT,
} from '../src/modules/sellers/application/ports/tax-evidence';
import { TAX_PROFILE_REPOSITORY } from '../src/modules/sellers/application/ports/tax-profile.repository';
import {
  TAX_REASON_CIPHER,
  TAX_REGISTRATION_STORE,
} from '../src/modules/sellers/application/ports/tax-registration.store';
import type { BusinessFileRevision } from '../src/modules/sellers/domain/business-file-revision';
import { identifierIndexKeyOf } from '../src/modules/sellers/domain/business-identifier';
import { SellerFile } from '../src/modules/sellers/domain/seller-file';
import {
  SubjectKeyTaxEvidenceVault,
  SubjectKeyTaxReasonCipher,
} from '../src/modules/sellers/infrastructure/subject-key-tax-evidence';
import { ADVISER_TOPICS_FACADE } from '../src/modules/tax/contracts/adviser-topics.contract';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { MALWARE_SCANNER } from '../src/platform/malware/malware-scanner';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { MemoryObjectStore } from '../src/platform/storage/disk-object-store';
import { FakeTaxTopics } from './support/fake-tax-topics';
import { TaggedSubjectKeys } from './support/fake-subject-keys';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { InMemoryRegisterChecks, InMemoryTaxProfiles } from './support/sellers-register-fakes';
import { InMemoryFiles, InMemoryFlags, InMemoryRevisions } from './support/sellers-submit-fakes';
import {
  InMemoryTaxEvidence,
  InMemoryTaxRegistrations,
} from './support/sellers-tax-registration-fakes';
import { createTestApp } from './support/test-app';
import { FakeTaxControls } from './support/tax-controls-fakes';
import { TAX_CONTROLS } from '../src/modules/sellers/application/ports/tax-controls';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The GST card of the admin seller page over HTTP (tax section PR 0.5): the routes under
// `/sellers/admin/:sellerId/tax-registration` with the real guards (session, CSRF, body parsers),
// controller, gate, default roles and use cases on both Market fixtures. The stores are in-memory
// fakes; their SQL is in test/db/sellers-tax-registration.db-spec.ts.

const START = Temporal.Instant.from('2026-12-25T05:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const STEP_UP = 'sellers.tax-registration.change';
const REASON = 'Register extract of 24 December, sent by the seller';
const PDF = Buffer.from('%PDF-1.7 a register extract');

const id = <T extends string>(text: string): Id<T> => {
  const parsed = parseId(text);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const n12 = (n: number) => String(n).padStart(12, '0');
const accountId = (n: number) => id<'Account'>(`01990000-0000-7000-8000-${n12(0xd000 + n)}`);
const sessionId = (n: number) => `01990000-0000-7000-8000-${n12(0xf600 + n)}`;
const ROOT = accountId(1);
const VIEWER = accountId(2);
const COMPLIANCE = accountId(3);
const SELLER = id<'Seller'>(`01990000-0000-7000-8000-${n12(0xc001)}`);
const REVISION = id<'BusinessFileRevision'>(`01990000-0000-7000-8000-${n12(0xd101)}`);

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
let clock: FixedClock;

describe('a seller`s tax registration for an admin over HTTP (tax section PR 0.5)', () => {
  let app: NestExpressApplication;
  let files: InMemoryFiles;
  let revisions: InMemoryRevisions;
  let profiles: InMemoryTaxProfiles;
  let taxControls: FakeTaxControls;
  const http = () => request(app.getHttpServer());

  async function boot(env: Record<string, string> = {}) {
    const keys = new TaggedSubjectKeys();
    files = new InMemoryFiles();
    revisions = new InMemoryRevisions();
    profiles = new InMemoryTaxProfiles();
    const values = new Map<symbol, unknown>([
      [CLOCK, clock],
      [SELLER_FILE_REPOSITORY, files],
      [BUSINESS_FILE_REVISION_REPOSITORY, revisions],
      [TAX_PROFILE_REPOSITORY, profiles],
      [TAX_CONTROLS, taxControls],
      [
        BUYING_GATE_POLICY,
        { read: () => Promise.resolve({ enforced: false, differenceCloses: false, fresh: true }) },
      ],
      [TAX_REGISTRATION_STORE, new InMemoryTaxRegistrations(profiles)],
      [TAX_EVIDENCE_REPOSITORY, new InMemoryTaxEvidence()],
      [TAX_EVIDENCE_VAULT, new SubjectKeyTaxEvidenceVault(new MemoryObjectStore(), keys.port)],
      [TAX_REASON_CIPHER, new SubjectKeyTaxReasonCipher(keys.port)],
      [REGISTER_CHECK_REPOSITORY, new InMemoryRegisterChecks()],
      [ADMIN_FLAG_REPOSITORY, new InMemoryFlags()],
      [SELLER_PLACED_ORDERS, { bind: () => undefined, countIn: () => Promise.resolve(12) }],
      [ADVISER_TOPICS_FACADE, new FakeTaxTopics([])],
      [
        MALWARE_SCANNER,
        { configured: true, scan: () => Promise.resolve({ status: 'clean' as const }) },
      ],
    ]);
    ({ app } = await createTestApp({
      env,
      panelOrigins: true,
      override: (builder) =>
        [...values].reduce(
          (built, [token, value]) => built.overrideProvider(token).useValue(value),
          fakes.override(builder),
        ),
    }));
  }

  const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);
  const roleOf = (code: string, seedCode: string) =>
    [...fakes.roles.values()].find(
      (r) => r.marketId === code && r.scope === 'platform' && r.seedCode === seedCode,
    )!.id;

  async function seeded(code: string) {
    await app.get(SeedRoles).execute(testCallContext(marketOf(code), 'system', 'acts-0001'), {});
    const marketId = code as AccountState['marketId'];
    for (const [n, idOf, seedCode] of [
      [1, ROOT, 'platform-administrator'],
      [2, VIEWER, 'viewer'],
      [3, COMPLIANCE, 'onboarding-compliance'],
    ] as const) {
      fakes.seedAccount({
        id: idOf,
        marketId,
        population: 'admin',
        email: { typed: `Person${n}@Example.com`, normalized: `person${n}@example.com` },
        displayName: `Person ${n}`,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(`01990000-0000-7000-8000-${n12(0xe600 + n)}`),
        marketId,
        accountId: idOf,
        roleId: roleOf(code, seedCode),
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
      fakes.factors.set(idOf, {
        id: id<'SecondFactor'>(`01990000-0000-7000-8000-${n12(0xf700 + n)}`),
        marketId,
        accountId: idOf,
        state: 'active',
        secretCiphertext: 'sealed',
        pendingSecretCiphertext: null,
        lastAcceptedStep: null,
        activatedAt: START,
        lockedAt: null,
        createdAt: START,
        recoveryCodes: Array.from({ length: 10 }, (_, index) => ({
          position: index + 1,
          codeHash: new Uint8Array(32).fill(index + 1),
          usedAt: null,
        })),
        version: 1,
      });
    }
    // An approved seller of this Market who has no answer yet.
    files.add(
      SellerFile.create({
        sellerId: SELLER,
        marketId,
        origin: 'self',
        approvalRequiredAtRegistration: true,
        now: START,
      }),
    );
    revisions.force(marketOf(code), {
      id: REVISION,
      sellerId: SELLER,
      status: 'approved',
      operatingTimezone: 'Australia/Brisbane',
      identifierIndex: identifierIndexKeyOf(new Uint8Array(32).fill(9)),
      taxRegistration: null,
    } as BusinessFileRevision);
    profiles.addEmpty(marketOf(code), SELLER);
  }

  function sessionHeaders(code: string, account: Id<'Account'>, n: number, subject?: string) {
    const issued = tokens.issue();
    if (subject !== undefined) {
      const key = `${code}|${sessionId(n)}|${STEP_UP}`;
      fakes.stepUpProofs.set(key, clock.now());
      fakes.stepUpSubjects.set(key, subject);
    }
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(sessionId(n)),
        marketId: code as AccountState['marketId'],
        accountId: account,
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  const call = (
    method: 'get' | 'post' | 'delete',
    code: string,
    path: string,
    headers: Record<string, string>,
    body?: object,
  ) => {
    const sent = http()
      [method](`/sellers/admin/${SELLER}/tax-registration${path}`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });
    return body === undefined ? sent : sent.send(body);
  };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    taxControls = new FakeTaxControls();
  });
  afterEach(async () => {
    await app.close();
  });

  it('documents its routes in OpenAPI', async () => {
    await boot({ API_DOCS_ENABLED: 'true' });
    const document = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, Record<string, unknown>>;
    };
    const base = '/sellers/admin/{sellerId}/tax-registration';
    expect(
      Object.entries(document.paths)
        .filter(([path]) => path.startsWith(base))
        .map(([path, methods]) => `${path.slice(base.length)} ${Object.keys(methods).join(' ')}`)
        .sort(),
    ).toEqual([
      ' get',
      '/changes post',
      '/check post',
      '/drafts post',
      '/evidence post',
      '/evidence/{evidenceId} delete get',
      '/report/turn-down post',
    ]);
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('records a first answer: file, draft, code for that draft, change', async () => {
      await boot();
      await seeded(code);
      const headers = sessionHeaders(code, ROOT, 1);
      const empty = await call('get', code, '', headers);
      expect(empty.status).toBe(200);
      expect(empty.headers['cache-control']).toBe('no-store');
      expect(empty.body).toMatchObject({ stage: 'approved', answer: null, periods: [] });

      const uploaded = await call('post', code, '/evidence', headers, {
        file: PDF.toString('base64'),
      });
      expect(uploaded.status).toBe(200);
      const file = uploaded.body as { id: string };
      expect(uploaded.body).toEqual({
        id: file.id,
        mediaType: 'application/pdf',
        byteSize: PDF.length,
      });

      const prepared = await call('post', code, '/drafts', headers, {
        kind: 'first',
        registered: true,
        effectiveFrom: '2026-12-01',
        reason: REASON,
        evidenceIds: [file.id],
      });
      expect(prepared.status).toBe(200);
      const draft = prepared.body as { draftId: string; subject: string };
      expect(prepared.body).toEqual({
        draftId: draft.draftId,
        subject: `${draft.draftId}:1`,
        expiresAt: START.add({ minutes: 30 }).toString(),
        ordersAffected: 12,
        registerDiffers: false,
      });

      const { draftId } = draft;
      // A code given for another draft opens nothing.
      const wrong = await call(
        'post',
        code,
        '/changes',
        sessionHeaders(code, ROOT, 2, `${REVISION}:1`),
        { draftId },
      );
      expect(wrong.status).toBe(403);
      expect(wrong.body).toMatchObject({
        code: 'second-factor.required',
        details: { actionKey: STEP_UP },
      });
    });

    it('refuses a change while a second admin is required, and counts for the readiness list', async () => {
      await boot();
      await seeded(code);
      const headers = sessionHeaders(code, ROOT, 1);
      taxControls.require(ROOT);
      const body = { kind: 'first', registered: true, effectiveFrom: '2026-12-01' };
      const refused = await call('post', code, '/drafts', headers, {
        ...body,
        reason: REASON,
        evidenceIds: [REVISION],
      });
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ code: 'tax.second-admin-no-step' });

      const counts = (path: string, with_: Record<string, string>) =>
        http()
          .get(path)
          .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...with_ });
      const path = '/sellers/admin/tax/readiness';
      const answer = await counts(path, headers);
      expect(answer.status).toBe(200);
      expect(answer.headers['cache-control']).toBe('no-store');
      expect(answer.body).toEqual({
        approved: 0,
        differs: 0,
        notChecked: 0,
        closed: 0,
        closedWhen: { warn: 0, close: 0 },
        enforced: false,
      });
      expect((await counts(path, sessionHeaders(code, VIEWER, 2))).status).toBe(403);
      expect((await counts(path, {})).status).toBe(401);
    });

    it('applies the change with the right code and serves its file as an attachment', async () => {
      await boot();
      await seeded(code);
      const headers = sessionHeaders(code, ROOT, 1);
      const uploaded = await call('post', code, '/evidence', headers, {
        file: PDF.toString('base64'),
      });
      const { id: evidenceId } = uploaded.body as { id: string };
      const prepared = await call('post', code, '/drafts', headers, {
        kind: 'first',
        registered: false,
        reason: REASON,
        evidenceIds: [evidenceId],
      });
      const { draftId, subject } = prepared.body as { draftId: string; subject: string };
      const applied = await call('post', code, '/changes', sessionHeaders(code, ROOT, 2, subject), {
        draftId,
      });
      expect(applied.status).toBe(200);
      expect(applied.body).toMatchObject({ changeId: draftId, ordersAffected: 0 });

      const view = await call('get', code, '', headers);
      expect(view.body).toMatchObject({
        answer: { registered: false, state: 'settled', settledBy: 'admin' },
        changes: [{ kind: 'first', reason: REASON, evidence: [{ id: evidenceId }] }],
      });
      const opened = await call('get', code, `/evidence/${evidenceId}`, headers).buffer(true);
      expect(opened.status).toBe(200);
      expect(opened.headers).toMatchObject({
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="evidence-${evidenceId}.pdf"`,
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
      });
      expect((await call('delete', code, `/evidence/${evidenceId}`, headers)).status).toBe(404);
    });

    it('is for a Platform Administrator only, and needs the CSRF header', async () => {
      await boot();
      await seeded(code);
      for (const [n, account] of [VIEWER, COMPLIANCE].entries()) {
        const headers = sessionHeaders(code, account, n + 1);
        for (const [method, path, body] of [
          ['get', '', undefined],
          ['get', `/evidence/${REVISION}`, undefined],
          ['post', '/check', {}],
          ['post', '/drafts', {}],
          ['post', '/changes', { draftId: REVISION }],
          ['post', '/evidence', { file: PDF.toString('base64') }],
          ['delete', `/evidence/${REVISION}`, undefined],
        ] as const) {
          const refused = await call(method, code, path, headers, body);
          expect([path, refused.status]).toEqual([path, 403]);
          expect(refused.body).toMatchObject({ code: 'access.denied' });
        }
      }
      const { cookie } = sessionHeaders(code, ROOT, 9);
      const unsigned = await call('post', code, '/drafts', { cookie }, {});
      expect(unsigned.body).toMatchObject({ code: 'request.csrf' });
    });

    it('answers a wrong body with its fields and a refused rule with its code', async () => {
      await boot();
      await seeded(code);
      const headers = sessionHeaders(code, ROOT, 1);
      const send = (path: string, body: object) => call('post', code, path, headers, body);
      for (const [path, body] of [
        ['/evidence', {}],
        ['/evidence', { file: 'not base64!' }],
        ['/drafts', { kind: 'other' }],
        ['/changes', { draftId: REVISION, reason: REASON }],
        ['/check', { registered: true }],
      ] as const) {
        const refused = await send(path, body);
        expect([path, refused.status]).toEqual([path, 400]);
        expect(refused.body).toMatchObject({ code: 'validation.failed' });
      }
      expect((await send('/changes', { draftId: REVISION })).status).toBe(404);
      const page = Buffer.from('<html></html>').toString('base64');
      expect((await send('/evidence', { file: page })).status).toBe(415);
    });
  });
});
