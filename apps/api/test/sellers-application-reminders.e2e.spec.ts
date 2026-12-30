import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { MemoryRateLimitCounters } from './support/memory-rate-limit-counters';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The two routes of the reminders over HTTP (seller sign-up journey PR 4.1), without a database: who may
// call them, what they refuse, and that the token is not logged.

const STOP = '/sellers/application-reminders/stop';
const SELLER = '0190a000-0000-7000-8000-0000000000a1';

describe('the reminders of an unfinished application over HTTP', () => {
  const counters = new MemoryRateLimitCounters();
  let app: NestExpressApplication;
  let logLines: Awaited<ReturnType<typeof createTestApp>>['logLines'];
  const stop = (body: object, market: 'AU' | 'ZZ' = 'ZZ', headers: object = {}) =>
    request(app.getHttpServer())
      .post(STOP)
      .set({ 'x-market-id': market, ...panelHeaders(market, 'seller'), ...headers })
      .send(body);

  beforeAll(async () => {
    ({ app, logLines } = await createTestApp({ rateLimitCounters: counters, panelOrigins: true }));
  });
  beforeEach(() => counters.reset());
  afterAll(() => app.close());

  it.each(TEST_MARKETS)('%s: refuses a token nobody made', async (market) => {
    for (const token of ['x', `r1.${SELLER}.${'A'.repeat(43)}`]) {
      const response = await stop({ token }, market);
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'link.rejected' });
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
    }
  });

  it('refuses another origin and another shape', async () => {
    expect((await stop({ token: 'x' }, 'ZZ', { origin: 'https://evil.example' })).status).toBe(403);
    expect((await stop({ token: 'x', sellerId: SELLER })).status).toBe(400);
    expect((await stop([])).status).toBe(400);
  });

  it('counts in the strict class of anonymous mail routes', async () => {
    const statuses: number[] = [];
    for (let n = 0; n < 30 && statuses.at(-1) !== 429; n += 1)
      statuses.push((await stop({ token: 'x' })).status);
    expect(statuses.at(-1)).toBe(429);
  });

  it('keeps the token out of the logs', async () => {
    logLines.length = 0;
    await stop({ token: 'r1.canary' });
    expect(logLines.length).toBeGreaterThan(0);
    expect(JSON.stringify(logLines)).not.toContain('canary');
  });

  it('reminds nobody without an admin session', async () => {
    const response = await request(app.getHttpServer())
      .post(`/sellers/admin/${SELLER}/reminder`)
      .set({ 'x-market-id': 'AU', ...panelHeaders('AU', 'admin') })
      .send({});
    expect([401, 403]).toContain(response.status);
  });
});
