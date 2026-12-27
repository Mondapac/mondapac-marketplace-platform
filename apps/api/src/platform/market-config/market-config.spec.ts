import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readdirSync } from 'node:fs';
import { parseMarketId } from '@mondapac/shared-kernel';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
  testMarketId,
} from '../../../test/support/test-config';
import {
  carrierCallBudgetMs,
  InvalidMarketConfigError,
  loadMarketConfigs,
  MAX_CARRIER_CALL_MS,
  marketIntlLocale,
} from './market-config';
import { MarketNotHostedError, MarketRegistry } from './market-registry';

const QQ = testMarketId('QQ');

const TRANSFER_PAYMENTS = {
  connectedAccountCountry: 'NZ',
  bankChangeCoolingOffHours: 24,
  payoutSchedule: 'daily',
  maxTransferAmount: { amountMinor: 500000, currency: 'NZD' },
  dailyTransferAlertThreshold: { amountMinor: 2000000, currency: 'NZD' },
  transferSendLeaseSeconds: 120,
};

const VALID = {
  code: 'QQ',
  status: 'active',
  defaultLocale: 'en',
  supportedLocales: ['en'],
  defaultCurrency: 'NZD',
  settlementCurrency: 'NZD',
  pricesIncludeTax: true,
  maxLineQuantity: 99,
  timezone: 'Pacific/Auckland',
  requestLimits: {
    anonymousIdentityPerMinute: 20,
    publicMediaPerMinute: 1500,
    publicSearchPerMinute: 120,
    publicCataloguePerMinute: 120,
    publicShowcasesPerMinute: 240,
    defaultPerMinute: 300,
  },
  allowedOrigins: {
    admin: ['https://admin.qq.test'],
    seller: ['https://seller.qq.test'],
    customer: ['https://shop.qq.test'],
    agent: ['https://agent.qq.test'],
  },
  identity: {
    password: { minLength: 15, maxLength: 128 },
    existingAccountNoticeHours: 24,
    sessions: { customer: { idleTimeoutMinutes: 60, absoluteLifetimeMinutes: 120 } },
    keepSignedInSessions: {},
    signInThrottles: {
      accountOrigin: { limit: 5, windowMinutes: 15, blockMinutes: 15 },
      account: { limit: 20, windowMinutes: 60, blockMinutes: 60 },
      origin: { limit: 30, windowMinutes: 15, blockMinutes: 15 },
    },
    mailThrottles: {
      account: { limit: 3, windowMinutes: 60, blockMinutes: 0 },
      origin: { limit: 10, windowMinutes: 60, blockMinutes: 0 },
    },
    signInRecordRetentionDays: 90,
    erasedEmailMarkDays: 730,
    links: {
      lifetimeMinutes: { 'verify-email': 1440, 'reset-password': 60 },
      targets: {
        customer: {
          'verify-email': 'https://shop.qq.test/confirm-email',
          'sign-in': 'https://shop.qq.test/sign-in',
          'reset-password': 'https://shop.qq.test/reset-password',
        },
      },
    },
    unverifiedAccountRetentionDays: 7,
    mail: { fromAddress: 'no-reply@qq.test', fromName: 'QQ' },
  },
};
const IDENTITY = VALID.identity;

function directoryWith(files: Record<string, unknown>): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'markets-'));
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(
      path.join(directory, name),
      typeof content === 'string' ? content : JSON.stringify(content),
    );
  }
  return directory;
}

