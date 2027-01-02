import { Logger } from '@nestjs/common';
import { err, money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, PendingEvent, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { fixedDeliveryLimits } from '../../../../test/support/dated-limits-fake';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  ListRegistry,
  MemoryBookings,
  MemoryFleetLedger,
} from '../../../../test/support/shipping-fakes';
import { expectSystemOnly, openGate } from '../../../../test/support/system-only-denial';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import { newBooking } from '../domain/carrier-booking';
import type { ReportedCharge } from '../domain/carrier-charge';
import { CHARGES_OVERLAP, MAX_CHARGE_PAGES, RECHECK_BACK } from './carrier-charge-flow';
import { receiveCarrierWebhook } from './carrier-flow';
import type { CarrierChargesPage, CarrierFailure, CarrierGateway } from './ports/carrier-gateway';
import type { ShippingDependencies } from './shipping-dependencies';
import { CollectCarrierCharges } from './use-cases/collect-carrier-charges.use-case';

// What Drive says it charged: the webhook and the catch-up job end in one rule, each line stored
// once, an admin told once when the lines pass the buyer's quote by more than the cap.

const T0 = Temporal.Instant.from('2026-10-24T10:00:00Z');
const at = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const id = <T extends string>(n: number) => at(n) as Id<T>;
const DELIVERY = at(0xd1);
const SELLER_ORDER = id<'SellerOrder'>(0x5a);

