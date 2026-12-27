import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { SELLER_SIGN_UP_SWITCH } from '../src/platform/market-config/seller-sign-up-switch';
import { MemoryRateLimitCounters } from './support/memory-rate-limit-counters';
import { createTestApp } from './support/test-app';

// The routes of the waiting list over HTTP (seller sign-up journey PR 1.4), without a database: who may
// call them, what they refuse, and that nothing is cached or logged. The whole path with PostgreSQL:
// test/db/sellers-area-waiting.db-spec.ts.

const PATH = '/sellers/area-waiting-list';
const GOOD = {
  email: 'canary@example.test',
  postcode: '2000000',
  consentVersion: 'area-waiting-1',
};

describe('the waiting list of closed areas over HTTP', () => {
  const counters = new MemoryRateLimitCounters();
  const signUp = { open: true };
  let app: NestExpressApplication;
  let logLines: Awaited<ReturnType<typeof createTestApp>>['logLines'];
  const post = (path: string, body: object, market = 'ZZ') =>
    request(app.getHttpServer()).post(`${PATH}${path}`).set({ 'x-market-id': market }).send(body);

  beforeAll(async () => {
    ({ app, logLines } = await createTestApp({
      rateLimitCounters: counters,
      override: (builder) =>
        builder
          .overrideProvider(SELLER_SIGN_UP_SWITCH)
          .useValue({ isOpen: () => Promise.resolve(signUp.open) }),
    }));
  });
  beforeEach(() => {
    counters.reset();
    signUp.open = true;
  });
  afterAll(() => app.close());

  it.each([
    ['ZZ', '1000001'],
    ['ZZ', '1000002'],
  ])('%s %s: tells that the area is open', async (market, postcode) => {
    const response = await post('', { ...GOOD, postcode }, market);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ answer: 'open' });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it.each([
    ['ZZ', '2000000'],
    ['AU', '4119'],
  ])('%s %s: takes the request, and says so when it cannot be stored', async (market, postcode) => {
    const response = await post('', { ...GOOD, postcode }, market);
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ code: 'sellers.unavailable' });
  });

  it('takes nobody while seller sign-up is closed, whatever was typed', async () => {
    signUp.open = false;
    for (const body of [GOOD, { ...GOOD, postcode: '1000001' }, {}])
      expect((await post('', body)).body).toMatchObject({ code: 'sellers.unavailable' });
  });

  it.each([
    [{ ...GOOD, email: 'x' }, 'email'],
    [{ ...GOOD, email: ['canary@example.test'] }, 'email'],
    [{ ...GOOD, postcode: '4119' }, 'postcode'],
    [{ ...GOOD, consentVersion: 'area-waiting-0' }, 'consentVersion'],
  ])('refuses %j', async (body, path) => {
    const response = await post('', body);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'validation.failed',
      details: { fields: [expect.objectContaining({ path })] },
    });
  });

  it('answers a made-up token as one that is gone', async () => {
    for (const token of ['x', `w1.0199c0de-0000-7000-8000-000000000001.${'A'.repeat(43)}`]) {
      for (const step of ['/link', '/confirm'])
        expect((await post(step, { token })).body).toEqual({ state: 'gone' });
      expect((await post('/leave', { token })).body).toEqual({ left: true });
    }
  });

  it('counts every step in the strict class of anonymous mail routes', async () => {
    const statuses: number[] = [];
    for (let n = 0; n < 30 && statuses.at(-1) !== 429; n += 1)
      statuses.push((await post(n % 2 === 0 ? '/link' : '/confirm', { token: 'x' })).status);
    expect(statuses.at(-1)).toBe(429);
  });

  it('needs a Market', async () => {
    const response = await request(app.getHttpServer()).post(PATH).send(GOOD);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  });

  it('keeps the address, the postcode and the token out of the logs', async () => {
    logLines.length = 0;
    await post('', GOOD);
    await post('/link', { token: 'w1.canary' });
    expect(logLines.length).toBeGreaterThan(0);
    expect(JSON.stringify(logLines)).not.toMatch(/canary|2000000/);
  });
});
