import {
  courierOfFleet,
  LiveCourierSwitches,
  type CourierCode,
} from '../../../platform/market-config/courier-switches';
import { SwitchedCarrier } from './switched-carrier';
import { AusPostCarrier } from './auspost-carrier';
import { DoorDashDriveCarrier } from './doordash-drive-carrier';
import { MondapacDriveCarrier } from './mondapac-drive-carrier';
import { UberDirectCarrier } from './uber-direct-carrier';
import { Zoom2uCarrier } from './zoom2u-carrier';
import { createHmac } from 'node:crypto';
import { Temporal } from '@mondapac/shared-kernel';
import type { MarketId } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { ConnectionValues } from '../../../platform/connections/connection-values';
import type { Connections } from '../../../platform/connections/connections';
import { CONNECTION_SERVICES } from '../../../platform/connections/services';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { FixedServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import { CircuitBreaker } from './circuit-breaker';
import { ConfigAusPostPolicy } from './config-auspost-policy';
import { ConfigCarrierPolicy } from './config-carrier-policy';
import { ConfigDoorDashDrivePolicy } from './config-doordash-drive-policy';
import { ConfigUberDirectPolicy } from './config-uber-direct-policy';
import { ConfigZoom2uPolicy } from './config-zoom2u-policy';
import { marketsWithDriveOn, switchesOfFile } from '../../../../test/support/courier-keys';
import { courierKeysFrom, couriersKnownFrom, webhookSecretsFrom } from './courier-keys';
import { DoorDashDriveHttpClient } from './doordash-drive-http-client';
import { DriveWebhookSignature } from './drive-webhook-signature';
import { UberDirectHttpClient } from './uber-direct-http-client';
import { UberWebhookSignature } from './uber-webhook-signature';

// The couriers read their keys from the Connections page (ADR-0080) at every use: a key that was
// replaced or taken away counts at once, also for tokens and events.

const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
const T0 = Temporal.Instant.from('2026-12-27T01:00:00Z');
const circuit = { failureThreshold: 5, cooldownMs: 1000 };

/** The Connections page as an admin last left it. */
class Page implements Connections {
  change = 1;
  gone = false;
  /** What each field holds now; the value names its service, field and change. */
  readonly value = (service: string, field: string): string => `${service}:${field}:${this.change}`;

  stateOf(_marketId: MarketId, code: string): ReturnType<Connections['stateOf']> {
    if (this.gone) return { source: 'none', revision: 'gone', reason: 'removed' };
    const { fields } = CONNECTION_SERVICES.find((one) => one.code === code)!;
    return {
      source: 'panel',
      revision: `${code}:${this.change}`,
      values: new ConnectionValues(
        Object.fromEntries(fields.map((field) => [field.code, this.value(code, field.code)])),
      ),
      overlap: null,
    };
  }
  siteStateOf(code: string): ReturnType<Connections['stateOf']> {
    throw new Error(`"${code}" is no courier`);
  }
  /** The secret of now and the one before it. */
  signedWith(...[, service, field, matches]: Parameters<Connections['signedWith']>): boolean {
    return (
      !this.gone &&
      (matches(this.value(service, field)) || matches(`${service}:${field}:${this.change - 1}`))
    );
  }
}

describe.each(TEST_MARKETS)('the keys of the couriers in market %s', (code) => {
  const { marketId } = testMarketContext(code, 'default');
  // Every courier on, whatever the Market's file says.
  const real = configs.get(marketId)!;
  const shipping = real.shipping!;
  const markets = new MarketRegistry(
    new Map([
      [
        marketId,
        {
          ...real,
          shipping: {
            ...shipping,
            realTimeCarrier: { ...shipping.realTimeCarrier!, enabled: true },
            uberDirect: { ...shipping.uberDirect!, enabled: true },
            zoom2u: { ...shipping.zoom2u!, enabled: true },
            doordashDrive: { ...shipping.doordashDrive!, enabled: true },
            auspost: { ...shipping.auspost!, enabled: true },
          },
        },
      ],
    ]),
  );
  let page: Page;
  let clock: FixedClock;
  beforeEach(() => {
    page = new Page();
    clock = new FixedClock(T0);
  });
  const keysOf = (courier: string) => courierKeysFrom(page, courier);

  it('are read again at every use, by every courier, and end with the key', () => {
    const drive = new ConfigCarrierPolicy(
      markets,
      new FixedServiceAreaReader({} as never),
      keysOf('mondapac-drive'),
      () => true,
    );
    const uber = new ConfigUberDirectPolicy(markets, keysOf('uber-direct'));
    const zoom = new ConfigZoom2uPolicy(markets, keysOf('zoom2u'));
    const doorDash = new ConfigDoorDashDrivePolicy(markets, keysOf('doordash-drive'));
    const post = new ConfigAusPostPolicy(markets, keysOf('auspost'));
    for (page.change = 1; page.change <= 2; page.change += 1) {
      const n = page.change;
      expect(drive.apiKey(marketId)).toBe(`mondapac-drive:api-key:${n}`);
      expect(uber.settings(marketId)).toMatchObject({
        customerId: `uber-direct:customer-id:${n}`,
        clientId: `uber-direct:client-id:${n}`,
        clientSecret: `uber-direct:client-secret:${n}`,
        revision: `uber-direct:${n}`,
      });
      expect(zoom.settings(marketId)).toMatchObject({ apiKey: `zoom2u:api-key:${n}` });
      expect(doorDash.settings(marketId)).toMatchObject({
        developerId: `doordash-drive:developer-id:${n}`,
        keyId: `doordash-drive:key-id:${n}`,
        signingSecret: `doordash-drive:signing-secret:${n}`,
        revision: `doordash-drive:${n}`,
      });
      expect(post.settings(marketId)).toMatchObject({
        apiKey: `auspost:api-key:${n}`,
        apiPassword: `auspost:api-password:${n}`,
        accountNumber: `auspost:account-number:${n}`,
      });
    }
    page.gone = true;
    expect([drive.apiKey(marketId), drive.config(marketId)]).toEqual([null, null]);
    for (const policy of [uber, zoom, doorDash, post]) expect(policy.settings(marketId)).toBeNull();
  });

  it('start no courier that the Market switched off', () => {
    const off = { enabled: false };
    const { realTimeCarrier, uberDirect, zoom2u, doordashDrive, auspost } = shipping;
    const switchedOff = new MarketRegistry(
      new Map([
        [
          marketId,
          {
            ...real,
            shipping: {
              ...shipping,
              realTimeCarrier: { ...realTimeCarrier!, ...off },
              uberDirect: { ...uberDirect!, ...off },
              zoom2u: { ...zoom2u!, ...off },
              doordashDrive: { ...doordashDrive!, ...off },
              auspost: { ...auspost!, ...off },
            },
          },
        ],
      ]),
    );
    const areas = new FixedServiceAreaReader({} as never);
    const switches = switchesOfFile(switchedOff);
    const isOn = (courier: CourierCode) => (id: MarketId) => switches.isOn(id, courier);
    const drive = new ConfigCarrierPolicy(
      switchedOff,
      areas,
      keysOf('mondapac-drive'),
      isOn('mondapac-drive'),
    );
    const http = {} as never;
    const market = testMarketContext(code, 'default');
    const couriers = [
      new MondapacDriveCarrier(drive, http, clock),
      new UberDirectCarrier(
        new ConfigUberDirectPolicy(switchedOff, keysOf('uber-direct')),
        http,
        clock,
      ),
      new Zoom2uCarrier(new ConfigZoom2uPolicy(switchedOff, keysOf('zoom2u')), http, clock),
      new DoorDashDriveCarrier(
        new ConfigDoorDashDrivePolicy(switchedOff, keysOf('doordash-drive')),
        http,
        clock,
      ),
      new AusPostCarrier(new ConfigAusPostPolicy(switchedOff, keysOf('auspost')), http, clock),
    ].map((carrier) => {
      const courier = courierOfFleet(carrier.fleet)!;
      return new SwitchedCarrier(carrier, ({ marketId: id }) => isOn(courier)(id));
    });
    const takeOrders = () => couriers.map((carrier) => carrier.capabilities(market) !== null);
    expect(takeOrders()).toEqual([false, false, false, false, false]);
    expect(drive.realTimeCarrier(market)).toBeNull();
    // Deliveries they already have can still be followed.
    expect(couriers.map((carrier) => carrier.reachable(market))).not.toContain(false);
    // Each has a switch of its own, which wins over the file at once.
    switches.publish(marketId, new Map([['zoom2u', true]]));
    expect(takeOrders()).toEqual([false, false, true, false, false]);
  });

  it('never use a token of the keys before a change', async () => {
    const calls: string[] = [];
    let grants = 0;
    const answer = (body: object) => ({
      status: 200,
      body: new Response(JSON.stringify(body)).body,
    });
    const uber = new UberDirectHttpClient(new CircuitBreaker(clock), clock, (url, init) => {
      if (url.startsWith('https://auth.uber.com/')) {
        grants += 1;
        return Promise.resolve(
          answer({ access_token: `token-000${grants}`, token_type: 'Bearer', expires_in: 86_400 }),
        );
      }
      calls.push(init.headers.authorization!);
      return Promise.resolve(answer({}));
    });
    const doorDash = new DoorDashDriveHttpClient(new CircuitBreaker(clock), clock, (_url, init) => {
      calls.push(init.headers.authorization!);
      return Promise.resolve(answer({}));
    });
    const policies = {
      uber: new ConfigUberDirectPolicy(markets, keysOf('uber-direct')),
      doorDash: new ConfigDoorDashDrivePolicy(markets, keysOf('doordash-drive')),
    };
    const limits = { marketId, timeoutMs: 100, maxAttempts: 1, backoffMs: 1, circuit };
    const ask = async () => {
      const api = { authUrl: 'https://auth.uber.com/x', apiUrl: 'https://api.uber.com/x' };
      await uber.get({ ...policies.uber.settings(marketId)!, ...limits, ...api }, 'deliveries/a');
      const endpoint = {
        ...policies.doorDash.settings(marketId)!,
        ...limits,
        apiUrl: 'https://dd',
      };
      await doorDash.send(endpoint, 'GET', 'deliveries/a', undefined, 'status');
      return calls.splice(0);
    };
    const first = await ask();
    expect(await ask()).toEqual(first);
    page.change = 2;
    const second = await ask();
    expect(second[0]).toBe('Bearer token-0002');
    expect(second[1]).not.toBe(first[1]);
    expect(await ask()).toEqual(second);
  });

  it('take an event of the secret before a change, and none once the keys are gone', () => {
    const body = Buffer.from('{"id":"1"}');
    const uber = new UberWebhookSignature(webhookSecretsFrom(page, 'uber-direct'));
    const drive = new DriveWebhookSignature(webhookSecretsFrom(page, 'mondapac-drive'), clock);
    const timestamp = String(T0.epochMilliseconds / 1000);
    const accepted = (change: number) => {
      const sign = (courier: string, start = '') =>
        createHmac('sha256', `${courier}:webhook-secret:${change}`)
          .update(start)
          .update(body)
          .digest('hex');
      return [
        uber.verify(code, body, sign('uber-direct')),
        drive.verify(code, body, {
          timestamp,
          signature: `v1=${sign('mondapac-drive', `${timestamp}.`)}`,
        }),
      ];
    };
    page.change = 3;
    expect([1, 2, 3].map(accepted)).toEqual([
      [false, false],
      [true, true],
      [true, true],
    ]);
    expect([uber.configuredFor(code), drive.configuredFor(code)]).toEqual([true, true]);
    page.gone = true;
    expect(accepted(3)).toEqual([false, false]);
    expect([uber.configuredFor(code), drive.configuredFor(code)]).toEqual([false, false]);
  });
});

describe('couriersKnownFrom', () => {
  const marketId = TEST_MARKET_IDS[0]!;
  const starting = { source: 'none', revision: '', reason: 'starting' } as const;
  const notSet = { source: 'none', revision: '', reason: 'not-set' } as const;
  const retrying = { source: 'none', revision: '', reason: 'unreadable', retrying: true } as const;
  const broken = { source: 'none', revision: '', reason: 'unreadable' } as const;
  const known = (
    switches: LiveCourierSwitches,
    state: typeof starting | typeof notSet | typeof retrying | typeof broken,
  ) => couriersKnownFrom(switches, { stateOf: () => state })(marketId);

  it('is false until the switches were read, and until the keys of a courier that is on were', () => {
    const switches = new LiveCourierSwitches(marketsWithDriveOn());
    expect(known(switches, notSet)).toBe(false);
    switches.publish(marketId, new Map([['mondapac-drive', true]]));
    expect(known(switches, starting)).toBe(false);
    // A store or key service that did not answer is asked again; a set that cannot open is final.
    expect(known(switches, retrying)).toBe(false);
    expect(known(switches, broken)).toBe(true);
    expect(known(switches, notSet)).toBe(true);
    // All off: their keys do not matter.
    switches.publish(marketId, new Map(switches.couriersOf(marketId).map((c) => [c, false])));
    expect(known(switches, starting)).toBe(true);
  });
});
