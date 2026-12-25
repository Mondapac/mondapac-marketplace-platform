import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { REGISTRY_CIPHER } from '../src/modules/certification/application/ports/registry-cipher';
import { CERTIFICATION_REGISTRY_REPOSITORY } from '../src/modules/certification/application/ports/registry.repository';
import type { TypeRevisionContent } from '../src/modules/certification/domain/type-revision';
import { ADMIN_REGISTRY_STATUS } from '../src/modules/certification/presentation/registry-http';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { SYSTEM_REQUEST_RECORDER } from '../src/modules/system-requests';
import { CLOCK } from '../src/platform/clock/clock.module';
import { OUTBOX_WRITER } from '../src/platform/events/outbox-writer';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { MemoryOutbox } from './support/certification-fakes';
import { FakeRegistryCipher, MemoryRegistry } from './support/certification-registry-fakes';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { RecordingReview } from './support/system-request-fakes';
import { createTestApp } from './support/test-app';
import {
  panelHeaders,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
  testMarketId,
} from './support/test-config';

// The type and issuer registry routes over HTTP (certification slice 12; AC 19; H1): the real
// guards, CSRF, closed bodies, controllers, the gate with the real role seed and the use cases;
// the registry and its cipher as in-memory fakes. Proved here: the protected edit keys are in no
// default role and come only through a custom role, a default role reads but cannot write, the
// requester of a reactivation cannot approve it while a second editor can, the status of the
// refusals, and that the expert reference reaches no log line, event or audit row.

