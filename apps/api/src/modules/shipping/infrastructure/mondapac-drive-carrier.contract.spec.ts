import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketId } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_IDS,
  TEST_SERVICE_AREA_CONFIG_DIRS,
} from '../../../../test/support/test-config';
import { loadServiceAreas } from '../../../platform/market-config/service-area-config';
import type { CarrierBookingRequest } from '../application/ports/carrier-gateway';
import { CircuitBreaker } from './circuit-breaker';
import { ConfigCarrierPolicy, type RealTimeCarrierConfig } from './config-carrier-policy';
import { DriveHttpClient, MAX_ANSWER_BYTES } from './drive-http-client';
import {
  DRIVE_SIGNATURE_TOLERANCE_SECONDS,
  DriveWebhookSignature,
} from './drive-webhook-signature';
import { CHARGES_PAGE, MondapacDriveCarrier, QUOTE_CACHE_MS } from './mondapac-drive-carrier';
import { FixedServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import { fixedWebhookSecrets } from './courier-keys';
import { courierKeys, marketsWithDriveOn } from '../../../../test/support/courier-keys';

// The Mondapac Drive adapter against a fake Drive server on loopback, on both Market fixtures
// (AU: Mondapac Drive on demand; ZZ: "Zed Courier", chilled and scheduled). The fake speaks
// Drive's contract (handoff 09; Drive's delivery API and docs/notifications/webhooks.md): it books
// once per merchant and `externalReference` (201, then 200 with the same delivery), cancels with
// the `cancelled` event, and checks the bearer key and `x-market-id` of every call.

const markets = marketsWithDriveOn();
const areas = loadServiceAreas(TEST_SERVICE_AREA_CONFIG_DIRS, TEST_MARKET_IDS);
const T0 = Temporal.Instant.from('2026-10-24T10:00:00Z');
const KEY = 'drive_test_key_0123456789abcdef';
const SECRET = 'drive-test-webhook-secret-0123456789abc';

interface Seen {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingMessage['headers'];
  readonly body: Record<string, unknown>;
}

/** What the fake answers next, in order; when empty it behaves as Drive does. */
type Scripted = { readonly status: number; readonly body?: unknown } | 'hang';

/** The top-level fields of Drive's strict `createDeliveryBody` (its delivery.schemas.ts). */
const DRIVE_BOOKING_FIELDS: ReadonlySet<string> = new Set([
  'externalReference',
  'displayReference',
  'pickup',
  'dropoff',
  'expectedTotal',
  'checkoutFee',
  'prepMinutes',
  'parcel',
  'mode',
  'window',
  'vehicle',
]);

class FakeDrive {
  readonly seen: Seen[] = [];
  readonly script: Scripted[] = [];
  readonly deliveries = new Map<
    string,
    { id: string; status: string; externalReference: string }
  >();
  #server: Server | null = null;
  #counter = 0;

  get url(): string {
    const address = this.#server!.address() as AddressInfo;
    return `http://127.0.0.1:${address.port}`;
  }

  async start(): Promise<void> {
    this.#server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.#server!.listen(0, '127.0.0.1', resolve));
  }

  async stop(): Promise<void> {
    this.#server?.closeAllConnections();
    await new Promise<void>((resolve) => this.#server!.close(() => resolve()));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<
      string,
      unknown
    >;
    this.seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
    const next = this.script.shift();
    if (next === 'hang') return;
    const send = (status: number, answer: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer));
    };
    if (next !== undefined) return send(next.status, next.body ?? { error: 'scripted' });
    if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, { error: 'auth' });
    const market = req.headers['x-market-id'];
    if (req.method === 'POST' && req.url === '/delivery/deliveries') {
      // Drive's createDeliveryBody is strict: any other field (a merchant, too) is refused.
      if (Object.keys(body).some((field) => !DRIVE_BOOKING_FIELDS.has(field))) {
        return send(400, { code: 'validation.failed' });
      }
      const key = `${String(market)}|${String(body.externalReference)}`;
      const existing = this.deliveries.get(key);
      if (existing !== undefined) return send(200, existing);
      this.#counter += 1;
      const delivery = {
        id: `01990000-0000-7000-8000-${this.#counter.toString(16).padStart(12, '0')}`,
        status: 'SCHEDULED',
        externalReference: String(body.externalReference),
        // Drive echoes the stops: the adapter must not read them.
        pickup: body.pickup,
        dropoff: body.dropoff,
      };
      this.deliveries.set(key, delivery);
      return send(201, delivery);
    }
    if (req.method === 'POST' && req.url === '/delivery/quotes') {
      // Drive's quoteBody is strict: a stop is its postcode with a point or an address.
      const stopOk = (stop: unknown) =>
        typeof stop === 'object' &&
        stop !== null &&
        Object.keys(stop).every((key) => key === 'postcode' || key === 'address') &&
        typeof (stop as { address?: unknown }).address === 'string';
      if (!stopOk(body.pickup) || !stopOk(body.dropoff)) {
        return send(400, { code: 'validation.failed' });
      }
      return send(200, {
        serviceArea: 'greater-brisbane',
        vehicle: 'car',
        distanceMetres: 8200,
        breakdown: { base: '700', distance: '550', coldChain: '0', scheduledDiscount: '0' },
        total: { amount: '1250', currency: String(market) === 'ZZ' ? 'JPY' : 'AUD' },
        tax: { amount: '114', currency: String(market) === 'ZZ' ? 'JPY' : 'AUD' },
        expiresAt: '2026-10-24T10:10:00.000Z',
        pickupEtaMinutes: body.mode === 'scheduled' ? null : 15,
        dropoffEtaMinutes: body.mode === 'scheduled' ? null : 37,
      });
    }
    const read = /^\/delivery\/deliveries\/([0-9a-f-]{36})$/.exec(req.url ?? '');
    if (req.method === 'GET' && read !== null) {
      const delivery = [...this.deliveries.values()].find((d) => d.id === read[1]);
      return delivery === undefined ? send(404, { error: 'not found' }) : send(200, delivery);
    }
    const ready = /^\/delivery\/deliveries\/([0-9a-f-]{36})\/ready$/.exec(req.url ?? '');
    if (req.method === 'POST' && ready !== null) {
      const delivery = [...this.deliveries.values()].find((d) => d.id === ready[1]);
      if (delivery === undefined) return send(404, { error: 'not found' });
      if (delivery.status === 'PICKED_UP') return send(409, { code: 'ready.too-late' });
      return send(200, {
        deliveryId: delivery.id,
        prepMinutes: null,
        readyBy: null,
        readyAt: '2026-10-24T10:00:00Z',
        changed: true,
      });
    }
    const cancel = /^\/delivery\/deliveries\/([0-9a-f-]{36})\/cancel$/.exec(req.url ?? '');
    if (req.method === 'POST' && cancel !== null && typeof body.reason === 'string') {
      const delivery = [...this.deliveries.values()].find((d) => d.id === cancel[1]);
      if (delivery === undefined) return send(404, { error: 'not found' });
      if (delivery.status === 'PICKED_UP') return send(409, { error: 'too late' });
      delivery.status = 'CANCELLED';
      return send(200, delivery);
    }
    send(404, { error: 'route' });
  }
}

