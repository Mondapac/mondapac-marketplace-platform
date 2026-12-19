import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok } from '@mondapac/shared-kernel';
import request from 'supertest';
import { PublicFoodVocabularyQuery } from '../src/modules/catalog/application/use-cases/public-food-vocabulary.use-case';
import { createTestApp } from './support/test-app';
import { TEST_MARKETS } from './support/test-config';

// GET /catalog/food-vocabulary over HTTP (diet and allergen plan, DA5) with the real guards and
// controller; the use case is a stub. Proves anonymous access (no session, no CSRF), the request
// Market, `no-store`, the locale check, unknown query fields, and the 503 of an unreadable store.

describe.each(TEST_MARKETS)('food vocabulary over HTTP in market %s', (code) => {
  let app: NestExpressApplication;
  let calls: { actor: string; market: string; input: unknown }[];
  let answer: unknown;
  const vocabulary = {
    locale: 'en',
    defaultLocale: 'en',
    allergens: [{ code: 'peanut', name: 'Peanut' }],
    groups: [{ code: 'tree-nuts', members: ['almond'] }],
    diets: [{ code: 'vegetarian', name: 'Vegetarian' }],
    computedDiets: ['low-sugar', 'low-salt', 'low-carb'],
  };
  const get = (path = '/catalog/food-vocabulary', headers: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .get(path)
      .set({ 'x-market-id': code, ...headers });

  beforeEach(async () => {
    calls = [];
    answer = ok(vocabulary);
    ({ app } = await createTestApp({
      override: (builder) =>
        builder.overrideProvider(PublicFoodVocabularyQuery).useValue({
          execute: (
            context: { actor: { kind: string }; market: { marketId: string } },
            input: unknown,
          ) => {
            calls.push({ actor: context.actor.kind, market: context.market.marketId, input });
            return Promise.resolve(answer);
          },
        }),
    }));
  });
  afterEach(async () => {
    await app.close();
  });

  it('answers a visitor with no session, not cacheable, in the request Market', async () => {
    const response = await get('/catalog/food-vocabulary', {
      cookie: `__Host-session-customer-${code}=whatever`,
    });

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.body).toEqual(vocabulary);
    expect(calls).toEqual([{ actor: 'anonymous', market: code, input: {} }]);
  });

  it('passes a well-formed locale and refuses a malformed one', async () => {
    const good = await get('/catalog/food-vocabulary?locale=fa');
    const bad = await get('/catalog/food-vocabulary?locale=../x');

    expect(good.status).toBe(200);
    expect(calls[0]?.input).toEqual({ locale: 'fa' });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({
      code: 'validation.failed',
      details: { fields: [{ path: 'locale', code: 'invalid' }] },
    });
    expect(calls).toHaveLength(1);
  });

  it('refuses an unknown query field', async () => {
    const response = await get('/catalog/food-vocabulary?seller=1');

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'validation.failed',
      details: { fields: [{ path: 'seller', code: 'unknown-field' }] },
    });
    expect(calls).toEqual([]);
  });

  it('is 503 catalog.food-vocabulary-unavailable when the store cannot be read', async () => {
    answer = err({ code: 'catalog.food-vocabulary-unavailable' });

    const response = await get();

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ statusCode: 503, code: 'catalog.food-vocabulary-unavailable' });
  });
});
