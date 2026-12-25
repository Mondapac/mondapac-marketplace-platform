import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import {
  MARKETING_REPORT_FACADE,
  type CampaignForReport,
  type CampaignForReportFailure,
  type MarketingReportFacade,
} from '../src/modules/marketing';
import {
  CAMPAIGN_REPORT_READER,
  type CampaignReportReader,
} from '../src/modules/reporting/application/ports/campaign-report-reader';
import {
  MARKETING_READER,
  type MarketingReader,
} from '../src/modules/reporting/application/ports/discount-use-store';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The report of one campaign over HTTP (marketing plan PR 4.4), on both Market fixtures, with the
// real guards, gate and use cases over a fake reader: each key it needs, net revenue left out
// without its own key and failing alone, and the body's money as strings. The figures are in
// src/modules/reporting/domain/campaign-report.spec.ts and test/db/reporting-campaign-report.

const START = Temporal.Instant.from('2026-11-24T01:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const CURRENCY: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const CAMPAIGN = id<'Campaign'>(0xca01);
const LINK = id<'CampaignLink'>(0x1141);
const ORDERS = Array.from({ length: 6 }, (_, n) => id<'Order'>(0x7000 + n));
const RESULT_KEYS = [
  'marketing.campaign.view',
  'commission-payouts.settlement.view',
  'promotions.promotion.manage',
];
const ADMIN = id<'Account'>(0xa001);

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe.each(TEST_MARKETS)('the report of a campaign over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let netDown: boolean;
  let reads: string[];
  const market: MarketContext = testMarketContext(code, PLATFORM_TENANT_ID);
  const marketId = code as AccountState['marketId'];
  const currency = CURRENCY[code] as string;
  const campaign: CampaignForReport = {
    state: 'RUNNING',
    startsAt: START.subtract({ hours: 48 }),
    endsAt: START.add({ hours: 48 }),
    currency,
    countsLinks: false,
    promotionIds: [],
    orders: ORDERS.map((orderId) => ({ orderId, source: { kind: 'CAMPAIGN_LINK', id: LINK } })),
  };
  const reader: CampaignReportReader = {
    usesOf: () => Promise.resolve([]),
    sellerOrdersOf: (_market, own, orderIds) => {
      reads.push(own);
      return Promise.resolve(
        orderIds.map((orderId) => ({
          orderId,
          sellerOrderId: orderId,
          goods: 1_000n,
          goodsTax: 0n,
          refundedGoods: 0n,
          cancelled: false,
          buyerFirstOrder: true,
        })),
      );
    },
    netOf: () => (netDown ? Promise.reject(new Error('down')) : Promise.resolve([])),
  };

  async function boot(
    permissionKeys: string[],
    answer: Result<CampaignForReport, CampaignForReportFailure> = ok(campaign),
  ) {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(START))
          .overrideProvider(UNIT_OF_WORK)
          .useValue(new FakeUnitOfWork())
          .overrideProvider(MARKETING_READER)
          .useValue({ historyRead: () => Promise.resolve(true) } as Partial<MarketingReader>)
          .overrideProvider(CAMPAIGN_REPORT_READER)
          .useValue(reader),
    }));
    const marketing = app.get<MarketingReportFacade>(MARKETING_REPORT_FACADE, { strict: false });
    jest.spyOn(marketing, 'campaignForReport').mockResolvedValue(answer);
    const roleId = id<'Role'>(0xc001);
    fakes.seedRole({
      id: roleId,
      marketId,
      scope: 'platform',
      kind: 'custom',
      seedCode: null,
      seedVersion: null,
      sellerId: null,
      name: 'Custom',
      permissionKeys,
      version: 1,
      createdAt: START,
    });
    fakes.seedAccount({
      id: ADMIN,
      marketId,
      population: 'admin',
      email: { typed: 'admin@Example.com', normalized: 'admin@example.com' },
      displayName: 'admin',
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
      accountId: ADMIN,
      roleId,
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
  }

  const get = () => {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      market,
      openSession({
        id: id<'Session'>(0xf201),
        marketId,
        accountId: ADMIN,
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: START,
      }),
      issued.tokenHash,
    );
    return request(app!.getHttpServer())
      .get(`/reporting/admin/campaigns/${CAMPAIGN}`)
      .set({
        'x-market-id': code,
        ...panelHeaders(code, 'admin'),
        cookie: `__Host-session-admin-${code}=${issued.token}`,
      });
  };

  beforeEach(() => {
    fakes.reset();
    netDown = false;
    reads = [];
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('answers the results, money as strings, and no net revenue without its key', async () => {
    await boot(RESULT_KEYS);
    const reply = await get();
    expect(reply.status).toBe(200);
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(reply.body).toEqual({
      state: 'RUNNING',
      countsLinks: false,
      currency,
      generatedAt: START.toString(),
      results: {
        status: 'ready',
        minimum: 0,
        orders: 6,
        leftOut: { cancelled: 0, refunded: 0, waiting: 0 },
        bySource: { links: 6, partners: 0, discountOnly: 0 },
        sources: [{ kind: 'link', id: LINK, orders: 6, sales: '6000' }],
        figures: {
          sales: '6000',
          salesIncomplete: false,
          averageOrder: '1000',
          buyers: { newBuyers: 6, repeatOrders: 0, unknownOrders: 0 },
          platformCost: '0',
          sellersCost: '0',
        },
      },
      margin: null,
    });
    expect(reads).toEqual([currency]);
  });

  it('still answers the results when net revenue cannot be read', async () => {
    await boot([...RESULT_KEYS, 'reporting.delivery-report.view']);
    netDown = true;
    const reply = await get();
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      results: { status: 'ready', orders: 6 },
      margin: { status: 'unavailable', net: null },
    });
  });

  it.each(RESULT_KEYS)('refuses an admin without %s, unread', async (missing) => {
    await boot(RESULT_KEYS.filter((key) => key !== missing));
    const reply = await get();
    expect(reply.status).toBe(403);
    expect(reply.body).toEqual({ statusCode: 403, code: 'access.denied' });
    expect(reads).toEqual([]);
  });

  it.each([
    ['marketing.not-found', 404],
    ['marketing.unavailable', 503],
  ] as const)('passes on %s as %i', async (failure, status) => {
    await boot(RESULT_KEYS, err({ code: failure }));
    const reply = await get();
    expect(reply.status).toBe(status);
    expect(reply.body).toEqual({ statusCode: status, code: failure });
  });
});
