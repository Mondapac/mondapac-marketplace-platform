import { money, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CarrierBookingRepository,
  OpenAttempt,
} from '../application/ports/carrier-booking.repository';
import type { CarrierBooking, CarrierProgress } from '../domain/carrier-booking';
import type { DeliveryDelay, ProofMethod } from '../domain/delivery-delay';
import type { CarrierProgressRecord } from '../domain/carrier-progress';
import type { FleetCode } from '../domain/fleet';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface DelayColumns {
  readonly dueAt: Date | null;
  readonly estimatedArrivalAt: Date | null;
  readonly lateMinutes: number | null;
  readonly delayedAt: Date | null;
}

/** The four columns are set together (CHECK). */
const toDelay = (row: DelayColumns): DeliveryDelay | null =>
  row.dueAt === null ||
  row.estimatedArrivalAt === null ||
  row.lateMinutes === null ||
  row.delayedAt === null
    ? null
    : {
        dueAt: toInstant(row.dueAt),
        estimatedArrivalAt: toInstant(row.estimatedArrivalAt),
        lateMinutes: row.lateMinutes,
        reportedAt: toInstant(row.delayedAt),
      };

const delayColumns = (delay: DeliveryDelay | null): DelayColumns => ({
  dueAt: delay === null ? null : toDate(delay.dueAt),
  estimatedArrivalAt: delay === null ? null : toDate(delay.estimatedArrivalAt),
  lateMinutes: delay?.lateMinutes ?? null,
  delayedAt: delay === null ? null : toDate(delay.reportedAt),
});

const proofColumns = ({ proof }: CarrierBooking) => ({
  proofMethod: proof?.method ?? null,
  proofAttempt: proof?.attempt ?? null,
  proofTemperatureC: proof?.temperatureCelsius ?? null,
});

interface Row extends DelayColumns {
  readonly id: string;
  readonly sellerOrderId: string;
  readonly orderId: string;
  readonly sellerId: string;
  readonly fleet: string;
  readonly carrierReference: string;
  readonly progress: string;
  readonly carrierStatus: string;
  readonly carrierStatusAt: Date | null;
  readonly version: number;
  readonly trackingUrl: string | null;
  readonly podRecordedAt: Date | null;
  readonly polledAt: Date | null;
  readonly pickedUpAt: Date | null;
  readonly deliveredAt: Date | null;
  readonly proofMethod: string | null;
  readonly proofAttempt: number | null;
  readonly proofTemperatureC: { toNumber(): number } | null;
  readonly chargedQuote: bigint | null;
  readonly chargedQuoteCurrency: string | null;
  readonly chargesOverCapAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const toBooking = (row: Row): CarrierBooking => ({
  id: row.id as Id<'CarrierBooking'>,
  sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
  orderId: row.orderId as Id<'Order'>,
  sellerId: row.sellerId as Id<'Seller'>,
  // The CHECKs hold both to their closed lists.
  fleet: row.fleet as FleetCode,
  carrierReference: row.carrierReference,
  progress: row.progress as CarrierProgress,
  carrierStatus: row.carrierStatus,
  statusAt: row.carrierStatusAt === null ? null : toInstant(row.carrierStatusAt),
  version: row.version,
  trackingUrl: row.trackingUrl,
  podRecordedAt: row.podRecordedAt === null ? null : toInstant(row.podRecordedAt),
  polledAt: row.polledAt === null ? null : toInstant(row.polledAt),
  pickedUpAt: row.pickedUpAt === null ? null : toInstant(row.pickedUpAt),
  deliveredAt: row.deliveredAt === null ? null : toInstant(row.deliveredAt),
  delay: toDelay(row),
  proof:
    row.proofAttempt === null
      ? null
      : {
          method: row.proofMethod as ProofMethod | null,
          attempt: row.proofAttempt,
          temperatureCelsius: row.proofTemperatureC?.toNumber() ?? null,
        },
  chargedQuote:
    row.chargedQuote === null || row.chargedQuoteCurrency === null
      ? null
      : money(row.chargedQuote, row.chargedQuoteCurrency),
  chargesOverCapAt: row.chargesOverCapAt === null ? null : toInstant(row.chargesOverCapAt),
  createdAt: toInstant(row.createdAt),
  updatedAt: toInstant(row.updatedAt),
});

/**
 * {@link CarrierBookingRepository} on `shipping.carrier_bookings` and `shipping.carrier_events`,
 * scoped by `marketId` in every `where`.
 */
export class PrismaCarrierBookingRepository implements CarrierBookingRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findBySellerOrder(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const row = await this.prisma.tx(market).shippingCarrierBooking.findFirst({
      where: { marketId: market.marketId, sellerOrderId, supersededAt: null },
    });
    return row === null ? null : toBooking(row);
  }

