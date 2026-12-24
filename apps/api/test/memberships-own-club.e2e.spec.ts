import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { MEMBERS_REPOSITORY } from '../src/modules/memberships/application/ports/members.repository';
import { PLAN_BUILDER_REPOSITORY } from '../src/modules/memberships/application/ports/plan-builder.repository';
import { PURCHASE_FACTS } from '../src/modules/memberships/application/ports/purchase-facts';
import { InMemoryMembers } from '../src/modules/memberships/application/testing/in-memory-members';
import { InMemoryPlanBuilder } from '../src/modules/memberships/application/testing/in-memory-plan-builder';
import { PurchaseLedger } from '../src/modules/memberships/application/testing/purchase-ledger';
import { SeedBuyerClub } from '../src/modules/memberships/application/use-cases/seed-buyer-club.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';

// The buyer's own club card over HTTP (membership plan v5.2 section 9, build PR 1.3) with the real
// guards, controller, gate and use case: no sign of a club that is off, the whole answer when it is on,
// and who may ask.

const START = Temporal.Instant.from('2026-12-24T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${String(n).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

describe('the own club card over HTTP (integration)', () => {
  const code = 'ZZ';
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const fakes = new IdentityFakes();
  const tokens = new RandomSessionTokens();
  const builder = new InMemoryPlanBuilder();
  const ledger = new PurchaseLedger();
  const members = new InMemoryMembers();
  let app: NestExpressApplication;

  beforeAll(async () => {
    ({ app } = await createTestApp({
      override: (testing) =>
        fakes
          .override(testing)
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(START))
          .overrideProvider(PLAN_BUILDER_REPOSITORY)
          .useValue(builder)
          .overrideProvider(MEMBERS_REPOSITORY)
          .useValue(members)
          .overrideProvider(PURCHASE_FACTS)
          .useValue(ledger),
    }));
    await app.get(SeedBuyerClub).execute(testCallContext(market, 'system', 'club-0001'), {});
  });
  afterAll(async () => {
    await app.close();
  });

  let seeded = 0;
  function signedIn(population: 'customer' | 'admin'): Record<string, string> {
    seeded += 1;
    const accountId = id<'Account'>(seeded);
    const email = `${population}${seeded}@x.test`;
    fakes.seedAccount({
      id: accountId,
      marketId: code as AccountState['marketId'],
      population,
      email: { typed: email, normalized: email },
      displayName: null,
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      market,
      openSession({
        id: id<'Session'>(100 + seeded),
        marketId: code as AccountState['marketId'],
        accountId,
        population,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: START,
      }),
      issued.tokenHash,
    );
    return { cookie: `__Host-session-${population}-${code}=${issued.token}` };
  }
  const read = (headers: Record<string, string> = {}, query: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .get('/memberships/me/club')
      .query(query)
      .set({ 'x-market-id': code, ...headers });

  it('is a 404 while the club is off', async () => {
    const answer = await read(signedIn('customer')).expect(404);
    expect(answer.body).toEqual({ statusCode: 404, code: 'memberships.club-closed' });
    expect(answer.headers['cache-control']).toBe('no-store');
  });

  it('answers a signed-in buyer when it is on, and nobody else', async () => {
    builder.programs[0] = { ...builder.programs[0]!, status: 'on' };
    for (const [index, draft] of builder.drafts.splice(0).entries()) {
      await builder.addPublishedVersion(market, {
        id: id<'MembershipPlanVersion'>(900 + index),
        planId: draft.planId,
        number: 1,
        content: draft.content,
        publishedAt: START,
        publishedBy: null,
        offers: [],
        reason: null,
        appliesToMembers: false,
      });
    }
    ledger.buy(START.subtract({ hours: 1 }), 100);
    const answer = await read(signedIn('customer')).expect(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.body).toMatchObject({
      state: 'known',
      club: {
        plan: { key: 'bronze', names: { en: 'Bronze' }, tone: 'bronze' },
        source: 'default',
        lastDay: null,
        next: {
          plan: { key: 'silver' },
          conditions: { mode: 'any', items: [{ kind: 'spend', have: '100' }, { kind: 'orders' }] },
        },
        benefits: [],
      },
    });
    await read().expect(401);
    const admin = await read(signedIn('admin'));
    expect([401, 403]).toContain(admin.status);
  });

  it('never answers with the card of another buyer', async () => {
    const gold = builder.plans.find(({ key }) => key === 'gold')!;
    const buyer = signedIn('customer');
    const accountId = id<'Account'>(seeded);
    await members.addSource(market, {
      id: id<'MembershipSource'>(950),
      memberId: accountId,
      programId: gold.programId,
      planId: gold.id,
      planVersionId: null,
      kind: 'admin',
      startsAt: START,
      endsAt: START.add({ hours: 240 }),
      reason: 'Sorry',
      createdAt: START,
      createdBy: id<'Account'>(999),
    });
    const plan = { key: 'gold' };
    expect((await read(buyer).expect(200)).body).toMatchObject({ club: { plan } });
    const other = await read(signedIn('customer'), { accountId, memberId: accountId });
    expect(other.body).not.toMatchObject({ club: { plan } });
    // No route takes the id of a buyer.
    await request(app.getHttpServer())
      .get(`/memberships/${accountId}/club`)
      .set({ 'x-market-id': code, ...signedIn('customer') })
      .expect(404);
  });

  it('says unknown, not a level, when the purchases cannot be read', async () => {
    ledger.failure = 'unavailable';
    const answer = await read(signedIn('customer')).expect(200);
    expect(answer.body).toEqual({ state: 'unknown', club: null });
  });
});