describe('loadMarketConfigs', () => {
  it('loads every hosted market from the repository configuration and the fixtures', () => {
    const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);

    expect([...markets.keys()]).toEqual([...TEST_MARKETS]);
    for (const code of TEST_MARKETS) {
      const market = markets.get(testMarketId(code));
      expect(market?.code).toBe(code);
      expect(market?.supportedLocales).toContain(market?.defaultLocale);
    }
  });

  it('keeps the two fixtures different in currency, locale and time zone', () => {
    const [first, second] = [
      ...loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).values(),
    ];

    expect(first?.defaultCurrency).not.toBe(second?.defaultCurrency);
    expect(first?.defaultLocale).not.toBe(second?.defaultLocale);
    expect(first?.timezone).not.toBe(second?.timezone);
  });

  it('loads only the hosted markets', () => {
    const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, [testMarketId('ZZ')]);

    expect([...markets.keys()]).toEqual(['ZZ']);
  });

  it('freezes every section, so no caller can change a policy value after boot', () => {
    const market = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).get(
      testMarketId('AU'),
    );

    expect(Object.isFrozen(market)).toBe(true);
    expect(Object.isFrozen(market?.requestLimits)).toBe(true);
    expect(Object.isFrozen(market?.identity.password)).toBe(true);
  });

  it('gives the synthetic Market other limits and password rules than the launch Market', () => {
    const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
    const [au, zz] = [markets.get(testMarketId('AU')), markets.get(testMarketId('ZZ'))];

    expect(zz?.requestLimits).not.toEqual(au?.requestLimits);
    expect(zz?.identity.password).not.toEqual(au?.identity.password);
  });

  it('fails when a hosted market has no configuration file', () => {
    const hosted = ['AU', 'NZ'].map(testMarketId);

    expect(() => loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, hosted)).toThrow(
      /Hosted market "NZ" has no configuration file/,
    );
  });

  it.each([
    ['an unknown currency', { defaultCurrency: 'XXQ' }, /defaultCurrency/],
    ['an unknown time zone', { timezone: 'Mars/Olympus' }, /timezone/],
    [
      'a malformed locale',
      { defaultLocale: 'english', supportedLocales: ['english'] },
      /defaultLocale/,
    ],
    ['a default locale that is not supported', { supportedLocales: ['mi'] }, /supportedLocales/],
    [
      'a region tag where a bare language code belongs (ADR-0057)',
      { defaultLocale: 'en-NZ', supportedLocales: ['en-NZ'] },
      /defaultLocale/,
    ],
    ['an unknown status', { status: 'live' }, /status/],
    ['an unknown field', { vatRate: 0.15 }, /vatRate|Unrecognized/],
    [
      'a connected-account country without a payout schedule',
      { payments: { connectedAccountCountry: 'NZ', bankChangeCoolingOffHours: 24 } },
      /payments\.payoutSchedule/,
    ],
    [
      'transfer settings missing',
      { payments: { connectedAccountCountry: 'AU', payoutSchedule: 'daily' } },
      /payments\.maxTransferAmount/,
    ],
    [
      'a transfer ceiling in another currency than the Market',
      {
        payments: {
          ...TRANSFER_PAYMENTS,
          maxTransferAmount: { amountMinor: 500000, currency: 'AUD' },
        },
      },
      /payments\.maxTransferAmount\.currency must be the Market's defaultCurrency/,
    ],
    [
      'an alert threshold in another currency than the Market',
      {
        payments: {
          ...TRANSFER_PAYMENTS,
          dailyTransferAlertThreshold: { amountMinor: 2000000, currency: 'JPY' },
        },
      },
      /payments\.dailyTransferAlertThreshold\.currency must be the Market's defaultCurrency/,
    ],
    [
      'a zero transfer ceiling',
      {
        payments: { ...TRANSFER_PAYMENTS, maxTransferAmount: { amountMinor: 0, currency: 'NZD' } },
      },
      /payments\.maxTransferAmount/,
    ],
    [
      'a send lease under 30 seconds',
      { payments: { ...TRANSFER_PAYMENTS, transferSendLeaseSeconds: 29 } },
      /payments\.transferSendLeaseSeconds/,
    ],
    ['a code that differs from the file name', { code: 'QX' }, /must match the file name/],
    ['no request limits', { requestLimits: undefined }, /requestLimits/],
    [
      'a zero request limit',
      {
        requestLimits: {
          anonymousIdentityPerMinute: 0,
          publicMediaPerMinute: 1500,
          publicSearchPerMinute: 120,
          publicCataloguePerMinute: 120,
          publicShowcasesPerMinute: 240,
          defaultPerMinute: 300,
        },
      },
      /requestLimits\.anonymousIdentityPerMinute/,
    ],
    ['no identity section', { identity: undefined }, /identity/],
    [
      'a password minimum below 15',
      { identity: { ...IDENTITY, password: { minLength: 8, maxLength: 128 } } },
      /identity\.password\.minLength/,
    ],
    [
      'a customer password minimum below 10',
      {
        identity: {
          ...IDENTITY,
          password: { minLength: 15, maxLength: 128, customerMinLength: 9 },
        },
      },
      /identity\.password\.customerMinLength/,
    ],
    [
      'a customer password minimum above the minimum',
      {
        identity: {
          ...IDENTITY,
          password: { minLength: 15, maxLength: 128, customerMinLength: 16 },
        },
      },
      /customerMinLength must not exceed minLength/,
    ],
    [
      'a password maximum above 128',
      { identity: { ...IDENTITY, password: { minLength: 15, maxLength: 1024 } } },
      /identity\.password\.maxLength/,
    ],
    ['an unknown identity field', { identity: { ...IDENTITY, pepper: 'x' } }, /identity/],
    [
      'a link page with a fragment',
      {
        identity: {
          ...IDENTITY,
          links: {
            ...IDENTITY.links,
            targets: {
              customer: { ...IDENTITY.links.targets.customer, 'verify-email': 'https://a.test/#x' },
            },
          },
        },
      },
      /identity\.links\.targets\.customer\.verify-email/,
    ],
    [
      'a link page that is not http(s)',
      {
        identity: {
          ...IDENTITY,
          links: {
            ...IDENTITY.links,
            targets: {
              customer: { ...IDENTITY.links.targets.customer, 'sign-in': 'javascript:alert(1)' },
            },
          },
        },
      },
      /identity\.links\.targets\.customer\.sign-in/,
    ],
    [
      'a link page on plain http to a non-loopback host (Hassan L4)',
      {
        identity: {
          ...IDENTITY,
          links: {
            ...IDENTITY.links,
            targets: {
              customer: {
                ...IDENTITY.links.targets.customer,
                'verify-email': 'http://shop.qq.test/confirm-email',
              },
            },
          },
        },
      },
      /identity\.links\.targets\.customer\.verify-email/,
    ],
    [
      'a verification link living longer than 24 hours (Hassan L3)',
      {
        identity: {
          ...IDENTITY,
          links: {
            ...IDENTITY.links,
            lifetimeMinutes: { 'verify-email': 1441, 'reset-password': 60 },
          },
        },
      },
      /identity\.links\.lifetimeMinutes\.verify-email/,
    ],
    [
      'a reset link that is not exactly 60 minutes (SEL-05, ACC-04)',
      {
        identity: {
          ...IDENTITY,
          links: {
            ...IDENTITY.links,
            lifetimeMinutes: { 'verify-email': 1440, 'reset-password': 30 },
          },
        },
      },
      /identity\.links\.lifetimeMinutes\.reset-password/,
    ],
    [
      'no reset link lifetime',
      {
        identity: {
          ...IDENTITY,
          links: { ...IDENTITY.links, lifetimeMinutes: { 'verify-email': 1440 } },
        },
      },
      /identity\.links\.lifetimeMinutes\.reset-password/,
    ],
    [
      'no reset page for the customer',
      {
        identity: {
          ...IDENTITY,
          links: {
            ...IDENTITY.links,
            targets: {
              customer: {
                'verify-email': 'https://shop.qq.test/confirm-email',
                'sign-in': 'https://shop.qq.test/sign-in',
              },
            },
          },
        },
      },
      /identity\.links\.targets\.customer\.reset-password/,
    ],
    [
      'a link lifetime of zero',
      {
        identity: {
          ...IDENTITY,
          links: {
            ...IDENTITY.links,
            lifetimeMinutes: { 'verify-email': 0, 'reset-password': 60 },
          },
        },
      },
      /identity\.links\.lifetimeMinutes/,
    ],
    [
      'a sender name with a line break',
      { identity: { ...IDENTITY, mail: { fromAddress: 'a@qq.test', fromName: 'QQ\nBcc: x' } } },
      /identity\.mail\.fromName/,
    ],
    [
      'a sender address that is not an email',
      { identity: { ...IDENTITY, mail: { fromAddress: 'not-an-email', fromName: 'QQ' } } },
      /identity\.mail\.fromAddress/,
    ],
    [
      'an unverified retention above 30 days',
      { identity: { ...IDENTITY, unverifiedAccountRetentionDays: 31 } },
      /identity\.unverifiedAccountRetentionDays/,
    ],
    [
      'an idle timeout longer than the absolute lifetime',
      {
        identity: {
          ...IDENTITY,
          sessions: { customer: { idleTimeoutMinutes: 121, absoluteLifetimeMinutes: 120 } },
        },
      },
      /identity\.sessions\.customer\.idleTimeoutMinutes/,
    ],
    [
      'a seller session idle longer than its absolute lifetime',
      {
        identity: {
          ...IDENTITY,
          sessions: {
            ...IDENTITY.sessions,
            seller: { idleTimeoutMinutes: 1441, absoluteLifetimeMinutes: 1440 },
          },
        },
      },
      /identity\.sessions\.seller\.idleTimeoutMinutes/,
    ],
    [
      '"keep me signed in" for the customer population (seller side only, 6.1)',
      {
        identity: {
          ...IDENTITY,
          keepSignedInSessions: {
            customer: { idleTimeoutMinutes: 60, absoluteLifetimeMinutes: 120 },
          },
        },
      },
      /identity\.keepSignedInSessions/,
    ],
    [
      'a throttle limit of zero',
      {
        identity: {
          ...IDENTITY,
          signInThrottles: {
            ...IDENTITY.signInThrottles,
            origin: { limit: 0, windowMinutes: 15, blockMinutes: 15 },
          },
        },
      },
      /identity\.signInThrottles\.origin\.limit/,
    ],
    ['no allowed origins', { allowedOrigins: undefined }, /allowedOrigins/],
    [
      'an allowed origin with a path',
      { allowedOrigins: { ...VALID.allowedOrigins, customer: ['https://shop.qq.test/'] } },
      /allowedOrigins\.customer\.0/,
    ],
    [
      'an allowed origin that is not http(s)',
      { allowedOrigins: { ...VALID.allowedOrigins, customer: ['ftp://shop.qq.test'] } },
      /allowedOrigins\.customer/,
    ],
  ])('rejects %s', (_case, overrides, message) => {
    const directory = directoryWith({ 'QQ.json': { ...VALID, ...overrides } });

    expect(() => loadMarketConfigs([directory], [QQ])).toThrow(InvalidMarketConfigError);
    expect(() => loadMarketConfigs([directory], [QQ])).toThrow(message);
  });

  it.each([
    'http://localhost:3001/confirm-email',
    'http://storefront.localhost/confirm-email',
    'http://127.0.0.1:3001/confirm-email',
    'http://[::1]:3001/confirm-email',
    'https://shop.qq.test/confirm-email',
  ])('accepts the link page %s, with a 24-hour verification link', (page) => {
    const identity = {
      ...IDENTITY,
      links: {
        lifetimeMinutes: { 'verify-email': 1440, 'reset-password': 60 },
        targets: { customer: { ...IDENTITY.links.targets.customer, 'verify-email': page } },
      },
    };
    // A non-empty customer list holds the origin of every customer link page.
    const customer = [...new Set(['https://shop.qq.test', new URL(page).origin])];
    const allowedOrigins = { ...VALID.allowedOrigins, customer };
    const directory = directoryWith({ 'QQ.json': { ...VALID, allowedOrigins, identity } });

    expect(loadMarketConfigs([directory], [QQ]).get(QQ)!.identity.links).toEqual(identity.links);
  });

  describe('allowedOrigins per population (identity design 6.4, HF14; Ali 2026-10-08)', () => {
    const WITH_PANELS = {
      ...VALID,
      identity: {
        ...IDENTITY,
        links: {
          ...IDENTITY.links,
          targets: {
            ...IDENTITY.links.targets,
            seller: {
              'verify-email': 'https://seller.qq.test/confirm-email',
              'sign-in': 'https://seller.qq.test/sign-in',
              'reset-password': 'https://seller.qq.test/reset-password',
            },
            admin: { 'seller-review-queue': 'https://admin.qq.test/sellers/awaiting-review' },
          },
        },
      },
    };
    const ORIGINS = WITH_PANELS.allowedOrigins;
    const load = (config: object) =>
      loadMarketConfigs([directoryWith({ 'QQ.json': config })], [QQ]).get(QQ)!;
    const withOrigins = (allowedOrigins: unknown) => ({ ...WITH_PANELS, allowedOrigins });

    it('accepts one list per population, matching the link pages', () => {
      expect(load(WITH_PANELS).allowedOrigins).toEqual(ORIGINS);
    });

    it('accepts four empty lists (fail closed, AU until D2)', () => {
      const empty = { admin: [], seller: [], customer: [], agent: [] };

      expect(load(withOrigins(empty)).allowedOrigins).toEqual(empty);
    });

    it('configures both test Markets: AU lists only its storefront, ZZ lists its link-page hosts', () => {
      const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);

      // AU's panels fail closed until D2; its storefront origin is the host of its customer links.
      expect(markets.get(testMarketId('AU'))!.allowedOrigins).toEqual({
        admin: [],
        seller: [],
        customer: ['https://storefront.au.mondapac.test'],
        agent: [],
      });
      expect(markets.get(testMarketId('ZZ'))!.allowedOrigins).toEqual({
        admin: ['https://admin.zz.test'],
        seller: ['https://seller.zz.test'],
        customer: ['https://storefront.zz.test'],
        agent: ['https://agent.zz.test'],
      });
      for (const market of markets.values()) {
        for (const population of ['admin', 'seller', 'customer', 'agent'] as const) {
          const list = market.allowedOrigins[population];
          if (list.length === 0) continue;
          const pages = Object.values<string>(market.identity.links.targets[population] ?? {});
          for (const page of pages) expect(list).toContain(new URL(page).origin);
        }
      }
    });

    it.each([
      'http://localhost:3001',
      'http://seller.localhost:3001',
      'http://127.0.0.1:3001',
      'http://[::1]:3001',
    ])('accepts the loopback origin %s on plain http', (origin) => {
      const config = withOrigins({ ...ORIGINS, customer: [...ORIGINS.customer, origin] });

      expect(load(config).allowedOrigins.customer).toContain(origin);
    });

    it.each([
      ['a flat list (the old shape)', ['https://shop.qq.test'], /allowedOrigins/],
      ['a missing population', { admin: [], seller: [] }, /allowedOrigins\.customer/],
      [
        'a missing agent list',
        { admin: [], seller: [], customer: [] },
        /allowedOrigins\.agent: Invalid input/,
      ],
      [
        'an agent host equal to an admin host on another port (ADR-0045 decision 7)',
        { ...ORIGINS, agent: ['https://agent.qq.test', 'https://admin.qq.test:8443'] },
        /allowedOrigins\.agent\.1: an origin must not share its host name with another population's origin/,
      ],
      [
        'an agent host equal to a seller host',
        { ...ORIGINS, agent: ['https://seller.qq.test'] },
        /allowedOrigins\.agent\.0: an origin must not share its host name with another population's origin/,
      ],
      ['an unknown population', { ...ORIGINS, staff: [] }, /allowedOrigins.*(staff|Unrecognized)/],
      [
        'a duplicate within a list',
        { ...ORIGINS, customer: ['https://shop.qq.test', 'https://shop.qq.test'] },
        /allowedOrigins\.customer\.1: an origin must not repeat/,
      ],
      [
        'more than 20 origins in a list',
        {
          ...ORIGINS,
          customer: [
            'https://shop.qq.test',
            ...Array.from({ length: 20 }, (_, n) => `https://shop${n}.qq.test`),
          ],
        },
        /allowedOrigins\.customer/,
      ],
      [
        'plain http to a non-loopback host',
        { ...ORIGINS, customer: ['https://shop.qq.test', 'http://shop2.qq.test'] },
        /allowedOrigins\.customer\.1/,
      ],
      [
        'an origin with credentials',
        { ...ORIGINS, customer: ['https://shop.qq.test', 'https://a:b@shop2.qq.test'] },
        /allowedOrigins\.customer\.1/,
      ],
      [
        'an admin origin equal to a seller origin',
        { ...ORIGINS, seller: ['https://seller.qq.test', 'https://admin.qq.test'] },
        /allowedOrigins\.admin\.0: an origin must not share its host name with another population's origin/,
      ],
      [
        'an admin origin equal to a customer origin',
        { ...ORIGINS, customer: ['https://shop.qq.test', 'https://admin.qq.test'] },
        /allowedOrigins\.admin\.0: an origin must not share its host name with another population's origin/,
      ],
      [
        'an admin host equal to a seller host on another port',
        { ...ORIGINS, admin: ['https://admin.qq.test', 'https://seller.qq.test:8443'] },
        /allowedOrigins\.admin\.1: an origin must not share its host name with another population's origin/,
      ],
      [
        'an admin host equal to a customer host on another scheme and port (loopback)',
        {
          admin: ['https://admin.qq.test', 'http://localhost:3002'],
          seller: ORIGINS.seller,
          customer: ['https://shop.qq.test', 'http://localhost:3000'],
          agent: ORIGINS.agent,
        },
        /allowedOrigins\.admin\.1: an origin must not share its host name/,
      ],
      [
        'a seller host equal to a customer host on another port (Ali ruling 1)',
        { ...ORIGINS, customer: ['https://shop.qq.test', 'https://seller.qq.test:8443'] },
        /allowedOrigins\.seller\.0: an origin must not share its host name with another population's origin/,
      ],
    ])('rejects %s', (_case, allowedOrigins, message) => {
      expect(() => load(withOrigins(allowedOrigins))).toThrow(InvalidMarketConfigError);
      expect(() => load(withOrigins(allowedOrigins))).toThrow(message);
    });

    it.each([
      ['admin', { ...ORIGINS, admin: ['https://ops.qq.test'] }, 'https://admin.qq.test'],
      ['seller', { ...ORIGINS, seller: ['https://panel.qq.test'] }, 'https://seller.qq.test'],
      ['customer', { ...ORIGINS, customer: ['https://www.qq.test'] }, 'https://shop.qq.test'],
    ] as const)(
      'rejects a non-empty %s list without the origin of its link pages',
      (population, allowedOrigins, missing) => {
        expect(() => load(withOrigins(allowedOrigins))).toThrow(
          `allowedOrigins.${population}: must hold the origin of every ${population} link page (${missing})`,
        );
      },
    );

    it.each([
      [
        'an admin origin on a seller link host',
        { admin: ['https://admin.qq.test', 'https://seller.qq.test:9443'] },
        'admin.1',
      ],
      [
        'an admin origin on a customer link host',
        { admin: ['https://admin.qq.test', 'https://shop.qq.test:9443'] },
        'admin.1',
      ],
      [
        'a seller origin on the admin link host',
        { seller: ['https://seller.qq.test', 'https://admin.qq.test:9443'] },
        'seller.1',
      ],
      [
        'a customer origin on a seller link host',
        { customer: ['https://shop.qq.test', 'https://seller.qq.test:9443'] },
        'customer.1',
      ],
    ])('rejects %s (Hassan Low 2)', (_case, lists, path) => {
      const allowedOrigins = { ...ORIGINS, ...lists };

      expect(() => load(withOrigins(allowedOrigins))).toThrow(
        `allowedOrigins.${path}: an origin must not share its host name with another population's link page`,
      );
    });

    it.each([
      ['seller', 'customer'],
      ['admin', 'customer'],
      ['admin', 'seller'],
      ['agent', 'customer'],
      ['agent', 'admin'],
    ] as const)(
      'rejects a %s host equal to a %s host on another port, without any link page on it',
      (later, earlier) => {
        // VALID has customer link pages only, so only the lists themselves are compared here.
        const allowedOrigins = {
          admin: [] as string[],
          seller: [] as string[],
          customer: [] as string[],
          agent: [] as string[],
          [earlier]: ['https://shared.qq.test'],
          [later]: ['https://shared.qq.test:8443'],
        };
        if (earlier === 'customer') allowedOrigins.customer.push('https://shop.qq.test');

        expect(() => load({ ...VALID, allowedOrigins })).toThrow(
          `allowedOrigins.${later}.0: an origin must not share its host name with another population's origin`,
        );
      },
    );

    it("rejects an empty list's neighbour sharing a link host even when the own list is empty", () => {
      const allowedOrigins = {
        admin: [],
        seller: [],
        customer: ['https://shop.qq.test', 'https://admin.qq.test'],
        agent: [],
      };

      expect(() => load(withOrigins(allowedOrigins))).toThrow(
        "allowedOrigins.customer.1: an origin must not share its host name with another population's link page",
      );
    });
  });

  describe('the agent population (ADR-0045 decisions 5 and 7)', () => {
    const AGENT_PAGES = {
      'sign-in': 'https://agent.qq.test/sign-in',
      'accept-invitation': 'https://agent.qq.test/accept-invitation',
      'enrol-second-factor': 'https://agent.qq.test/second-factor/enrol',
      'reset-password': 'https://agent.qq.test/reset-password',
    };
    const SECOND_FACTOR = {
      challenges: { maxAttempts: 5, lifetimeSeconds: 300 },
      secondFactorThrottles: { account: { limit: 10, windowMinutes: 1440, blockMinutes: 1440 } },
    };
    const withAgent = (agentPages: unknown, sessions: unknown = undefined) => ({
      ...VALID,
      identity: {
        ...IDENTITY,
        ...(sessions === undefined ? {} : SECOND_FACTOR),
        sessions: {
          ...IDENTITY.sessions,
          ...(sessions === undefined ? {} : { agent: sessions }),
        },
        links: {
          ...IDENTITY.links,
          targets: { ...IDENTITY.links.targets, agent: agentPages },
        },
      },
    });
    const load = (config: object) =>
      loadMarketConfigs([directoryWith({ 'QQ.json': config })], [QQ]).get(QQ)!;

    it('configures both test Markets with agent pages on a host of their own and admin-like sessions', () => {
      const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
      const au = markets.get(testMarketId('AU'))!;
      const zz = markets.get(testMarketId('ZZ'))!;

      expect(au.identity.sessions.agent).toEqual({
        idleTimeoutMinutes: 30,
        absoluteLifetimeMinutes: 720,
      });
      expect(zz.identity.sessions.agent).not.toEqual(au.identity.sessions.agent);
      for (const market of [au, zz]) {
        const pages = Object.values(market.identity.links.targets.agent!);
        expect(Object.keys(market.identity.links.targets.agent!).sort()).toEqual(
          Object.keys(AGENT_PAGES).sort(),
        );
        const agentHosts = new Set(pages.map((page) => new URL(page).hostname));
        expect(agentHosts.size).toBe(1);
        const { customer, seller, admin } = market.identity.links.targets;
        const others = [customer, seller ?? {}, admin ?? {}].flatMap((p) =>
          Object.values<string | undefined>(p),
        );
        for (const page of others.filter((value) => value !== undefined)) {
          expect(agentHosts.has(new URL(page).hostname)).toBe(false);
        }
      }
    });

    it('accepts the four agent pages and the admin session ceilings', () => {
      const market = load(
        withAgent(AGENT_PAGES, { idleTimeoutMinutes: 30, absoluteLifetimeMinutes: 720 }),
      );

      expect(market.identity.links.targets.agent).toEqual(AGENT_PAGES);
      expect(market.identity.sessions.agent).toEqual({
        idleTimeoutMinutes: 30,
        absoluteLifetimeMinutes: 720,
      });
    });

    it('accepts a Market without agent pages or agent sessions (no agent sign-in there)', () => {
      const market = load(VALID);

      expect(market.identity.links.targets.agent).toBeUndefined();
      expect(market.identity.sessions.agent).toBeUndefined();
    });

    it.each([
      [
        'an idle timeout above 30 minutes',
        { idleTimeoutMinutes: 31, absoluteLifetimeMinutes: 720 },
      ],
      [
        'an absolute lifetime above 12 hours',
        { idleTimeoutMinutes: 30, absoluteLifetimeMinutes: 721 },
      ],
      [
        'an idle timeout above the absolute lifetime',
        { idleTimeoutMinutes: 30, absoluteLifetimeMinutes: 20 },
      ],
    ])('rejects agent sessions with %s', (_case, sessions) => {
      expect(() => load(withAgent(AGENT_PAGES, sessions))).toThrow(/identity\.sessions\.agent/);
    });

    it.each([
      ['the challenge policy', 'challenges'],
      ['the second-factor counter', 'secondFactorThrottles'],
    ] as const)(
      'rejects agent sessions without %s (agent sign-in whole or not at all)',
      (_case, key) => {
        const config = withAgent(AGENT_PAGES, {
          idleTimeoutMinutes: 30,
          absoluteLifetimeMinutes: 720,
        });
        delete (config.identity as Record<string, unknown>)[key];

        expect(() => load(config)).toThrow(`sessions.agent needs ${key}`);
      },
    );

    it('rejects agent sessions without the agent pages', () => {
      expect(() =>
        load(withAgent(undefined, { idleTimeoutMinutes: 30, absoluteLifetimeMinutes: 720 })),
      ).toThrow('sessions.agent needs links.targets.agent.sign-in');
    });

    it('rejects agent pages given in part', () => {
      const partial: Partial<typeof AGENT_PAGES> = { ...AGENT_PAGES };
      delete partial['reset-password'];

      expect(() => load(withAgent(partial))).toThrow(
        /identity\.links\.targets\.agent\.reset-password/,
      );
    });

    it('rejects an agent page on another origin than the agent sign-in page', () => {
      expect(() =>
        load(withAgent({ ...AGENT_PAGES, 'reset-password': 'https://agent2.qq.test/reset' })),
      ).toThrow('an agent page must have the origin of the agent sign-in page');
    });

    it.each([
      ['a customer page', 'https://shop.qq.test/agents/sign-in'],
      ['a customer page on another port', 'https://shop.qq.test:8443/agents/sign-in'],
    ])('rejects agent pages on the host of %s', (_case, signIn) => {
      const host = new URL(signIn).origin;
      const pages = Object.fromEntries(
        Object.entries(AGENT_PAGES).map(([page, url]) => [page, host + new URL(url).pathname]),
      );

      expect(() => load(withAgent(pages))).toThrow(
        "an agent page must not share its host name with another population's page",
      );
    });

    it('rejects a non-empty agent list without the origin of its link pages', () => {
      const config = {
        ...withAgent(AGENT_PAGES),
        allowedOrigins: { ...VALID.allowedOrigins, agent: ['https://portal.qq.test'] },
      };

      expect(() => load(config)).toThrow(
        'allowedOrigins.agent: must hold the origin of every agent link page (https://agent.qq.test)',
      );
    });

    it('rejects an admin origin on the agent link host', () => {
      const config = {
        ...withAgent(AGENT_PAGES),
        allowedOrigins: {
          ...VALID.allowedOrigins,
          admin: ['https://admin.qq.test', 'https://agent.qq.test:9443'],
        },
      };

      expect(() => load(config)).toThrow(
        "allowedOrigins.admin.1: an origin must not share its host name with another population's link page",
      );
    });
  });

  describe('the admin link targets (identity design 8.7, the reviewer notice)', () => {
    const SELLER_PAGES = {
      'verify-email': 'https://seller.qq.test/confirm-email',
      'sign-in': 'https://seller.qq.test/sign-in',
      'reset-password': 'https://seller.qq.test/reset-password',
    };
    const QUEUE = 'https://admin.qq.test/sellers/awaiting-review';

    function withTargets(targets: Record<string, unknown>) {
      return {
        ...VALID,
        identity: {
          ...IDENTITY,
          links: { ...IDENTITY.links, targets: { ...IDENTITY.links.targets, ...targets } },
        },
      };
    }

    it('configures the review queue page for both test Markets, on an origin of its own', () => {
      const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);

      for (const market of markets.values()) {
        const { admin, seller, customer } = market.identity.links.targets;
        expect(admin?.['seller-review-queue']).toMatch(/^https:\/\//);
        const queueOrigin = new URL(admin!['seller-review-queue']).origin;
        for (const page of [...Object.values(seller ?? {}), ...Object.values(customer)]) {
          expect(new URL(page).origin).not.toBe(queueOrigin);
        }
      }
    });

    it('accepts seller targets together with the admin review queue page', () => {
      const directory = directoryWith({
        'QQ.json': withTargets({ seller: SELLER_PAGES, admin: { 'seller-review-queue': QUEUE } }),
      });

      expect(loadMarketConfigs([directory], [QQ]).get(QQ)!.identity.links.targets.admin).toEqual({
        'seller-review-queue': QUEUE,
      });
    });

    it('accepts a Market without seller sign-up and without admin targets', () => {
      const directory = directoryWith({ 'QQ.json': VALID });

      expect(
        loadMarketConfigs([directory], [QQ]).get(QQ)!.identity.links.targets.admin,
      ).toBeUndefined();
    });

    it.each([
      [
        'seller targets without the admin review queue page (boot fails, not a mail)',
        { seller: SELLER_PAGES },
        /identity\.links\.targets\.admin: admin\.seller-review-queue is required/,
      ],
      [
        'an admin targets section without the review queue page',
        { seller: SELLER_PAGES, admin: {} },
        /identity\.links\.targets\.admin\.seller-review-queue/,
      ],
      [
        'the review queue page under the seller population (admin only)',
        { seller: { ...SELLER_PAGES, 'seller-review-queue': QUEUE } },
        /identity\.links\.targets\.seller/,
      ],
      [
        'the review queue page under the customer population (admin only)',
        { customer: { ...IDENTITY.links.targets.customer, 'seller-review-queue': QUEUE } },
        /identity\.links\.targets\.customer/,
      ],
      [
        'a seller page under the admin population',
        { seller: SELLER_PAGES, admin: { 'seller-review-queue': QUEUE, 'verify-email': QUEUE } },
        /identity\.links\.targets\.admin/,
      ],
      [
        'an admin page on the seller panel origin (Hassan I1)',
        {
          seller: SELLER_PAGES,
          admin: { 'seller-review-queue': 'https://seller.qq.test/admin/queue' },
        },
        /identity\.links\.targets\.admin\.seller-review-queue: an admin page must not share its origin/,
      ],
      [
        'an admin page on the storefront origin (Hassan I1)',
        { seller: SELLER_PAGES, admin: { 'seller-review-queue': 'https://shop.qq.test/queue' } },
        /identity\.links\.targets\.admin\.seller-review-queue: an admin page must not share its origin/,
      ],
      [
        'an admin page on the seller host under another port (Hassan I-1)',
        {
          seller: SELLER_PAGES,
          admin: { 'seller-review-queue': 'https://seller.qq.test:8443/admin/queue' },
        },
        /identity\.links\.targets\.admin\.seller-review-queue: an admin page must not share its host name/,
      ],
      [
        'an admin page on a loopback storefront host under another port (Hassan I-1)',
        {
          customer: {
            'verify-email': 'http://localhost:3001/confirm-email',
            'sign-in': 'http://localhost:3001/sign-in',
            'reset-password': 'http://localhost:3001/reset-password',
          },
          seller: SELLER_PAGES,
          admin: { 'seller-review-queue': 'http://localhost:3002/queue' },
        },
        /identity\.links\.targets\.admin\.seller-review-queue: an admin page must not share its host name/,
      ],
      [
        'an admin page with a fragment',
        { seller: SELLER_PAGES, admin: { 'seller-review-queue': 'https://admin.qq.test/q#x' } },
        /identity\.links\.targets\.admin\.seller-review-queue/,
      ],
      [
        'an admin page over plain http on a public host',
        { seller: SELLER_PAGES, admin: { 'seller-review-queue': 'http://admin.qq.test/q' } },
        /identity\.links\.targets\.admin\.seller-review-queue/,
      ],
    ])('rejects %s', (_case, targets, message) => {
      const directory = directoryWith({ 'QQ.json': withTargets(targets) });

      expect(() => loadMarketConfigs([directory], [QQ])).toThrow(InvalidMarketConfigError);
      expect(() => loadMarketConfigs([directory], [QQ])).toThrow(message);
    });
  });

  describe('the admin sign-in keys (identity slice 7b; identity design 6.1, 6.6, 6.8)', () => {
    const ADMIN_PAGES = {
      'seller-review-queue': 'https://admin.qq.test/sellers/awaiting-review',
      'sign-in': 'https://admin.qq.test/sign-in',
      'accept-invitation': 'https://admin.qq.test/accept-invitation',
      'enrol-second-factor': 'https://admin.qq.test/second-factor/enrol',
      'reset-password': 'https://admin.qq.test/reset-password',
    };
    /** A Market with admin sign-in configured whole, at Hassan's ceilings. */
    const ADMIN_IDENTITY = {
      ...IDENTITY,
      sessions: {
        ...IDENTITY.sessions,
        admin: { idleTimeoutMinutes: 30, absoluteLifetimeMinutes: 720 },
      },
      links: {
        lifetimeMinutes: { ...IDENTITY.links.lifetimeMinutes, 'enrol-second-factor': 60 },
        targets: { ...IDENTITY.links.targets, admin: ADMIN_PAGES },
      },
      invitations: { lifetimeMinutes: { admin: 4320, 'seller-owner': 10080, staff: 10080 } },
      challenges: { maxAttempts: 5, lifetimeSeconds: 300 },
      secondFactorThrottles: {
        account: { limit: 10, windowMinutes: 1440, blockMinutes: 1440 },
      },
    };
    type Node = Record<string, unknown>;
    const load = (identity: Node) =>
      loadMarketConfigs([directoryWith({ 'QQ.json': { ...VALID, identity } })], [QQ]).get(QQ)!
        .identity;
    const change = (edit: (copy: Node) => void): Node => {
      const copy = structuredClone(ADMIN_IDENTITY) as Node;
      edit(copy);
      return copy;
    };
    const at = (copy: Node, ...keys: string[]): Node =>
      keys.reduce((node, key) => node[key] as Node, copy);

    it('carries the AU values of identity design 6.1, 6.6 and 6.8, and other valid values for ZZ', () => {
      const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
      const au = markets.get(testMarketId('AU'))!.identity;
      const zz = markets.get(testMarketId('ZZ'))!.identity;

      expect(au.sessions.admin).toEqual({ idleTimeoutMinutes: 30, absoluteLifetimeMinutes: 720 });
      expect(au.links.lifetimeMinutes['enrol-second-factor']).toBe(60);
      expect(au.invitations).toEqual({
        lifetimeMinutes: {
          admin: 72 * 60,
          'seller-owner': 7 * 24 * 60,
          staff: 7 * 24 * 60,
          agent: 7 * 24 * 60,
        },
      });
      expect(au.challenges).toEqual({ maxAttempts: 5, lifetimeSeconds: 300 });
      expect(au.secondFactorThrottles).toEqual({
        account: { limit: 10, windowMinutes: 24 * 60, blockMinutes: 24 * 60 },
      });
      for (const identity of [au, zz]) {
        expect(Object.keys(identity.links.targets.admin!).sort()).toEqual(
          Object.keys(ADMIN_PAGES).sort(),
        );
      }
      // ZZ differs in every value, so nothing passes only for AU.
      expect(zz.sessions.admin!.idleTimeoutMinutes).not.toBe(au.sessions.admin!.idleTimeoutMinutes);
      expect(zz.sessions.admin!.absoluteLifetimeMinutes).not.toBe(
        au.sessions.admin!.absoluteLifetimeMinutes,
      );
      expect(zz.links.lifetimeMinutes['enrol-second-factor']).not.toBe(
        au.links.lifetimeMinutes['enrol-second-factor'],
      );
      for (const kind of ['admin', 'seller-owner', 'staff'] as const) {
        expect(zz.invitations!.lifetimeMinutes[kind]).not.toBe(
          au.invitations!.lifetimeMinutes[kind],
        );
      }
      expect(zz.challenges!.maxAttempts).not.toBe(au.challenges!.maxAttempts);
      expect(zz.challenges!.lifetimeSeconds).not.toBe(au.challenges!.lifetimeSeconds);
      for (const field of ['limit', 'windowMinutes', 'blockMinutes'] as const) {
        expect(zz.secondFactorThrottles!.account[field]).not.toBe(
          au.secondFactorThrottles!.account[field],
        );
      }
    });

    it('accepts admin sign-in configured whole, at the ceilings, and a Market without it', () => {
      expect(load(ADMIN_IDENTITY)).toEqual(ADMIN_IDENTITY);
      const without = load(IDENTITY);
      expect(without.sessions.admin).toBeUndefined();
      expect(without.invitations).toBeUndefined();
      expect(without.challenges).toBeUndefined();
      expect(without.secondFactorThrottles).toBeUndefined();
    });

    it('carries the sign-out-others counter (5 in 60 minutes for AU), refuses one out of range', () => {
      const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
      const au = markets.get(testMarketId('AU'))!.identity;
      const zz = markets.get(testMarketId('ZZ'))!.identity;
      expect(au.signOutOthersThrottle).toEqual({ limit: 5, windowMinutes: 60, blockMinutes: 0 });
      expect(zz.signOutOthersThrottle!.limit).not.toBe(au.signOutOthersThrottle!.limit);
      expect(load(IDENTITY).signOutOthersThrottle).toBeUndefined();
      expect(() =>
        load({
          ...IDENTITY,
          signOutOthersThrottle: { limit: 21, windowMinutes: 60, blockMinutes: 0 },
        }),
      ).toThrow(/identity\.signOutOthersThrottle\.limit/);
      expect(() =>
        load({
          ...IDENTITY,
          signOutOthersThrottle: { limit: 5, windowMinutes: 9, blockMinutes: 0 },
        }),
      ).toThrow(/identity\.signOutOthersThrottle\.windowMinutes/);
    });

    it.each<[string, (copy: Node) => void, RegExp]>([
      [
        'an admin session idle for more than 30 minutes',
        (c) => (at(c, 'sessions', 'admin').idleTimeoutMinutes = 31),
        /identity\.sessions\.admin\.idleTimeoutMinutes/,
      ],
      [
        'an admin session of more than 12 hours',
        (c) => (at(c, 'sessions', 'admin').absoluteLifetimeMinutes = 721),
        /identity\.sessions\.admin\.absoluteLifetimeMinutes/,
      ],
      [
        'an admin session idle longer than its absolute lifetime',
        (c) => (at(c, 'sessions').admin = { idleTimeoutMinutes: 30, absoluteLifetimeMinutes: 20 }),
        /identity\.sessions\.admin\.idleTimeoutMinutes/,
      ],
      [
        '"keep me signed in" for the admin population (an admin session is never persistent)',
        (c) =>
          (c.keepSignedInSessions = {
            admin: { idleTimeoutMinutes: 30, absoluteLifetimeMinutes: 720 },
          }),
        /identity\.keepSignedInSessions/,
      ],
      [
        'an enrolment link of more than 60 minutes',
        (c) => (at(c, 'links', 'lifetimeMinutes')['enrol-second-factor'] = 61),
        /identity\.links\.lifetimeMinutes\.enrol-second-factor/,
      ],
      [
        'an enrolment link of 0 minutes',
        (c) => (at(c, 'links', 'lifetimeMinutes')['enrol-second-factor'] = 0),
        /identity\.links\.lifetimeMinutes\.enrol-second-factor/,
      ],
      [
        'an admin invitation of more than 72 hours (HF15)',
        (c) => (at(c, 'invitations', 'lifetimeMinutes').admin = 72 * 60 + 1),
        /identity\.invitations\.lifetimeMinutes\.admin/,
      ],
      [
        'a seller-owner invitation of more than 7 days',
        (c) => (at(c, 'invitations', 'lifetimeMinutes')['seller-owner'] = 10_081),
        /identity\.invitations\.lifetimeMinutes\.seller-owner/,
      ],
      [
        'a staff invitation of more than 7 days',
        (c) => (at(c, 'invitations', 'lifetimeMinutes').staff = 10_081),
        /identity\.invitations\.lifetimeMinutes\.staff/,
      ],
      [
        'an agent invitation of more than 7 days (ADR-0045 decision 3)',
        (c) => (at(c, 'invitations', 'lifetimeMinutes').agent = 10_081),
        /identity\.invitations\.lifetimeMinutes\.agent/,
      ],
      [
        'an invitation kind that does not exist',
        (c) => (at(c, 'invitations', 'lifetimeMinutes').customer = 60),
        /identity\.invitations\.lifetimeMinutes/,
      ],
      [
        'a challenge of more than 5 attempts',
        (c) => (at(c, 'challenges').maxAttempts = 6),
        /identity\.challenges\.maxAttempts/,
      ],
      [
        'a challenge of 0 attempts',
        (c) => (at(c, 'challenges').maxAttempts = 0),
        /identity\.challenges\.maxAttempts/,
      ],
      [
        'a challenge of more than 5 minutes',
        (c) => (at(c, 'challenges').lifetimeSeconds = 301),
        /identity\.challenges\.lifetimeSeconds/,
      ],
      [
        'a challenge of less than 30 seconds',
        (c) => (at(c, 'challenges').lifetimeSeconds = 29),
        /identity\.challenges\.lifetimeSeconds/,
      ],
      [
        'more than 10 failed codes before the lock (HF2)',
        (c) => (at(c, 'secondFactorThrottles', 'account').limit = 11),
        /identity\.secondFactorThrottles\.account\.limit/,
      ],
      [
        'a second-factor window shorter than 24 hours',
        (c) => (at(c, 'secondFactorThrottles', 'account').windowMinutes = 1439),
        /identity\.secondFactorThrottles\.account\.windowMinutes/,
      ],
      [
        'a second-factor block of 0 (the block is the lock)',
        (c) => (at(c, 'secondFactorThrottles', 'account').blockMinutes = 0),
        /identity\.secondFactorThrottles\.account\.blockMinutes/,
      ],
      [
        'a second-factor block longer than 7 days',
        (c) => (at(c, 'secondFactorThrottles', 'account').blockMinutes = 10_081),
        /identity\.secondFactorThrottles\.account\.blockMinutes/,
      ],
      [
        'an admin session without the challenge policy',
        (c) => delete c.challenges,
        /identity\.sessions\.admin: sessions\.admin needs challenges/,
      ],
      [
        'an admin session without the second-factor counter',
        (c) => delete c.secondFactorThrottles,
        /identity\.sessions\.admin: sessions\.admin needs secondFactorThrottles/,
      ],
      [
        'an admin session without the enrolment link lifetime',
        (c) => delete at(c, 'links', 'lifetimeMinutes')['enrol-second-factor'],
        /sessions\.admin needs links\.lifetimeMinutes\.enrol-second-factor/,
      ],
      [
        'an admin session without the admin invitation lifetime',
        (c) => delete at(c, 'invitations', 'lifetimeMinutes').admin,
        /sessions\.admin needs invitations\.lifetimeMinutes\.admin/,
      ],
      [
        'an admin session without the admin sign-in pages',
        (c) =>
          (at(c, 'links', 'targets').admin = {
            'seller-review-queue': ADMIN_PAGES['seller-review-queue'],
          }),
        /sessions\.admin needs links\.targets\.admin\.sign-in/,
      ],
      [
        'an admin sign-in page on the storefront origin (Hassan I1)',
        (c) => (at(c, 'links', 'targets', 'admin')['sign-in'] = 'https://shop.qq.test/admin'),
        /identity\.links\.targets\.admin\.sign-in: an admin page must not share its origin/,
      ],
      [
        'an admin sign-in page with a fragment',
        (c) =>
          (at(c, 'links', 'targets', 'admin')['accept-invitation'] = 'https://admin.qq.test/a#x'),
        /identity\.links\.targets\.admin\.accept-invitation/,
      ],
    ])('rejects %s', (_case, edit, message) => {
      const identity = change(edit);
      expect(() => load(identity)).toThrow(InvalidMarketConfigError);
      expect(() => load(identity)).toThrow(message);
    });

    const SIGN_IN_PAGES = [
      'sign-in',
      'accept-invitation',
      'enrol-second-factor',
      'reset-password',
    ] as const;

    it.each(SIGN_IN_PAGES)(
      'rejects the admin sign-in pages without %s (all four or none)',
      (page) => {
        const identity = change((c) => delete at(c, 'links', 'targets', 'admin')[page]);
        expect(() => load(identity)).toThrow(
          /identity\.links\.targets\.admin: admin pages sign-in, accept-invitation, enrol-second-factor, reset-password are given together/,
        );
      },
    );

    // Hassan, PR #157: an admin token is only ever mailed to the origin of the admin panel.
    it.each(
      SIGN_IN_PAGES.flatMap((page) => [
        [page, 'a foreign host', 'https://evil.example/admin/page'],
        [page, 'another port of the admin host', 'https://admin.qq.test:8443/page'],
      ]),
    )('rejects the admin page %s on %s', (page, _case, url) => {
      const identity = change((c) => (at(c, 'links', 'targets', 'admin')[page] = url));
      expect(() => load(identity)).toThrow(
        new RegExp(
          `identity\\.links\\.targets\\.admin\\.${page}: an admin page must have the origin of seller-review-queue`,
        ),
      );
    });

    it('rejects every admin sign-in page when the review queue moves to another origin', () => {
      const identity = change(
        (c) =>
          (at(c, 'links', 'targets', 'admin')['seller-review-queue'] =
            'https://admin.qq.test:9443/sellers/awaiting-review'),
      );
      for (const page of SIGN_IN_PAGES) {
        expect(() => load(identity)).toThrow(
          new RegExp(`identity\\.links\\.targets\\.admin\\.${page}: an admin page must have`),
        );
      }
    });

    // Sajad, PR #157: each numeric key at its bounds, the value outside refused and the bound
    // itself accepted.
    it.each<[string, string[], number, number, ((c: Node) => void)?]>([
      ['the admin idle timeout', ['sessions', 'admin', 'idleTimeoutMinutes'], 0, 1],
      [
        'the admin absolute lifetime',
        ['sessions', 'admin', 'absoluteLifetimeMinutes'],
        0,
        1,
        (c) => (at(c, 'sessions', 'admin').idleTimeoutMinutes = 1),
      ],
      ['the enrolment link', ['links', 'lifetimeMinutes', 'enrol-second-factor'], 0, 1],
      ['the admin invitation', ['invitations', 'lifetimeMinutes', 'admin'], 0, 1],
      ['the seller-owner invitation', ['invitations', 'lifetimeMinutes', 'seller-owner'], 0, 1],
      ['the staff invitation', ['invitations', 'lifetimeMinutes', 'staff'], 0, 1],
      ['the agent invitation', ['invitations', 'lifetimeMinutes', 'agent'], 0, 1],
      ['the challenge attempts', ['challenges', 'maxAttempts'], 0, 1],
      ['the challenge lifetime', ['challenges', 'lifetimeSeconds'], 29, 30],
      ['the second-factor limit', ['secondFactorThrottles', 'account', 'limit'], 0, 1],
      [
        'the second-factor window (lower bound)',
        ['secondFactorThrottles', 'account', 'windowMinutes'],
        1439,
        1440,
      ],
      [
        'the second-factor window (upper bound)',
        ['secondFactorThrottles', 'account', 'windowMinutes'],
        10_081,
        10_080,
      ],
      [
        'the second-factor block (lower bound)',
        ['secondFactorThrottles', 'account', 'blockMinutes'],
        1439,
        1440,
      ],
      [
        'the second-factor block (upper bound)',
        ['secondFactorThrottles', 'account', 'blockMinutes'],
        10_081,
        10_080,
      ],
    ])('bounds %s', (...[, keys, refused, accepted, prepare]) => {
      // A rest parameter: Jest would take a fifth named parameter for a done callback.
      const parent = keys.slice(0, -1);
      const key = keys.at(-1)!;
      const valued = (value: number) =>
        change((c) => {
          prepare?.(c);
          at(c, ...parent)[key] = value;
        });
      const pattern = new RegExp(`identity\\.${keys.join('\\.')}`);

      expect(() => load(valued(refused))).toThrow(InvalidMarketConfigError);
      expect(() => load(valued(refused))).toThrow(pattern);
      expect(at(load(valued(accepted)) as unknown as Node, ...parent)[key]).toBe(accepted);
    });

    describe('the 1-B guard: "keep me signed in" lasts longer than the default seller session', () => {
      const withSeller = (keptAbsolute: number) => ({
        ...IDENTITY,
        sessions: {
          ...IDENTITY.sessions,
          seller: { idleTimeoutMinutes: 720, absoluteLifetimeMinutes: 1440 },
        },
        keepSignedInSessions: {
          seller: { idleTimeoutMinutes: 720, absoluteLifetimeMinutes: keptAbsolute },
        },
        links: {
          ...IDENTITY.links,
          targets: {
            ...IDENTITY.links.targets,
            seller: {
              'verify-email': 'https://seller.qq.test/confirm-email',
              'sign-in': 'https://seller.qq.test/sign-in',
              'reset-password': 'https://seller.qq.test/reset-password',
            },
            admin: { 'seller-review-queue': 'https://admin.qq.test/queue' },
          },
        },
      });

      it.each([
        ['equal to', 1440],
        ['lower than', 1439],
      ])('rejects a kept absolute lifetime %s the default one', (_case, kept) => {
        expect(() => load(withSeller(kept))).toThrow(
          /identity\.keepSignedInSessions\.seller\.absoluteLifetimeMinutes: keepSignedInSessions\.seller\.absoluteLifetimeMinutes must be greater than sessions\.seller\.absoluteLifetimeMinutes/,
        );
      });

      it('accepts a kept absolute lifetime greater than the default one', () => {
        expect(load(withSeller(1441)).keepSignedInSessions.seller!.absoluteLifetimeMinutes).toBe(
          1441,
        );
        expect(load(withSeller(43_200)).keepSignedInSessions.seller!.absoluteLifetimeMinutes).toBe(
          43_200,
        );
      });

      it('holds for both Market fixtures', () => {
        const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
        for (const market of markets.values()) {
          const { sessions, keepSignedInSessions } = market.identity;
          expect(keepSignedInSessions.seller!.absoluteLifetimeMinutes).toBeGreaterThan(
            sessions.seller!.absoluteLifetimeMinutes,
          );
        }
      });
    });
  });

  describe('identity.customRoleLimits (identity slice 10; identity design 2.3)', () => {
    const withLimits = (limits?: unknown) => ({
      ...VALID,
      identity: { ...IDENTITY, ...(limits === undefined ? {} : { customRoleLimits: limits }) },
    });
    const load = (file: object) =>
      loadMarketConfigs([directoryWith({ 'QQ.json': file })], [QQ]).get(QQ)!.identity;

    it('configures 20 and 50 in both Market fixtures', () => {
      const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);

      for (const market of markets.values()) {
        expect(market.identity.customRoleLimits).toEqual({ seller: 20, platform: 50 });
      }
    });

    it('accepts a Market without the object (create fails closed) and the bounds', () => {
      expect(load(withLimits()).customRoleLimits).toBeUndefined();
      expect(load(withLimits({ seller: 1, platform: 1 })).customRoleLimits).toEqual({
        seller: 1,
        platform: 1,
      });
      expect(load(withLimits({ seller: 200, platform: 500 })).customRoleLimits).toEqual({
        seller: 200,
        platform: 500,
      });
      // Mixed bounds: each scope is checked against its own range (Sajad, PR #228).
      expect(load(withLimits({ seller: 200, platform: 1 })).customRoleLimits).toEqual({
        seller: 200,
        platform: 1,
      });
      expect(load(withLimits({ seller: 1, platform: 500 })).customRoleLimits).toEqual({
        seller: 1,
        platform: 500,
      });
    });

    it.each([
      ['a missing platform', { seller: 20 }],
      ['a missing seller', { platform: 50 }],
      ['an empty object', {}],
      ['an unknown key', { seller: 20, platform: 50, other: 1 }],
      ['zero', { seller: 0, platform: 50 }],
      ['a negative', { seller: 20, platform: -1 }],
      ['a non-integer', { seller: 2.5, platform: 50 }],
      ['a string', { seller: '20', platform: 50 }],
      ['a seller limit above 200', { seller: 201, platform: 50 }],
      ['a platform limit above 500', { seller: 20, platform: 501 }],
      ['null', null],
    ])('rejects %s', (_name, limits) => {
      expect(() => load(withLimits(limits))).toThrow(/identity\.customRoleLimits/);
    });
  });

  describe('the seller access keys (identity slice 9; identity design 3.3, 6.7)', () => {
    const SELLER_PAGES = {
      'verify-email': 'https://seller.qq.test/confirm-email',
      'sign-in': 'https://seller.qq.test/sign-in',
      'reset-password': 'https://seller.qq.test/reset-password',
    };
    const withKeys = (keys: { sellerPages?: object; reapplyLimit?: unknown }) => ({
      ...VALID,
      identity: {
        ...IDENTITY,
        ...(keys.reapplyLimit === undefined ? {} : { sellerReapplyLimit: keys.reapplyLimit }),
        links: {
          ...IDENTITY.links,
          targets: {
            ...IDENTITY.links.targets,
            seller: keys.sellerPages ?? SELLER_PAGES,
            admin: { 'seller-review-queue': 'https://admin.qq.test/queue' },
          },
        },
      },
    });
    const load = (file: object) =>
      loadMarketConfigs([directoryWith({ 'QQ.json': file })], [QQ]).get(QQ)!.identity;

    it('configures the limit of 3 and a seller accept page in both Market fixtures', () => {
      const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);

      for (const market of markets.values()) {
        const { sellerReapplyLimit, links } = market.identity;
        expect(sellerReapplyLimit).toBe(3);
        const page = links.targets.seller!['accept-invitation']!;
        // On the seller panel, as the other seller pages, never the admin panel.
        expect(new URL(page).origin).toBe(new URL(links.targets.seller!['sign-in']).origin);
        expect(page).not.toBe(links.targets.admin!['accept-invitation']);
      }
    });

    it('accepts a Market without either key (both flows fail closed), and with both', () => {
      const without = load(withKeys({}));
      expect(without.sellerReapplyLimit).toBeUndefined();
      expect(without.links.targets.seller!['accept-invitation']).toBeUndefined();

      const page = 'https://seller.qq.test/accept-invitation';
      const withBoth = load(
        withKeys({ reapplyLimit: 3, sellerPages: { ...SELLER_PAGES, 'accept-invitation': page } }),
      );
      expect(withBoth.sellerReapplyLimit).toBe(3);
      expect(withBoth.links.targets.seller!['accept-invitation']).toBe(page);
      expect(load(withKeys({ reapplyLimit: 1 })).sellerReapplyLimit).toBe(1);
      expect(load(withKeys({ reapplyLimit: 10 })).sellerReapplyLimit).toBe(10);
    });

    it.each([0, 11, 2.5, '3', null])('rejects the re-apply limit %p', (limit) => {
      expect(() => load(withKeys({ reapplyLimit: limit }))).toThrow(/identity\.sellerReapplyLimit/);
    });

    it.each([
      ['with a fragment', 'https://seller.qq.test/accept-invitation#x'],
      ['over plain http on a public host', 'http://seller.qq.test/accept-invitation'],
      ['on the admin panel host', 'https://admin.qq.test/accept-invitation'],
    ])('rejects a seller accept page %s', (_case, page) => {
      expect(() =>
        load(withKeys({ sellerPages: { ...SELLER_PAGES, 'accept-invitation': page } })),
      ).toThrow(/identity\.links\.targets\./);
    });

    it.each([
      ['on another host', 'https://evil.qq.test/accept-invitation'],
      ['on another port of the seller host', 'https://seller.qq.test:8443/accept-invitation'],
    ])('rejects a seller accept page %s (Hassan L1)', (_case, page) => {
      expect(() =>
        load(withKeys({ sellerPages: { ...SELLER_PAGES, 'accept-invitation': page } })),
      ).toThrow(/a seller page must have the origin of the seller sign-in page/);
    });

    it('rejects any seller page off the seller sign-in origin (Hassan L1)', () => {
      expect(() =>
        load(
          withKeys({
            sellerPages: { ...SELLER_PAGES, 'reset-password': 'https://evil.qq.test/reset' },
          }),
        ),
      ).toThrow(/a seller page must have the origin of the seller sign-in page/);
    });
  });

  describe('the sellers section', () => {
    const SELLERS = {
      approvalRequired: true,
      minimumOrderMax: 100000,
      storeHours: {
        periodsPerDayMax: 4,
        specialDaysMax: 60,
        daysAheadMax: 400,
        pauseMaxMinutes: 4320,
        busyStepsMinutes: [15, 30, 45],
        closedDaysMax: 30,
        pickupDaysAheadMax: 7,
      },
      specialDayCalendar: {
        holidays: [{ date: '2027-01-01', name: "New Year's Day", zones: ['Pacific/Auckland'] }],
        occasions: ['Ramadan'],
      },
      reviewAnswer: { days: 2, weekdays: [1, 2, 3, 4, 5], cutOff: '17:00' },
      address: {
        fields: [
          { key: 'line1', labelKey: 'k.line1', required: true, maxLength: 120 },
          { key: 'zip', labelKey: 'k.zip', required: true, maxLength: 5 },
          { key: 'region', labelKey: 'k.region', required: true, maxLength: 10 },
        ],
        postcodeField: 'zip',
        regionField: 'region',
        postcodePattern: '^[0-9]{5}$',
        regions: ['N', 'S'],
      },
      reservedWords: { slugs: ['admin'], claimWords: ['gold'] },
      businessIdentifier: { scheme: 'nz-nzbn', required: false, labelKey: 'k.identifier' },
      registerLookup: {
        adapter: 'none',
        manualLinkTemplate: 'https://register.example.test/find/{identifier}',
        maxResultAgeDays: 30,
        perAccountLimit: 5,
        perOriginLimit: 30,
        marketDailyBudget: 1000,
        legalSuffixes: ['ltd', 'limited'],
      },
      timezones: {
        countries: ['NZ'],
        byRegion: {
          N: { default: 'Pacific/Auckland', selectable: ['Pacific/Auckland', 'Pacific/Chatham'] },
          S: { default: 'Pacific/Auckland', selectable: ['Pacific/Auckland'] },
        },
      },
    };
    const withSellers = (sellers: unknown) => directoryWith({ 'QQ.json': { ...VALID, sellers } });
    const mutate = (change: (copy: typeof SELLERS) => void) => {
      const copy = structuredClone(SELLERS);
      change(copy);
      return copy;
    };

    it('is optional, and loads when valid', () => {
      expect(loadMarketConfigs([directoryWith({ 'QQ.json': VALID })], [QQ]).get(QQ)?.sellers).toBe(
        undefined,
      );
      expect(
        loadMarketConfigs([withSellers(SELLERS)], [QQ]).get(QQ)?.sellers?.address.regions,
      ).toEqual(['N', 'S']);
    });

    it('is present, and different, in both Market fixtures', () => {
      const [first, second] = [
        ...loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).values(),
      ];

      expect(first?.sellers).toBeDefined();
      expect(second?.sellers).toBeDefined();
      expect(first?.sellers?.address.postcodePattern).not.toBe(
        second?.sellers?.address.postcodePattern,
      );
      expect(first?.sellers?.address.fields.map((f) => f.key)).not.toEqual(
        second?.sellers?.address.fields.map((f) => f.key),
      );
    });

    it('lists, in every region of both fixtures, a default inside selectable; one ZZ region has two zones', () => {
      const fixtures = [...loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).values()];
      const regions = fixtures.flatMap((market) =>
        Object.values(market.sellers?.timezones.byRegion ?? {}),
      );

      expect(regions.length).toBeGreaterThan(0);
      for (const zones of regions) expect(zones.selectable).toContain(zones.default);
      const synthetic = fixtures.find((market) => market.code !== 'AU');
      expect(
        Object.values(synthetic?.sellers?.timezones.byRegion ?? {}).some(
          (zones) => zones.selectable.length > 1,
        ),
      ).toBe(true);
    });

    it('has a different register adapter and different limits in the two Market fixtures', () => {
      const [first, second] = [
        ...loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).values(),
      ];

      expect(first?.sellers?.registerLookup.adapter).not.toBe(
        second?.sellers?.registerLookup.adapter,
      );
      expect(first?.sellers?.registerLookup.marketDailyBudget).not.toBe(
        second?.sellers?.registerLookup.marketDailyBudget,
      );
      expect(first?.sellers?.registerLookup.legalSuffixes).not.toEqual(
        second?.sellers?.registerLookup.legalSuffixes,
      );
    });

    it('lists different reserved words in the two Market fixtures', () => {
      const [first, second] = [
        ...loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).values(),
      ];

      expect(first?.sellers?.reservedWords.claimWords.length).toBeGreaterThan(0);
      expect(first?.sellers?.reservedWords.claimWords).not.toEqual(
        second?.sellers?.reservedWords.claimWords,
      );
    });

    it('has a different identifier scheme and requirement in the two Market fixtures', () => {
      const [first, second] = [
        ...loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).values(),
      ];

      expect(first?.sellers?.businessIdentifier.scheme).not.toBe(
        second?.sellers?.businessIdentifier.scheme,
      );
      expect(first?.sellers?.businessIdentifier.required).not.toBe(
        second?.sellers?.businessIdentifier.required,
      );
      expect(first?.sellers?.businessIdentifier.labelKey).not.toBe(
        second?.sellers?.businessIdentifier.labelKey,
      );
    });

    it.each([
      [
        'no identifier section: a Market never defaults its scheme',
        (c: typeof SELLERS) =>
          void delete (c as { businessIdentifier?: unknown }).businessIdentifier,
        /businessIdentifier/,
      ],
      [
        'a scheme with upper case',
        (c: typeof SELLERS) => void (c.businessIdentifier.scheme = 'ABN'),
        /lower-case scheme token/,
      ],
      [
        'a scheme with a double hyphen',
        (c: typeof SELLERS) => void (c.businessIdentifier.scheme = 'a--b'),
        /lower-case scheme token/,
      ],
      [
        'a scheme that starts with a digit',
        (c: typeof SELLERS) => void (c.businessIdentifier.scheme = '1abn'),
        /lower-case scheme token/,
      ],
      [
        'a scheme longer than 32 characters',
        (c: typeof SELLERS) => void (c.businessIdentifier.scheme = 'a'.repeat(33)),
        /too big|<=32/,
      ],
      [
        'no required flag',
        (c: typeof SELLERS) =>
          void delete (c.businessIdentifier as { required?: boolean }).required,
        /required/,
      ],
      [
        'an empty label key',
        (c: typeof SELLERS) => void (c.businessIdentifier.labelKey = ''),
        /labelKey/,
      ],
      [
        'an empty scheme',
        (c: typeof SELLERS) => void (c.businessIdentifier.scheme = ''),
        /lower-case scheme token|scheme/,
      ],
      [
        'a scheme with a trailing hyphen',
        (c: typeof SELLERS) => void (c.businessIdentifier.scheme = 'abn-'),
        /lower-case scheme token/,
      ],
      [
        'a required flag that is not a boolean',
        (c: typeof SELLERS) =>
          void ((c.businessIdentifier as { required: unknown }).required = 'yes'),
        /required/,
      ],
      [
        'a label key longer than 64 characters',
        (c: typeof SELLERS) => void (c.businessIdentifier.labelKey = 'k'.repeat(65)),
        /too big|<=64|labelKey/,
      ],
      [
        'an unknown key in businessIdentifier',
        (c: typeof SELLERS) =>
          void ((c.businessIdentifier as Record<string, unknown>).extra = true),
        /unrecognized/i,
      ],
      [
        'no registerLookup: a Market never defaults its register',
        (c: typeof SELLERS) => void delete (c as { registerLookup?: unknown }).registerLookup,
        /registerLookup/,
      ],
      [
        'an adapter with upper case',
        (c: typeof SELLERS) => void (c.registerLookup.adapter = 'ABR'),
        /lower-case adapter token/,
      ],
      [
        'a manual link that is not https',
        (c: typeof SELLERS) =>
          void (c.registerLookup.manualLinkTemplate = 'http://r.example.test/{identifier}'),
        /https URL/,
      ],
      [
        'a manual link without the placeholder',
        (c: typeof SELLERS) =>
          void (c.registerLookup.manualLinkTemplate = 'https://r.example.test/find'),
        /https URL/,
      ],
      [
        'a manual link with the placeholder twice',
        (c: typeof SELLERS) =>
          void (c.registerLookup.manualLinkTemplate =
            'https://r.example.test/{identifier}/{identifier}'),
        /https URL/,
      ],
      [
        'a manual link whose host is the placeholder',
        (c: typeof SELLERS) =>
          void (c.registerLookup.manualLinkTemplate = 'https://{identifier}.example.test/'),
        /https URL/,
      ],
      [
        'a manual link with credentials',
        (c: typeof SELLERS) =>
          void (c.registerLookup.manualLinkTemplate =
            'https://user:pw@r.example.test/{identifier}'),
        /https URL/,
      ],
      [
        'a result age of zero days',
        (c: typeof SELLERS) => void (c.registerLookup.maxResultAgeDays = 0),
        /maxResultAgeDays|>=1/,
      ],
      [
        'a per-account limit that is not an integer',
        (c: typeof SELLERS) => void (c.registerLookup.perAccountLimit = 2.5),
        /perAccountLimit|integer/,
      ],
      [
        'a Market budget of zero',
        (c: typeof SELLERS) => void (c.registerLookup.marketDailyBudget = 0),
        /marketDailyBudget|>=1/,
      ],
      [
        'a legal suffix repeated',
        (c: typeof SELLERS) => void c.registerLookup.legalSuffixes.push('ltd'),
        /must not repeat an entry/,
      ],
      [
        'a legal suffix repeated in another case',
        (c: typeof SELLERS) => void c.registerLookup.legalSuffixes.push('LTD'),
        /must not repeat an entry/,
      ],
      [
        'a legal suffix with an angle bracket',
        (c: typeof SELLERS) => void c.registerLookup.legalSuffixes.push('<b>'),
        /printable text/,
      ],
      [
        'an adapter with a trailing hyphen',
        (c: typeof SELLERS) => void (c.registerLookup.adapter = 'abr-'),
        /lower-case adapter token/,
      ],
      [
        'an adapter longer than 32 characters',
        (c: typeof SELLERS) => void (c.registerLookup.adapter = 'a'.repeat(33)),
        /too big|<=32/,
      ],
      [
        'a manual link that is a javascript URL',
        (c: typeof SELLERS) =>
          void (c.registerLookup.manualLinkTemplate = 'javascript:alert(1)//{identifier}'),
        /https URL/,
      ],
      [
        'a manual link with a backslash',
        (c: typeof SELLERS) =>
          void (c.registerLookup.manualLinkTemplate = 'https://r.example.test\\{identifier}'),
        /https URL/,
      ],
      [
        'a manual link with a space',
        (c: typeof SELLERS) =>
          void (c.registerLookup.manualLinkTemplate = 'https://r.example.test/a b/{identifier}'),
        /https URL/,
      ],
      [
        'a manual link in upper-case scheme',
        (c: typeof SELLERS) =>
          void (c.registerLookup.manualLinkTemplate = 'HTTPS://r.example.test/{identifier}'),
        /https URL/,
      ],
      [
        'a manual link that is relative',
        (c: typeof SELLERS) => void (c.registerLookup.manualLinkTemplate = '/find/{identifier}'),
        /https URL/,
      ],
      [
        'a result age above a year',
        (c: typeof SELLERS) => void (c.registerLookup.maxResultAgeDays = 366),
        /maxResultAgeDays|<=365/,
      ],
      [
        'a limit given as text',
        (c: typeof SELLERS) =>
          void ((c.registerLookup as { perOriginLimit: unknown }).perOriginLimit = '30'),
        /perOriginLimit|number/,
      ],
      [
        'more than 50 legal suffixes',
        (c: typeof SELLERS) =>
          void (c.registerLookup.legalSuffixes = Array.from({ length: 51 }, (_, i) => `s${i}`)),
        /too big|<=50/,
      ],
      [
        'an unknown key in registerLookup',
        (c: typeof SELLERS) => void ((c.registerLookup as Record<string, unknown>).extra = 1),
        /unrecognized/i,
      ],
      [
        'no reserved words: a Market never defaults them',
        (c: typeof SELLERS) => void delete (c as { reservedWords?: unknown }).reservedWords,
        /reservedWords/,
      ],
      [
        'a hyphenated claim word, which could never match a token',
        (c: typeof SELLERS) => void c.reservedWords.claimWords.push('non-gmo'),
        /lower-case letters only/,
      ],
      [
        'an empty claim word list, which would switch the claim check off',
        (c: typeof SELLERS) => void (c.reservedWords.claimWords = []),
        /expected array to have >=1 items/,
      ],
      [
        'a repeated claim word',
        (c: typeof SELLERS) => void c.reservedWords.claimWords.push('gold'),
        /must not repeat an entry/,
      ],
      [
        'a repeated reserved slug',
        (c: typeof SELLERS) => void c.reservedWords.slugs.push('admin'),
        /must not repeat an entry/,
      ],
      [
        'a reserved slug longer than 50 characters',
        (c: typeof SELLERS) => void c.reservedWords.slugs.push('a'.repeat(51)),
        /too big|<=50/,
      ],
      [
        'an unknown key in reservedWords',
        (c: typeof SELLERS) => void ((c.reservedWords as Record<string, unknown>).extra = []),
        /unrecognized/i,
      ],
      [
        'a reserved word that is not a slug token',
        (c: typeof SELLERS) => void c.reservedWords.slugs.push('Not A Token'),
        /lower-case letters, digits and single hyphens/,
      ],
      [
        'a claim word with upper case',
        (c: typeof SELLERS) => void c.reservedWords.claimWords.push('Gold2'),
        /lower-case letters only/,
      ],
      [
        'no approval policy: a Market never defaults it',
        (c: typeof SELLERS) => void delete (c as { approvalRequired?: boolean }).approvalRequired,
        /approvalRequired/,
      ],
      [
        'no minimum-order maximum: a Market never defaults it',
        (c: typeof SELLERS) => void delete (c as { minimumOrderMax?: number }).minimumOrderMax,
        /minimumOrderMax/,
      ],
      [
        'no store hours limits: a Market never defaults them',
        (c: typeof SELLERS) => void delete (c as { storeHours?: object }).storeHours,
        /storeHours/,
      ],
      [
        'a closing limit too close to the schedule walk',
        (c: typeof SELLERS) => void (c.storeHours.closedDaysMax = 47),
        /closedDaysMax/,
      ],
      [
        'pickup orders a store may take too far ahead',
        (c: typeof SELLERS) => void (c.storeHours.pickupDaysAheadMax = 31),
        /pickupDaysAheadMax/,
      ],
      [
        'pickup orders a store may not take a week ahead',
        (c: typeof SELLERS) => void (c.storeHours.pickupDaysAheadMax = 6),
        /pickupDaysAheadMax/,
      ],
      [
        'a longest pause that is no whole hour',
        (c: typeof SELLERS) => void (c.storeHours.pauseMaxMinutes = 90),
        /pauseMaxMinutes/,
      ],
      [
        'busy steps that do not rise',
        (c: typeof SELLERS) => void (c.storeHours.busyStepsMinutes = [30, 15]),
        /ascending/,
      ],
      [
        'no answer time: a Market never defaults it',
        (c: typeof SELLERS) => void delete (c as { reviewAnswer?: object }).reviewAnswer,
        /reviewAnswer/,
      ],
      [
        'an answer the same day',
        (c: typeof SELLERS) => void (c.reviewAnswer.days = 0),
        /reviewAnswer.days/,
      ],
      [
        'no day on which reviewers work',
        (c: typeof SELLERS) => void (c.reviewAnswer.weekdays = []),
        /reviewAnswer.weekdays/,
      ],
      [
        'a weekday named twice',
        (c: typeof SELLERS) => void (c.reviewAnswer.weekdays = [1, 1]),
        /weekdays must not repeat/,
      ],
      [
        'a cut-off that is no time',
        (c: typeof SELLERS) => void (c.reviewAnswer.cutOff = '24:00'),
        /reviewAnswer.cutOff/,
      ],
      [
        'no special day calendar',
        (c: typeof SELLERS) =>
          void delete (c as { specialDayCalendar?: object }).specialDayCalendar,
        /specialDayCalendar/,
      ],
      [
        'a holiday that is no date',
        (c: typeof SELLERS) => void (c.specialDayCalendar.holidays[0]!.date = '2027-02-30'),
        /holidays/,
      ],
      [
        'a holiday in a zone of another country',
        (c: typeof SELLERS) =>
          void (c.specialDayCalendar.holidays[0]!.zones = ['Australia/Brisbane']),
        /Australia\/Brisbane does not belong/,
      ],
      [
        'two holidays of one zone on one date',
        (c: typeof SELLERS) =>
          void c.specialDayCalendar.holidays.push({ ...c.specialDayCalendar.holidays[0]! }),
        /two holidays/,
      ],
      [
        'more special periods than an audit row holds',
        (c: typeof SELLERS) => void (c.storeHours.specialDaysMax = 65),
        /256/,
      ],
      [
        'tax evidence kept for less than a year',
        (c: typeof SELLERS) =>
          void ((c as { taxEvidenceRetentionDays?: number }).taxEvidenceRetentionDays = 1826),
        /taxEvidenceRetentionDays/,
      ],
      [
        'an application kept for less than a month',
        (c: typeof SELLERS) =>
          void ((c as { applicationRetention?: unknown }).applicationRetention = {
            ...{ unfinishedMonths: 0, rejectedMonths: 12, purge: false },
          }),
        /unfinishedMonths/,
      ],
      [
        'a retention kind nobody knows',
        (c: typeof SELLERS) =>
          void ((c as { applicationRetention?: unknown }).applicationRetention = {
            ...{ unfinishedMonths: 6, rejectedMonths: 12, purge: false, approvedMonths: 12 },
          }),
        /applicationRetention/,
      ],
      [
        'a zero minimum-order maximum',
        (c: typeof SELLERS) => void ((c as { minimumOrderMax: number }).minimumOrderMax = 0),
        /minimumOrderMax/,
      ],
      [
        'a fractional minimum-order maximum',
        (c: typeof SELLERS) => void ((c as { minimumOrderMax: number }).minimumOrderMax = 10.5),
        /minimumOrderMax/,
      ],
      [
        'an unknown time zone',
        (c: typeof SELLERS) => void (c.timezones.byRegion.N.selectable[1] = 'Mars/Olympus'),
        /IANA time zone/,
      ],
      [
        'a default that is not in the selectable list',
        (c: typeof SELLERS) => void (c.timezones.byRegion.S.default = 'Pacific/Chatham'),
        /default must be one of selectable/,
      ],
      [
        'a selectable list that repeats a zone',
        (c: typeof SELLERS) => void c.timezones.byRegion.S.selectable.push('Pacific/Auckland'),
        /must not repeat/,
      ],
      [
        'an empty selectable list',
        (c: typeof SELLERS) => void (c.timezones.byRegion.S.selectable = []),
        /expected array to have >=1 items/,
      ],
      [
        'a backward link instead of the canonical zone',
        (c: typeof SELLERS) => {
          c.timezones.byRegion.S.default = 'Australia/NSW';
          c.timezones.byRegion.S.selectable = ['Australia/NSW'];
        },
        /IANA time zone/,
      ],
      [
        'a zone of another country than timezones.countries',
        (c: typeof SELLERS) => {
          c.timezones.byRegion.S.default = 'Asia/Tokyo';
          c.timezones.byRegion.S.selectable = ['Asia/Tokyo'];
        },
        /does not belong to any of timezones.countries/,
      ],
      [
        'a country with no zones',
        (c: typeof SELLERS) => void (c.timezones.countries = ['NZ', 'XX']),
        /no time zones in the runtime/,
      ],
      ['no countries', (c: typeof SELLERS) => void (c.timezones.countries = []), /timezones/],
      [
        'a country that is not an ISO code',
        (c: typeof SELLERS) => void (c.timezones.countries = ['nz']),
        /ISO 3166-1/,
      ],
      [
        'an Etc zone',
        (c: typeof SELLERS) => {
          c.timezones.byRegion.S.default = 'Etc/GMT+5';
          c.timezones.byRegion.S.selectable = ['Etc/GMT+5'];
        },
        /IANA time zone/,
      ],
      [
        'an offset instead of a zone',
        (c: typeof SELLERS) => {
          c.timezones.byRegion.S.default = '+10:00';
          c.timezones.byRegion.S.selectable = ['+10:00'];
        },
        /IANA time zone/,
      ],
      [
        'a region without a zone',
        (c: typeof SELLERS) => void delete (c.timezones.byRegion as Record<string, unknown>).S,
        /exactly the regions/,
      ],
      [
        'a zone for an unknown region',
        (c: typeof SELLERS) =>
          void ((c.timezones.byRegion as Record<string, unknown>).X = {
            default: 'Asia/Tokyo',
            selectable: ['Asia/Tokyo'],
          }),
        /exactly the regions/,
      ],
      [
        'a postcode field that is not a field',
        (c: typeof SELLERS) => void (c.address.postcodeField = 'nope'),
        /postcodeField/,
      ],
      [
        'duplicate field keys',
        (c: typeof SELLERS) => void (c.address.fields[1]!.key = 'line1'),
        /unique/,
      ],
      [
        'a pattern that is not a regular expression',
        (c: typeof SELLERS) => void (c.address.postcodePattern = '('),
        /regular expression/,
      ],
      [
        'a field limit above 120',
        (c: typeof SELLERS) => void (c.address.fields[0]!.maxLength = 121),
        /maxLength/,
      ],
      [
        'a region field without regions',
        (c: typeof SELLERS) => void (c.address.regions = []),
        /regionField/,
      ],
      [
        'a pattern that backtracks catastrophically',
        (c: typeof SELLERS) => void (c.address.postcodePattern = '^(a+)+$'),
        /bounded/,
      ],
      [
        'an unanchored pattern',
        (c: typeof SELLERS) => void (c.address.postcodePattern = '[0-9]{5}'),
        /anchored/,
      ],
      [
        'a pattern with a back-reference or lookahead',
        (c: typeof SELLERS) => void (c.address.postcodePattern = '^(?=[0-9]{5}$)[0-9]+$'),
        /lookaround/,
      ],
      [
        'a pattern longer than 64 characters',
        (c: typeof SELLERS) => void (c.address.postcodePattern = `^${'[0-9]'.repeat(20)}$`),
        /<=64 characters/,
      ],
      [
        'a field key that shadows Object.prototype',
        (c: typeof SELLERS) => void (c.address.fields[0]!.key = 'constructor'),
        /Object.prototype/,
      ],
      [
        'a region named like an Object.prototype member',
        (c: typeof SELLERS) => void (c.address.regions[0] = 'toString'),
        /Object.prototype/,
      ],
      [
        'the postcode and region in one field',
        (c: typeof SELLERS) => void (c.address.regionField = c.address.postcodeField),
        /must differ/,
      ],
      [
        'an optional postcode field',
        (c: typeof SELLERS) => void (c.address.fields[1]!.required = false),
        /must be required/,
      ],
      [
        'a region longer than the region field allows',
        (c: typeof SELLERS) => void (c.address.regions[0] = 'x'.repeat(40)),
        /fit the maxLength/,
      ],
      [
        'more than 100 regions',
        (c: typeof SELLERS) =>
          void (c.address.regions = Array.from({ length: 101 }, (_, i) => `r${i}`)),
        /100|Too big/i,
      ],
    ])('rejects %s', (_case, change, message) => {
      const directory = withSellers(mutate(change));

      expect(() => loadMarketConfigs([directory], [QQ])).toThrow(InvalidMarketConfigError);
      expect(() => loadMarketConfigs([directory], [QQ])).toThrow(message);
    });

    it('rejects an unknown key', () => {
      expect(() => loadMarketConfigs([withSellers({ ...SELLERS, vatRate: 1 })], [QQ])).toThrow(
        InvalidMarketConfigError,
      );
    });
  });

  describe('pricesIncludeTax and maxLineQuantity', () => {
    const load = (overrides: Record<string, unknown>) =>
      loadMarketConfigs([directoryWith({ 'QQ.json': { ...VALID, ...overrides } })], [QQ]).get(QQ);
    const without = (key: string) =>
      Object.fromEntries(Object.entries(VALID).filter(([name]) => name !== key));

    it('are read for each Market and differ between the two fixtures', () => {
      const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
      const read = TEST_MARKET_IDS.map((id) => [
        configs.get(id)?.pricesIncludeTax,
        configs.get(id)?.maxLineQuantity,
      ]);
      expect(read).toContainEqual([true, 99]);
      expect(read).toContainEqual([false, 50]);
    });

    it.each([1, 99, 999])('accepts a line ceiling of %s', (limit) => {
      expect(load({ maxLineQuantity: limit })?.maxLineQuantity).toBe(limit);
    });

    it('accepts a tax-exclusive Market', () => {
      expect(load({ pricesIncludeTax: false })?.pricesIncludeTax).toBe(false);
    });

    it.each([
      ['a zero ceiling', { maxLineQuantity: 0 }],
      ['a ceiling above 999', { maxLineQuantity: 1000 }],
      ['a negative ceiling', { maxLineQuantity: -1 }],
      ['a fractional ceiling', { maxLineQuantity: 2.5 }],
      ['a string ceiling', { maxLineQuantity: '99' }],
      ['a null ceiling', { maxLineQuantity: null }],
      ['a string convention', { pricesIncludeTax: 'true' }],
      ['a null convention', { pricesIncludeTax: null }],
    ])('rejects %s', (_case, overrides) => {
      expect(() => load(overrides)).toThrow(InvalidMarketConfigError);
    });

    it.each(['pricesIncludeTax', 'maxLineQuantity'])('requires %s, with no default', (key) => {
      expect(() => loadMarketConfigs([directoryWith({ 'QQ.json': without(key) })], [QQ])).toThrow(
        InvalidMarketConfigError,
      );
    });
  });

  describe('the inventory section', () => {
    const RESERVATION = {
      reservationMinutes: 15,
      defaultCustomerCap: 10,
      unpaidHoldSharePercent: 50,
      unpaidHoldCountMinutes: 5,
      holdCoolDownAbandonCount: 3,
      holdCoolDownHours: 24,
    };
    const GOOD_INVENTORY = { maxSourcesPerSeller: 4, defaultLowStockThreshold: 10, ...RESERVATION };
    const withInventory = (inventory: unknown) =>
      directoryWith({ 'QQ.json': { ...VALID, inventory } });

    it('is optional for a Market that does not host inventory', () => {
      expect(
        loadMarketConfigs([directoryWith({ 'QQ.json': VALID })], [QQ]).get(QQ)?.inventory,
      ).toBeUndefined();
    });

    it.each([
      ['the smallest share', { ...GOOD_INVENTORY, unpaidHoldSharePercent: 1 }],
      ['the whole stock as share', { ...GOOD_INVENTORY, unpaidHoldSharePercent: 100 }],
      [
        'a counting window as long as the reservation',
        { ...GOOD_INVENTORY, reservationMinutes: 15, unpaidHoldCountMinutes: 15 },
      ],
    ])('accepts %s', (_case, inventory) => {
      expect(loadMarketConfigs([withInventory(inventory)], [QQ]).get(QQ)?.inventory).toMatchObject(
        inventory,
      );
    });

    it.each([1, 4])('carries the source limit %i', (limit) => {
      const loaded = loadMarketConfigs(
        [
          withInventory({
            maxSourcesPerSeller: limit,
            defaultLowStockThreshold: 10,
            ...RESERVATION,
          }),
        ],
        [QQ],
      ).get(QQ);

      expect(loaded?.inventory?.maxSourcesPerSeller).toBe(limit);
    });

    it.each([0, 99])('carries the default low-stock threshold %i', (threshold) => {
      const loaded = loadMarketConfigs(
        [
          withInventory({
            maxSourcesPerSeller: 4,
            defaultLowStockThreshold: threshold,
            ...RESERVATION,
          }),
        ],
        [QQ],
      ).get(QQ);

      expect(loaded?.inventory?.defaultLowStockThreshold).toBe(threshold);
    });

    it('gives the two Market fixtures different thresholds (AC 13)', () => {
      const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
      const thresholds = TEST_MARKET_IDS.map(
        (id) => configs.get(id)?.inventory?.defaultLowStockThreshold,
      );

      expect(Object.fromEntries(TEST_MARKET_IDS.map((id, i) => [id, thresholds[i]]))).toEqual({
        AU: 10,
        ZZ: 3,
      });
    });

    it('gives the two Market fixtures different limits (AC 13)', () => {
      const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
      const limits = TEST_MARKET_IDS.map((id) => configs.get(id)?.inventory?.maxSourcesPerSeller);

      expect(Object.fromEntries(TEST_MARKET_IDS.map((id, i) => [id, limits[i]]))).toEqual({
        AU: 4,
        ZZ: 2,
      });
    });

    it.each([
      ['a missing limit', { defaultLowStockThreshold: 10, ...RESERVATION }],
      ['a missing threshold', { maxSourcesPerSeller: 4, ...RESERVATION }],
      ['zero sources', { maxSourcesPerSeller: 0, defaultLowStockThreshold: 10, ...RESERVATION }],
      [
        'more sources than the re-key lock set allows',
        { maxSourcesPerSeller: 5, defaultLowStockThreshold: 10, ...RESERVATION },
      ],
      [
        'a negative limit',
        { maxSourcesPerSeller: -1, defaultLowStockThreshold: 10, ...RESERVATION },
      ],
      ['a null limit', { maxSourcesPerSeller: null, defaultLowStockThreshold: 10, ...RESERVATION }],
      [
        'a string limit',
        { maxSourcesPerSeller: '4', defaultLowStockThreshold: 10, ...RESERVATION },
      ],
      [
        'a fractional limit',
        { maxSourcesPerSeller: 2.5, defaultLowStockThreshold: 10, ...RESERVATION },
      ],
      [
        'a negative threshold',
        { maxSourcesPerSeller: 4, defaultLowStockThreshold: -1, ...RESERVATION },
      ],
      [
        'a threshold above 99',
        { maxSourcesPerSeller: 4, defaultLowStockThreshold: 100, ...RESERVATION },
      ],
      [
        'a fractional threshold',
        { maxSourcesPerSeller: 4, defaultLowStockThreshold: 2.5, ...RESERVATION },
      ],
      [
        'a string threshold',
        { maxSourcesPerSeller: 4, defaultLowStockThreshold: '10', ...RESERVATION },
      ],
      ['a missing reservation duration', { ...GOOD_INVENTORY, reservationMinutes: undefined }],
      ['a missing default cap', { ...GOOD_INVENTORY, defaultCustomerCap: undefined }],
      ['a missing unpaid-hold share', { ...GOOD_INVENTORY, unpaidHoldSharePercent: undefined }],
      ['a zero unpaid-hold share', { ...GOOD_INVENTORY, unpaidHoldSharePercent: 0 }],
      ['an unpaid-hold share above 100', { ...GOOD_INVENTORY, unpaidHoldSharePercent: 101 }],
      ['a fractional unpaid-hold share', { ...GOOD_INVENTORY, unpaidHoldSharePercent: 50.5 }],
      ['a missing counting window', { ...GOOD_INVENTORY, unpaidHoldCountMinutes: undefined }],
      ['a zero counting window', { ...GOOD_INVENTORY, unpaidHoldCountMinutes: 0 }],
      ['a missing cool-down count', { ...GOOD_INVENTORY, holdCoolDownAbandonCount: undefined }],
      ['a zero cool-down count', { ...GOOD_INVENTORY, holdCoolDownAbandonCount: 0 }],
      ['a missing cool-down length', { ...GOOD_INVENTORY, holdCoolDownHours: undefined }],
      ['a cool-down longer than 48 hours', { ...GOOD_INVENTORY, holdCoolDownHours: 49 }],
      [
        'a counting window longer than the reservation',
        { ...GOOD_INVENTORY, reservationMinutes: 15, unpaidHoldCountMinutes: 16 },
      ],
      ['a zero reservation duration', { ...GOOD_INVENTORY, reservationMinutes: 0 }],
      ['a zero default cap', { ...GOOD_INVENTORY, defaultCustomerCap: 0 }],
      ['an unknown key', { ...GOOD_INVENTORY, holdMinutes: 15 }],
    ])('rejects %s', (_case, inventory) => {
      expect(() => loadMarketConfigs([withInventory(inventory)], [QQ])).toThrow(
        InvalidMarketConfigError,
      );
    });
  });

  describe('the pricing section', () => {
    const GOOD = {
      maxUnitPriceMinor: 500000,
      jumpThreshold: { numerator: 1, denominator: 2 },
      jumpDirections: 'both',
      jumpWindow: 'P7D',
    };
    const withPricing = (pricing: unknown) => directoryWith({ 'QQ.json': { ...VALID, pricing } });

    it('is optional for a Market that does not host pricing', () => {
      expect(
        loadMarketConfigs([directoryWith({ 'QQ.json': VALID })], [QQ]).get(QQ)?.pricing,
      ).toBeUndefined();
    });

    it('carries the policy values', () => {
      expect(loadMarketConfigs([withPricing(GOOD)], [QQ]).get(QQ)?.pricing).toEqual(GOOD);
    });

    it('gives the two Market fixtures different policies', () => {
      const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
      const directions = TEST_MARKET_IDS.map((id) => configs.get(id)?.pricing?.jumpDirections);

      expect(Object.fromEntries(TEST_MARKET_IDS.map((id, i) => [id, directions[i]]))).toEqual({
        AU: 'both',
        ZZ: 'up',
      });
    });

    it.each([
      ['a missing maximum', { ...GOOD, maxUnitPriceMinor: undefined }],
      ['a zero maximum', { ...GOOD, maxUnitPriceMinor: 0 }],
      ['an unsafe maximum', { ...GOOD, maxUnitPriceMinor: 2 ** 53 }],
      ['a string maximum', { ...GOOD, maxUnitPriceMinor: '500000' }],
      ['a threshold above one', { ...GOOD, jumpThreshold: { numerator: 3, denominator: 2 } }],
      ['a zero denominator', { ...GOOD, jumpThreshold: { numerator: 1, denominator: 0 } }],
      ['a decimal threshold', { ...GOOD, jumpThreshold: 0.5 }],
      ['an unknown direction', { ...GOOD, jumpDirections: 'sideways' }],
      ['a missing window', { ...GOOD, jumpWindow: undefined }],
      ['a window that is not a duration', { ...GOOD, jumpWindow: '7 days' }],
      ['an empty duration', { ...GOOD, jumpWindow: 'PT' }],
      ['a bare P', { ...GOOD, jumpWindow: 'P' }],
      ['an unknown key', { ...GOOD, specialsEnabled: true }],
    ])('rejects %s', (_case, pricing) => {
      expect(() => loadMarketConfigs([withPricing(pricing)], [QQ])).toThrow(
        InvalidMarketConfigError,
      );
    });
  });

  describe('the catalog section', () => {
    const VALID_CATALOG = {
      taxCategories: [{ code: 'standard', labelKey: 'catalog.tax.standard' }],
      sensitiveChanges: {
        platformCategories: true,
        taxCategory: true,
        name: true,
        primaryImage: true,
        anyImage: true,
        variantRemoved: true,
        gtinChanged: true,
        axisAdded: true,
      },
      maxVariantsPerProduct: 100,
      maxCategoryDepth: 4,
      maxCategoryChangeTags: 50_000,
      maxCategoryImportRows: 2000,
      maxCategoryImportBytes: 5 * 1024 * 1024,
      maxVariantAttributes: 2,
      units: [
        { code: 'g', labels: { en: 'g' } },
        { code: 'ml', labels: { en: 'ml' } },
        { code: 'mm', labels: { en: 'mm' } },
        { code: 'count', labels: { en: 'each' } },
      ],
      approvalRequired: true,
      productTypes: ['simple', 'configurable'],
      defaultFamily: 'default',
      conditions: ['new', 'used'],
      sellFromCatalogue: true,
      sellerCanCreateProduct: true,
    };
    const withCatalog = (catalog: unknown) => directoryWith({ 'QQ.json': { ...VALID, catalog } });

    it('is optional for a Market that does not host the catalog', () => {
      expect(
        loadMarketConfigs([directoryWith({ 'QQ.json': VALID })], [QQ]).get(QQ)?.catalog,
      ).toBeUndefined();
    });

    it('carries the section as written', () => {
      expect(loadMarketConfigs([withCatalog(VALID_CATALOG)], [QQ]).get(QQ)?.catalog).toEqual(
        VALID_CATALOG,
      );
    });

    it('gives the two Market fixtures different catalog settings', () => {
      const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
      const [au, zz] = TEST_MARKET_IDS.map((id) => configs.get(id)?.catalog);

      expect(au?.maxVariantsPerProduct).toBe(100);
      expect(zz?.maxVariantsPerProduct).toBe(3);
      expect(au?.maxCategoryDepth).toBe(4);
      expect(zz?.maxCategoryDepth).toBe(3);
      expect(au?.maxCategoryChangeTags).toBe(50_000);
      expect(zz?.maxCategoryChangeTags).toBe(20_000);
      expect(au?.maxCategoryImportRows).toBe(1000);
      expect(zz?.maxCategoryImportRows).toBe(500);
      expect(au?.maxCategoryImportBytes).toBe(5 * 1024 * 1024);
      expect(zz?.maxCategoryImportBytes).toBe(1024 * 1024);
      expect(au?.maxVariantAttributes).toBe(2);
      expect(zz?.maxVariantAttributes).toBe(3);
      expect(au?.approvalRequired).toBe(true);
      expect(zz?.approvalRequired).toBe(false);
      expect(au?.taxCategories.map((c) => c.code)).not.toEqual(
        zz?.taxCategories.map((c) => c.code),
      );
      expect(au?.sensitiveChanges.platformCategories).toBe(true);
      expect(zz?.sensitiveChanges.platformCategories).toBe(false);
    });

    describe('with the built-in tax rates', () => {
      const withRates = (categoryRatesBps: unknown, catalog: object = { catalog: VALID_CATALOG }) =>
        directoryWith({
          'QQ.json': { ...VALID, ...catalog, tax: { defaultRateBps: 1000, categoryRatesBps } },
        });

      it('loads a rate for every tax category, zero included', () => {
        expect(
          loadMarketConfigs([withRates({ standard: 0 })], [QQ]).get(QQ)?.tax?.categoryRatesBps,
        ).toEqual({ standard: 0 });
      });

      it.each([
        ['a category without a rate', {}, /no rate for the tax category standard/],
        ['a category the catalog lacks', { standard: 1000, other: 0 }, /names other, which is not/],
        ['no rates at all', undefined, /categoryRatesBps/],
        ['a rate above 50 %', { standard: 5001 }, /categoryRatesBps/],
        ['a negative rate', { standard: -1 }, /categoryRatesBps/],
        ['a rate that is not whole basis points', { standard: 0.5 }, /categoryRatesBps/],
      ])('rejects %s', (_case, rates, message) => {
        expect(() => loadMarketConfigs([withRates(rates)], [QQ])).toThrow(message);
      });

      it.each([
        ['less than a year', 364],
        ['more than twenty years', 7306],
        ['part of a day', 365.5],
      ])('rejects letters of the tax adviser kept for %s', (_case, adviserLetterRetentionDays) => {
        const tax = {
          defaultRateBps: 1000,
          categoryRatesBps: { standard: 0 },
          adviserLetterRetentionDays,
        };
        const directory = directoryWith({
          'QQ.json': { ...VALID, catalog: VALID_CATALOG, tax },
        });
        expect(() => loadMarketConfigs([directory], [QQ])).toThrow(/adviserLetterRetentionDays/);
      });

      describe('and discounts', () => {
        const promotions = {
          lineDiscountCapBps: 8000,
          sellerMaxDiscountBps: 7000,
          platformBudgetStepUpMinor: 200000,
          freeShippingThresholdMinor: 5000,
          newSellerDays: 30,
          priorApprovalDiscountBps: 5000,
          wasPrice: { windowDays: 90, minDaysAtPrice: 28 },
          maxActivePromotionsPerSeller: 50,
        };
        const load = (lineDiscountCapBps: number, rateBps: number, pricesIncludeTax = true) =>
          loadMarketConfigs(
            [
              directoryWith({
                'QQ.json': {
                  ...VALID,
                  pricesIncludeTax,
                  catalog: VALID_CATALOG,
                  tax: { defaultRateBps: 0, categoryRatesBps: { standard: rateBps } },
                  promotions: { ...promotions, lineDiscountCapBps },
                },
              }),
            ],
            [QQ],
          );

        it('rejects a cap that leaves less than the tax inside a price', () => {
          // 25 % holds 1/5 of a price: 80 % off leaves exactly that.
          expect(() => load(8000, 2500)).not.toThrow();
          expect(() => load(8000, 2501)).toThrow(/lineDiscountCapBps leaves less/);
          expect(() => load(8001, 2500)).toThrow(/lineDiscountCapBps leaves less/);
          // The highest cap any Market may have, at the last rate that fits and the first that does not.
          expect(() => load(9000, 1111)).not.toThrow();
          expect(() => load(9000, 1112)).toThrow(/lineDiscountCapBps leaves less/);
        });

        it('has no such limit where the tax is on top', () => {
          expect(() => load(9000, 5000, false)).not.toThrow();
        });
      });

      it('rejects rates of a Market without a catalog section', () => {
        expect(() => loadMarketConfigs([withRates({ standard: 0 }, {})], [QQ])).toThrow(
          /names standard, which is not/,
        );
      });
    });

    const without = (key: string) => {
      const copy: Record<string, unknown> = { ...VALID_CATALOG };
      delete copy[key];
      return copy;
    };
    it.each([
      ['no tax category list', without('taxCategories')],
      ['an empty tax category list', { ...VALID_CATALOG, taxCategories: [] }],
      [
        'a repeated tax category code',
        {
          ...VALID_CATALOG,
          taxCategories: [
            { code: 'standard', labelKey: 'a' },
            { code: 'standard', labelKey: 'b' },
          ],
        },
      ],
      [
        'a tax category code with a capital',
        { ...VALID_CATALOG, taxCategories: [{ code: 'Standard', labelKey: 'a' }] },
      ],
      ['no sensitive changes', without('sensitiveChanges')],
      ['a missing sensitive flag', { ...VALID_CATALOG, sensitiveChanges: { name: true } }],
      [
        'a non-boolean sensitive flag',
        {
          ...VALID_CATALOG,
          sensitiveChanges: { ...VALID_CATALOG.sensitiveChanges, name: 'yes' },
        },
      ],
      [
        'anyImage switched off (an added image always goes to review)',
        {
          ...VALID_CATALOG,
          sensitiveChanges: { ...VALID_CATALOG.sensitiveChanges, anyImage: false },
        },
      ],
      ['no variant limit', without('maxVariantsPerProduct')],
      ['a zero variant limit', { ...VALID_CATALOG, maxVariantsPerProduct: 0 }],
      ['a variant limit above the lock set', { ...VALID_CATALOG, maxVariantsPerProduct: 101 }],
      ['a fractional variant limit', { ...VALID_CATALOG, maxVariantsPerProduct: 2.5 }],
      ['a string variant limit', { ...VALID_CATALOG, maxVariantsPerProduct: '100' }],
      ['no category depth', without('maxCategoryDepth')],
      [
        'a category depth of 2 (products sit on levels 3 and 4)',
        { ...VALID_CATALOG, maxCategoryDepth: 2 },
      ],
      ['a category depth of 5', { ...VALID_CATALOG, maxCategoryDepth: 5 }],
      ['a fractional category depth', { ...VALID_CATALOG, maxCategoryDepth: 3.5 }],
      ['a string category depth', { ...VALID_CATALOG, maxCategoryDepth: '4' }],
      ['no category change tag cap', without('maxCategoryChangeTags')],
      ['a zero category change tag cap', { ...VALID_CATALOG, maxCategoryChangeTags: 0 }],
      [
        'a category change tag cap above 200,000',
        { ...VALID_CATALOG, maxCategoryChangeTags: 200_001 },
      ],
      ['a fractional category change tag cap', { ...VALID_CATALOG, maxCategoryChangeTags: 1.5 }],
      ['no category import row cap', without('maxCategoryImportRows')],
      ['a zero category import row cap', { ...VALID_CATALOG, maxCategoryImportRows: 0 }],
      ['a category import row cap above 5,000', { ...VALID_CATALOG, maxCategoryImportRows: 5001 }],
      ['no category import size cap', without('maxCategoryImportBytes')],
      ['a category import size cap of 1 byte', { ...VALID_CATALOG, maxCategoryImportBytes: 1 }],
      [
        'a category import size cap above 10 MiB',
        { ...VALID_CATALOG, maxCategoryImportBytes: 10 * 1024 * 1024 + 1 },
      ],
      ['no variant attribute limit', without('maxVariantAttributes')],
      ['a zero variant attribute limit', { ...VALID_CATALOG, maxVariantAttributes: 0 }],
      ['a variant attribute limit above 5', { ...VALID_CATALOG, maxVariantAttributes: 6 }],
      ['no units', without('units')],
      ['an empty unit list', { ...VALID_CATALOG, units: [] }],
      [
        'a unit the platform does not know',
        {
          ...VALID_CATALOG,
          units: [...VALID_CATALOG.units, { code: 'oz', labels: { en: 'oz' } }],
        },
      ],
      [
        'a repeated unit',
        { ...VALID_CATALOG, units: [...VALID_CATALOG.units, VALID_CATALOG.units[0]] },
      ],
      ['a base unit missing', { ...VALID_CATALOG, units: VALID_CATALOG.units.slice(1) }],
      [
        'a unit without a label',
        { ...VALID_CATALOG, units: [{ code: 'g', labels: {} }, ...VALID_CATALOG.units.slice(1)] },
      ],
      [
        'a unit label in a malformed locale',
        {
          ...VALID_CATALOG,
          units: [{ code: 'g', labels: { english: 'g' } }, ...VALID_CATALOG.units.slice(1)],
        },
      ],
      ['no approval setting', without('approvalRequired')],
      ['a string approval setting', { ...VALID_CATALOG, approvalRequired: 'true' }],
      ['no product types', without('productTypes')],
      ['an empty product type list', { ...VALID_CATALOG, productTypes: [] }],
      ['a repeated product type', { ...VALID_CATALOG, productTypes: ['simple', 'simple'] }],
      ['a malformed product type', { ...VALID_CATALOG, productTypes: ['Simple!'] }],
      ['an underscore in a product type', { ...VALID_CATALOG, productTypes: ['foo_bar'] }],
      [
        'more than 20 product types',
        {
          ...VALID_CATALOG,
          productTypes: Array.from({ length: 21 }, (_, i) => `type-${String.fromCharCode(97 + i)}`),
        },
      ],
      ['a 65-character default family', { ...VALID_CATALOG, defaultFamily: 'a'.repeat(65) }],
      ['no default family', without('defaultFamily')],
      ['no conditions', without('conditions')],
      ['an empty condition list', { ...VALID_CATALOG, conditions: [] }],
      ['a repeated condition', { ...VALID_CATALOG, conditions: ['new', 'new'] }],
      ['a malformed condition', { ...VALID_CATALOG, conditions: ['Brand New'] }],
      ['no sellFromCatalogue setting', without('sellFromCatalogue')],
      ['no sellerCanCreateProduct setting', without('sellerCanCreateProduct')],
      ['a malformed default family', { ...VALID_CATALOG, defaultFamily: 'Default Family' }],
      ['an unknown key', { ...VALID_CATALOG, photoLimits: {} }],
    ])('rejects %s', (_case, catalog) => {
      expect(() => loadMarketConfigs([withCatalog(catalog)], [QQ])).toThrow(
        InvalidMarketConfigError,
      );
    });
  });

  it('rejects a file that is not JSON', () => {
    const directory = directoryWith({ 'QQ.json': '{ not json' });

    expect(() => loadMarketConfigs([directory], [QQ])).toThrow(/is not valid JSON/);
  });

  it('rejects a market configured in two directories', () => {
    const first = directoryWith({ 'QQ.json': VALID });
    const second = directoryWith({ 'QQ.json': VALID });

    expect(() => loadMarketConfigs([first, second], [QQ])).toThrow(/more than once/);
  });
});