/** The fixture's settings with the fake's URL (and any override) in place of the configured. */
class LocalDrivePolicy extends ConfigCarrierPolicy {
  constructor(
    private readonly baseUrl: () => string,
    private readonly override: Partial<RealTimeCarrierConfig> = {},
    secrets: {
      readonly 'api-key': Readonly<Record<string, string>>;
      readonly 'webhook-secret': Readonly<Record<string, string>>;
    } = { 'api-key': { AU: KEY, ZZ: KEY }, 'webhook-secret': { AU: SECRET, ZZ: SECRET } },
  ) {
    super(markets, new FixedServiceAreaReader(areas), courierKeys(secrets), () => true);
  }
  override config(marketId: MarketId): RealTimeCarrierConfig | null {
    const settings = super.config(marketId);
    return settings === null ? null : { ...settings, baseUrl: this.baseUrl(), ...this.override };
  }
}

describe.each([['AU'], ['ZZ']] as const)('MondapacDriveCarrier in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const configured = markets.get(market.marketId).shipping!.realTimeCarrier!;
  const drive = new FakeDrive();
  let clock: FixedClock;
  let slept: number[];
  let carrier: MondapacDriveCarrier;

  const build = (override: Partial<RealTimeCarrierConfig> = {}) => {
    const policy = new LocalDrivePolicy(() => drive.url, override);
    const http = new DriveHttpClient(new CircuitBreaker(clock), undefined, (ms) => {
      slept.push(ms);
      return Promise.resolve();
    });
    return new MondapacDriveCarrier(policy, http, clock);
  };

  const request: CarrierBookingRequest = {
    externalReference: '01990000-0000-7000-8000-0000000000a1',
    pickup: {
      contactName: 'Test Halal Butcher',
      contactPhone: '+61 7 3000 0000',
      addressLines: ['1 Shop Street', 'Sunnybank'],
      postcode: code === 'AU' ? '4109' : '1000001',
      locality: 'Sunnybank',
      region: null,
      location: null,
      notes: null,
    },
    dropoff: {
      contactName: 'Aisha Rahman',
      contactPhone: '0412345678',
      addressLines: ['12 Example Street', 'Sunnybank', 'QLD'],
      postcode: code === 'AU' ? '4109' : '1000002',
      locality: 'Sunnybank',
      region: code === 'AU' ? 'QLD' : null,
      location: null,
      notes: 'Leave at the door',
    },
    // Drive takes the size and temperature only; the count and the value stay here.
    parcel: {
      ...configured.parcel,
      itemCount: 3,
      declaredValue: { amount: 4500n, currency: code === 'ZZ' ? 'JPY' : 'AUD' },
    },
    method: configured.mode === 'scheduled' ? ('scheduled' as const) : ('instant' as const),
    mode: configured.mode,
    window: null,
  };

  beforeAll(() => drive.start());
  afterAll(() => drive.stop());
  beforeEach(() => {
    drive.seen.length = 0;
    drive.script.length = 0;
    drive.deliveries.clear();
    clock = new FixedClock(T0);
    slept = [];
    carrier = build();
  });

  const quote = {
    pickup: { postcode: request.pickup.postcode, locality: 'Sunnybank', region: null },
    dropoff: { postcode: request.dropoff.postcode, locality: null, region: null },
    parcel: request.parcel,
    method: configured.mode === 'scheduled' ? ('scheduled' as const) : ('instant' as const),
    mode: configured.mode,
  };

  it('quotes with the two postcodes only, reads the total, estimate and expiry, and refuses a bad total', async () => {
    drive.script.push({ status: 200, body: { total: { amount: '12.50', currency: 'AUD' } } });
    expect(await carrier.quote(market, quote)).toEqual({
      ok: false,
      error: { code: 'carrier.unavailable' },
    });
    drive.script.push({ status: 422, body: { code: 'address.not-found' } });
    expect(await carrier.quote(market, quote)).toEqual({
      ok: false,
      error: { code: 'carrier.refused' },
    });
    drive.seen.length = 0;
    expect(await carrier.quote(market, quote)).toEqual({
      ok: true,
      value: {
        price: { amount: 1250n, currency: code === 'ZZ' ? 'JPY' : 'AUD' },
        etaMinutes: configured.mode === 'scheduled' ? null : 37,
        expiresAt: Temporal.Instant.from('2026-10-24T10:10:00Z'),
      },
    });
    expect(drive.seen[0]).toMatchObject({
      method: 'POST',
      url: '/delivery/quotes',
      body: {
        pickup: { postcode: quote.pickup.postcode, address: quote.pickup.postcode },
        dropoff: { postcode: quote.dropoff.postcode, address: quote.dropoff.postcode },
        parcel: configured.parcel,
        mode: configured.mode,
      },
    });
  });

  it('sends the buyer window of a scheduled booking as UTC instants, and none otherwise', async () => {
    const start = Temporal.Instant.from('2026-10-26T01:00:00Z');
    const end = Temporal.Instant.from('2026-10-26T03:00:00Z');
    expect(
      (
        await carrier.book(market, {
          ...request,
          externalReference: '01990000-0000-7000-8000-0000000000a2',
          method: 'scheduled',
          mode: 'scheduled',
          window: { start, end },
        })
      ).ok,
    ).toBe(true);
    expect(drive.seen[0]!.body).toMatchObject({
      mode: 'scheduled',
      window: { start: '2026-10-26T01:00:00Z', end: '2026-10-26T03:00:00Z' },
    });

    drive.seen.length = 0;
    expect((await carrier.book(market, request)).ok).toBe(true);
    expect(drive.seen[0]!.body).not.toHaveProperty('window');
  });

  it('tells Drive what it knows of the order: ready, the buyer’s language and what was paid', async () => {
    expect((await carrier.book(market, request)).ok).toBe(true);
    for (const field of ['prepMinutes', 'checkoutFee', 'displayReference']) {
      expect(drive.seen[0]!.body).not.toHaveProperty(field);
    }
    expect(drive.seen[0]!.body.dropoff).not.toHaveProperty('language');

    drive.seen.length = 0;
    const told = {
      ...request,
      ready: true,
      dropoffLanguage: 'fa',
      buyerPaid: { amount: 0n, currency: 'AUD' },
      displayReference: 'MP-7K3D-9QXA-2',
    };
    expect((await carrier.book(market, told)).ok).toBe(true);
    expect(drive.seen[0]!.body).toMatchObject({
      prepMinutes: 0,
      checkoutFee: '0',
      displayReference: 'MP-7K3D-9QXA-2',
      dropoff: { language: 'fa' },
    });
    expect(drive.seen[0]!.body.pickup).not.toHaveProperty('language');

    drive.seen.length = 0;
    // A tag Drive refuses never costs the booking.
    for (const dropoffLanguage of ['english', 'en_US', 'zh-Hant-TW-x-long']) {
      expect((await carrier.book(market, { ...request, dropoffLanguage })).ok).toBe(true);
    }
    for (const seen of drive.seen) expect(seen.body.dropoff).not.toHaveProperty('language');

    drive.seen.length = 0;
    for (const displayReference of ['', 'x'.repeat(33), 'Ali Reza', 'MP/1']) {
      expect((await carrier.book(market, { ...request, displayReference })).ok).toBe(true);
    }
    for (const seen of drive.seen) expect(seen.body).not.toHaveProperty('displayReference');
  });

  it('reads a page of what Drive charged, and counts the lines it cannot read', async () => {
    const currency = code === 'ZZ' ? 'JPY' : 'AUD';
    const line = {
      id: '01990000-0000-7000-8000-0000000000f1',
      kind: 'credit',
      deliveryId: '01990000-0000-7000-8000-0000000000d1',
      externalReference: request.externalReference,
      amount: '-250',
      tax: '-20',
      currency,
      occurredAt: '2026-10-24T09:00:00Z',
      recordedAt: '2026-10-24T09:00:01Z',
      capped: true,
    };
    drive.script.push({
      status: 200,
      body: { lines: [line, { ...line, kind: 'toll-fee' }, 'x'], next: line.id },
    });
    const recordedFrom = Temporal.Instant.from('2026-10-24T08:00:00Z');
    const read = await carrier.charges(market, { recordedFrom, after: line.id });
    expect(read).toMatchObject({
      value: {
        lines: [{ externalRef: line.id, kind: 'credit', amount: { amount: -250n, currency } }],
        unreadable: 2,
        next: line.id,
      },
    });
    const url = new URL(drive.seen[0]!.url, drive.url);
    expect([drive.seen[0]!.method, url.pathname]).toEqual(['GET', '/billing/fee-lines']);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      limit: '100',
      recordedFrom: '2026-10-24T08:00:00Z',
      after: line.id,
    });

    drive.script.push({ status: 200, body: { lines: [], next: null } });
    expect(await carrier.charges(market, { recordedFrom: null, after: null })).toEqual(
      ok({ lines: [], unreadable: 0, next: null }),
    );
    expect(drive.seen[1]!.url).toBe('/billing/fee-lines?limit=100');
    for (const body of [{ next: null }, { lines: [], next: '../x' }, { lines: [] }]) {
      drive.script.push({ status: 200, body });
      expect(await carrier.charges(market, { recordedFrom: null, after: null })).toEqual(
        err({ code: 'carrier.unavailable' }),
      );
    }
  });

  it('reads a whole page of charges within the size an answer may have', () => {
    const uuid = '01990000-0000-7000-8000-0000000000f1';
    const line = {
      id: uuid,
      kind: 'cancellation-fee',
      deliveryId: uuid,
      externalReference: uuid,
      amount: '9999999999',
      tax: '9999999999',
      currency: 'AUD',
      occurredAt: '2026-10-24T09:00:00.000Z',
      recordedAt: '2026-10-24T09:00:00.000Z',
      capped: false,
    };
    const body = JSON.stringify({ lines: Array(CHARGES_PAGE).fill(line), next: uuid });
    expect(body.length).toBeLessThan(MAX_ANSWER_BYTES);
  });

  it('signals that the parcel is ready, and reads a late signal as a refusal', async () => {
    const booked = await carrier.book(market, request);
    if (!booked.ok) throw new Error('not booked');
    const reference = booked.value.carrierReference;
    drive.seen.length = 0;
    expect(await carrier.ready(market, reference)).toEqual(ok('recorded'));
    expect(drive.seen[0]).toMatchObject({
      method: 'POST',
      url: `/delivery/deliveries/${reference}/ready`,
    });

    [...drive.deliveries.values()][0]!.status = 'PICKED_UP';
    expect(await carrier.ready(market, reference)).toEqual(err({ code: 'carrier.refused' }));
    drive.script.push({ status: 200, body: { deliveryId: 'another' } });
    expect(await carrier.ready(market, reference)).toEqual(err({ code: 'carrier.unavailable' }));
    drive.seen.length = 0;
    expect(await carrier.ready(market, '../quotes')).toEqual(err({ code: 'carrier.refused' }));
    expect(drive.seen).toHaveLength(0);
  });

  it('keeps a quote for five minutes, so a repeated checkout asks Drive once', async () => {
    expect((await carrier.quote(market, quote)).ok).toBe(true);
    expect((await carrier.quote(market, quote)).ok).toBe(true);
    expect(drive.seen).toHaveLength(1);
    // Another pair of postcodes is its own quote.
    const other = {
      ...quote,
      dropoff: { postcode: code === 'AU' ? '4000' : '1000003', locality: null, region: null },
    };
    expect((await carrier.quote(market, other)).ok).toBe(true);
    expect(drive.seen).toHaveLength(2);
    clock.advance(Temporal.Duration.from({ milliseconds: QUOTE_CACHE_MS }));
    expect((await carrier.quote(market, quote)).ok).toBe(true);
    expect(drive.seen).toHaveLength(3);
  });

  it('retries a 429 on a booking but not on a quote, counts it towards the circuit, and drops an oversized answer', async () => {
    for (let n = 0; n < configured.maxAttempts; n += 1) drive.script.push({ status: 429 });
    expect(await carrier.book(market, request)).toEqual({
      ok: false,
      error: { code: 'carrier.unavailable' },
    });
    expect(drive.seen).toHaveLength(configured.maxAttempts);
    // A quote is not retried after a 429: checkout falls back to the flat fee at once.
    drive.script.push({ status: 429 });
    expect(await carrier.quote(market, quote)).toEqual({
      ok: false,
      error: { code: 'carrier.unavailable' },
    });
    expect(drive.seen).toHaveLength(configured.maxAttempts + 1);
    drive.script.push({
      status: 200,
      body: { total: { amount: '1250', currency: 'AUD' }, padding: 'x'.repeat(MAX_ANSWER_BYTES) },
    });
    expect(await carrier.quote(market, quote)).toEqual({
      ok: false,
      error: { code: 'carrier.unavailable' },
    });
  });

  it('books with the Market key and settings, without coordinates', async () => {
    const answer = await carrier.book(market, request);
    expect(answer).toEqual({
      ok: true,
      value: {
        carrierReference: expect.stringMatching(/^01990000-/) as unknown,
        carrierStatus: 'SCHEDULED',
        trackingUrl: null,
        price: null,
      },
    });
    expect(drive.seen).toHaveLength(1);
    const [call] = drive.seen;
    expect(call!.headers).toMatchObject({
      authorization: `Bearer ${KEY}`,
      'x-market-id': code,
      'content-type': 'application/json',
    });
    expect(call!.body).toEqual({
      externalReference: request.externalReference,
      pickup: {
        address: '1 Shop Street, Sunnybank',
        postcode: request.pickup.postcode,
        contactName: 'Test Halal Butcher',
        contactPhone: '+61 7 3000 0000',
      },
      dropoff: {
        address: '12 Example Street, Sunnybank, QLD',
        postcode: request.dropoff.postcode,
        contactName: 'Aisha Rahman',
        contactPhone: '0412345678',
        notes: 'Leave at the door',
      },
      parcel: configured.parcel,
      mode: configured.mode,
    });
  });

  it('books once per reference: a repeat answers the first delivery', async () => {
    const first = await carrier.book(market, request);
    const again = await carrier.book(market, request);
    expect(again).toEqual(first);
    expect(drive.deliveries.size).toBe(1);
  });

  it('never retries a refusal (4xx)', async () => {
    drive.script.push({ status: 422 });
    expect(await carrier.book(market, request)).toEqual({
      ok: false,
      error: { code: 'carrier.refused' },
    });
    expect(drive.seen).toHaveLength(1);
    expect(slept).toEqual([]);
  });

  it('retries a 5xx up to the configured attempts, with doubling backoff', async () => {
    for (let n = 0; n < configured.maxAttempts; n += 1) drive.script.push({ status: 503 });
    expect(await carrier.book(market, request)).toEqual({
      ok: false,
      error: { code: 'carrier.unavailable' },
    });
    expect(drive.seen).toHaveLength(configured.maxAttempts);
    expect(slept).toEqual(
      Array.from({ length: configured.maxAttempts - 1 }, (_v, n) => configured.backoffMs * 2 ** n),
    );

    drive.seen.length = 0;
    drive.script.push({ status: 502 });
    expect((await carrier.book(market, request)).ok).toBe(true);
    expect(drive.seen).toHaveLength(2);
  });

  it('answers unavailable when the key is refused after a try that may have booked, never after a 429', async () => {
    for (const status of [401, 403]) {
      drive.script.push({ status: 503 }, { status });
      expect(await carrier.book(market, request)).toEqual({
        ok: false,
        error: { code: 'carrier.unavailable' },
      });
    }
    drive.script.push({ status: 429 }, { status: 401 });
    expect(await carrier.book(market, request)).toEqual({
      ok: false,
      error: { code: 'carrier.unauthorized' },
    });
    // A refusal still says that nothing is booked: Drive would have answered the first booking.
    drive.script.push({ status: 503 }, { status: 422 });
    expect(await carrier.book(market, request)).toEqual({
      ok: false,
      error: { code: 'carrier.refused' },
    });
  });

  it('gives up an attempt after the timeout', async () => {
    carrier = build({ timeoutMs: 100, maxAttempts: 1 });
    drive.script.push('hang');
    expect(await carrier.book(market, request)).toEqual({
      ok: false,
      error: { code: 'carrier.unavailable' },
    });
  });

  it('opens the circuit after the threshold, then lets one trial through after the cooldown', async () => {
    const quote = {
      pickup: { postcode: request.pickup.postcode, locality: null, region: null },
      dropoff: { postcode: request.dropoff.postcode, locality: null, region: null },
      parcel: request.parcel,
      method: configured.mode === 'scheduled' ? ('scheduled' as const) : ('instant' as const),
      mode: configured.mode,
    };
    const { failureThreshold, cooldownSeconds } = configured.circuitBreaker;
    carrier = build({ maxAttempts: 1 });
    for (let n = 0; n < failureThreshold; n += 1) drive.script.push({ status: 500 });
    for (let n = 0; n < failureThreshold; n += 1) {
      expect((await carrier.book(market, request)).ok).toBe(false);
    }
    expect(drive.seen).toHaveLength(failureThreshold);
    // Open: fails fast, Drive sees nothing, so the answer says nothing was sent.
    expect(await carrier.book(market, request)).toEqual({
      ok: false,
      error: { code: 'carrier.not-sent' },
    });
    expect(drive.seen).toHaveLength(failureThreshold);
    // Each kind of call has its own circuit: quotes still go out while bookings fail fast.
    expect((await carrier.quote(market, quote)).ok).toBe(true);
    drive.seen.pop();
    clock.advance(Temporal.Duration.from({ seconds: cooldownSeconds }));
    expect((await carrier.book(market, request)).ok).toBe(true);
    expect((await carrier.book(market, request)).ok).toBe(true);
    expect(drive.seen).toHaveLength(failureThreshold + 2);
  });

  it('refuses an answer about another reference or without a delivery id', async () => {
    drive.script.push({
      status: 201,
      body: {
        id: '01990000-0000-7000-8000-0000000000ff',
        status: 'SCHEDULED',
        externalReference: '01990000-0000-7000-8000-0000000000a2',
      },
    });
    expect((await carrier.book(market, request)).ok).toBe(false);
    drive.script.push({ status: 201, body: { status: 'SCHEDULED' } });
    expect(await carrier.book(market, request)).toEqual({
      ok: false,
      error: { code: 'carrier.unavailable' },
    });
  });

  it('cancels with a reason, and refuses a malformed reference without a call', async () => {
    const booked = await carrier.book(market, request);
    const reference = booked.ok ? booked.value.carrierReference : '';
    expect(await carrier.cancel(market, reference)).toEqual({
      ok: true,
      value: { carrierStatus: 'CANCELLED' },
    });
    expect(drive.seen[1]).toMatchObject({
      url: `/delivery/deliveries/${reference}/cancel`,
      body: { reason: 'Cancelled by the marketplace' },
    });
    const calls = drive.seen.length;
    expect(await carrier.cancel(market, '../../admin')).toEqual({
      ok: false,
      error: { code: 'carrier.refused' },
    });
    expect(drive.seen).toHaveLength(calls);
  });

  it('sends nothing when the Market has no key or no webhook secret', async () => {
    const off = new MondapacDriveCarrier(
      new LocalDrivePolicy(
        () => drive.url,
        {},
        { 'api-key': { [code]: KEY }, 'webhook-secret': {} },
      ),
      new DriveHttpClient(new CircuitBreaker(clock)),
      clock,
    );
    expect(await off.book(market, request)).toEqual({
      ok: false,
      error: { code: 'carrier.not-configured' },
    });
    expect(drive.seen).toEqual([]);
  });

  it('declares what it carries from the Market settings, and is off without a key', () => {
    const capabilities = carrier.capabilities(market)!;
    expect(capabilities).toMatchObject({
      fleet: 'mondapac_drive',
      methods: ['instant', 'same_day', 'scheduled'],
      serviceAreas: configured.serviceAreas,
      outsideCityAreasOnly: false,
      temperatures: configured.temperatures ?? [configured.parcel.temperature],
      maxItems: null,
      maxOrderValue: null,
      idempotentBooking: true,
      supportsWindow: true,
    });
    const keyless = new MondapacDriveCarrier(
      new LocalDrivePolicy(() => drive.url, {}, { 'api-key': {}, 'webhook-secret': {} }),
      new DriveHttpClient(new CircuitBreaker(clock)),
      clock,
    );
    expect(keyless.capabilities(market)).toBeNull();
    expect(keyless.fleet).toBe('mondapac_drive');
  });

  it('never takes dangerous goods, also when a fleet entry of the Market forgets them', () => {
    expect(carrier.capabilities(market)!.prohibitedClasses).toEqual(['hazardous-materials']);
    const entry = {
      enabled: true,
      serviceAreas: [...configured.serviceAreas],
      outsideCityAreasOnly: false,
      methods: ['instant'],
      temperatures: ['ambient'],
      maxItemWeightGrams: null,
      maxItems: null,
      maxOrderValueMinor: null,
      prohibitedClasses: ['alcohol'],
    } as unknown as ReturnType<ConfigCarrierPolicy['fleetEntry']>;
    class ListedDrivePolicy extends LocalDrivePolicy {
      override fleetEntry() {
        return entry;
      }
    }
    const listed = new MondapacDriveCarrier(
      new ListedDrivePolicy(() => drive.url),
      new DriveHttpClient(new CircuitBreaker(clock)),
      clock,
    );
    expect(listed.capabilities(market)).toMatchObject({
      methods: ['instant'],
      prohibitedClasses: ['alcohol', 'hazardous-materials'],
    });
  });

  it('logs why Drive refused by its code alone, as a warning when the fault is ours', async () => {
    const info = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const warning = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const refuse = async (status: number, body: unknown) => {
        info.mockClear();
        warning.mockClear();
        drive.script.push({ status, body });
        expect((await carrier.quote(market, quote)).ok).toBe(false);
        return { info: info.mock.calls.flat(), warning: warning.mock.calls.flat() };
      };
      const entry = (status: number, code_: string) => ({
        msg: 'shipping.drive-refused',
        call: 'quote',
        status,
        code: code_,
        marketId: market.marketId,
      });
      expect(await refuse(422, { code: 'quote.no-vehicle' })).toEqual({
        info: [entry(422, 'quote.no-vehicle')],
        warning: [],
      });
      expect(await refuse(409, { code: 'quote.price-changed' })).toMatchObject({ warning: [] });
      for (const [status, code_] of [
        [400, 'validation.failed'],
        [401, 'access.unauthenticated'],
        [403, 'api.scope-missing'],
      ] as const) {
        expect(await refuse(status, { code: code_ })).toEqual({
          info: [],
          warning: [entry(status, code_)],
        });
      }
      // Anything that is not a code of Drive's stays out of the log.
      for (const body of [{ code: 'Aisha 0412345678' }, { message: 'x' }, null, 'text']) {
        expect(await refuse(422, body)).toEqual({ info: [], warning: [entry(422, 'unknown')] });
      }
    } finally {
      info.mockRestore();
      warning.mockRestore();
    }
  });

  it('asks again once the quote it kept is past Drive’s own expiry', async () => {
    const body = { total: { amount: '990', currency: 'AUD' }, expiresAt: '2026-10-24T10:01:00Z' };
    drive.script.push({ status: 200, body });
    await carrier.quote(market, quote);
    await carrier.quote(market, quote);
    expect(drive.seen).toHaveLength(1);
    clock.advance(Temporal.Duration.from({ seconds: 60 }));
    await carrier.quote(market, quote);
    expect(drive.seen).toHaveLength(2);
  });

  it('answers unauthorized to a 401 or 403 without retrying, on every call', async () => {
    for (const status of [401, 403]) {
      drive.seen.length = 0;
      drive.script.push({ status });
      expect(await carrier.book(market, request)).toEqual({
        ok: false,
        error: { code: 'carrier.unauthorized' },
      });
      drive.script.push({ status });
      expect(await carrier.cancel(market, '01990000-0000-7000-8000-000000000099')).toEqual({
        ok: false,
        error: { code: 'carrier.unauthorized' },
      });
      drive.script.push({ status });
      expect(await carrier.status(market, '01990000-0000-7000-8000-000000000099')).toEqual({
        ok: false,
        error: { code: 'carrier.unauthorized' },
      });
      expect(drive.seen).toHaveLength(3);
    }
  });

  it('reads the status of a delivery as the common status', async () => {
    const booked = await carrier.book(market, request);
    if (!booked.ok) throw new Error('book failed');
    expect(await carrier.status(market, booked.value.carrierReference)).toEqual({
      ok: true,
      value: { status: 'pending', carrierStatus: 'SCHEDULED' },
    });
    const delivery = [...drive.deliveries.values()][0]!;
    delivery.status = 'AT_DROPOFF';
    expect(await carrier.status(market, booked.value.carrierReference)).toEqual({
      ok: true,
      value: { status: 'picked_up', carrierStatus: 'AT_DROPOFF' },
    });
    delivery.status = 'TELEPORTED';
    expect((await carrier.status(market, booked.value.carrierReference)).ok).toBe(false);
    expect(await carrier.status(market, 'not-a-uuid')).toEqual({
      ok: false,
      error: { code: 'carrier.refused' },
    });
  });

  it('reads an estimate and an expiry of a quote when Drive gives them, and a tracking link', async () => {
    drive.script.push({
      status: 200,
      body: {
        total: { amount: '990', currency: 'AUD' },
        dropoffEtaMinutes: 45,
        expiresAt: '2026-10-24T10:15:00Z',
      },
    });
    const answer = await carrier.quote(market, quote);
    expect(answer).toEqual({
      ok: true,
      value: {
        price: { amount: 990n, currency: 'AUD' },
        etaMinutes: 45,
        expiresAt: Temporal.Instant.from('2026-10-24T10:15:00Z'),
      },
    });
    drive.script.push({
      status: 201,
      body: {
        id: '01990000-0000-7000-8000-0000000000e1',
        status: 'SCHEDULED',
        externalReference: request.externalReference,
        trackingUrl: 'https://track.drive.example/e1',
        quote: { total: { amount: '1130', currency: 'AUD' }, tax: { amount: '103' } },
      },
    });
    expect(await carrier.book(market, request)).toEqual({
      ok: true,
      value: {
        carrierReference: '01990000-0000-7000-8000-0000000000e1',
        carrierStatus: 'SCHEDULED',
        trackingUrl: 'https://track.drive.example/e1',
        price: { amount: 1130n, currency: 'AUD' },
      },
    });
  });

  it('keeps a booking whose price cannot be read, without a price', async () => {
    drive.script.push({
      status: 201,
      body: {
        id: '01990000-0000-7000-8000-0000000000e2',
        status: 'SCHEDULED',
        externalReference: request.externalReference,
        quote: { total: { amount: '11.30', currency: 'AUD' } },
      },
    });
    expect(await carrier.book(market, request)).toMatchObject({ ok: true, value: { price: null } });
  });
});

