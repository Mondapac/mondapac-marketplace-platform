import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { MarketConfig } from '../market-config/market-config';
import {
  CONNECTION_CHECK_MAX_BYTES,
  ConnectionTester,
  type ConnectionFetch,
} from './connection-check';
import type { ConnectionService } from './connection-service';
import { ABN_LOOKUP_CONNECTION } from './services/abn-lookup';
import { MAPBOX_MAPS_CONNECTION } from './services/mapbox-maps';
import { MAPBOX_SEARCH_CONNECTION } from './services/mapbox-search';
import { STRIPE_CONNECTION } from './services/stripe';

// The test of a connection against written answers (Connections PR 2). Nothing here reaches a network.

const { marketId } = testMarketContext('AU', 'default');
const GUID = '0a1b2c3d-1111-2222-3333-0123456789ab';
const ATO = '51824753556';

describe('ConnectionTester', () => {
  let logged: unknown[][];
  beforeEach(() => {
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...line) => void logged.push(line));
    }
  });
  afterEach(() => jest.restoreAllMocks());

  it("gives a service the account this deployment is set to, and refuses another account's key", async () => {
    const test = (stripeAccountId: string) =>
      new ConnectionTester(
        jest.fn(() => Promise.resolve(Response.json({ object: 'account', id: 'acct_test_other' }))),
        { get: () => ({}) as MarketConfig },
        new FixedClock(Temporal.Instant.from('2026-12-27T01:00:00Z')),
        { stripeAccountId, mailSes: null },
        200,
      ).test(STRIPE_CONNECTION, marketId, {
        'secret-key': 'sk_test_standInStandIn',
        'publishable-key': 'pk_test_standInStandIn',
        'payment-method-configuration': 'pmc_standin1',
      });
    expect(await test('acct_test_ours')).toBe('refused');
  });

  const testerWith = (fetchImpl: ConnectionFetch, timeoutMs = 200) =>
    new ConnectionTester(
      fetchImpl,
      { get: () => ({}) as MarketConfig },
      new FixedClock(Temporal.Instant.from('2026-12-27T01:00:00Z')),
      { stripeAccountId: null, mailSes: null },
      timeoutMs,
    );
  const testWith = (fetchImpl: ConnectionFetch, service = ABN_LOOKUP_CONNECTION, timeoutMs = 200) =>
    testerWith(fetchImpl, timeoutMs).test(service, marketId, { guid: GUID });

  describe('ABN Lookup', () => {
    const answer = (record: object) => `callback(${JSON.stringify(record)})`;

    it('asks for one public number, once, at the fixed address', async () => {
      const calls: Parameters<ConnectionFetch>[] = [];
      const outcome = await testWith((...call) => {
        calls.push(call);
        return Promise.resolve(new Response(answer({ Abn: ATO, Message: '' })));
      });
      expect(outcome).toBe('working');
      expect(calls).toHaveLength(1);
      const url = new URL(calls[0]![0]);
      expect(url.origin + url.pathname).toBe('https://abr.business.gov.au/json/AbnDetails.aspx');
      expect(Object.fromEntries(url.searchParams)).toEqual({
        abn: ATO,
        callback: 'callback',
        guid: GUID,
      });
      expect(calls[0]![1]).toMatchObject({ method: 'GET', redirect: 'error' });
    });

    it('is refused only when the register says so about the GUID', async () => {
      const Message = 'The GUID entered is not recognised as a Registered Party';
      expect(
        await testWith(() => Promise.resolve(new Response(answer({ Abn: '', Message })))),
      ).toBe('refused');
    });

    it.each<[string, () => Response]>([
      ['another number', () => new Response(answer({ Abn: '34241177887', Message: '' }))],
      ['a message about something else', () => new Response(answer({ Message: 'Try later' }))],
      ['an error page', () => new Response('<html>GUID</html>', { status: 200 })],
      ['a bad status', () => new Response(answer({ Abn: ATO }), { status: 503 })],
      ['an answer that is not JSON', () => new Response('callback({)')],
      ['nothing in it', () => new Response('callback(null)')],
      ['an endless answer', () => new Response('x'.repeat(CONNECTION_CHECK_MAX_BYTES + 1))],
    ])('says nothing about the key for %s', async (_name, response) => {
      expect(await testWith(() => Promise.resolve(response()))).toBe('no-answer');
    });
  });

  describe('Mapbox maps', () => {
    /** What the service answers about each token, and which tokens it was asked about. */
    const testTokens = async (codes: Record<string, string>, panel = 'pk.panel') => {
      const asked: string[] = [];
      const outcome = await testerWith((url) => {
        const { origin, pathname, searchParams } = new URL(url);
        expect(origin + pathname).toBe('https://api.mapbox.com/tokens/v2');
        const token = searchParams.get('access_token')!;
        asked.push(token);
        return Promise.resolve(new Response(codes[token]));
      }).test(MAPBOX_MAPS_CONNECTION, marketId, {
        'site-token': 'pk.site',
        'panel-token': panel,
      });
      return [outcome, asked];
    };
    const [valid, revoked] = ['{"code":"TokenValid"}', '{"code":"TokenRevoked"}'];

    it('works when both tokens are valid, and asks once for a token used twice', async () => {
      const both = { 'pk.site': valid, 'pk.panel': valid };
      expect(await testTokens(both)).toEqual(['working', ['pk.site', 'pk.panel']]);
      expect(await testTokens(both, 'pk.site')).toEqual(['working', ['pk.site']]);
    });

    it.each([
      ['refused', valid, revoked],
      ['refused', 'nonsense', revoked],
      ['no-answer', valid, '{"code":"SomethingNew"}'],
      ['no-answer', 'null', valid],
    ])('is %s for %s and %s', async (outcome, site, panel) => {
      expect((await testTokens({ 'pk.site': site, 'pk.panel': panel }))[0]).toBe(outcome);
    });
  });

  it('asks Mapbox about the one token of the address search, public or secret', async () => {
    const asked: (string | null)[] = [];
    const test = (code: string) =>
      testerWith((url) => {
        asked.push(new URL(url).searchParams.get('access_token'));
        return Promise.resolve(Response.json({ code }));
      }).test(MAPBOX_SEARCH_CONNECTION, marketId, { token: 'sk.search' });
    expect(await test('TokenValid')).toBe('working');
    expect(await test('TokenExpired')).toBe('refused');
    expect(asked).toEqual(['sk.search', 'sk.search']);
  });

  it('stops waiting, for the answer and for its body', async () => {
    const silent: ConnectionFetch = (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const slowBody: ConnectionFetch = (_url, { signal }) =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start(controller) {
              signal.addEventListener('abort', () => controller.error(new Error('aborted')));
            },
          }),
        ),
      );
    expect(await testWith(silent, ABN_LOOKUP_CONNECTION, 20)).toBe('no-answer');
    expect(await testWith(slowBody, ABN_LOOKUP_CONNECTION, 20)).toBe('no-answer');
  });

  it('never logs a value, also when the client quotes the address in its error', async () => {
    await testWith((url) => Promise.reject(new Error(`failed: ${url}`)));
    await testWith(() => Promise.resolve(new Response(`callback({"Message":"GUID ${GUID}"})`)));
    expect(logged).toHaveLength(2);
    expect(JSON.stringify(logged)).not.toContain(GUID);
    expect(JSON.stringify(logged)).toContain('abn-lookup');
  });

  it('sends nothing over http, and nothing for a service that cannot be tested', async () => {
    const fetchImpl = jest.fn();
    const plain: ConnectionService = {
      ...ABN_LOOKUP_CONNECTION,
      probe: async (_values, ask) =>
        (await ask({ url: 'http://example.com' })) ? 'working' : 'refused',
    };
    expect(await testWith(fetchImpl, plain)).toBe('no-answer');
    const { code, scope, fields, highRisk, serverValues } = ABN_LOOKUP_CONNECTION;
    expect(await testWith(fetchImpl, { code, scope, fields, highRisk, serverValues })).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
