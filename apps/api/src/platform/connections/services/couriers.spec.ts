import { Temporal } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  testAppConfig,
} from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../market-config/market-config';
import type { ConnectionRequest } from '../connection-probe';
import { connectionIssues, type ConnectionService } from '../connection-service';
import { CONNECTION_SERVICES } from '.';

// The couriers of the Connections page: what each accepts, what the server's environment gives, and what
// a test asks and makes of the answers. Every key here is invented and nothing reaches a network.

const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
const NOW = Temporal.Instant.from('2026-12-27T01:00:00Z');
const SECRET = 'canary_secret_0123456789abcdef';
const HOOK = 'canary_hook_0123456789abcdefgh';
const SETS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'mondapac-drive': { 'api-key': SECRET, 'webhook-secret': HOOK },
  'uber-direct': {
    ...{ 'customer-id': 'customer-1', 'client-id': 'client-id-1' },
    ...{ 'client-secret': SECRET, 'webhook-secret': HOOK },
  },
  zoom2u: { 'api-key': SECRET },
  'doordash-drive': {
    ...{ 'developer-id': 'developer-1', 'key-id': 'key-id-01' },
    'signing-secret': Buffer.alloc(32, 7).toString('base64url'),
  },
  auspost: { 'api-key': SECRET, 'api-password': 'password-1', 'account-number': '0123456789' },
};
const couriers = Object.keys(SETS);
const service = (code: string): ConnectionService =>
  CONNECTION_SERVICES.find((one) => one.code === code)!;

type Answer = { readonly status: number; readonly text: string } | null;
const answer = (status: number, body: object = {}): Answer => ({
  status,
  text: JSON.stringify(body),
});

