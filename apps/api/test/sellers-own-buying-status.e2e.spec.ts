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
  BUYING_GATE_POLICY,
  BUYING_GATE_READER,
  UNREGISTERED_SELLERS_TOPIC,
} from '../src/modules/sellers/application/ports/buying-gate';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { InMemoryBuyingGate } from './support/sellers-buying-gate-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// `GET /sellers/own-buying-status` (tax section PR 0.6) over HTTP with the real guards, controller,
// gate and use case on both Market fixtures. The gate's facts are an in-memory fake; their SQL is in
// test/db/sellers-tax-registration.db-spec.ts.

const START = Temporal.Instant.from('2026-12-26T00:00:00Z');
const DEADLINE = Temporal.Instant.from('2027-01-08T03:00:00Z');
const ROUTE = '/sellers/own-buying-status';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const OWNER = id<'Account'>(0xa301);
const SELLER = id<'Seller'>(0xb301);

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe('why buyers cannot buy from my store, over HTTP (integration)', () => {
  let app: NestExpressApplication;
  let gate: InMemoryBuyingGate;
  const clock = new FixedClock(START);

  beforeEach(async () => {
    fakes.reset();
    gate = new InMemoryBuyingGate({ enforced: true });
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        [BUYING_GATE_READER, BUYING_GATE_POLICY, UNREGISTERED_SELLERS_TOPIC].reduce(
          (built, token) => built.overrideProvider(token).useValue(gate),
          fakes.override(builder).overrideProvider(CLOCK).useValue(clock),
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
    return { ...headersOf(code), cookie: `__Host-session-seller-${code}=${issued.token}` };
  }
  const headersOf = (code: string): Record<string, string> => ({
    'x-market-id': code,
    ...panelHeaders(code, 'seller'),
  });
  const get = (headers: Record<string, string>) =>
    request(app.getHttpServer()).get(ROUTE).set(headers);

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('answers the reason, then the warning with its deadline as text, never cached', async () => {
      const market = testMarketContext(code, PLATFORM_TENANT_ID);
      const headers = await ownerOf(code, 'approved');
      const closed = await get(headers).expect(200);
      expect(closed.body).toEqual({
        state: 'closed',
        reason: 'no-answer',
        settleBy: null,
        overdue: false,
        closes: false,
      });
      expect(closed.headers['cache-control']).toBe('no-store');

      const settled = { by: 'register', at: START } as const;
      const difference = { since: START, deadline: DEADLINE };
      gate.set(market, SELLER, { registered: true, standing: { settled, difference } });
      const warned = await get(headers).expect(200);
      const warning = {
        state: 'warning',
        reason: null,
        settleBy: '2027-01-08T03:00:00Z',
        overdue: false,
        closes: false,
      };
      expect(warned.body).toEqual(warning);

      // The switch closes sellers; the warning does not wait for it.
      gate.on = false;
      expect((await get(headers).expect(200)).body).toEqual(warning);
      gate.facts.clear();
      const off = await get(headers).expect(200);
      expect(off.body).toEqual({
        state: 'open',
        reason: null,
        settleBy: null,
        overdue: false,
        closes: false,
      });
    });

    it('refuses a request without a session', async () => {
      await get(headersOf(code)).expect(401);
    });

    // A suspension also ends the seller's sessions.
    it.each([
      ['pending', 403],
      ['suspended', 401],
    ] as const)('refuses a seller who is %s', async (state, status) => {
      await get(await ownerOf(code, state)).expect(status);
      expect(gate.reads).toEqual([]);
    });
  });
});