describe.each([['AU'], ['ZZ']] as const)('DriveWebhookSignature in market %s', (code) => {
  const clock = new FixedClock(T0);
  const signature = new DriveWebhookSignature(fixedWebhookSecrets({ [code]: SECRET }), clock);
  const now = Math.floor(T0.epochMilliseconds / 1000);
  const body = new TextEncoder().encode(`{"id":"x","marketId":"${code}"}`);
  const sign = (timestamp: number, payload: Uint8Array = body, secret = SECRET) =>
    createHmac('sha256', secret).update(`${timestamp}.`).update(payload).digest('hex');
  const verify = (timestamp: unknown, header: unknown, payload = body, market = code) =>
    signature.verify(market, payload, { timestamp, signature: header });

  it('passes a v1 HMAC of `<timestamp>.<raw body>` within the window', () => {
    expect(signature.configuredFor(code)).toBe(true);
    expect(verify(String(now), `v1=${sign(now)}`)).toBe(true);
    const edge = now - DRIVE_SIGNATURE_TOLERANCE_SECONDS;
    expect(verify(String(edge), `v1=${sign(edge)}`)).toBe(true);
    // During a secret rotation Drive sends one v1 per secret.
    expect(verify(String(now), `v1=${sign(now, body, 'old-secret')}, v1=${sign(now)}`)).toBe(true);
  });

  it.each([
    ['outside the replay window', () => [String(now - 301), `v1=${sign(now - 301)}`]],
    ['in the future', () => [String(now + 301), `v1=${sign(now + 301)}`]],
    ['under another secret', () => [String(now), `v1=${sign(now, body, 'other-secret')}`]],
    ['for another timestamp', () => [String(now), `v1=${sign(now - 1)}`]],
    ['without a v1', () => [String(now), `v0=${sign(now)}`]],
    ['with upper-case hex', () => [String(now), `v1=${sign(now).toUpperCase()}`]],
    ['with a malformed entry', () => [String(now), `v1=${sign(now)}=x`]],
    ['with a non-numeric timestamp', () => [`${now}.5`, `v1=${sign(now)}`]],
    [
      'with too many entries',
      () => [
        String(now),
        Array(5)
          .fill(`v1=${sign(now)}`)
          .join(','),
      ],
    ],
    ['with no headers', () => [undefined, undefined]],
  ])('refuses a signature %s', (_label, headers) => {
    const [timestamp, header] = headers();
    expect(verify(timestamp, header)).toBe(false);
  });

  it('refuses a changed body and a Market without a secret', () => {
    const changed = new TextEncoder().encode(`{"id":"y","marketId":"${code}"}`);
    expect(verify(String(now), `v1=${sign(now)}`, changed)).toBe(false);
    const other = code === 'AU' ? 'ZZ' : 'AU';
    expect(signature.configuredFor(other)).toBe(false);
    expect(verify(String(now), `v1=${sign(now)}`, body, other)).toBe(false);
  });
});

