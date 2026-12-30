import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import {
  PAYOUT_ACCOUNT_CASE_REPOSITORY,
  PAYOUT_ACCOUNT_POLICY,
} from '../src/modules/sellers/application/ports/payout-account-cases';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import {
  FakePayoutAccountPolicy,
  InMemoryPayoutAccountCases,
} from './support/sellers-payout-account-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The routes of a missing payout account (lawyer's answer 8) over HTTP with the real guards, controllers,
// gate and use cases on both Market fixtures. The cases are in-memory fakes; their SQL is in
// test/db/sellers-payout-account-cases.db-spec.ts.

const START = Temporal.Instant.from('2027-01-01T00:00:00Z');
const DUE = Temporal.Instant.from('2027-01-31T14:00:00Z');
const REVIEW = Temporal.Instant.from('2027-03-02T14:00:00Z');
const ROUTE = '/sellers/own-payout-account-case';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const OWNER = id<'Account'>(0xa301);
const SELLER = id<'Seller'>(0xb301);

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe('a missing payout account, over HTTP (integration)', () => {
  let app: NestExpressApplication;
  let policy: FakePayoutAccountPolicy;
  let cases: InMemoryPayoutAccountCases;
  let clock: FixedClock;

  beforeEach(async () => {
    fakes.reset();
    policy = new FakePayoutAccountPolicy();
    cases = new InMemoryPayoutAccountCases();
    clock = new FixedClock(START);
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(PAYOUT_ACCOUNT_POLICY)
          .useValue(policy)
          .overrideProvider(PAYOUT_ACCOUNT_CASE_REPOSITORY)
          .useValue(cases),
    }));
  });
  afterEach(async () => {
    await app.close();
  });

  /** An owner with a session of a seller in `state`; answers the request's headers. */
  async function ownerOf(code: string, state: 'approved' | 'suspended' | 'pending') {
    const market = testMarketContext(code, PLATFORM_TENANT_ID);
    const marketId = code as AccountState['marketId'];
    await app.get(SeedRoles).execute(testCallContext(market, 'system', 'payout-0001'), {});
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

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const zone = code === 'AU' ? 'Australia/Brisbane' : 'Pacific/Auckland';
    const open = () => {
      policy.value = { ...policy.value, whenMissing: 'stop-sales' };
      cases.rows.push({
        id: id<'SellerPayoutAccountCase'>(0xc301),
        sellerId: SELLER,
        marketId: code,
        openedAt: START,
        dueAt: DUE,
        reviewAt: REVIEW,
        timeZone: zone,
        stops: true,
        checking: false,
        toldAt: START,
        remindedAt: null,
        stoppedNoticeAt: null,
        reviewNoticeAt: null,
        version: 1,
        closedAt: null,
      });
    };

    it('answers until when, then the stop and the review, never cached', async () => {
      const headers = await ownerOf(code, 'approved');
      const none = await get(headers).expect(200);
      expect(none.body).toEqual({ state: 'none', details: null });
      expect(none.headers['cache-control']).toBe('no-store');

      open();
      expect((await get(headers).expect(200)).body).toEqual({
        state: 'asked',
        details: {
          dueAt: '2027-01-31T14:00:00Z',
          timeZone: zone,
          stops: true,
          pastDue: false,
          reviewSince: null,
        },
      });
      cases.rows = cases.rows.map((row) => ({ ...row, dueAt: START, reviewNoticeAt: START }));
      expect((await get(headers).expect(200)).body).toMatchObject({
        state: 'stopped',
        details: { pastDue: true, reviewSince: '2027-01-01T00:00:00Z' },
      });
    });

    it('refuses a request without a session, and keeps the admin route from a seller', async () => {
      await get(headersOf(code)).expect(401);
      const headers = await ownerOf(code, 'approved');
      const { status } = await request(app.getHttpServer())
        .get(`/sellers/admin/${SELLER}/payout-account-case`)
        .set(headers);
      expect([401, 403]).toContain(status);
    });

    // A suspension also ends the seller's sessions.
    it.each([
      ['pending', 403],
      ['suspended', 401],
    ] as const)('refuses a seller who is %s', async (state, status) => {
      await get(await ownerOf(code, state)).expect(status);
      expect(policy.reads).toBe(0);
    });
  });
});
