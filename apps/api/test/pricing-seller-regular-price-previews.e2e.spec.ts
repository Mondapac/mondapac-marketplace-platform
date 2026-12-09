import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { OFFER_SELL_UNITS_SOURCE } from '../src/modules/pricing/application/ports/offer-sell-units';
import { FIRST_PRICE_REFERENCE } from '../src/modules/pricing/application/reference/variant-reference';
import { PRICE_SERIES_REPOSITORY } from '../src/modules/pricing/application/ports/price-series.repository';
import { WRITE_RATE_COUNTER_REPOSITORY } from '../src/modules/pricing/application/ports/write-rate-counter.repository';
import { WRITE_REFUSAL_THROTTLE_REPOSITORY } from '../src/modules/pricing/application/ports/write-refusal-throttle.repository';
import { AUDIT_WRITER } from '../src/platform/audit/audit-writer';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { OUTBOX_WRITER } from '../src/platform/events/outbox-writer';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import {
  FakeOfferSellUnits,
  FakeUnitOfWork,
  InMemoryFirstPriceReference,
  InMemoryPriceSeries,
  InMemoryRefusalThrottles,
  InMemoryWriteRateCounters,
  RecordingAuditWriter,
  RecordingOutbox,
} from './support/pricing-fakes';
import { createTestApp, type LogLine } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The seller regular-price preview route over HTTP (seller assistant phase 1, PR 4a): the real
// guards, controller, gate and the real `pricing.preview-regular-prices` use case, with identity's
// ports and pricing's stores as in-memory fakes. Proved here: the seller session, the CSRF token,
// the closed JSON body, the answer, the 429 with Retry-After and that nothing is stored.

