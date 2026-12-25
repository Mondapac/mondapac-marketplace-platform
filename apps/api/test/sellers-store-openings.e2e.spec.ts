import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import request from 'supertest';
import { StoreOpeningsRead } from '../src/modules/sellers/application/use-cases/store-openings.use-case';
import { createTestApp } from './support/test-app';
import { TEST_MARKETS } from './support/test-config';

// GET /sellers/store-openings over HTTP with the real guards and controller and a stubbed use case:
// no session read, the request Market, the strict query, the field allow-list and each refusal.

const SELLER = '0198a2c4-7d1e-7b3a-9c55-2f6e8a1b4d90';
const at = (text: string) => Temporal.Instant.from(text);
const date = (text: string) => Temporal.PlainDate.from(text);

describe.each(TEST_MARKETS)('store openings over HTTP in market %s', (code) => {
  let app: NestExpressApplication;
  let calls: unknown[];
  let next: unknown;
  const get = (query: string) =>
    request(app.getHttpServer())
      .get(`/sellers/store-openings${query}`)
      .set({ 'x-market-id': code, cookie: `__Host-session-customer-${code}=whatever` });

  beforeAll(async () => {
    const stub = {
      execute: (
        context: { actor: { kind: string }; market: { marketId: string } },
        input: unknown,
      ) => {
        calls.push({ actor: context.actor.kind, market: context.market.marketId, input });
        return Promise.resolve(next);
      },
    };
    ({ app } = await createTestApp({
      override: (builder) => builder.overrideProvider(StoreOpeningsRead).useValue(stub),
    }));
  });
  afterAll(() => app.close());
  beforeEach(() => {
    calls = [];
  });

  it('answers the hours to a visitor, allow-listed fields only, not cacheable', async () => {
    const period = { startMinute: 540, lengthMinutes: 480 };
    next = ok({
      enabled: true,
      asOf: at('2027-01-05T02:00:00Z'),
      stores: [
        {
          sellerId: SELLER,
          zone: 'Asia/Tokyo',
          status: 'closed',
          openNow: false,
          closesAt: null,
          opensAt: at('2027-01-09T00:00:00Z'),
          changesAt: at('2027-01-08T15:00:00Z'),
          extraMinutes: null,
          takesOrdersForLater: true,
          week: [{ startDay: 1, ...period }],
          specialDays: [{ date: date('2027-01-11'), periods: [period], label: 'Harbour Day' }],
          closedDays: {
            firstDate: date('2027-01-05'),
            lastDate: date('2027-01-08'),
            message: 'Back soon',
          },
          pauseReason: 'secret',
        },
      ],
    });
    const response = await get(`?sellerIds=${SELLER}`);
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(calls).toEqual([{ actor: 'anonymous', market: code, input: { sellerIds: [SELLER] } }]);
    expect(response.body).toEqual({
      enabled: true,
      asOf: '2027-01-05T02:00:00Z',
      stores: [
        {
          sellerId: SELLER,
          zone: 'Asia/Tokyo',
          status: 'closed',
          openNow: false,
          closesAt: null,
          opensAt: '2027-01-09T00:00:00Z',
          changesAt: '2027-01-08T15:00:00Z',
          extraMinutes: null,
          takesOrdersForLater: true,
          week: [{ startDay: 1, ...period }],
          specialDays: [{ date: '2027-01-11', periods: [period], label: 'Harbour Day' }],
          closedDays: { firstDate: '2027-01-05', lastDate: '2027-01-08', message: 'Back soon' },
        },
      ],
    });
  });

  it('answers nothing but the switch while store hours are off', async () => {
    next = ok({ enabled: false, asOf: at('2027-01-05T02:00:00Z'), stores: [] });
    const response = await get(`?sellerIds=${SELLER}`);
    expect(response.body).toEqual({ enabled: false, asOf: '2027-01-05T02:00:00Z', stores: [] });
  });

  it.each(['', `?sellerIds=${SELLER}&day=1`, `?sellerIds=${SELLER}&sellerIds=${SELLER}`])(
    'answers 400 for "%s" without calling the use case',
    async (query) => {
      expect((await get(query)).status).toBe(400);
      expect(calls).toEqual([]);
    },
  );

  it('answers 400 and 503 for the refusals of the use case', async () => {
    const fields = [{ path: 'sellerIds', code: 'format' }];
    next = err({ code: 'validation.failed', fields });
    expect((await get('?sellerIds=x')).status).toBe(400);
    next = err({ code: 'sellers.unavailable' });
    const down = await get(`?sellerIds=${SELLER}`);
    expect(down.status).toBe(503);
    expect(down.body).toMatchObject({ code: 'sellers.unavailable' });
  });
});
