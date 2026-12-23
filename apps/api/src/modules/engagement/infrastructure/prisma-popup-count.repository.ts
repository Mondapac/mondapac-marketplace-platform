import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PopupCountRepository } from '../application/ports/popup-count.repository';
import {
  POPUP_DEVICES,
  type PopupDayRow,
  type PopupDevice,
  type PopupEvent,
} from '../domain/popup-count';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
/** A DATE column as Prisma takes it: midnight UTC of the calendar day. */
const toDay = (day: Temporal.PlainDate): Date =>
  new Date(Date.UTC(day.year, day.month - 1, day.day));
const isDevice = (value: string): value is PopupDevice =>
  (POPUP_DEVICES as readonly string[]).includes(value);

/**
 * {@link PopupCountRepository} on `engagement.popup_counts`, scoped by `marketId` in every key and
 * `where`. A count is created by its first event of the day and changed only by adding.
 */
export class PrismaPopupCountRepository implements PopupCountRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(
    market: MarketContext,
    day: Temporal.PlainDate,
    at: Temporal.Instant,
    event: Pick<PopupEvent, 'popupId' | 'device' | 'type'>,
  ): Promise<void> {
    const key = {
      marketId: market.marketId,
      popupId: event.popupId,
      day: toDay(day),
      device: event.device,
    };
    // One INSERT ... ON CONFLICT DO UPDATE: the counter is added to in the database, so two
    // requests at once lose no count.
    await this.prisma.tx(market).engagementPopupCount.upsert({
      where: { marketId: market.marketId, marketId_popupId_day_device: key },
      create: { ...key, tenantId: market.tenantId, [event.type]: 1, updatedAt: toDate(at) },
      update: { [event.type]: { increment: 1 }, updatedAt: toDate(at) },
    });
  }

  async byDay(
    market: MarketContext,
    popupIds: readonly Id<'StorefrontPopup'>[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ): Promise<PopupDayRow[]> {
    if (popupIds.length === 0) return [];
    const rows = await this.prisma.tx(market).engagementPopupCount.findMany({
      where: {
        marketId: market.marketId,
        popupId: { in: [...popupIds] },
        day: { gte: toDay(from), lte: toDay(to) },
      },
      select: { popupId: true, day: true, device: true, shown: true, used: true, closed: true },
      orderBy: [{ popupId: 'asc' }, { day: 'asc' }, { device: 'asc' }],
    });
    return rows.flatMap(({ day, device, ...row }) =>
      isDevice(device)
        ? [{ ...row, device, day: Temporal.PlainDate.from(day.toISOString().slice(0, 10)) }]
        : [],
    );
  }

  async purgeBefore(market: MarketContext, day: Temporal.PlainDate): Promise<number> {
    const { count } = await this.prisma.tx(market).engagementPopupCount.deleteMany({
      where: { marketId: market.marketId, day: { lt: toDay(day) } },
    });
    return count;
  }
}