describe('CircuitBreaker', () => {
  it('opens after the threshold, half-opens after the cooldown, and closes on success', () => {
    const clock = new FixedClock(T0);
    const breaker = new CircuitBreaker(clock);
    const settings = { failureThreshold: 2, cooldownMs: 10_000 };
    breaker.failed('ZZ|x', settings);
    expect(breaker.state('ZZ|x')).toBe('closed');
    breaker.failed('ZZ|x', settings);
    expect(breaker.state('ZZ|x')).toBe('open');
    expect(breaker.allow('ZZ|x')).toBe(false);
    // Another key is not affected.
    expect(breaker.allow('AU|x')).toBe(true);
    clock.advance(Temporal.Duration.from({ seconds: 10 }));
    expect(breaker.state('ZZ|x')).toBe('half-open');
    expect(breaker.allow('ZZ|x')).toBe(true);
    // Only one trial at a time.
    expect(breaker.allow('ZZ|x')).toBe(false);
    // A failed trial opens it again at once.
    breaker.failed('ZZ|x', settings);
    expect(breaker.state('ZZ|x')).toBe('open');
    clock.advance(Temporal.Duration.from({ seconds: 10 }));
    expect(breaker.allow('ZZ|x')).toBe(true);
    breaker.succeeded('ZZ|x');
    expect(breaker.state('ZZ|x')).toBe('closed');
  });
});
