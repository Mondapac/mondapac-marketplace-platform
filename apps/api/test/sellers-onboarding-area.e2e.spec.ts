import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { SERVICE_AREA_READER } from '../src/platform/market-config/service-area-reader';
import { createTestApp } from './support/test-app';

// GET /sellers/onboarding-area over HTTP (seller sign-up journey PR 1.3) with the real guards, gate,
// use case and Market configuration: anonymous, per Market, three answers and nothing else, a
// good answer cacheable for a minute, apart per Market, a refusal never.

describe('the postcode check of the sell page over HTTP', () => {
  let app: NestExpressApplication;
  let logLines: Awaited<ReturnType<typeof createTestApp>>['logLines'];
  const get = (market: string, query: string) =>
    request(app.getHttpServer())
      .get(`/sellers/onboarding-area${query}`)
      .set({ 'x-market-id': market });

  beforeAll(async () => {
    ({ app, logLines } = await createTestApp());
  });
  afterAll(() => app.close());

  it.each([
    // The checked-in areas: AU's only area has seller onboarding off, ZZ has one on and one off.
    ['ZZ', '1000001', 'open'],
    ['ZZ', '2000000', 'not-yet'],
    ['ZZ', '9999999', 'not-yet'],
    ['ZZ', '4119', 'unknown'],
    ['AU', '4119', 'not-yet'],
    ['AU', '1000001', 'unknown'],
  ])('%s %s: %s', async (market, postcode, answer) => {
    const response = await get(market, `?postcode=${postcode}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ answer });
    expect(response.headers['cache-control']).toBe('public, max-age=60');
    expect(response.headers['vary']?.toLowerCase()).toContain('x-market-id');
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it.each(['', '?postcode=', '?postcode=1&postcode=2', `?postcode=${'1'.repeat(17)}`])(
    'answers 400, never cached, for %j',
    async (query) => {
      const response = await get('ZZ', query);
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'validation.failed' });
      expect(response.headers['cache-control']).toBe('no-store');
    },
  );

  it('refuses a request without a Market', async () => {
    const response = await request(app.getHttpServer()).get(
      '/sellers/onboarding-area?postcode=1000001',
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
  });

  it('keeps the postcode out of the logs', async () => {
    logLines.length = 0;
    await get('ZZ', '?postcode=1000002');
    expect(logLines.length).toBeGreaterThan(0);
    expect(JSON.stringify(logLines)).not.toContain('1000002');
  });

  it('answers 503, never cached, when the areas cannot be read', async () => {
    const down = () => Promise.reject(new Error('down'));
    const broken = await createTestApp({
      override: (builder) =>
        builder
          .overrideProvider(SERVICE_AREA_READER)
          .useValue({ directoryOf: down, deliveryMap: down, fleetCoverageOf: down }),
    });
    const response = await request(broken.app.getHttpServer())
      .get('/sellers/onboarding-area?postcode=1000001')
      .set({ 'x-market-id': 'ZZ' });
    await broken.app.close();
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ code: 'sellers.unavailable' });
    expect(response.headers['cache-control']).toBe('no-store');
  });
});