const START = Temporal.Instant.from('2026-10-09T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const OWNER = id<'Account'>(0xa101);
const SELLER = id<'Seller'>(0xb020);
const OFFER = id<'Offer'>(0xc001);
const VARIANT = id<'Variant'>(0xc002);
const PRODUCT = id<'Product'>(0xc003);

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe('seller regular-price previews over HTTP (seller assistant PR 4a)', () => {
  let app: NestExpressApplication;
  let logLines: LogLine[];
  let clock: FixedClock;
  let series: InMemoryPriceSeries;
  let offers: FakeOfferSellUnits;
  let audit: RecordingAuditWriter;
  let outbox: RecordingOutbox;
  const http = () => request(app.getHttpServer());

  async function boot() {
    ({ app, logLines } = await createTestApp({
      env: { LOG_LEVEL: 'info' },
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(UNIT_OF_WORK)
          .useValue(new FakeUnitOfWork())
          .overrideProvider(PRICE_SERIES_REPOSITORY)
          .useValue(series)
          // R4's reads and checks in memory, on the same series (no database here).
          .overrideProvider(FIRST_PRICE_REFERENCE)
          .useValue(new InMemoryFirstPriceReference(series).ports)
          .overrideProvider(WRITE_REFUSAL_THROTTLE_REPOSITORY)
          .useValue(new InMemoryRefusalThrottles())
          .overrideProvider(WRITE_RATE_COUNTER_REPOSITORY)
          .useValue(new InMemoryWriteRateCounters())
          .overrideProvider(OFFER_SELL_UNITS_SOURCE)
          .useValue(offers)
          .overrideProvider(AUDIT_WRITER)
          .useValue(audit)
          .overrideProvider(OUTBOX_WRITER)
          .useValue(outbox),
    }));
  }

  const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);

  async function seeded(code: string) {
    await app.get(SeedRoles).execute(testCallContext(marketOf(code), 'system', 'price-0001'), {});
    const marketId = code as AccountState['marketId'];
    const ownerRole = [...fakes.roles.values()].find(
      (r) => r.marketId === code && r.scope === 'seller' && r.seedCode === 'seller-owner',
    )!.id;
    fakes.seedSellerAccess({
      sellerId: SELLER,
      marketId,
      origin: 'self',
      state: 'approved',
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
      email: { typed: 'Owner@Example.com', normalized: 'owner@example.com' },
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
      id: id<'RoleAssignment'>(0xe001),
      marketId,
      accountId: OWNER,
      roleId: ownerRole,
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
    fakes.seedMembership({
      id: id<'SellerMembership'>(0xf001),
      marketId,
      accountId: OWNER,
      sellerId: SELLER,
      state: 'active',
      removedAt: null,
      version: 1,
      createdAt: START,
    });
    offers.put(marketOf(code), OFFER, {
      sellerId: SELLER,
      productId: PRODUCT,
      deleted: false,
      priceableVariantIds: [VARIANT],
    });
  }

  function sessionOf(code: string) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(0xf101),
        marketId: code as AccountState['marketId'],
        accountId: OWNER,
        population: 'seller',
        sellerId: SELLER,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-seller-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  const post = (code: string, headers: Record<string, string>, body: unknown) =>
    http()
      .post('/pricing/seller/regular-price-previews')
      .set({ 'x-market-id': code, ...panelHeaders(code, 'seller'), ...headers })
      .send(body as object);
  const line = (amount: string) => ({ offerId: OFFER, variantId: VARIANT, amount });

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    series = new InMemoryPriceSeries();
    offers = new FakeOfferSellUnits();
    audit = new RecordingAuditWriter();
    outbox = new RecordingOutbox();
  });
  afterEach(async () => {
    await app.close();
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('answers each line with no-store and stores, audits and emits nothing', async () => {
      await boot();
      await seeded(code);

      const answer = await post(code, sessionOf(code), {
        lines: [line('1500'), { offerId: id<'Offer'>(0xc999), variantId: VARIANT, amount: '1' }],
      });

      expect(answer.status).toBe(200);
      expect(answer.headers['cache-control']).toBe('no-store');
      expect(answer.body).toEqual({
        lines: [
          {
            offerId: OFFER,
            variantId: VARIANT,
            outcome: 'accepted',
            code: null,
            seriesVersion: null,
          },
          {
            offerId: id<'Offer'>(0xc999),
            variantId: VARIANT,
            outcome: 'refused',
            code: 'pricing.offer-not-found',
            seriesVersion: null,
          },
        ],
      });
      expect(series.rows.size).toBe(0);
      expect(audit.rows).toHaveLength(0);
      expect(outbox.events).toHaveLength(0);
      expect(logLines.find((l) => l.msg === 'pricing.preview-regular-prices-route')).toMatchObject({
        outcome: 'ok',
        marketId: code,
      });
    });

    it('refuses without a session, without CSRF, a closed-body breach and a non-JSON body', async () => {
      await boot();
      await seeded(code);
      const session = sessionOf(code);

      expect((await post(code, {}, { lines: [line('1')] })).status).toBe(401);
      const noCsrf = await post(code, { cookie: session.cookie }, { lines: [line('1')] });
      expect(noCsrf.status).toBe(403);
      expect(noCsrf.body).toEqual({ statusCode: 403, code: 'request.csrf' });
      const extra = await post(code, session, { lines: [line('1')], more: 1 });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({ code: 'validation.failed' });
      const bad = await post(code, session, { lines: [line('-1')] });
      expect(bad.status).toBe(400);
      expect(bad.body).toMatchObject({
        details: { fields: [{ path: 'lines.0.amount', code: 'format' }] },
      });
      const text = await http()
        .post('/pricing/seller/regular-price-previews')
        .set({ 'x-market-id': code, ...panelHeaders(code, 'seller'), ...session })
        .set('content-type', 'text/plain')
        .send('lines');
      expect(text.status).toBe(415);
    });

    it('answers 429 with Retry-After past 200 lines in a minute', async () => {
      await boot();
      await seeded(code);
      const session = sessionOf(code);
      const page = Array.from({ length: 50 }, (_, n) => ({
        offerId: OFFER,
        variantId: id<'Variant'>(0xd000 + n),
        amount: '100',
      }));

      for (let i = 0; i < 4; i += 1) {
        expect((await post(code, session, { lines: page })).status).toBe(200);
      }
      const refused = await post(code, session, { lines: [line('100')] });
      expect(refused.status).toBe(429);
      expect(refused.body).toMatchObject({ code: 'request.throttled' });
      expect(Number(refused.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    });
  });
});
