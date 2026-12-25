import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import { testMarketId } from './support/test-config';

// scripts/dev-panels-market.mjs (local panel development, scripts/dev-local.bat): the Market
// file it writes must pass the start-up validation, the per-population `allowedOrigins`
// included (identity design 6.4). Only AU has a checked-in file under config/markets/.

const REPO_ROOT = path.resolve(__dirname, '../../..');
const AU = testMarketId('AU');

function generate(env: Record<string, string> = {}): string {
  const out = mkdtempSync(path.join(tmpdir(), 'dev-markets-'));
  const areas = mkdtempSync(path.join(tmpdir(), 'dev-areas-'));
  execFileSync(process.execPath, ['scripts/dev-panels-market.mjs', 'AU'], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env, DEV_MARKETS_OUT_DIR: out, DEV_SERVICE_AREAS_OUT_DIR: areas },
    stdio: 'pipe',
  });
  return out;
}

describe('scripts/dev-panels-market.mjs', () => {
  it('writes an AU file that loads, with each panel origin on its own list', () => {
    const market = loadMarketConfigs([generate()], [AU]).get(AU)!;

    expect(market.allowedOrigins).toEqual({
      admin: ['http://admin.localhost:3002'],
      seller: ['http://seller.localhost:3001'],
      // Without STOREFRONT_ORIGIN the committed storefront list stays.
      customer: ['https://storefront.au.mondapac.test'],
      // The agent portal (ADR-0045 decision 7, `pnpm dev:agent`) on its own host.
      agent: ['http://agent.localhost:3004'],
    });
    expect(market.identity.links.targets.agent?.['sign-in']).toBe(
      'http://agent.localhost:3004/sign-in',
    );
    expect(market.identity.links.targets.seller?.['sign-in']).toMatch(
      /^http:\/\/seller\.localhost:3001\//,
    );
    expect(market.identity.links.targets.admin?.['seller-review-queue']).toMatch(
      /^http:\/\/admin\.localhost:3002\//,
    );
  });

  it('opens seller sign-up, which the committed file keeps closed (loaders and tests sign up)', () => {
    const local = loadMarketConfigs([generate()], [AU]).get(AU)!;
    const committed = loadMarketConfigs([path.join(REPO_ROOT, 'config/markets')], [AU]).get(AU)!;

    expect(committed.identity.sellerSignUp).toEqual({ open: false });
    expect(local.identity.sellerSignUp).toEqual({ open: true });
  });

  it('falls back to an empty customer list when the source has no valid one (the old flat shape)', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'dev-markets-src-'));
    const source = JSON.parse(
      readFileSync(path.join(REPO_ROOT, 'config/markets/AU.json'), 'utf8'),
    ) as Record<string, unknown>;
    mkdirSync(path.join(root, 'config/markets'), { recursive: true });
    mkdirSync(path.join(root, 'config/service-areas'), { recursive: true });
    writeFileSync(
      path.join(root, 'config/service-areas/AU.json'),
      readFileSync(path.join(REPO_ROOT, 'config/service-areas/AU.json')),
    );
    writeFileSync(
      path.join(root, 'config/markets/AU.json'),
      JSON.stringify({ ...source, allowedOrigins: ['https://old.example'] }),
    );
    const out = mkdtempSync(path.join(tmpdir(), 'dev-markets-'));
    execFileSync(process.execPath, [path.join(REPO_ROOT, 'scripts/dev-panels-market.mjs'), 'AU'], {
      cwd: root,
      env: {
        ...process.env,
        DEV_MARKETS_OUT_DIR: out,
        DEV_SERVICE_AREAS_OUT_DIR: mkdtempSync(path.join(tmpdir(), 'dev-areas-')),
      },
      stdio: 'pipe',
    });

    expect(loadMarketConfigs([out], [AU]).get(AU)!.allowedOrigins.customer).toEqual([]);
  });

  it('lists the buyer site only when STOREFRONT_ORIGIN is given, and points its mail links there', () => {
    const market = loadMarketConfigs(
      [generate({ STOREFRONT_ORIGIN: 'http://storefront.localhost:3003' })],
      [AU],
    ).get(AU)!;

    expect(market.allowedOrigins.customer).toEqual(['http://storefront.localhost:3003']);
    expect(market.identity.links.targets.customer?.['verify-email']).toMatch(
      /^http:\/\/storefront\.localhost:3003\//,
    );
  });

  it('raises only the per-address mail limit when LOCAL_MAIL_ORIGIN_LIMIT is given', () => {
    const committed = loadMarketConfigs([generate()], [AU]).get(AU)!.identity.mailThrottles;
    const raised = loadMarketConfigs([generate({ LOCAL_MAIL_ORIGIN_LIMIT: '200' })], [AU]).get(AU)!
      .identity.mailThrottles;

    expect(raised.origin).toEqual({ ...committed.origin, limit: 200 });
    expect(raised.account).toEqual(committed.account);
  });

  it('refuses a LOCAL_MAIL_ORIGIN_LIMIT that is not a whole number from 1 to 1000', () => {
    for (const value of ['0', '1001', 'many', '-5']) {
      expect(() => generate({ LOCAL_MAIL_ORIGIN_LIMIT: value })).toThrow();
    }
  });

  it('raises only the per-address sign-in limit when LOCAL_SIGN_IN_ORIGIN_LIMIT is given', () => {
    const committed = loadMarketConfigs([generate()], [AU]).get(AU)!.identity.signInThrottles;
    const raised = loadMarketConfigs([generate({ LOCAL_SIGN_IN_ORIGIN_LIMIT: '300' })], [AU]).get(
      AU,
    )!.identity.signInThrottles;

    expect(raised.origin).toEqual({ ...committed.origin, limit: 300 });
    expect(raised.accountOrigin).toEqual(committed.accountOrigin);
    expect(raised.account).toEqual(committed.account);
    for (const value of ['0', '1001', 'many', '-5']) {
      expect(() => generate({ LOCAL_SIGN_IN_ORIGIN_LIMIT: value })).toThrow();
    }
    expect(() =>
      generate({
        LOCAL_SIGN_IN_ORIGIN_LIMIT: '300',
        STOREFRONT_ORIGIN: 'https://shop.example.com',
      }),
    ).toThrow();
  });

  it('raises the per-address request limits, never lowers one, when LOCAL_REQUEST_ORIGIN_LIMIT is given', () => {
    const committed = loadMarketConfigs([generate()], [AU]).get(AU)!;
    const raised = loadMarketConfigs([generate({ LOCAL_REQUEST_ORIGIN_LIMIT: '1000' })], [AU]).get(
      AU,
    )!;

    expect(raised.requestLimits).toEqual(
      Object.fromEntries(
        Object.entries(committed.requestLimits).map(([name, value]) => [
          name,
          Math.max(value, 1000),
        ]),
      ),
    );
    expect(raised.requestLimits.defaultPerMinute).toBe(1000);
    expect(raised.requestLimits.anonymousIdentityPerMinute).toBe(1000);
    expect(raised.requestLimits.publicMediaPerMinute).toBe(
      Math.max(committed.requestLimits.publicMediaPerMinute, 1000),
    );
    expect(raised.identity).toEqual(committed.identity);
    for (const value of ['0', '100001', 'many', '-5']) {
      expect(() => generate({ LOCAL_REQUEST_ORIGIN_LIMIT: value })).toThrow();
    }
    expect(() =>
      generate({
        LOCAL_REQUEST_ORIGIN_LIMIT: '3000',
        STOREFRONT_ORIGIN: 'https://shop.example.com',
      }),
    ).toThrow();
  });

  it('switches refunds on only in the local file with LOCAL_REFUND_CREDIT=1, never for a shared origin', () => {
    // Unset, the local file keeps the committed switch (on in AU since 30 Nov 2026, owner decision).
    expect(loadMarketConfigs([generate()], [AU]).get(AU)!.tax?.refundCredit).toEqual(
      loadMarketConfigs([path.join(REPO_ROOT, 'config/markets')], [AU]).get(AU)!.tax?.refundCredit,
    );
    const on = loadMarketConfigs(
      [generate({ LOCAL_REFUND_CREDIT: '1', STRIPE_SECRET_KEY: 'sk_test_51abcdefgh' })],
      [AU],
    ).get(AU)!.tax;
    expect(on?.refundCredit).toEqual({ enabled: true });
    expect(on?.defaultRateBps).toBe(
      loadMarketConfigs([generate()], [AU]).get(AU)!.tax?.defaultRateBps,
    );
    for (const value of ['0', 'true', 'yes']) {
      expect(() =>
        generate({ LOCAL_REFUND_CREDIT: value, STRIPE_SECRET_KEY: 'sk_test_51abcdefgh' }),
      ).toThrow();
    }
    expect(() =>
      generate({
        LOCAL_REFUND_CREDIT: '1',
        STRIPE_SECRET_KEY: 'sk_test_51abcdefgh',
        ADMIN_PANEL_ORIGIN: 'https://admin.example.com',
      }),
    ).toThrow();
    // Refunds move money: never for an API with a live (or restricted live) key.
    for (const key of ['sk_live_51abcdefgh', 'rk_live_51abcdefgh']) {
      expect(() => generate({ LOCAL_REFUND_CREDIT: '1', STRIPE_SECRET_KEY: key })).toThrow();
    }
  });

  it('lists the test fleet alone with LOCAL_FAKE_TEST_FLEET=1, never for a shared origin', () => {
    expect(loadMarketConfigs([generate()], [AU]).get(AU)!.shipping?.fleets).toBeUndefined();
    const shipping = loadMarketConfigs([generate({ LOCAL_FAKE_TEST_FLEET: '1' })], [AU]).get(
      AU,
    )!.shipping;
    expect(Object.keys(shipping?.fleets ?? {})).toEqual(['fake_test']);
    expect(shipping?.fleets?.fake_test).toMatchObject({
      enabled: true,
      serviceAreas: ['greater-brisbane'],
      settings: { idempotentBooking: false, unavailablePostcodes: '4006' },
    });
    // The rest of the shipping section stays as committed.
    expect(shipping?.fleetFallbackAbsorbCapMinor).toBe(
      loadMarketConfigs([generate()], [AU]).get(AU)!.shipping?.fleetFallbackAbsorbCapMinor,
    );
    for (const value of ['0', 'true']) {
      expect(() => generate({ LOCAL_FAKE_TEST_FLEET: value })).toThrow();
    }
    expect(() =>
      generate({ LOCAL_FAKE_TEST_FLEET: '1', ADMIN_PANEL_ORIGIN: 'https://admin.example.com' }),
    ).toThrow();
  });

  it('refuses LOCAL_MAIL_ORIGIN_LIMIT when an origin is not on this machine (a shared tunnel)', () => {
    expect(() =>
      generate({
        LOCAL_MAIL_ORIGIN_LIMIT: '200',
        SELLER_PANEL_ORIGIN: 'https://seller-abc.trycloudflare.com',
      }),
    ).toThrow();
    expect(() =>
      generate({
        LOCAL_MAIL_ORIGIN_LIMIT: '200',
        STOREFRONT_ORIGIN: 'https://shop.example.com',
      }),
    ).toThrow();
  });

  it('accepts other loopback panel origins', () => {
    const out = generate({
      SELLER_PANEL_ORIGIN: 'http://127.0.0.1:4001',
      ADMIN_PANEL_ORIGIN: 'http://admin.localhost:4002',
    });

    expect(loadMarketConfigs([out], [AU]).get(AU)!.allowedOrigins).toMatchObject({
      admin: ['http://admin.localhost:4002'],
      seller: ['http://127.0.0.1:4001'],
    });
  });
});