describe('the Market fixtures', () => {
  // Platform-foundations design section 9: the kernel specs cannot read these files, so the
  // kernel's single Market rule is asserted against them here.
  it('name every configuration file with a code the kernel parseMarketId accepts', () => {
    const codes = TEST_MARKET_CONFIG_DIRS.flatMap((directory) =>
      readdirSync(directory)
        .filter((name) => name.endsWith('.json'))
        .map((name) => name.slice(0, -'.json'.length)),
    );

    expect(codes).toEqual(expect.arrayContaining([...TEST_MARKETS]));
    for (const code of codes) expect(parseMarketId(code).ok).toBe(true);
  });

  it('give the loaded configurations parsed codes', () => {
    for (const market of loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).values()) {
      expect(parseMarketId(market.code)).toEqual({ ok: true, value: market.code });
    }
  });
});

describe('MarketRegistry', () => {
  const registry = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

  it.each(TEST_MARKETS)('returns the configuration of hosted market %s', (code) => {
    expect(registry.isHosted(testMarketId(code))).toBe(true);
    expect(registry.get(testMarketId(code)).code).toBe(code);
  });

  it('lists the hosted markets in HOSTED_MARKETS order', () => {
    expect(registry.hostedMarketIds()).toEqual([...TEST_MARKETS]);
  });

  it('rejects a market this Region Stack does not host', () => {
    expect(registry.isHosted(testMarketId('NZ'))).toBe(false);
    expect(() => registry.get(testMarketId('NZ'))).toThrow(MarketNotHostedError);
  });
});