describe.each(TEST_MARKET_IDS)('the couriers in market %s', (code) => {
  const { marketId } = testMarketContext(code, 'default');
  const market = configs.get(marketId)!;
  let asked: ConnectionRequest[];
  /** Tests a courier; the answers come in turn. */
  const probe = (courier: string, ...answers: Answer[]) => {
    asked = [];
    return service(courier).probe!(
      SETS[courier]!,
      (request) => {
        asked.push(request);
        return Promise.resolve(answers.shift() ?? null);
      },
      marketId,
      { market, now: NOW, stripeAccountId: null, mailSes: null },
    );
  };

  it.each(couriers)('takes a whole set of %s and nothing with a space or a cut', (courier) => {
    const one = service(courier);
    expect(connectionIssues(one, SETS[courier]!)).toEqual([]);
    expect(one.highRisk).toBe(true);
    for (const { code: field } of one.fields) {
      const set = SETS[courier]!;
      expect(connectionIssues(one, { ...set, [field]: '' })).toEqual([
        { path: field, code: 'required' },
      ]);
      for (const wrong of [`${set[field]!} `, `${set[field]!}\n`, 'a:b', 'x']) {
        expect(connectionIssues(one, { ...set, [field]: wrong })).toEqual([
          { path: field, code: 'format' },
        ]);
      }
    }
  });

  it('refuses one value for two purposes, and a cut signing secret', () => {
    for (const [courier, key] of [
      ['mondapac-drive', 'api-key'],
      ['uber-direct', 'client-secret'],
    ] as const) {
      const set = { ...SETS[courier]!, 'webhook-secret': SETS[courier]![key]! };
      expect(connectionIssues(service(courier), set)).toEqual([
        { path: 'webhook-secret', code: 'same-as-key' },
      ]);
    }
    const set = SETS['doordash-drive']!;
    // Same letters, other last bits: it would decode to another key.
    const cut = `${set['signing-secret']!.slice(0, -1)}d`;
    expect(connectionIssues(service('doordash-drive'), { ...set, 'signing-secret': cut })).toEqual([
      { path: 'signing-secret', code: 'format' },
    ]);
  });

  it("takes the server's own set for the Market it names, and no half set", () => {
    const other = TEST_MARKET_IDS.find((one) => one !== code)!;
    const env = {
      MONDAPAC_DRIVE_API_KEY: SETS['mondapac-drive']!['api-key']!,
      MONDAPAC_DRIVE_WEBHOOK_SECRET: HOOK,
      UBER_DIRECT_CUSTOMER_ID: SETS['uber-direct']!['customer-id']!,
      UBER_DIRECT_CLIENT_ID: SETS['uber-direct']!['client-id']!,
      UBER_DIRECT_CLIENT_SECRET: SECRET,
      UBER_DIRECT_WEBHOOK_SECRET: HOOK,
      ZOOM2U_API_KEY: SECRET,
      DOORDASH_DEVELOPER_ID: SETS['doordash-drive']!['developer-id']!,
      DOORDASH_KEY_ID: SETS['doordash-drive']!['key-id']!,
      DOORDASH_SIGNING_SECRET: SETS['doordash-drive']!['signing-secret']!,
      AUSPOST_API_KEY: SECRET,
      AUSPOST_API_PASSWORD: SETS.auspost!['api-password']!,
      AUSPOST_ACCOUNT_NUMBER: SETS.auspost!['account-number']!,
    };
    const of = (without?: string) =>
      testAppConfig(
        Object.fromEntries(
          Object.entries(env)
            .filter(([name]) => name !== without)
            .map(([name, value]) => [name, `${code}=${value}`]),
        ),
      );
    for (const courier of couriers) {
      expect(service(courier).serverValues(of(), marketId)).toEqual(SETS[courier]);
      const { marketId: elsewhere } = testMarketContext(other, 'default');
      expect(service(courier).serverValues(of(), elsewhere)).toBeNull();
    }
    expect(
      service('mondapac-drive').serverValues(of('MONDAPAC_DRIVE_WEBHOOK_SECRET'), marketId),
    ).toBeNull();
    expect(service('auspost').serverValues(of('AUSPOST_API_PASSWORD'), marketId)).toBeNull();
    expect(service('doordash-drive').serverValues(of('DOORDASH_KEY_ID'), marketId)).toBeNull();
    // Uber Direct worked on the server without its events before this page, and still does.
    const unsigned = Object.fromEntries(
      Object.entries(SETS['uber-direct']!).filter(([field]) => field !== 'webhook-secret'),
    );
    expect(service('uber-direct').serverValues(of('UBER_DIRECT_WEBHOOK_SECRET'), marketId)).toEqual(
      unsigned,
    );
    expect(
      service('uber-direct').serverValues(of('UBER_DIRECT_CLIENT_SECRET'), marketId),
    ).toBeNull();
  });

  describe.each([
    ['mondapac-drive', '/delivery/deliveries/00000000-0000-4000-8000-000000000000'],
    ['zoom2u', 'https://api.zoom2u.com/api/v1/delivery/status/T00000000000000'],
    [
      'doordash-drive',
      'https://openapi.doordash.com/drive/v2/deliveries/00000000-0000-4000-8000-000000000000',
    ],
  ])('a test of %s', (courier, address) => {
    it('works when "not found" comes to its key and not to a wrong one', async () => {
      expect(await probe(courier, answer(404), answer(401))).toBe('working');
      expect(asked).toHaveLength(2);
      for (const { method = 'GET', url } of asked) {
        expect(method).toBe('GET');
        expect(url.endsWith(address)).toBe(true);
      }
      const [ours, wrong] = asked.map(({ headers }) => headers!.authorization!);
      expect(ours).toMatch(/^Bearer \S+$/);
      expect(wrong).not.toBe(ours);
    });

    it('is refused at 401 and 403, and says nothing for any other answer', async () => {
      expect(await probe(courier, answer(401))).toBe('refused');
      expect(await probe(courier, answer(403))).toBe('refused');
      for (const other of [answer(200), answer(500), answer(429), null]) {
        expect(await probe(courier, other)).toBe('no-answer');
        expect(asked).toHaveLength(1);
      }
      // An address that finds nothing for anybody has not looked at the key.
      expect(await probe(courier, answer(404), answer(404))).toBe('no-answer');
      expect(await probe(courier, answer(404), null)).toBe('no-answer');
    });
  });

  it('tests Uber with a token of its client, then the customer id', async () => {
    const token = answer(200, { access_token: 'canary-token-1' });
    expect(await probe('uber-direct', token, answer(404, { code: 'delivery_not_found' }))).toBe(
      'working',
    );
    expect(asked[0]).toMatchObject({ url: 'https://auth.uber.com/oauth/v2/token', method: 'POST' });
    expect(Object.fromEntries(new URLSearchParams(asked[0]!.body))).toEqual({
      ...{ client_id: 'client-id-1', client_secret: SECRET },
      ...{ grant_type: 'client_credentials', scope: 'eats.deliveries' },
    });
    expect(asked[1]).toMatchObject({
      url: 'https://api.uber.com/v1/customers/customer-1/deliveries/del_unknown',
      headers: { authorization: 'Bearer canary-token-1' },
    });
    expect(await probe('uber-direct', token, answer(404, { code: 'customer_not_found' }))).toBe(
      'refused',
    );
    expect(await probe('uber-direct', token, answer(403))).toBe('refused');
    expect(await probe('uber-direct', answer(400, { error: 'invalid_client' }))).toBe('refused');
    expect(await probe('uber-direct', answer(401))).toBe('refused');
    for (const unclear of [answer(400, { error: 'invalid_request' }), answer(500), answer(200)]) {
      expect(await probe('uber-direct', unclear)).toBe('no-answer');
      expect(asked).toHaveLength(1);
    }
    expect(await probe('uber-direct', null)).toBe('no-answer');
    expect(await probe('uber-direct', token, answer(404))).toBe('no-answer');
    expect(await probe('uber-direct', token, null)).toBe('no-answer');
  });

  it('tests Australia Post by reading the account, where the Market file says', async () => {
    const environment = market.shipping?.auspost?.environment;
    const works = await probe('auspost', answer(200, { account_number: '0123456789' }));
    if (environment === undefined) {
      expect([works, asked.length]).toEqual(['no-answer', 0]);
      return;
    }
    expect(works).toBe('working');
    expect(asked[0]).toMatchObject({
      url:
        `https://digitalapi.auspost.com.au${environment === 'testbed' ? '/test' : ''}` +
        '/shipping/v1/accounts/0123456789',
      headers: {
        authorization: `Basic ${Buffer.from(`${SECRET}:password-1`).toString('base64')}`,
        'account-number': '0123456789',
      },
    });
    const unknown = (number: string) => answer(400, { errors: [{ code: number }] });
    expect(await probe('auspost', unknown('41002'))).toBe('refused');
    expect(await probe('auspost', unknown('41007'))).toBe('no-answer');
    expect(await probe('auspost', answer(401))).toBe('refused');
    for (const unclear of [answer(200), answer(404), answer(500), null]) {
      expect(await probe('auspost', unclear)).toBe('no-answer');
    }
  });
});
