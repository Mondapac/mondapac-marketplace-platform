import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok } from '@mondapac/shared-kernel';
import request from 'supertest';
import {
  FOOD_DATA_SAFE_SETTINGS,
  ReadFoodDataSettings,
} from '../src/modules/settings/application/use-cases/read-food-data-settings.use-case';
import { createTestApp } from './support/test-app';
import { TEST_MARKETS } from './support/test-config';

// GET /settings/public/food-display over HTTP (diet and allergen plan, DA5; owner request of
// 19 Dec 2026) with the real guards and controller; the use case is a stub. Proves anonymous
// access (no session read), the request Market, `no-store`, and that only the one switch leaves.

describe.each(TEST_MARKETS)('food display switch over HTTP in market %s', (code) => {
  let app: NestExpressApplication;
  let calls: { actor: string; market: string }[];
  let buyerDisplay: boolean;
  const get = (headers: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .get('/settings/public/food-display')
      .set({ 'x-market-id': code, ...headers });

  beforeEach(async () => {
    calls = [];
    buyerDisplay = true;
    ({ app } = await createTestApp({
      override: (builder) =>
        builder.overrideProvider(ReadFoodDataSettings).useValue({
          execute: (context: { actor: { kind: string }; market: { marketId: string } }) => {
            calls.push({ actor: context.actor.kind, market: context.market.marketId });
            return Promise.resolve(
              ok({ ...FOOD_DATA_SAFE_SETTINGS, buyerDisplay, labelPhoto: true }),
            );
          },
        }),
    }));
  });
  afterEach(async () => {
    await app.close();
  });

  it('answers the switch alone to a visitor with no session, not cacheable', async () => {
    const response = await get({ cookie: `__Host-session-customer-${code}=whatever` });

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.body).toEqual({ enabled: true });
    expect(calls).toEqual([{ actor: 'anonymous', market: code }]);
  });

  it('answers false while the Market keeps it off', async () => {
    buyerDisplay = false;

    const response = await get();

    expect(response.body).toEqual({ enabled: false });
  });
});