describe('the shipping section (the real-time carrier, SHP-02/03)', () => {
  const CARRIER = {
    enabled: true,
    carrier: 'mondapac-drive',
    displayName: 'Mondapac Drive',
    baseUrl: 'https://drive-api.qq.test',
    serviceAreas: ['qq-central'],
    parcel: { weightGrams: 5000, volumeLitres: 20, temperature: 'ambient' },
    mode: 'on_demand',
    timeoutMs: 2500,
    maxAttempts: 2,
    backoffMs: 250,
    circuitBreaker: { failureThreshold: 5, cooldownSeconds: 30 },
    quoteBounds: { minMinor: 500, maxMinor: 10000 },
  };
  const load = (carrier: Record<string, unknown>) =>
    loadMarketConfigs(
      [directoryWith({ 'QQ.json': { ...VALID, shipping: { realTimeCarrier: carrier } } })],
      [QQ],
    ).get(QQ)!.shipping;

  it('configures both Market fixtures within the call budget, and accepts a Market without it', () => {
    for (const market of loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).values()) {
      const carrier = market.shipping!.realTimeCarrier!;
      expect(carrierCallBudgetMs(carrier)).toBeLessThanOrEqual(MAX_CARRIER_CALL_MS);
    }
    expect(load(CARRIER)?.realTimeCarrier?.timeoutMs).toBe(2500);
    expect(loadMarketConfigs([directoryWith({ 'QQ.json': VALID })], [QQ]).get(QQ)!.shipping).toBe(
      undefined,
    );
  });

  it.each([
    ['a call longer than the handler allows', { timeoutMs: 4000, maxAttempts: 2 }],
    ['backoffs that do not fit', { timeoutMs: 1000, maxAttempts: 4, backoffMs: 1000 }],
    ['a base URL with a query', { baseUrl: 'https://drive.qq.test/api?x=1' }],
    ['a plain http base URL', { baseUrl: 'http://drive.qq.test' }],
    ['another carrier', { carrier: 'other-courier' }],
    ['no switch', { enabled: undefined }],
    ['quote bounds the wrong way round', { quoteBounds: { minMinor: 900, maxMinor: 100 } }],
    ['a free quote bound', { quoteBounds: { minMinor: 0, maxMinor: 100 } }],
    ['no quote bounds', { quoteBounds: undefined }],
  ])('rejects %s', (_label, change) => {
    expect(() => load({ ...CARRIER, ...change })).toThrow(InvalidMarketConfigError);
  });
});

