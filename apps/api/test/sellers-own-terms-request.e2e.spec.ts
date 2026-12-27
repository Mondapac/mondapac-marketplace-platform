import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { SELLER_ACCEPTANCE_FACADE } from '../src/modules/legal/contracts/seller-acceptance.facade';
import {
  TERMS_ACCEPTANCE_POLICY,
  TERMS_REQUEST_REPOSITORY,
} from '../src/modules/sellers/application/ports/terms-requests';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { FakeTermsPolicy, InMemoryTermsRequests } from './support/sellers-terms-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The routes of new Seller terms (lawyer's answer 10) over HTTP with the real guards, controllers, gate
// and use cases on both Market fixtures. The requests and what `legal` records are in-memory fakes;
// their SQL is in test/db/sellers-terms-requests.db-spec.ts.

const START = Temporal.Instant.from('2027-01-01T00:00:00Z');
const DUE = Temporal.Instant.from('2027-01-31T14:00:00Z');
const ROUTE = '/sellers/own-terms-request';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const OWNER = id<'Account'>(0xa301);
const SELLER = id<'Seller'>(0xb301);

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe('new Seller terms to accept, over HTTP (integration)', () => {
  let app: NestExpressApplication;
  let policy: FakeTermsPolicy;
  let requests: InMemoryTermsRequests;
  let clock: FixedClock;
  /** `legal`: version 4 is the published one. */
  const legal = {
    acceptSellerTerms: jest.fn((_context: unknown, { sellerTerms }: { sellerTerms: unknown }) =>
      Promise.resolve(
        sellerTerms === 4
          ? ok({ versionNo: 4, acceptedAt: clock.now() })
          : err({ code: 'terms.outdated', currentVersionNo: 4 }),
      ),
    ),
  };

  beforeEach(async () => {
    fakes.reset();
    policy = new FakeTermsPolicy();
    requests = new InMemoryTermsRequests();
    clock = new FixedClock(START);
    legal.acceptSellerTerms.mockClear();
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(TERMS_ACCEPTANCE_POLICY)
          .useValue(policy)
          .overrideProvider(TERMS_REQUEST_REPOSITORY)
          .useValue(requests)
          .overrideProvider(SELLER_ACCEPTANCE_FACADE)
          .useValue(legal),
    }));
  });
  afterEach(async () => {
    await app.close();
  });

  /** An owner with a session of a seller in `state`; answers the request's headers. */
  async function ownerOf(code: string, state: 'approved' | 'suspended' | 'pending') {
    const market = testMarketContext(code, PLATFORM_TENANT_ID);
    const marketId = code as AccountState['marketId'];
    await app.get(SeedRoles).execute(testCallContext(market, 'system', 'terms-0001'), {});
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

  const accept = (headers: Record<string, string>, body: object) =>
    request(app.getHttpServer()).post(`${ROUTE}/accept`).set(headers).send(body);

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const zone = code === 'AU' ? 'Australia/Brisbane' : 'Pacific/Auckland';
    const ask = () => {
      policy.value = { whenNew: 'stop-sales', acceptDays: 30, reminderDays: 7 };
      requests.rows.push({
        id: id<'SellerTermsRequest'>(0xc301),
        sellerId: SELLER,
        marketId: code,
        versionNo: 4,
        askedAt: START,
        dueAt: DUE,
        timeZone: zone,
        stops: true,
        toldAt: START,
        remindedAt: null,
        stoppedNoticeAt: null,
        version: 1,
        acceptedAt: null,
        closedAt: null,
      });
    };
    const details = {
      versionNo: 4,
      askedAt: '2027-01-01T00:00:00Z',
      dueAt: '2027-01-31T14:00:00Z',
      timeZone: zone,
      stops: true,
    };

    it('answers what is asked and until when, then the stop, never cached', async () => {
      const headers = await ownerOf(code, 'approved');
      const none = await get(headers).expect(200);
      expect(none.body).toEqual({ state: 'none', request: null });
      expect(none.headers['cache-control']).toBe('no-store');

      ask();
      expect((await get(headers).expect(200)).body).toEqual({ state: 'asked', request: details });
      requests.rows = requests.rows.map((row) => ({ ...row, dueAt: START }));
      expect((await get(headers).expect(200)).body).toMatchObject({ state: 'stopped' });
    });

    it('records the acceptance of the version on show, which ends the request', async () => {
      const headers = await ownerOf(code, 'approved');
      ask();
      const outdated = await accept(headers, { versionNo: 3 }).expect(409);
      expect(outdated.body).toMatchObject({ code: 'terms.outdated' });
      await accept(headers, { versionNo: 4, sellerId: SELLER }).expect(400);
      expect((await get(headers)).body).toMatchObject({ state: 'asked' });

      const accepted = await accept(headers, { versionNo: 4 }).expect(200);
      expect(accepted.body).toEqual({ versionNo: 4, acceptedAt: '2027-01-01T00:00:00Z' });
      expect(accepted.headers['cache-control']).toBe('no-store');
      expect((await get(headers)).body).toEqual({ state: 'none', request: null });
    });

    it('refuses a request without a session or without the CSRF token', async () => {
      await get(headersOf(code)).expect(401);
      const headers = await ownerOf(code, 'approved');
      await accept({ ...headers, 'x-csrf-token': '' }, { versionNo: 4 }).expect(403);
      expect(legal.acceptSellerTerms).not.toHaveBeenCalled();
    });

    it('keeps the admin route from a seller', async () => {
      const headers = await ownerOf(code, 'approved');
      const { status } = await request(app.getHttpServer())
        .get(`/sellers/admin/${SELLER}/seller-terms`)
        .set(headers);
      expect([401, 403]).toContain(status);
    });

    // A suspension also ends the seller's sessions.
    it.each([
      ['pending', 403],
      ['suspended', 401],
    ] as const)('refuses a seller who is %s', async (state, status) => {
      const headers = await ownerOf(code, state);
      await get(headers).expect(status);
      await accept(headers, { versionNo: 4 }).expect(status);
      expect(policy.reads).toBe(0);
      expect(legal.acceptSellerTerms).not.toHaveBeenCalled();
    });
  });
});
