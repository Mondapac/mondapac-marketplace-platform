import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok } from '@mondapac/shared-kernel';
import request from 'supertest';
import { PublicPhotoTileQuery } from '../src/modules/catalog/application/use-cases/public-photo-tile.use-case';
import { createTestApp } from './support/test-app';
import { TEST_MARKETS } from './support/test-config';

// GET /catalog/photo-tile over HTTP (photo studio 3j) with the real guards and controller; the use
// case is a stub. Proves anonymous access (no session, no CSRF), the request Market, `no-store`,
// the one-field answer, and the 503 of an unreadable store.

describe.each(TEST_MARKETS)('shop tile background over HTTP in market %s', (code) => {
  let app: NestExpressApplication;
  let calls: { actor: string; market: string }[];
  let answer: unknown;
  const get = (headers: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .get('/catalog/photo-tile')
      .set({ 'x-market-id': code, ...headers });

  beforeEach(async () => {
    calls = [];
    answer = ok({ backgroundHex: '#FAF7F2' });
    ({ app } = await createTestApp({
      override: (builder) =>
        builder.overrideProvider(PublicPhotoTileQuery).useValue({
          execute: (context: { actor: { kind: string }; market: { marketId: string } }) => {
            calls.push({ actor: context.actor.kind, market: context.market.marketId });
            return Promise.resolve(answer);
          },
        }),
    }));
  });
  afterEach(async () => {
    await app.close();
  });

  it('answers the colour to a visitor with no session, not cacheable', async () => {
    const response = await get({ cookie: `__Host-session-customer-${code}=whatever` });

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.body).toEqual({ backgroundHex: '#FAF7F2' });
    expect(calls).toEqual([{ actor: 'anonymous', market: code }]);
  });

  it('answers null while the studio is off', async () => {
    answer = ok({ backgroundHex: null });

    const response = await get();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ backgroundHex: null });
  });

  it('is 503 photo-tile.unavailable when the store cannot be read', async () => {
    answer = err({ code: 'photo-tile.unavailable' });

    const response = await get();

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ statusCode: 503, code: 'photo-tile.unavailable' });
  });
});
