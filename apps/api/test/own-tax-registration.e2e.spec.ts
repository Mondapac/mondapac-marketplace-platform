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
import { RATE_COUNTER_REPOSITORY } from '../src/modules/sellers/application/ports/rate-counter.repository';
import { REGISTER_CHECK_REPOSITORY } from '../src/modules/sellers/application/ports/register-check.repository';
import { SELLER_FILE_REPOSITORY } from '../src/modules/sellers/application/ports/seller-file.repository';
import { TAX_PROFILE_REPOSITORY } from '../src/modules/sellers/application/ports/tax-profile.repository';
import { TAX_REGISTRATION_STORE } from '../src/modules/sellers/application/ports/tax-registration.store';
import type { BusinessFileRevision } from '../src/modules/sellers/domain/business-file-revision';
import { identifierIndexKeyOf } from '../src/modules/sellers/domain/business-identifier';
import { SellerFile } from '../src/modules/sellers/domain/seller-file';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { InMemoryRegisterChecks, InMemoryTaxProfiles } from './support/sellers-register-fakes';
import {
  InMemoryCounters,
  InMemoryFiles,
  InMemoryFlags,
  InMemoryRevisions,
} from './support/sellers-submit-fakes';
import { InMemoryTaxRegistrations } from './support/sellers-tax-registration-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The seller's own GST page over HTTP (tax section PR 4.1): the routes under
// `/sellers/own-tax-registration` with the real guards (session, CSRF, body parsers), controller, gate,
// default roles and use cases on both Market fixtures. Neither has a register here, so a report waits
// for an admin; the register's part is in register-lookup.use-case.spec.ts and the SQL in
// test/db/sellers-tax-registration.db-spec.ts.

