import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok } from '@mondapac/shared-kernel';
import request from 'supertest';
import { PublicFoodFactsQuery } from '../src/modules/catalog/application/use-cases/public-food-facts.use-case';
import { SharedTestApps } from './support/shared-test-app';
import { TEST_MARKETS } from './support/test-config';

// GET /catalog/food-facts over HTTP (diet and allergen plan section 9, DA4) with the real guards and
// controller; the use case is a stub. Proves anonymous access (no session, no CSRF), the request
// Market, `no-store`, the offerIds check (1 to 50, each once), unknown query fields, and the 503.

const A = '01940000-0000-7000-8000-00000000000a';
const B = '01940000-0000-7000-8000-00000000000b';

describe.each(TEST_MARKETS)('food facts over HTTP in market %s', (code) => {
  let app: NestExpressApplication;
  const apps = new SharedTestApps();
  let calls: { actor: string; market: string; input: unknown }[];
  let answer: unknown;
  const facts = {
    shown: true,
    offers: [
      {
        offerId: A,
        productId: B,
        facts: {
          recorded: true,
          reviewed: false,
          contains: ['milk'],
          mayContain: [],
          statementComplete: false,
          freeFrom: [],
          diets: [],
        },
      },
    ],
    products: [
      {
        productId: B,
        panel: {
          basis: 'per-100g',
          servingSize: null,
          nutrition: { energy: 790 },
          ingredients: null,
        },
      },
    ],
  };
  const get = (path: string, headers: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .get(path)
      .set({ 'x-market-id': code, ...headers });

  // The first start of a file also loads the application's code, so the hook has the time CI gives.
  beforeEach(async () => {
    calls = [];
    answer = ok(facts);
    ({ app } = await apps.get('stubbed', {
      override: (builder) =>
        builder.overrideProvider(PublicFoodFactsQuery).useValue({
          execute: (
            context: { actor: { kind: string }; market: { marketId: string } },
            input: unknown,
          ) => {
            calls.push({ actor: context.actor.kind, market: context.market.marketId, input });
            return Promise.resolve(answer);
          },
        }),
    }));
  }, 30_000);
  afterAll(() => apps.close());

  it('answers a visitor with no session, not cacheable, in the request Market', async () => {
    const response = await get(`/catalog/food-facts?offerIds=${A},${B}`, {
      cookie: `__Host-session-customer-${code}=whatever`,
    });

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.body).toEqual(facts);
    expect(calls).toEqual([{ actor: 'anonymous', market: code, input: { offerIds: [A, B] } }]);
  });

  it('answers shown false as is (the switch is off)', async () => {
    answer = ok({ shown: false });
    const response = await get(`/catalog/food-facts?offerIds=${A}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ shown: false });
  });

  it.each([
    ['none', '/catalog/food-facts'],
    ['empty', '/catalog/food-facts?offerIds='],
    ['malformed', '/catalog/food-facts?offerIds=nope'],
    ['repeated', `/catalog/food-facts?offerIds=${A},${A}`],
    ['repeated key', `/catalog/food-facts?offerIds=${A}&offerIds=${B}`],
    [
      'over 50',
      `/catalog/food-facts?offerIds=${Array.from({ length: 51 }, (_, i) => `01940000-0000-7000-8000-${String(i).padStart(12, '0')}`).join(',')}`,
    ],
  ])('refuses offerIds %s before the use case', async (_name, path) => {
    const response = await get(path);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'validation.failed',
      details: { fields: [{ path: 'offerIds', code: 'format' }] },
    });
    expect(calls).toEqual([]);
  });

  it.each([`offerIds[]=${A}`, `offerIds[a]=${A}`])('refuses the bracket form %s', async (query) => {
    const response = await get(`/catalog/food-facts?${query}`);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'validation.failed' });
    expect(calls).toEqual([]);
  });

  it('refuses an unknown query field', async () => {
    const response = await get(`/catalog/food-facts?offerIds=${A}&seller=1`);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'validation.failed',
      details: { fields: [{ path: 'seller', code: 'unknown-field' }] },
    });
    expect(calls).toEqual([]);
  });

  it('is 503 catalog.unavailable when the facts cannot be read (fail closed)', async () => {
    answer = err({ code: 'catalog.unavailable' });

    const response = await get(`/catalog/food-facts?offerIds=${A}`);

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ statusCode: 503, code: 'catalog.unavailable' });
  });
});