describe('promotions.batchCodes (single-use code batches)', () => {
  const PROMOTIONS = {
    lineDiscountCapBps: 8000,
    sellerMaxDiscountBps: 7000,
    platformBudgetStepUpMinor: 200000,
    freeShippingThresholdMinor: 5000,
    newSellerDays: 30,
    priorApprovalDiscountBps: 5000,
    wasPrice: { windowDays: 90, minDaysAtPrice: 28 },
    maxActivePromotionsPerSeller: 50,
  };
  const BATCH = {
    codeLength: 12,
    alphabet: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
    maxPerBatch: 100,
    maxPerPromotion: 1000,
  };
  const load = (batchCodes?: unknown) =>
    loadMarketConfigs(
      [directoryWith({ 'QQ.json': { ...VALID, promotions: { ...PROMOTIONS, batchCodes } } })],
      [QQ],
    ).get(QQ)!.promotions?.batchCodes;

  it('is optional and loads when valid', () => {
    expect(load()).toBeUndefined();
    expect(load(BATCH)).toMatchObject({ codeLength: 12, maxPerBatch: 100 });
  });

  it('is in both Market fixtures, with different lengths of alphabet and limits', () => {
    const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
    const [first, second] = [...markets.values()].map((m) => m.promotions?.batchCodes);
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(first?.alphabet).not.toBe(second?.alphabet);
    expect(first?.maxPerBatch).not.toBe(second?.maxPerBatch);
  });

  it.each([
    ['too little entropy (8 characters of 32)', { ...BATCH, codeLength: 8 }],
    ['a small alphabet', { ...BATCH, alphabet: 'ABCDEFGH', codeLength: 32 }],
    ['a repeated character', { ...BATCH, alphabet: 'AABCDEFGHJKLMNPQRSTUVWXYZ23456789' }],
    ['lower case', { ...BATCH, alphabet: 'abcdefghjklmnpqrstuvwxyz23456789' }],
    ['a hyphen', { ...BATCH, alphabet: 'ABCDEFGHJKLMNPQRSTUVWXYZ2345678-' }],
    ['a promotion limit below the batch limit', { ...BATCH, maxPerPromotion: 10 }],
    ['a zero batch', { ...BATCH, maxPerBatch: 0 }],
    ['an unknown key', { ...BATCH, prefix: 'X' }],
  ])('rejects %s', (_label, batchCodes) => {
    expect(() => load(batchCodes)).toThrow(InvalidMarketConfigError);
  });
});