const START = Temporal.Instant.from('2026-12-26T00:00:00Z');
const ROUTE = '/sellers/own-tax-registration';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const OWNER = id<'Account'>(0xa301);
const SELLER = id<'Seller'>(0xb301);
const REVISION = id<'BusinessFileRevision'>(0xc301);

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe('my own tax registration over HTTP (integration)', () => {
  let app: NestExpressApplication;
  let files: InMemoryFiles;
  let revisions: InMemoryRevisions;
  let profiles: InMemoryTaxProfiles;
  const clock = new FixedClock(START);

  beforeEach(async () => {
    fakes.reset();
    files = new InMemoryFiles();
    revisions = new InMemoryRevisions();
    profiles = new InMemoryTaxProfiles();
    const values = new Map<symbol, unknown>([
      [CLOCK, clock],
      [SELLER_FILE_REPOSITORY, files],
      [BUSINESS_FILE_REVISION_REPOSITORY, revisions],
      [TAX_PROFILE_REPOSITORY, profiles],
      [TAX_REGISTRATION_STORE, new InMemoryTaxRegistrations(profiles)],
      [REGISTER_CHECK_REPOSITORY, new InMemoryRegisterChecks()],
      [ADMIN_FLAG_REPOSITORY, new InMemoryFlags()],
      [RATE_COUNTER_REPOSITORY, new InMemoryCounters()],
    ]);
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        [...values].reduce(
          (built, [token, value]) => built.overrideProvider(token).useValue(value),
          fakes.override(builder),
        ),
    }));
  });
  afterEach(async () => {
    await app.close();
  });

  /** An owner with a session of a seller in `state`; answers the request's headers. */
  async function ownerOf(code: string, state: 'approved' | 'suspended' | 'pending') {
    const market = testMarketContext(code, PLATFORM_TENANT_ID);
    const marketId = code as AccountState['marketId'];
    await app.get(SeedRoles).execute(testCallContext(market, 'system', 'buying-0001'), {});
    const role = [...fakes.roles.values()].find(
      (r) => r.marketId === marketId && r.scope === 'seller' && r.seedCode === 'seller-owner',
    )!;
    fakes.seedSellerAccess({
      sellerId: SELLER,
      marketId,
      origin: 'self',
      state,
      stateChangedAt: START,
      reapplyCount: 0,
      registeredAt: START,
      version: 3,
      createdAt: START,
    });
    fakes.seedAccount({
      id: OWNER,
      marketId,
      population: 'seller',
      email: { typed: 'owner@example.com', normalized: 'owner@example.com' },
      displayName: 'Owner',
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
    fakes.seedAssignment({
      id: id<'RoleAssignment'>(0xe301),
      marketId,
      accountId: OWNER,
      roleId: role.id,
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
    fakes.seedMembership({
      id: id<'SellerMembership'>(0xf301),
      marketId,
      accountId: OWNER,
      sellerId: SELLER,
      state: 'active',
      removedAt: null,
      version: 1,
      createdAt: START,
    });
    // Its approved file holds no answer yet.
    files.add(
      SellerFile.create({
        sellerId: SELLER,
        marketId,
        origin: 'self',
        approvalRequiredAtRegistration: true,
        now: START,
      }),
    );
    revisions.force(market, {
      id: REVISION,
      sellerId: SELLER,
      status: 'approved',
      operatingTimezone: 'Australia/Brisbane',
      identifierIndex: identifierIndexKeyOf(new Uint8Array(32).fill(9)),
      taxRegistration: null,
    } as BusinessFileRevision);
    profiles.addEmpty(market, SELLER);
    const issued = tokens.issue();
    await fakes.sessionRepository.add(
      market,
      openSession({
        id: id<'Session'>(0xf401),
        marketId,
        accountId: OWNER,
        population: 'seller',
        sellerId: SELLER,
        transport: 'cookie',
        lifetime: { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 },
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      ...headersOf(code),
      cookie: `__Host-session-seller-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }
  const headersOf = (code: string): Record<string, string> => ({
    'x-market-id': code,
    ...panelHeaders(code, 'seller'),
  });
  const get = (headers: Record<string, string>) =>
    request(app.getHttpServer()).get(ROUTE).set(headers);

  const post = (headers: Record<string, string>, path: string, body: object) =>
    request(app.getHttpServer()).post(`${ROUTE}/${path}`).set(headers).send(body);

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('takes a report, shows it, and lets the owner take it back', async () => {
      const owner = await ownerOf(code, 'approved');
      const empty = await get(owner).expect(200);
      expect(empty.headers['cache-control']).toBe('no-store');
      expect(empty.body).toEqual({ zone: 'Australia/Brisbane', answer: null, report: null });
      const report = { registered: true, effectiveFrom: '2026-12-01' };
      const sent = await post(owner, 'report', report).expect(200);
      expect(sent.body).toMatchObject({ ...report, status: 'open', refusal: null, version: 1 });
      // It has no effect yet.
      const waiting = await get(owner).expect(200);
      expect(waiting.body).toMatchObject({ answer: null, report: sent.body as object });
      const second = await post(owner, 'report', report).expect(409);
      expect(second.body).toMatchObject({ code: 'tax-report.open-exists' });
      const { id: reportId } = sent.body as { id: string };
      await post(owner, 'report/withdraw', { reportId, version: 1 }).expect(204);
      const after = await post(owner, 'report/withdraw', { reportId, version: 1 }).expect(409);
      expect(after.body).toMatchObject({ code: 'tax-report.not-open' });
      const gone = await get(owner).expect(200);
      expect(gone.body).toMatchObject({ report: { status: 'withdrawn' } });
    });

    it('refuses a wrong date, a foreign field and a fourth report in 24 hours', async () => {
      const owner = await ownerOf(code, 'approved');
      const early = await post(owner, 'report', { registered: true }).expect(400);
      expect(early.body).toMatchObject({
        details: { fields: [{ path: 'effectiveFrom', code: 'required' }] },
      });
      await post(owner, 'report', { registered: false, sellerId: SELLER }).expect(400);
      for (let n = 0; n < 3; n += 1) {
        const sent = await post(owner, 'report', { registered: false }).expect(200);
        const { id: reportId } = sent.body as { id: string };
        await post(owner, 'report/withdraw', { reportId, version: 1 }).expect(204);
      }
      const fourth = await post(owner, 'report', { registered: false }).expect(429);
      expect(fourth.body).toMatchObject({ code: 'tax-report.too-many' });
    });

    it('needs a session, its CSRF token and an approved seller', async () => {
      await get(headersOf(code)).expect(401);
      const { 'x-csrf-token': token, ...rest } = await ownerOf(code, 'approved');
      expect(token).toBeTruthy();
      await post(rest, 'report', { registered: false }).expect(403);
      fakes.reset();
      const pending = await ownerOf(code, 'pending');
      await get(pending).expect(403);
      await post(pending, 'report', { registered: false }).expect(403);
    });
  });
});
