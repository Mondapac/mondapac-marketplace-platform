import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok, Temporal, type Id } from '@mondapac/shared-kernel';
import request from 'supertest';
import {
  FOOD_DATA_SAFE_SETTINGS,
  ReadFoodDataSettings,
} from '../src/modules/settings/application/use-cases/read-food-data-settings.use-case';
import {
  MARKET_SETTING_REPOSITORY,
  type MarketSettingRecord,
} from '../src/modules/settings/application/ports/market-setting.repository';
import { FOOD_BUYER_DISPLAY_CODE } from '../src/modules/settings/domain/definitions';
import { createTestApp } from './support/test-app';
import { TEST_MARKETS } from './support/test-config';

// GET /settings/public/food-display over HTTP (diet and allergen plan, DA5; owner request of
// 19 Dec 2026) with the real guards and controller; the use case is a stub. Proves anonymous
// access (no session read), the request Market, `no-store`, and that only the switch and the
// buyer texts leave (the texts only while the switch is on; DA4, owner decision of 20 Dec 2026).

describe.each(TEST_MARKETS)('food display switch over HTTP in market %s', (code) => {
  let app: NestExpressApplication;
  let calls: { actor: string; market: string }[];
  let buyerDisplay: boolean;
  let buyerTexts: Record<string, string>;
  const get = (headers: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .get('/settings/public/food-display')
      .set({ 'x-market-id': code, ...headers });

  beforeEach(async () => {
    calls = [];
    buyerDisplay = true;
    buyerTexts = {};
    ({ app } = await createTestApp({
      override: (builder) =>
        builder.overrideProvider(ReadFoodDataSettings).useValue({
          execute: (context: { actor: { kind: string }; market: { marketId: string } }) => {
            calls.push({ actor: context.actor.kind, market: context.market.marketId });
            return Promise.resolve(
              ok({ ...FOOD_DATA_SAFE_SETTINGS, buyerDisplay, buyerTexts, labelPhoto: true }),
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
    expect(response.body).toEqual({ enabled: true, texts: {} });
    expect(calls).toEqual([{ actor: 'anonymous', market: code }]);
  });

  it('answers false while the Market keeps it off', async () => {
    buyerDisplay = false;

    buyerTexts = { unknown: 'We cannot check this now.' };

    const response = await get();

    // The texts stay home while nothing on the site shows them.
    expect(response.body).toEqual({ enabled: false, texts: {} });
  });

  it('answers the set buyer texts while the switch is on', async () => {
    buyerTexts = { match: 'Suits you: {names}.', 'cart-footer': 'Always read the label.' };

    expect((await get()).body).toEqual({
      enabled: true,
      texts: { match: 'Suits you: {names}.', 'cart-footer': 'Always read the label.' },
    });
  });
});

// The real use case behind the route, with the settings store in memory: the stored switch is
// what leaves, and an unreadable store answers the safe value (off), never an error.
describe.each(TEST_MARKETS)('food display switch from the settings store in market %s', (code) => {
  let app: NestExpressApplication;
  let list: () => Promise<readonly MarketSettingRecord[]>;
  const stored = (value: string, settingCode = FOOD_BUYER_DISPLAY_CODE): MarketSettingRecord => ({
    code: settingCode,
    value,
    version: 1,
    updatedAt: Temporal.Instant.from('2026-12-19T19:00:00Z'),
    updatedBy: 'admin-1' as Id<'Account'>,
  });
  const get = () =>
    request(app.getHttpServer()).get('/settings/public/food-display').set('x-market-id', code);

  beforeEach(async () => {
    ({ app } = await createTestApp({
      override: (builder) =>
        builder.overrideProvider(MARKET_SETTING_REPOSITORY).useValue({ list: () => list() }),
    }));
  });
  afterEach(async () => {
    await app.close();
  });

  it('answers the stored switch', async () => {
    list = () => Promise.resolve([stored('on')]);
    expect((await get()).body).toEqual({ enabled: true, texts: {} });

    list = () => Promise.resolve([stored('off')]);
    expect((await get()).body).toEqual({ enabled: false, texts: {} });
  });

  it('answers the stored texts, leaving out the ones kept at the site text', async () => {
    list = () =>
      Promise.resolve([
        stored('on'),
        stored('Contains {names}. Not for you.', 'food-text-clash-allergy-contains'),
        stored('none', 'food-text-unknown'),
      ]);
    expect((await get()).body).toEqual({
      enabled: true,
      texts: { 'clash-allergy-contains': 'Contains {names}. Not for you.' },
    });
  });

  it('answers off when nothing is stored (the default)', async () => {
    list = () => Promise.resolve([]);
    expect((await get()).body).toEqual({ enabled: false, texts: {} });
  });

  it('answers off, not an error, when the store cannot be read', async () => {
    list = () => Promise.reject(new Error('database down'));

    const response = await get();

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({ enabled: false, texts: {} });
  });
});