describe.each(TEST_MARKETS)("a courier's own charges in market %s", (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const minor = (amount: number) => money(BigInt(amount), currency);
  let clock: FixedClock;
  let bookings: MemoryBookings;
  let ledger: MemoryFleetLedger;
  let written: PendingEvent[];
  let deps: ShippingDependencies;
  let warned: Record<string, unknown>[];
  let asked: { recordedFrom: string | null; after: string | null }[];
  let pages: Result<CarrierChargesPage, CarrierFailure>[];
  let reachable: boolean;

  const line = (n: number, amount: number, over: Partial<ReportedCharge> = {}): ReportedCharge => ({
    externalRef: at(0xf00 + n),
    kind: amount < 0 ? 'credit' : 'delivery-fee',
    amount: minor(amount),
    tax: minor(0),
    capped: false,
    occurredAt: T0,
    recordedAt: T0.add({ minutes: n }),
    deliveryId: DELIVERY,
    externalReference: SELLER_ORDER,
    ...over,
  });
  const page = (lines: readonly ReportedCharge[], next: string | null = null, unreadable = 0) =>
    ok({ lines, next, unreadable });
  const collect = (recheck = false) =>
    new CollectCarrierCharges(openGate(), deps).execute(system, { recheck });
  const book = (chargedQuote: number | null = 1000) =>
    bookings.insert(
      market,
      newBooking({
        id: id<'CarrierBooking'>(0xb1),
        sellerOrderId: SELLER_ORDER,
        orderId: id<'Order'>(0x0a),
        sellerId: id<'Seller'>(0x51),
        fleet: 'mondapac_drive',
        carrierReference: DELIVERY,
        carrierStatus: 'SCHEDULED',
        chargedQuote: chargedQuote === null ? null : minor(chargedQuote),
        now: T0,
      }),
    );
  let event = 0;
  const webhook = (charge: ReportedCharge, total?: { amount: number; lines: number }) => {
    event += 1;
    const body = {
      id: at(0xe000 + event),
      type: 'delivery.fee-line-recorded',
      occurredAt: T0.toString(),
      marketId: code,
      data: {
        deliveryId: charge.deliveryId,
        externalReference: charge.externalReference,
        feeLine: {
          id: charge.externalRef,
          kind: charge.kind,
          amount: charge.amount.amount.toString(),
          tax: charge.tax.amount.toString(),
          currency: charge.amount.currency,
          occurredAt: charge.occurredAt.toString(),
          recordedAt: charge.recordedAt.toString(),
          capped: charge.capped,
        },
        ...(total === undefined
          ? {}
          : {
              deliveryTotal: {
                amount: String(total.amount),
                tax: '0',
                currency: charge.amount.currency,
                lines: total.lines,
              },
            }),
      },
    };
    return {
      payload: new TextEncoder().encode(JSON.stringify(body)),
      timestamp: '1',
      signature: 'ok',
    };
  };
  const receive = (input: ReturnType<typeof webhook>) => receiveCarrierWebhook(deps, system, input);
  const warnings = () => warned.map(({ msg }) => msg);

  beforeEach(() => {
    clock = new FixedClock(T0.add({ hours: 1 }));
    bookings = new MemoryBookings();
    ledger = new MemoryFleetLedger();
    written = [];
    warned = [];
    asked = [];
    pages = [];
    reachable = true;
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((entry: unknown) => {
      warned.push(entry as Record<string, unknown>);
    });
    const drive = {
      fleet: 'mondapac_drive',
      reachable: () => reachable,
      charges: (
        _market: unknown,
        from: { recordedFrom: Temporal.Instant | null; after: string | null },
      ) => {
        asked.push({ recordedFrom: from.recordedFrom?.toString() ?? null, after: from.after });
        return Promise.resolve(pages.shift() ?? page([]));
      },
    } as unknown as CarrierGateway;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      policy: { currency: () => currency },
      limits: fixedDeliveryLimits({ fallbackCapMinor: 300 }),
      clock,
      ids: new SequenceIdGenerator(clock),
      outbox: {
        append: (_context: unknown, events: readonly PendingEvent[]) => {
          written.push(...events);
          return Promise.resolve();
        },
      },
      bookings,
      ledger,
      fleets: new ListRegistry([{ fleet: 'zoom2u' } as unknown as CarrierGateway, drive]),
      webhookSignature: {
        configuredFor: () => true,
        verify: (_market: unknown, _payload: unknown, head: { signature: unknown }) =>
          head.signature === 'ok',
      },
      securityEvents: { record: () => Promise.resolve() },
    } as unknown as ShippingDependencies;
  });
  afterEach(() => jest.restoreAllMocks());

  describe('by webhook', () => {
    it('stores a line once, by its event and by its own id', async () => {
      await book();
      const first = webhook(line(1, 1000), { amount: 1000, lines: 1 });
      expect(await receive(first)).toEqual(ok('applied'));
      expect(await receive(first)).toEqual(ok('duplicate'));
      expect(await receive(webhook(line(1, 1000)))).toEqual(ok('unchanged'));
      expect(ledger.charges).toHaveLength(1);
      expect(ledger.charges[0]).toMatchObject({ bookingId: id(0xb1), sellerOrderId: SELLER_ORDER });
      expect(ledger.fees).toEqual([]);
      expect(written).toEqual([]);
      expect(warned).toEqual([]);
    });

    it('tells an admin once when the lines pass the quote by more than the cap', async () => {
      await book();
      await receive(webhook(line(1, 1000)));
      await receive(webhook(line(2, 300, { kind: 'waiting-fee' })));
      // Exactly the cap is within it.
      expect(written).toEqual([]);
      await receive(webhook(line(3, 1, { kind: 'waiting-fee' })));
      await receive(webhook(line(4, 900, { kind: 'cancellation-fee' })));
      expect(written).toMatchObject([
        {
          type: 'shipping.delivery-charged-over-cap.v1',
          aggregateVersion: 1,
          payload: { orderId: id(0x0a), sellerOrderId: SELLER_ORDER, sellerId: id(0x51) },
        },
      ]);
    });

    it('does not tell again what a fallback to this courier told already', async () => {
      await book();
      ledger.fallbacks.set(`${market.marketId}|${SELLER_ORDER}`, {
        sellerOrderId: SELLER_ORDER,
        chargedFleet: 'uber_direct',
        bookedFleet: 'mondapac_drive',
        chargedQuote: minor(1000),
        bookedPrice: minor(1900),
        difference: minor(900),
        capMinor: 300,
        overCap: true,
        recordedAt: T0,
      });
      await receive(webhook(line(1, 1900)));
      expect(written).toEqual([]);
      expect(ledger.charges).toHaveLength(1);
    });

    it('stores the charge of a booking without a quote and compares nothing', async () => {
      await book(null);
      expect(await receive(webhook(line(1, 9000)))).toEqual(ok('applied'));
      expect(written).toEqual([]);
    });

    it('takes the charge of a booking an admin replaced', async () => {
      await book();
      await bookings.supersede(market, id<'CarrierBooking'>(0xb1));
      expect(await receive(webhook(line(1, 400, { kind: 'cancellation-fee' })))).toEqual(
        ok('applied'),
      );
    });

    it("warns when the lines held do not add up to the courier's total", async () => {
      await book();
      await receive(webhook(line(2, 200, { kind: 'waiting-fee' }), { amount: 1200, lines: 2 }));
      expect(warned).toMatchObject([
        { msg: 'shipping.carrier-charges-differ', ours: '200', theirs: '1200', ourLines: 1 },
      ]);
      // The earlier line arrives late: its total is up to itself, so nothing differs.
      await receive(webhook(line(1, 1000), { amount: 1000, lines: 1 }));
      expect(warned).toHaveLength(1);
    });

    it('refuses an unknown delivery, another order, another currency and a bad signature', async () => {
      expect(await receive(webhook(line(1, 1000)))).toEqual(
        err({ code: 'shipping.carrier-delivery-not-found' }),
      );
      await book();
      expect(
        await receive(webhook(line(1, 1000, { externalReference: id<'SellerOrder'>(0x99) }))),
      ).toEqual(err({ code: 'shipping.event-refused' }));
      expect(
        await receive(
          webhook(line(1, 1000, { amount: money(1000n, 'EUR'), tax: money(0n, 'EUR') })),
        ),
      ).toEqual(err({ code: 'shipping.event-refused' }));
      expect(await receive({ ...webhook(line(1, 1000)), signature: 'no' })).toEqual(
        err({ code: 'shipping.signature-invalid' }),
      );
      expect(ledger.charges).toEqual([]);
    });

    it('asks Drive to send it again while the cap cannot be read', async () => {
      await book();
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      deps = { ...deps, limits: { inForce: () => Promise.reject(new Error('down')) } };
      expect(await receive(webhook(line(1, 1000)))).toEqual(
        err({ code: 'shipping.webhook-unavailable' }),
      );
      expect(ledger.charges).toEqual([]);
    });
  });

  describe('by the catch-up job', () => {
    it('reads page after page and stores only the lines no webhook brought', async () => {
      await book();
      await receive(webhook(line(1, 1000)));
      pages = [
        page([line(1, 1000), line(2, 200, { kind: 'waiting-fee' })], at(0xf02)),
        page([line(3, -100)]),
      ];
      expect(await collect()).toEqual(ok({ fleets: 1, read: 3, recorded: 2, skipped: 0 }));
      expect(asked).toEqual([
        { recordedFrom: null, after: null },
        { recordedFrom: null, after: at(0xf02) },
      ]);
      expect(ledger.charges).toHaveLength(3);

      // The next run starts ten minutes before the last line read, and finds nothing new.
      pages = [page([line(2, 200, { kind: 'waiting-fee' }), line(3, -100)])];
      expect(await collect()).toEqual(ok({ fleets: 1, read: 2, recorded: 0, skipped: 0 }));
      expect(asked[2]!.recordedFrom).toBe(
        T0.add({ minutes: 3 }).subtract(CHARGES_OVERLAP).toString(),
      );
    });

    it('is not led past a lost line by the webhook of a later one', async () => {
      await book();
      pages = [page([line(1, 1000)])];
      await collect();
      await receive(webhook(line(50, 100, { kind: 'waiting-fee' })));
      pages = [page([line(1, 1000), line(20, 50, { kind: 'waiting-fee' }), line(50, 100)])];
      expect(await collect()).toMatchObject({ value: { recorded: 1 } });
      expect(asked[1]!.recordedFrom).toBe(
        T0.add({ minutes: 1 }).subtract(CHARGES_OVERLAP).toString(),
      );
    });

    it('leaves out unreadable lines, unknown deliveries and another currency, and says so', async () => {
      await book();
      pages = [
        page(
          [
            line(1, 1000, { deliveryId: at(0xd9) }),
            line(2, 1000, { externalReference: id<'SellerOrder'>(0x99) }),
            line(3, 1000, { amount: money(1000n, 'EUR') }),
            line(4, 1000),
          ],
          null,
          2,
        ),
      ];
      expect(await collect()).toEqual(ok({ fleets: 1, read: 6, recorded: 1, skipped: 5 }));
      expect(warnings()).toEqual([
        'shipping.carrier-charges-unreadable',
        'shipping.carrier-charge-unknown-delivery',
        'shipping.carrier-charge-unknown-delivery',
        'shipping.carrier-charge-currency',
      ]);
    });

    it('keeps its place when Drive stops answering, and fails the run', async () => {
      await book();
      pages = [page([line(1, 1000)], at(0xf01)), err({ code: 'carrier.unavailable' })];
      expect(await collect()).toEqual(err({ code: 'shipping.carrier-unavailable' }));
      expect(ledger.charges).toHaveLength(1);
      expect(ledger.readUntil.get(`${market.marketId}|mondapac_drive`)).toEqual(
        T0.add({ minutes: 1 }),
      );
      pages = [err({ code: 'carrier.unavailable' })];
      await collect();
      expect(asked.at(-1)!.recordedFrom).not.toBeNull();
    });

    it("never notes a place past now, whatever the courier's clock says", async () => {
      await book();
      pages = [page([line(1, 1000, { recordedAt: T0.add({ hours: 900 }) })])];
      await collect();
      expect(ledger.readUntil.get(`${market.marketId}|mondapac_drive`)).toEqual(clock.now());
    });

    it('stops after its pages, and the next run goes on', async () => {
      await book();
      pages = Array.from({ length: MAX_CHARGE_PAGES + 1 }, (_, n) =>
        page([line(n + 1, 10)], at(0xf00 + n + 1)),
      );
      expect(await collect()).toMatchObject({ ok: true });
      expect(asked).toHaveLength(MAX_CHARGE_PAGES);
      expect(warnings()).toEqual(['shipping.carrier-charges-more']);
    });

    it('finds a charge again whose booking was stored hours later', async () => {
      const lost = line(1, 1600);
      pages = [page([lost, line(40, 10, { deliveryId: at(0xd9) })])];
      expect(await collect()).toMatchObject({ value: { recorded: 0, skipped: 2 } });
      const place = ledger.readUntil.get(`${market.marketId}|mondapac_drive`);
      expect(place).toEqual(T0.add({ minutes: 40 }));
      await book();
      clock.advance(Temporal.Duration.from({ hours: 12 }));
      pages = [page([lost, line(600, 0)])];
      expect(await collect(true)).toMatchObject({ value: { recorded: 2 } });
      expect(asked.at(-1)!.recordedFrom).toBe(clock.now().subtract(RECHECK_BACK).toString());
      expect(written).toHaveLength(1);
      // The recheck does not move the place of the other job.
      expect(ledger.readUntil.get(`${market.marketId}|mondapac_drive`)).toEqual(place);
    });

    it('asks no courier without keys, and admits only the system actor', async () => {
      reachable = false;
      expect(await collect()).toEqual(ok({ fleets: 0, read: 0, recorded: 0, skipped: 0 }));
      expect(asked).toEqual([]);
      await expectSystemOnly(code, (context) =>
        new CollectCarrierCharges(openGate(), deps).execute(context, { recheck: false }),
      );
    });
  });
});