describe('promotions.apologyCoupons (the limits of an apology coupon)', () => {
  const { promotions: PROMOTIONS } = JSON.parse(
    JSON.stringify(
      loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).get(testMarketId('AU')),
    ),
  ) as { promotions: Record<string, unknown> };
  const load = (apologyCoupons?: unknown) =>
    loadMarketConfigs(
      [
        directoryWith({
          'QQ.json': {
            ...VALID,
            promotions: { ...PROMOTIONS, giftCoupons: undefined, apologyCoupons },
          },
        }),
      ],
      [QQ],
    ).get(QQ)!.promotions?.apologyCoupons;

  it('is optional, and is 20.00 an order and 200.00 a month in Australia', () => {
    expect(load()).toBeUndefined();
    expect(PROMOTIONS['apologyCoupons']).toEqual({
      perOrderMinor: 2000,
      monthlyPerStaffMinor: 20000,
    });
    expect(load(PROMOTIONS['apologyCoupons'])).toEqual(PROMOTIONS['apologyCoupons']);
  });

  it.each([
    [
      'a monthly limit below the limit for one order',
      { perOrderMinor: 2000, monthlyPerStaffMinor: 1999 },
    ],
    ['a zero limit', { perOrderMinor: 0, monthlyPerStaffMinor: 100 }],
    ['one limit only', { perOrderMinor: 2000 }],
    ['an unknown key', { perOrderMinor: 1, monthlyPerStaffMinor: 1, yearlyMinor: 1 }],
  ])('rejects %s', (_label, value) => {
    expect(() => load(value)).toThrow(InvalidMarketConfigError);
  });
});