  async progressOfSellerOrders(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<CarrierProgressRecord[]> {
    if (sellerOrderIds.length === 0) return [];
    // ONE read on the unique (market_id, seller_order_id) index; only these columns (never
    // the carrier reference or the tracking link).
    const rows = await this.prisma.tx(market).shippingCarrierBooking.findMany({
      where: {
        marketId: market.marketId,
        sellerOrderId: { in: [...sellerOrderIds] },
        supersededAt: null,
      },
      select: {
        sellerOrderId: true,
        sellerId: true,
        fleet: true,
        progress: true,
        carrierStatus: true,
        updatedAt: true,
        podRecordedAt: true,
        dueAt: true,
        estimatedArrivalAt: true,
        lateMinutes: true,
        delayedAt: true,
      },
    });
    return rows.map((row) => ({
      sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
      sellerId: row.sellerId as Id<'Seller'>,
      // The CHECKs hold both to their closed lists.
      fleet: row.fleet as FleetCode,
      progress: row.progress as CarrierProgress,
      carrierStatus: row.carrierStatus,
      updatedAt: toInstant(row.updatedAt),
      podRecordedAt: row.podRecordedAt === null ? null : toInstant(row.podRecordedAt),
      delay: toDelay(row),
    }));
  }

  async fleetsHeld(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const rows = await this.prisma.tx(market).shippingCarrierBooking.findMany({
      where: { marketId: market.marketId, sellerOrderId },
      select: { fleet: true },
    });
    return [...new Set(rows.map((row) => row.fleet as FleetCode))];
  }

  async supersede(market: MarketContext, bookingId: Id<'CarrierBooking'>, at: Temporal.Instant) {
    const updated = await this.prisma.tx(market).shippingCarrierBooking.updateMany({
      where: { marketId: market.marketId, id: bookingId, supersededAt: null },
      data: { supersededAt: toDate(at) },
    });
    return updated.count === 1 ? ('superseded' as const) : ('stale' as const);
  }

  async findByCarrierReference(market: MarketContext, fleet: FleetCode, carrierReference: string) {
    const row = await this.prisma.tx(market).shippingCarrierBooking.findFirst({
      where: { marketId: market.marketId, fleet, carrierReference, supersededAt: null },
    });
    return row === null ? null : toBooking(row);
  }

  async findChargeable(market: MarketContext, fleet: FleetCode, carrierReference: string) {
    const row = await this.prisma.tx(market).shippingCarrierBooking.findFirst({
      where: { marketId: market.marketId, fleet, carrierReference },
    });
    return row === null ? null : toBooking(row);
  }

  async fleetBoardData(market: MarketContext, since: Temporal.Instant) {
    const tx = this.prisma.tx(market);
    const select = {
      fleet: true,
      progress: true,
      createdAt: true,
      updatedAt: true,
      polledAt: true,
      deliveredAt: true,
    } as const;
    const [open, recent, webhooks, polls] = await Promise.all([
      // Every open booking, whatever its age: a cap must never drop the oldest of them.
      tx.shippingCarrierBooking.findMany({
        where: {
          marketId: market.marketId,
          supersededAt: null,
          progress: { in: ['booked', 'picked-up'] },
        },
        select,
        take: 20_000,
      }),
      // The others that changed in the period (a change is never before the creation).
      tx.shippingCarrierBooking.findMany({
        where: {
          marketId: market.marketId,
          supersededAt: null,
          progress: { notIn: ['booked', 'picked-up'] },
          updatedAt: { gte: toDate(since) },
        },
        select,
        orderBy: { updatedAt: 'desc' },
        take: 20_000,
      }),
      tx.shippingCarrierEvent.groupBy({
        by: ['carrier'],
        where: { marketId: market.marketId },
        _max: { receivedAt: true },
      }),
      tx.shippingCarrierBooking.groupBy({
        by: ['fleet'],
        where: { marketId: market.marketId, supersededAt: null, polledAt: { not: null } },
        _max: { polledAt: true },
      }),
    ]);
    return {
      bookings: [...open, ...recent].map((row) => ({
        // The CHECKs hold both to their closed lists.
        fleet: row.fleet as FleetCode,
        progress: row.progress as CarrierProgress,
        createdAt: toInstant(row.createdAt),
        updatedAt: toInstant(row.updatedAt),
        polledAt: row.polledAt === null ? null : toInstant(row.polledAt),
        deliveredAt: row.deliveredAt === null ? null : toInstant(row.deliveredAt),
      })),
      feed: {
        lastWebhookAt: new Map(
          webhooks.flatMap((row) =>
            row._max.receivedAt === null ? [] : [[row.carrier, toInstant(row._max.receivedAt)]],
          ),
        ),
        lastPollAt: new Map(
          polls.flatMap((row) =>
            row._max.polledAt === null || row._max.polledAt === undefined
              ? []
              : [[row.fleet, toInstant(row._max.polledAt)]],
          ),
        ),
      },
    };
  }

  async listOpen(market: MarketContext, fleet: FleetCode, limit: number) {
    const rows = await this.prisma.tx(market).shippingCarrierBooking.findMany({
      where: {
        marketId: market.marketId,
        fleet,
        supersededAt: null,
        progress: { in: ['booked', 'picked-up'] },
      },
      orderBy: [{ polledAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
      take: limit,
    });
    return rows.map(toBooking);
  }

  async markPolled(market: MarketContext, bookingId: Id<'CarrierBooking'>, at: Temporal.Instant) {
    await this.prisma.tx(market).shippingCarrierBooking.updateMany({
      where: { marketId: market.marketId, id: bookingId },
      data: { polledAt: toDate(at) },
    });
  }

  async insert(market: MarketContext, booking: CarrierBooking): Promise<'inserted' | 'exists'> {
    const created = await this.prisma.tx(market).shippingCarrierBooking.createMany({
      data: [
        {
          id: booking.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerOrderId: booking.sellerOrderId,
          orderId: booking.orderId,
          sellerId: booking.sellerId,
          fleet: booking.fleet,
          carrierReference: booking.carrierReference,
          progress: booking.progress,
          carrierStatus: booking.carrierStatus,
          carrierStatusAt: booking.statusAt === null ? null : toDate(booking.statusAt),
          version: booking.version,
          trackingUrl: booking.trackingUrl,
          podRecordedAt: booking.podRecordedAt === null ? null : toDate(booking.podRecordedAt),
          polledAt: booking.polledAt === null ? null : toDate(booking.polledAt),
          pickedUpAt: booking.pickedUpAt === null ? null : toDate(booking.pickedUpAt),
          deliveredAt: booking.deliveredAt === null ? null : toDate(booking.deliveredAt),
          ...delayColumns(booking.delay),
          ...proofColumns(booking),
          // Written once, here: no later save changes the quote the buyer was charged for.
          chargedQuote: booking.chargedQuote?.amount ?? null,
          chargedQuoteCurrency: booking.chargedQuote?.currency ?? null,
          createdAt: toDate(booking.createdAt),
          updatedAt: toDate(booking.updatedAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1 ? 'inserted' : 'exists';
  }

  async save(
    market: MarketContext,
    booking: CarrierBooking,
    expectedVersion: number,
  ): Promise<'saved' | 'conflict'> {
    const updated = await this.prisma.tx(market).shippingCarrierBooking.updateMany({
      where: {
        marketId: market.marketId,
        id: booking.id,
        version: expectedVersion,
        supersededAt: null,
      },
      data: {
        progress: booking.progress,
        carrierStatus: booking.carrierStatus,
        carrierStatusAt: booking.statusAt === null ? null : toDate(booking.statusAt),
        version: booking.version,
        podRecordedAt: booking.podRecordedAt === null ? null : toDate(booking.podRecordedAt),
        pickedUpAt: booking.pickedUpAt === null ? null : toDate(booking.pickedUpAt),
        deliveredAt: booking.deliveredAt === null ? null : toDate(booking.deliveredAt),
        ...delayColumns(booking.delay),
        ...proofColumns(booking),
        updatedAt: toDate(booking.updatedAt),
      },
    });
    return updated.count === 1 ? 'saved' : 'conflict';
  }

  async recordEvent(
    market: MarketContext,
    event: {
      readonly eventId: string;
      readonly carrier: string;
      readonly receivedAt: Temporal.Instant;
    },
  ): Promise<'recorded' | 'duplicate'> {
    const created = await this.prisma.tx(market).shippingCarrierEvent.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          carrier: event.carrier,
          eventId: event.eventId,
          receivedAt: toDate(event.receivedAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1 ? 'recorded' : 'duplicate';
  }

  async findAttempt(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const row = await this.prisma.tx(market).shippingFleetBookingAttempt.findFirst({
      where: { marketId: market.marketId, sellerOrderId },
    });
    return row === null ? null : (row.fleet as FleetCode);
  }

  async openAttempt(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const row = await this.prisma.tx(market).shippingFleetBookingAttempt.findFirst({
      where: { marketId: market.marketId, sellerOrderId },
    });
    return row === null ? null : { fleet: row.fleet as FleetCode, at: toInstant(row.attemptedAt) };
  }

  async forgetAttempt(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    { fleet, at }: OpenAttempt,
  ) {
    const gone = await this.prisma.tx(market).shippingFleetBookingAttempt.deleteMany({
      where: { marketId: market.marketId, sellerOrderId, fleet, attemptedAt: toDate(at) },
    });
    return gone.count === 1;
  }

  async markAttempt(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    fleet: FleetCode,
    at: Temporal.Instant,
  ) {
    await this.prisma.tx(market).shippingFleetBookingAttempt.upsert({
      where: {
        marketId: market.marketId,
        marketId_sellerOrderId: { marketId: market.marketId, sellerOrderId },
      },
      create: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerOrderId,
        fleet,
        attemptedAt: toDate(at),
      },
      update: { fleet, attemptedAt: toDate(at) },
    });
  }

  async clearAttempt(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    await this.prisma.tx(market).shippingFleetBookingAttempt.deleteMany({
      where: { marketId: market.marketId, sellerOrderId },
    });
  }
}