const START = Temporal.Instant.from('2026-10-17T00:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const REFERENCE = 'Canary-Memo-5X7 of Nowhere';
const NEW_REFERENCE = 'Canary-Memo-8K2 of Nowhere';
const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const EDITOR_A = id<'Account'>(0xa301);
const EDITOR_B = id<'Account'>(0xa302);
const REVIEWER = id<'Account'>(0xa303);
const VIEWER = id<'Account'>(0xa304);
const TYPE = id<'CertificationType'>(0xc301);
const TYPE_REVISION = id<'CertificationTypeRevision'>(0xc401);
const EDITOR_ROLE = id<'Role'>(0xf401);

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe('certification registry routes over HTTP (integration)', () => {
  let app: NestExpressApplication;
  let clock: FixedClock;
  let registry: MemoryRegistry;
  let outbox: MemoryOutbox;
  /** System requests' recorder; area certification is not reviewed unless a test says so. */
  let review: RecordingReview;
  let logged: string[];
  const http = () => request(app.getHttpServer());

  async function boot() {
    ({ app } = await createTestApp({
      env: { LOG_LEVEL: 'info' },
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(OUTBOX_WRITER)
          .useValue(outbox)
          // Rolls the registry back when a use case refuses, as a transaction does.
          .overrideProvider(UNIT_OF_WORK)
          .useValue(registry.unitOfWork)
          .overrideProvider(CERTIFICATION_REGISTRY_REPOSITORY)
          .useValue(registry)
          .overrideProvider(REGISTRY_CIPHER)
          .useValue(new FakeRegistryCipher())
          .overrideProvider(SYSTEM_REQUEST_RECORDER)
          .useValue(review),
    }));
    const out = process.stdout.write.bind(process.stdout);
    jest.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown, ...rest: unknown[]) => {
      logged.push(String(chunk));
      return (out as (...a: unknown[]) => boolean)(chunk, ...rest);
    });
  }

  const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);

  async function seeded(code: string) {
    const market = marketOf(code);
    await app.get(SeedRoles).execute(testCallContext(market, 'system', 'registry-0001'), {});
    const marketId = code as AccountState['marketId'];
    const roleOf = (seedCode: string) =>
      [...fakes.roles.values()].find(
        (r) => r.marketId === code && r.scope === 'platform' && r.seedCode === seedCode,
      )!.id;
    fakes.seedRole({
      id: EDITOR_ROLE,
      marketId,
      scope: 'platform',
      kind: 'custom',
      seedCode: null,
      seedVersion: null,
      sellerId: null,
      name: 'Registry editor',
      permissionKeys: [
        'certification.type.view',
        'certification.type.edit',
        'certification.issuer.view',
        'certification.issuer.edit',
      ],
      version: 1,
      createdAt: START,
    });
    let n = 0;
    const account = (accountId: Id<'Account'>, label: string, roleId: Id<'Role'>) => {
      n += 1;
      fakes.seedAccount({
        id: accountId,
        marketId,
        population: 'admin',
        email: { typed: `${label}@Example.com`, normalized: `${label}@example.com` },
        displayName: `Name ${label}`,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(0xe950 + n),
        marketId,
        accountId,
        roleId,
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
    };
    account(EDITOR_A, 'editor-a', EDITOR_ROLE);
    account(EDITOR_B, 'editor-b', EDITOR_ROLE);
    account(REVIEWER, 'reviewer', roleOf('certification-reviewer'));
    account(VIEWER, 'viewer', roleOf('viewer'));

    const locales = configs.get(testMarketId(code))!.supportedLocales;
    const content: TypeRevisionContent = {
      verificationMode: 'THIRD_PARTY_DOCUMENT',
      requiresIssuerRegistry: true,
      requiresDocument: true,
      requiresExpiry: true,
      defaultBasis: 'SELLER_REQUIRED',
      autoApproveSelfDeclaration: false,
      badgeIconKey: 'seal',
      locales: Object.fromEntries(
        locales.map((l) => [
          l,
          { name: 'Qorvane', customerDescription: 'Holds a certificate.', claimTerms: ['qorvane'] },
        ]),
      ),
    };
    registry.addType(
      market,
      { id: TYPE, code: 'qorvane', status: 'active' },
      { id: TYPE_REVISION, content },
      START,
      'seed',
    );
  }

  function sessionOf(code: string, account: Id<'Account'>, n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(0xf600 + n),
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
      'x-market-id': code,
      ...panelHeaders(code, 'admin'),
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  const types = '/certification/admin/types';
  const issuers = '/certification/admin/issuers';

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    registry = new MemoryRegistry();
    outbox = new MemoryOutbox();
    review = new RecordingReview();
    logged = [];
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('maps the refusals of the routes to their status', () => {
    expect(ADMIN_REGISTRY_STATUS).toMatchObject({
      'validation.failed': 400,
      'review.second-admin-required': 403,
      'review.not-proposer': 403,
      'type.not-found': 404,
      'issuer.not-found': 404,
      'proposal.not-found': 404,
      'conflict.stale': 409,
      'review.proposal-pending': 409,
      'issuer.confirmation-count-mismatch': 409,
      'type.revision-invalid': 422,
      'issuer.expert-approval-not-new': 422,
    });
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('keeps the protected edit keys out of every default role', async () => {
      await boot();
      await seeded(code);
      const seeded_ = [...fakes.roles.values()].filter(
        (r) => r.marketId === code && r.kind !== 'custom',
      );
      expect(seeded_.length).toBeGreaterThan(0);
      for (const role of seeded_) {
        expect(role.permissionKeys).not.toContain('certification.type.edit');
        expect(role.permissionKeys).not.toContain('certification.issuer.edit');
      }
      // The Platform Administrator holds every key by its own rule, not by a list.
      const platform = seeded_.filter(
        (r) => r.scope === 'platform' && r.seedCode !== 'platform-administrator',
      );
      for (const role of platform) expect(role.permissionKeys).toContain('certification.type.view');
    }, 30_000);

    it('lets a default role read but not write', async () => {
      await boot();
      await seeded(code);
      const viewer = sessionOf(code, VIEWER, 1);
      const reviewer = sessionOf(code, REVIEWER, 2);
      const list = await http().get(types).set(viewer).expect(200);
      expect(list.headers['cache-control']).toContain('no-store');
      expect(list.body).toMatchObject({ items: [{ typeId: TYPE, code: 'qorvane' }] });
      await http().get(`${types}/${TYPE}`).set(viewer).expect(200);
      await http().get(issuers).set(reviewer).expect(200);
      const refused = await http()
        .post(`${types}/${TYPE}/deactivate`)
        .set(reviewer)
        .send({ version: 1 })
        .expect(403);
      expect(refused.body).toMatchObject({ code: 'access.denied' });
      await http()
        .post(issuers)
        .set(reviewer)
        .send({ typeId: TYPE, displayName: 'Example Certifiers' })
        .expect(403);
      expect(registry.state.issuers.size).toBe(0);
      expect(registry.state.types.get(TYPE)!.status).toBe('active');
    }, 30_000);

    it('walks an issuer through both forms and a two-admin reactivation (AC 19, H1)', async () => {
      await boot();
      await seeded(code);
      const a = sessionOf(code, EDITOR_A, 3);
      const b = sessionOf(code, EDITOR_B, 4);

      const created = await http()
        .post(issuers)
        .set(a)
        .send({ typeId: TYPE, displayName: 'Example Certifiers' })
        .expect(201);
      const issuerId = (created.body as { issuerId: string }).issuerId;
      expect(created.body).toMatchObject({ state: 'proposed', version: 1 });
      await http()
        .post(`${issuers}/${issuerId}/activate`)
        .set(a)
        .send({ version: 1, expertApproval: { confirmedBy: 'Expert', reference: REFERENCE } })
        .expect(200);
      const reference = await http()
        .get(`${issuers}/${issuerId}/expert-reference`)
        .set(a)
        .expect(200);
      expect(reference.headers['cache-control']).toBe('private, no-store');
      expect(reference.body).toMatchObject({ current: { reference: REFERENCE } });

      await http()
        .post(`${issuers}/${issuerId}/close-to-new`)
        .set(a)
        .send({ version: 2 })
        .expect(200);
      const asked = await http()
        .post(`${issuers}/${issuerId}/reactivation`)
        .set(a)
        .send({ version: 3, expertApproval: { confirmedBy: 'Expert', reference: NEW_REFERENCE } })
        .expect(200);
      const proposalId = (asked.body as { proposalId: string }).proposalId;
      const same = await http()
        .post(`${issuers}/${issuerId}/reactivations/${proposalId}/approve`)
        .set(a)
        .send({ version: 1 })
        .expect(403);
      expect(same.body).toMatchObject({ code: 'review.second-admin-required' });
      const approved = await http()
        .post(`${issuers}/${issuerId}/reactivations/${proposalId}/approve`)
        .set(b)
        .send({ version: 1 })
        .expect(200);
      expect(approved.body).toMatchObject({ state: 'active', issuerVersion: 4 });

      const page = await http().get(`${issuers}/${issuerId}`).set(b).expect(200);
      expect(page.body).toMatchObject({ state: 'active', affectedCertificates: 0 });
      const mismatch = await http()
        .post(`${issuers}/${issuerId}/derecognise`)
        .set(b)
        .send({ version: 4, affectedCertificates: 3 })
        .expect(409);
      expect(mismatch.body).toMatchObject({ code: 'issuer.confirmation-count-mismatch' });
      await http()
        .post(`${issuers}/${issuerId}/derecognise`)
        .set(b)
        .send({ version: 4, affectedCertificates: 0 })
        .expect(200);

      expect(outbox.events.map((e) => [e.type, (e.payload as { form?: string }).form])).toEqual([
        ['certification.issuer-deactivated.v1', 'closed-to-new'],
        ['certification.relaxation-proposed.v1', undefined],
        ['certification.issuer-deactivated.v1', 'derecognised'],
      ]);
      expect(fakes.audits.map((x) => x.action)).toEqual(
        expect.arrayContaining([
          'certification.issuer.created',
          'certification.issuer.activated',
          'certification.issuer.expert-reference-viewed',
          'certification.issuer.closed-to-new',
          'certification.issuer.reactivation-requested',
          'certification.issuer.reactivation-approved',
          'certification.issuer.derecognised',
        ]),
      );
      const everything = JSON.stringify({ logged, events: outbox.events, audits: fakes.audits });
      expect(everything).not.toContain('Canary-Memo');
    }, 30_000);

    it('registers and retires a contact of an issuer, for the edit key only', async () => {
      await boot();
      await seeded(code);
      const a = sessionOf(code, EDITOR_A, 3);
      const created = await http()
        .post(issuers)
        .set(a)
        .send({ typeId: TYPE, displayName: 'Example Certifiers' })
        .expect(201);
      const { issuerId } = created.body as { issuerId: string };
      const contacts = `${issuers}/${issuerId}/contacts`;
      const body = { version: 1, kind: 'web-page', value: 'canary.example/verify' };
      const reviewer = sessionOf(code, REVIEWER, 2);
      await http().post(contacts).set(reviewer).send(body).expect(403);
      await http()
        .post(contacts)
        .set(a)
        .send({ ...body, issuerId })
        .expect(400);
      const added = await http().post(contacts).set(a).send(body).expect(201);
      const { contactId } = added.body as { contactId: string };
      expect(added.body).toEqual({ issuerId, contactId, version: 2 });
      const twice = await http()
        .post(contacts)
        .set(a)
        .send({ ...body, version: 2 })
        .expect(409);
      expect(twice.body).toMatchObject({ code: 'issuer.contact-exists' });

      const page = await http().get(`${issuers}/${issuerId}`).set(reviewer).expect(200);
      expect((page.body as { contacts: unknown[] }).contacts).toEqual([
        expect.objectContaining({ contactId, value: 'https://canary.example/verify' }),
      ]);
      const retire = `${contacts}/${contactId}/retire`;
      await http().post(retire).set(reviewer).send({ version: 2 }).expect(403);
      await http().post(retire).set(a).send({ version: 2 }).expect(200);
      const gone = await http().post(retire).set(a).send({ version: 3 }).expect(404);
      expect(gone.body).toMatchObject({ code: 'issuer.contact-not-found' });
      const everything = JSON.stringify({ logged, events: outbox.events, audits: fakes.audits });
      expect(everything).not.toContain('canary.example');
    }, 30_000);

    it('deactivates a type and reactivates it with a second editor (H1)', async () => {
      await boot();
      await seeded(code);
      const a = sessionOf(code, EDITOR_A, 5);
      const b = sessionOf(code, EDITOR_B, 6);
      await http().post(`${types}/${TYPE}/deactivate`).set(a).send({ version: 1 }).expect(200);
      const asked = await http()
        .post(`${types}/${TYPE}/reactivation`)
        .set(a)
        .send({ version: 2, reason: 'Back in use' })
        .expect(200);
      const proposalId = (asked.body as { proposalId: string }).proposalId;
      await http()
        .post(`${types}/${TYPE}/reactivations/${proposalId}/approve`)
        .set(a)
        .send({ version: 1 })
        .expect(403);
      // Only the requester withdraws.
      await http()
        .post(`${types}/${TYPE}/proposals/${proposalId}/withdraw`)
        .set(b)
        .send({ version: 1 })
        .expect(403);
      const approved = await http()
        .post(`${types}/${TYPE}/reactivations/${proposalId}/approve`)
        .set(b)
        .send({ version: 1 })
        .expect(200);
      expect(approved.body).toMatchObject({ status: 'active', typeVersion: 3 });
      expect(outbox.events.map((e) => e.type)).toEqual([
        'certification.certification-type-deactivated.v1',
        'certification.relaxation-proposed.v1',
        'certification.certification-type-activated.v1',
      ]);
    }, 30_000);

    it('lets one admin reactivate a type once the rule is off, with a reason and a code (certificates 0.1)', async () => {
      await boot();
      await seeded(code);
      const a = sessionOf(code, EDITOR_A, 15);
      const session = id<'Session'>(0xf600 + 15);
      const prove = (action: string, subject?: string) => {
        const key = `${code}|${session}|${action}`;
        fakes.stepUpProofs.set(key, clock.now());
        if (subject === undefined) fakes.stepUpSubjects.delete(key);
        else fakes.stepUpSubjects.set(key, subject);
      };
      fakes.factors.set(EDITOR_A, {
        id: id<'SecondFactor'>(0xf301),
        marketId: code as AccountState['marketId'],
        accountId: EDITOR_A,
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
      const rule = '/certification/admin/type-approval-rule';

      // The rule: any type viewer reads it; a change takes the edit key, the CSRF token and a code.
      const viewer = sessionOf(code, VIEWER, 16);
      expect((await http().get(rule).set(viewer).expect(200)).body).toEqual({
        secondAdminRequired: true,
        version: 0,
        updatedAt: null,
        updatedBy: null,
      });
      const off = { secondAdminRequired: false, version: 0 };
      await http().put(rule).set(viewer).send(off).expect(403);
      await http()
        .put(rule)
        .set({ ...a, 'x-csrf-token': 'not-the-token' })
        .send(off)
        .expect(403);
      await http()
        .put(rule)
        .set(a)
        .send({ ...off, reason: 'x' })
        .expect(400);
      const asked = await http().put(rule).set(a).send(off).expect(403);
      expect(asked.body).toMatchObject({
        code: 'second-factor.required',
        details: { actionKey: 'certification.type-approval-rule.change' },
      });
      prove('certification.type-approval-rule.change');
      const saved = await http().put(rule).set(a).send(off).expect(200);
      expect(saved.body).toMatchObject({ secondAdminRequired: false, version: 1 });
      prove('certification.type-approval-rule.change');
      await http().put(rule).set(a).send({ secondAdminRequired: true, version: 0 }).expect(409);

      // The reactivation, by its own proposer.
      await http().post(`${types}/${TYPE}/deactivate`).set(a).send({ version: 1 }).expect(200);
      const waiting = await http()
        .post(`${types}/${TYPE}/reactivation`)
        .set(a)
        .send({ version: 2 })
        .expect(200);
      const { proposalId } = waiting.body as { proposalId: string };
      const approve = `${types}/${TYPE}/reactivations/${proposalId}/approve`;
      const read = await http().get(`${types}/${TYPE}`).set(a).expect(200);
      const { selfApproval } = (
        read.body as {
          pendingReactivation: { selfApproval: { actionKey: string; subject: string } };
        }
      ).pendingReactivation;
      expect(selfApproval).toEqual({
        actionKey: 'certification.type.self-approve',
        subject: `${TYPE}:${proposalId}:1`,
      });
      await http().post(approve).set(a).send({ version: 1 }).expect(400);
      const send = { version: 1, reason: 'Canary-Reason-7Q' };
      prove(selfApproval.actionKey, `${TYPE}:${proposalId}:2`);
      const refused = await http().post(approve).set(a).send(send).expect(403);
      expect(refused.body).toMatchObject({
        code: 'second-factor.required',
        details: { actionKey: selfApproval.actionKey },
      });
      prove(selfApproval.actionKey, selfApproval.subject);
      const approved = await http().post(approve).set(a).send(send).expect(200);
      expect(approved.body).toMatchObject({ status: 'active', typeVersion: 3 });
      expect(logged.join('')).not.toContain('Canary-Reason-7Q');
    }, 30_000);

    it('asks for a note on a published type revision while area certification is reviewed', async () => {
      review.review('certification', 'medium');
      await boot();
      await seeded(code);
      const a = sessionOf(code, EDITOR_A, 8);
      const read = await http().get(`${types}/${TYPE}`).set(a).expect(200);
      const body = read.body as {
        review: unknown;
        published: { content: TypeRevisionContent };
      };
      expect(body.review).toEqual({ reviewed: true, risk: 'medium' });
      const { content } = body.published;
      const renamed: TypeRevisionContent = {
        ...content,
        locales: Object.fromEntries(
          Object.entries(content.locales).map(([l, c]) => [l, { ...c, name: 'Qorvane Seal' }]),
        ),
      };

      const noNote = await http()
        .post(`${types}/${TYPE}/revisions`)
        .set(a)
        .send({ version: 1, content: renamed })
        .expect(400);
      expect(noNote.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'note', code: 'required' }] },
      });
      // The unit here does not roll the memory store back; the unit spec and
      // test/db/certification-system-requests.db-spec.ts prove the refusal leaves nothing behind.
      expect(review.opened).toEqual([]);
      registry.state.types.get(TYPE)!.publishedRevisionId = TYPE_REVISION;
      registry.state.types.get(TYPE)!.version = 1;
      outbox.events.length = 0;

      const saved = await http()
        .post(`${types}/${TYPE}/revisions`)
        .set(a)
        .send({ version: 1, content: renamed, note: 'Brand name' })
        .expect(200);
      expect(saved.body).toMatchObject({
        outcome: 'published',
        version: 2,
        request: { id: expect.any(String) as string, number: 1 },
      });
      expect(review.opened).toEqual([
        expect.objectContaining({
          area: 'certification',
          subjectKind: 'certification.type-revision',
          subjectRef: TYPE,
          before: { revisionId: TYPE_REVISION, revisionNo: 1 },
          note: 'Brand name',
        }),
      ]);
      // The note is the reviewer's, not the log's.
      expect(logged.join('')).not.toContain('Brand name');
    }, 30_000);

    it('saves the seller guide and the requirements of a type, and names an invalid one (build brief 1.1a)', async () => {
      await boot();
      await seeded(code);
      const a = sessionOf(code, EDITOR_A, 9);
      const read = async () =>
        (await http().get(`${types}/${TYPE}`).set(a).expect(200)).body as {
          published: { content: TypeRevisionContent };
        };
      const { content } = (await read()).published;
      const requirement = (title: string) => ({
        key: 'audit-report',
        kind: 'file',
        required: true,
        locales: Object.fromEntries(
          Object.keys(content.locales).map((l) => [l, { title, help: null }]),
        ),
        choices: [],
      });
      const withRequirement = (title: string) => ({
        ...content,
        locales: Object.fromEntries(
          Object.entries(content.locales).map(([l, c]) => [l, { ...c, sellerGuide: 'Ask first.' }]),
        ),
        requirements: [requirement(title)],
      });
      const refused = await http()
        .post(`${types}/${TYPE}/revisions`)
        .set(a)
        .send({ version: 1, content: withRequirement('<b>Report</b>') })
        .expect(422);
      expect(refused.body).toMatchObject({
        code: 'type.revision-invalid',
        details: {
          issues: Object.keys(content.locales).map((locale) => ({
            code: 'type.requirement-text-invalid',
            requirement: 0,
            locale,
          })),
        },
      });
      await http()
        .post(`${types}/${TYPE}/revisions`)
        .set(a)
        .send({ version: 1, content: withRequirement('Audit report') })
        .expect(200);
      const saved = (await read()).published.content;
      expect(saved.requirements).toEqual([requirement('Audit report')]);
      expect(Object.values(saved.locales).map((l) => l.sellerGuide)).toEqual(
        Object.keys(content.locales).map(() => 'Ask first.'),
      );
      expect(logged.join('')).not.toContain('Audit report');
    }, 30_000);

    it('saves the limits of a type and names an invalid one (build brief 1.1b)', async () => {
      await boot();
      await seeded(code);
      const a = sessionOf(code, EDITOR_A, 9);
      const read = async () =>
        (await http().get(`${types}/${TYPE}`).set(a).expect(200)).body as {
          published: { content: TypeRevisionContent };
        };
      const { content } = (await read()).published;
      const limits = {
        maxValidityMonths: 12,
        minDaysLeft: 30,
        reminderDays: [60, 7],
        reviewChecks: [{ key: 'seal', text: 'Look at the seal' }],
      };
      const post = (over: object) =>
        http()
          .post(`${types}/${TYPE}/revisions`)
          .set(a)
          .send({ version: 1, content: { ...content, ...limits, ...over } });
      expect((await post({ minDaysLeft: 400 }).expect(422)).body).toMatchObject({
        code: 'type.revision-invalid',
        details: { issues: [{ code: 'type.min-days-left-invalid' }] },
      });
      await post({ reminderDays: 'daily' }).expect(400);
      await post({}).expect(200);
      expect((await read()).published.content).toMatchObject(limits);
      const options = await http().get(`${types}/new-options`).set(a).expect(200);
      expect((options.body as { limits: object }).limits).toMatchObject({
        eligibleActivities: 100,
        validityMonthsMax: 120,
        minDaysLeftMax: 365,
        reminderDays: 6,
        reminderDaysMax: 366,
        reviewChecks: 6,
        reviewCheckMaxLength: 200,
      });
    }, 30_000);

    it('takes a closed JSON body with the CSRF token only', async () => {
      await boot();
      await seeded(code);
      const a = sessionOf(code, EDITOR_A, 7);
      const noCsrf: Partial<typeof a> = { ...a };
      delete noCsrf['x-csrf-token'];
      await http().post(`${types}/${TYPE}/deactivate`).set(noCsrf).send({ version: 1 }).expect(403);
      const unknown = await http()
        .post(`${types}/${TYPE}/deactivate`)
        .set(a)
        .send({ version: 1, status: 'inactive' })
        .expect(400);
      expect(unknown.body).toMatchObject({ code: 'validation.failed' });
      await http()
        .post(`${types}/${TYPE}/deactivate`)
        .set(a)
        .set('content-type', 'text/plain')
        .send('version=1')
        .expect(415);
      await http().get(`${types}/not-an-id`).set(a).expect(400);
      expect(registry.state.types.get(TYPE)!.status).toBe('active');
    }, 30_000);
  });
});