describe('promotions.giftCoupons (the limit of a gift coupon)', () => {
  const { promotions: PROMOTIONS } = JSON.parse(
    JSON.stringify(
      loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).get(testMarketId('AU')),
    ),
  ) as { promotions: Record<string, unknown> };
  const load = (extra: Record<string, unknown>) =>
    loadMarketConfigs(
      [directoryWith({ 'QQ.json': { ...VALID, promotions: { ...PROMOTIONS, ...extra } } })],
      [QQ],
    ).get(QQ)!.promotions?.giftCoupons;

  it('is optional, and is 20.00 a customer a month in Australia', () => {
    expect(load({ giftCoupons: undefined })).toBeUndefined();
    expect(load({})).toEqual({ perCustomerMonthlyMinor: 2000 });
  });

  it.each([
    ['more than one admin may give', { giftCoupons: { perCustomerMonthlyMinor: 20001 } }],
    ['no month of the admin', { apologyCoupons: undefined }],
    ['a zero limit', { giftCoupons: { perCustomerMonthlyMinor: 0 } }],
    ['an unknown key', { giftCoupons: { perCustomerMonthlyMinor: 1, yearlyMinor: 1 } }],
  ])('rejects %s', (_label, extra) => {
    expect(() => load(extra)).toThrow(InvalidMarketConfigError);
  });
});

describe('promotions phase 3 limits (customer group, referral, cashback)', () => {
  const PROMOTIONS = {
    lineDiscountCapBps: 8000,
    sellerMaxDiscountBps: 7000,
    platformBudgetStepUpMinor: 200000,
    freeShippingThresholdMinor: 5000,
    newSellerDays: 30,
    priorApprovalDiscountBps: 5000,
    wasPrice: { windowDays: 90, minDaysAtPrice: 28 },
    maxActivePromotionsPerSeller: 50,
  };
  const REFERRAL = {
    maxRewardMinor: 2000,
    maxRewardedPerReferrer: 10,
    qualifyWithinDays: 30,
    codeLength: 12,
    alphabet: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
  };
  const CASHBACK = { maxBps: 1000, maxCapMinor: 5000 };
  const load = (extra: Record<string, unknown>) =>
    loadMarketConfigs(
      [directoryWith({ 'QQ.json': { ...VALID, promotions: { ...PROMOTIONS, ...extra } } })],
      [QQ],
    ).get(QQ)!.promotions;

  it('are all optional, and load when valid', () => {
    const none = load({});
    expect(none?.customerGroup).toBeUndefined();
    expect(none?.referral).toBeUndefined();
    expect(none?.cashback).toBeUndefined();
    const all = load({
      customerGroup: { defaultReturningDays: 60 },
      referral: REFERRAL,
      cashback: CASHBACK,
    });
    expect(all?.customerGroup).toEqual({ defaultReturningDays: 60 });
    expect(all?.referral).toMatchObject({ maxRewardMinor: 2000, codeLength: 12 });
    expect(all?.referral?.costCheck).toBeUndefined();
    const costCheck = { exampleOrderMinor: 8000, paymentFeeBps: 165, paymentFeeFixedMinor: 30 };
    expect(load({ referral: { ...REFERRAL, costCheck } })?.referral?.costCheck).toEqual(costCheck);
    expect(all?.cashback).toEqual(CASHBACK);
  });

  it('differ between the two Market fixtures', () => {
    const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
    const [first, second] = [...markets.values()].map((m) => m.promotions);
    for (const key of ['customerGroup', 'referral', 'cashback'] as const) {
      expect(first?.[key]).toBeDefined();
      expect(second?.[key]).toBeDefined();
      expect(first?.[key]).not.toEqual(second?.[key]);
    }
  });

  it.each([
    ['zero default days', { customerGroup: { defaultReturningDays: 0 } }],
    ['too many default days', { customerGroup: { defaultReturningDays: 4000 } }],
    ['an unknown customer-group key', { customerGroup: { defaultReturningDays: 5, x: 1 } }],
    ['a referral code with too little entropy', { referral: { ...REFERRAL, codeLength: 8 } }],
    [
      'a referral alphabet with a repeated character',
      { referral: { ...REFERRAL, alphabet: 'AABCDEFGHJKLMNPQRSTUVWXYZ23456789' } },
    ],
    [
      'a lower-case referral alphabet (codes are typed in any case)',
      { referral: { ...REFERRAL, alphabet: 'abcdefghjklmnpqrstuvwxyz23456789' } },
    ],
    ['a zero referral reward limit', { referral: { ...REFERRAL, maxRewardMinor: 0 } }],
    ['a zero rewarded-referrals limit', { referral: { ...REFERRAL, maxRewardedPerReferrer: 0 } }],
    ['a zero qualifying window', { referral: { ...REFERRAL, qualifyWithinDays: 0 } }],
    ['an unknown referral key', { referral: { ...REFERRAL, bonus: 1 } }],
    [
      'a cost check without its example order',
      { referral: { ...REFERRAL, costCheck: { paymentFeeBps: 165, paymentFeeFixedMinor: 30 } } },
    ],
    [
      'a card fee above 100 percent in the cost check',
      {
        referral: {
          ...REFERRAL,
          costCheck: { exampleOrderMinor: 8000, paymentFeeBps: 10001, paymentFeeFixedMinor: 30 },
        },
      },
    ],
    ['a cashback above 100 percent', { cashback: { ...CASHBACK, maxBps: 10001 } }],
    ['a zero cashback cap', { cashback: { ...CASHBACK, maxCapMinor: 0 } }],
    ['an unknown cashback key', { cashback: { ...CASHBACK, rate: 1 } }],
    ['a zero seller minimum', { cashback: { ...CASHBACK, sellerMinBps: 0 } }],
    ['a seller minimum above the maximum', { cashback: { ...CASHBACK, sellerMinBps: 1001 } }],
  ])('rejects %s', (_label, extra) => {
    expect(() => load(extra)).toThrow(InvalidMarketConfigError);
  });
});

describe('loyalty.lossNoticeOn (marketing PR 6.2)', () => {
  const LOYALTY = {
    enabled: false,
    maxRewardMinor: 2000,
    maxReturnBps: 1000,
    lossNoticeOn: true,
    minDeliveryPoints: 300,
    minPlanMonthPoints: 300,
  };
  const load = (extra: object) =>
    loadMarketConfigs(
      [directoryWith({ 'QQ.json': { ...VALID, ...extra } })],
      [testMarketId('QQ')],
    ).get(testMarketId('QQ'))!;

  it('ships on in both fixtures, with the page the mail links to and the program off in AU', () => {
    const [au, zz] = [...loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).values()];
    expect([au!.loyalty!.enabled, au!.loyalty!.lossNoticeOn]).toEqual([false, true]);
    expect(zz!.loyalty!.lossNoticeOn).toBe(true);
    expect(au!.notifications!.pointsPage).not.toBe(zz!.notifications!.pointsPage);
  });

  it('ships the limits of points by hand, and refuses limits that contradict each other', () => {
    const [au, zz] = [...loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).values()];
    expect(au!.loyalty!.corrections).toEqual({
      buyerMonthPoints: 2000,
      staffMonthPoints: 20000,
      maxPoints: 50000,
    });
    expect(zz!.loyalty!.corrections).not.toEqual(au!.loyalty!.corrections);
    const notifications = { pointsPage: 'https://shop.example/account/rewards' };
    const limits = { buyerMonthPoints: 10, staffMonthPoints: 20, maxPoints: 30 };
    const withLimits = (over: object) =>
      load({ loyalty: { ...LOYALTY, corrections: { ...limits, ...over } }, notifications });
    expect(withLimits({}).loyalty!.corrections).toEqual(limits);
    for (const wrong of [
      { buyerMonthPoints: 21 },
      { buyerMonthPoints: 0 },
      { staffMonthPoints: 9 },
      { maxPoints: 9 },
      { other: 1 },
    ]) {
      expect(() => withLimits(wrong)).toThrow(InvalidMarketConfigError);
    }
  });

  it('ships the points of shops off in AU, and refuses a limit or a price that cannot be', () => {
    const [au, zz] = [...loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).values()];
    expect(au!.loyalty!.shopPoints).toEqual({
      enabled: false,
      maxPerMajor: 5,
      startPricePer100Minor: 100,
    });
    expect(zz!.loyalty!.shopPoints).toMatchObject({ enabled: true, maxPerMajor: 3 });
    const notifications = { pointsPage: 'https://shop.example/account/rewards' };
    const shopPoints = { enabled: true, maxPerMajor: 1, startPricePer100Minor: 1 };
    const withShops = (over: object) =>
      load({ loyalty: { ...LOYALTY, shopPoints: { ...shopPoints, ...over } }, notifications });
    expect(withShops({}).loyalty!.shopPoints).toEqual(shopPoints);
    for (const wrong of [
      { maxPerMajor: 0 },
      { startPricePer100Minor: 0 },
      { maxPerMajor: 50, startPricePer100Minor: 101 },
      { other: 1 },
    ]) {
      expect(() => withShops(wrong)).toThrow(InvalidMarketConfigError);
    }
  });

  it('needs the page', () => {
    const notifications = { pointsPage: 'https://shop.example/account/rewards' };
    expect(load({ loyalty: LOYALTY, notifications }).loyalty!.lossNoticeOn).toBe(true);
    expect(load({ loyalty: { ...LOYALTY, lossNoticeOn: false } })).toBeDefined();
    expect(() => load({ loyalty: LOYALTY })).toThrow(/needs notifications.pointsPage/);
  });
});

describe('identity.creditConfirmation (marketing 3.1e)', () => {
  const RULES = { enabled: true, lifetimeMinutes: 1440, freshMinutes: 10, lockHours: 48 };
  const AU_IDENTITY = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).get(
    testMarketId('AU'),
  )!.identity;
  const load = (creditConfirmation: unknown, withEmailCode = true) => {
    const identity = JSON.parse(
      JSON.stringify({
        ...IDENTITY,
        challenges: AU_IDENTITY.challenges,
        emailCode: withEmailCode ? AU_IDENTITY.emailCode : undefined,
        creditConfirmation,
      }),
    ) as unknown;
    return loadMarketConfigs(
      [directoryWith({ 'QQ.json': { ...VALID, identity } })],
      [testMarketId('QQ')],
    ).get(testMarketId('QQ'))!.identity.creditConfirmation;
  };

  it('ships off in Australia and on, with other values, in the second fixture', () => {
    const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
    const [au, zz] = [...markets.values()].map((market) => market.identity.creditConfirmation);

    expect(au).toMatchObject({ enabled: false, lockHours: 48 });
    expect(zz).toMatchObject({ enabled: true });
    expect(zz!.lockHours).not.toBe(au!.lockHours);
  });

  it('accepts the rules, and a Market without them', () => {
    expect(load(RULES)).toEqual(RULES);
    expect(load(undefined)).toBeUndefined();
  });

  it.each([
    ['a lock under 48 hours', { ...RULES, lockHours: 47 }],
    ['a confirmation that lasts over a day', { ...RULES, lifetimeMinutes: 1441 }],
    ['a recent confirmation of over an hour', { ...RULES, freshMinutes: 61 }],
    ['a recent time longer than the lifetime', { ...RULES, lifetimeMinutes: 10, freshMinutes: 11 }],
    ['an unknown key', { ...RULES, limit: 1 }],
  ])('refuses %s', (_name, rules) => {
    expect(() => load(rules)).toThrow(/creditConfirmation/);
  });

  it('refuses the rules without the emailed-code rules', () => {
    expect(() => load(RULES, false)).toThrow(/creditConfirmation needs emailCode/);
  });
});

describe('identity.sellerSignUpCode (ADR-0071 decision 6)', () => {
  const RULES = {
    resendSeconds: 45,
    passwordWindowMinutes: 30,
    failedThrottle: { limit: 10, windowMinutes: 1440, blockMinutes: 1440 },
    hourlyCap: 100,
  };
  const CHALLENGES = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).get(
    testMarketId('AU'),
  )!.identity.challenges;
  const load = (sellerSignUpCode: object | undefined, challenges: unknown = CHALLENGES) => {
    const identity = JSON.parse(
      JSON.stringify({ ...IDENTITY, challenges: challenges ?? undefined, sellerSignUpCode }),
    ) as unknown;
    return loadMarketConfigs(
      [directoryWith({ 'QQ.json': { ...VALID, identity } })],
      [testMarketId('QQ')],
    ).get(testMarketId('QQ'))!.identity.sellerSignUpCode;
  };

  it('is set in both fixtures, with different values', () => {
    const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
    const [au, zz] = [...markets.values()].map((market) => market.identity.sellerSignUpCode);
    expect(au).toEqual(RULES);
    expect(zz).toBeDefined();
    expect(zz).not.toEqual(au);
  });

  it('accepts the rules, and a Market without them', () => {
    expect(load(RULES)).toEqual(RULES);
    expect(load(undefined)).toBeUndefined();
  });

  it.each([
    ['more than 10 wrong codes', { failedThrottle: { ...RULES.failedThrottle, limit: 11 } }],
    ['a lock under a day', { failedThrottle: { ...RULES.failedThrottle, blockMinutes: 60 } }],
    ['a window under a day', { failedThrottle: { ...RULES.failedThrottle, windowMinutes: 60 } }],
    ['a new code after a few seconds', { resendSeconds: 5 }],
    ['a password window of hours', { passwordWindowMinutes: 61 }],
    ['no cap', { hourlyCap: 0 }],
    ['an unknown key', { popupSharePercent: 40 }],
  ])('refuses %s', (_name, change) => {
    expect(() => load({ ...RULES, ...change })).toThrow(/sellerSignUpCode/);
  });

  it('refuses the rules without the challenge rules', () => {
    expect(() => load(RULES, null)).toThrow(/sellerSignUpCode needs challenges/);
  });
});

describe('identity.socialSignIn', () => {
  it('needs the emailed-code rules, the way in when a provider is switched off', () => {
    const { challenges, emailCode } = loadMarketConfigs(
      TEST_MARKET_CONFIG_DIRS,
      TEST_MARKET_IDS,
    ).get(testMarketId('AU'))!.identity;
    const load = (extra: object) =>
      loadMarketConfigs(
        [
          directoryWith({
            'QQ.json': {
              ...VALID,
              identity: {
                ...IDENTITY,
                challenges,
                socialSignIn: { google: { redirectUri: 'https://shop.qq.example/callback' } },
                ...extra,
              },
            },
          }),
        ],
        [testMarketId('QQ')],
      ).get(testMarketId('QQ'))!.identity.socialSignIn;

    expect(load({ emailCode })).toEqual({
      google: { redirectUri: 'https://shop.qq.example/callback' },
    });
    expect(() => load({})).toThrow(/socialSignIn needs emailCode/);
  });

  it('has Google One Tap as a switch of the Market: off in AU, on in the synthetic Market', () => {
    const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
    const oneTap = (code: string) =>
      configs.get(testMarketId(code))!.identity.socialSignIn?.google?.oneTap;
    expect(oneTap('AU')).toBe(false);
    expect(oneTap('ZZ')).toBe(true);
  });
});

describe('store credit at checkout (marketing 3.1)', () => {
  const WALLET = {
    balanceCapMinor: 50000,
    promoExpiryMonths: 12,
    adminIssueCapMinor: 5000,
    adminDailyCapMinor: 50000,
    adminRequestExpiryDays: 7,
    expiringSoonDays: 30,
  };
  const load = (spendAtCheckout?: object, identity: unknown = VALID.identity) =>
    loadMarketConfigs(
      [
        directoryWith({
          'QQ.json': { ...VALID, identity, wallet: { ...WALLET, spendAtCheckout } },
        }),
      ],
      [QQ],
    );

  it('is optional and may be set while off', () => {
    expect(() => load()).not.toThrow();
    expect(() =>
      load({ enabled: false, minimumCardMinor: 50, confirmAboveMinor: 20000 }),
    ).not.toThrow();
  });

  it.each([
    ['switched on', { enabled: true, minimumCardMinor: 50, confirmAboveMinor: 20000 }],
    ['a zero card minimum', { enabled: false, minimumCardMinor: 0, confirmAboveMinor: 20000 }],
    ['no card minimum', { enabled: false, confirmAboveMinor: 20000 }],
    ['no confirmation limit', { enabled: false, minimumCardMinor: 50 }],
    ['a zero confirmation limit', { enabled: false, minimumCardMinor: 50, confirmAboveMinor: 0 }],
    ['an unknown key', { enabled: false, minimumCardMinor: 50, confirmAboveMinor: 20000, x: 1 }],
  ])('refuses %s', (_name, value) => {
    expect(() => load(value)).toThrow(InvalidMarketConfigError);
  });

  it('refuses the switch before a full try, with everything else in place', () => {
    const au = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS).get(testMarketId('AU'))!;
    const identity = JSON.parse(
      JSON.stringify({
        ...IDENTITY,
        challenges: au.identity.challenges,
        emailCode: au.identity.emailCode,
        creditConfirmation: {
          enabled: true,
          lifetimeMinutes: 1440,
          freshMinutes: 10,
          lockHours: 48,
        },
      }),
    ) as unknown;
    const rules = { minimumCardMinor: 50, confirmAboveMinor: 20000 };
    expect(() => load({ ...rules, enabled: false }, identity)).not.toThrow();
    expect(() => load({ ...rules, enabled: true }, identity)).toThrow(
      /before a full try with Stripe/,
    );
  });

  it("refuses the switch without the buyer's confirmation, whatever else stops it", () => {
    expect(() => load({ enabled: true, minimumCardMinor: 50, confirmAboveMinor: 20000 })).toThrow(
      /needs identity.creditConfirmation switched on/,
    );
  });
});

describe('marketIntlLocale (ADR-0057 decision 3)', () => {
  it("formats with the default language and the Market's code as region", () => {
    expect(marketIntlLocale({ code: testMarketId('AU'), defaultLocale: 'en' })).toBe('en-AU');
    expect(marketIntlLocale({ code: testMarketId('ZZ'), defaultLocale: 'ja' })).toBe('ja-ZZ');
  });
});

describe('the emails of campaigns (marketing PR 5.3)', () => {
  const load = (config: unknown) =>
    loadMarketConfigs([directoryWith({ 'QQ.json': config })], [testMarketId('QQ')]).get(
      testMarketId('QQ'),
    )!;
  const campaignEmails = {
    mode: 'live',
    approvalAbove: 1000,
    holdOutBps: 500,
    linkOrigin: 'https://shop.qq.test',
  };
  const withEmails = (change: object, extra: object = {}) => ({
    ...VALID,
    ...extra,
    marketing: {
      budgetStepUpMinor: 1,
      occasions: [],
      campaignEmails: { ...campaignEmails, ...change },
    },
  });

  it('are off for Australia', () => {
    const [au] = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, [testMarketId('AU')]).values();
    expect(au!.marketing!.campaignEmails).toMatchObject({ mode: 'off', pushMode: 'off' });
  });

  it('take a mode, the limits and the origin of the buyer site', () => {
    expect(load(withEmails({})).marketing!.campaignEmails).toEqual(campaignEmails);
  });

  it.each(['off', 'test', 'live'])('take the mode %s of the phone notifications', (pushMode) => {
    const { campaignEmails: read } = load(withEmails({ pushMode })).marketing!;
    expect(read).toEqual({ ...campaignEmails, pushMode });
  });

  it.each([
    ['another mode', { mode: 'on' }],
    ['another mode of the notifications', { pushMode: true }],
    ['no approval limit', { approvalAbove: 0 }],
    ['more than half held out', { holdOutBps: 5001 }],
    ['a page in place of an origin', { linkOrigin: 'https://shop.qq.test/go' }],
    ['a test account that is no id', { testAccountIds: ['me@qq.test'] }],
  ])('refuse %s', (_case, change) => {
    expect(() => load(withEmails(change))).toThrow(InvalidMarketConfigError);
  });

  it('refuse an origin the mails of the Market may not link to', () => {
    const mailLayout = {
      html: false,
      assetBaseUrl: 'https://shop.qq.test/email',
      linkOrigins: ['https://shop.qq.test'],
    };
    const elsewhere = withEmails({ linkOrigin: 'https://elsewhere.test' }, { mailLayout });
    expect(() => load(elsewhere)).toThrow(/elsewhere\.test/);
  });
});

describe('mailLayout.trackingHosts', () => {
  const load = (config: object) =>
    loadMarketConfigs([directoryWith({ 'QQ.json': config })], [QQ]).get(QQ)!;
  const layout = (trackingHosts?: readonly string[]) => ({
    ...VALID,
    mailLayout: {
      html: true,
      assetBaseUrl: 'https://shop.qq.test/email',
      linkOrigins: ['https://shop.qq.test'],
      ...(trackingHosts === undefined ? {} : { trackingHosts }),
    },
  });

  it('are host names, and may be absent', () => {
    expect(load(layout(['uber.com', 'track.zoom-2u.com'])).mailLayout!.trackingHosts).toEqual([
      'uber.com',
      'track.zoom-2u.com',
    ]);
    expect(load(layout()).mailLayout!.trackingHosts).toBeUndefined();
  });

  it.each(['https://uber.com', 'uber.com:443', 'uber.com/x', 'Uber.com', '*.uber.com', 'com', ''])(
    'refuse %p',
    (host) => {
      expect(() => load(layout([host]))).toThrow(InvalidMarketConfigError);
    },
  );
});
