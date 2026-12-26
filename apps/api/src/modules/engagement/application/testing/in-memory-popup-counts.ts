import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { Temporal as T } from '@mondapac/shared-kernel';
import type { PopupDayRow, PopupDevice, PopupEvent } from '../../domain/popup-count';
import type { LivePopupVersion } from '../ports/live-popup';
import type { PopupCountRepository } from '../ports/popup-count.repository';

/** One stored popup count, as the primary key keeps it. */
export interface InMemoryPopupCount {
  readonly marketId: string;
  readonly popupId: string;
  readonly day: string;
  readonly device: PopupDevice;
  shown: number;
  used: number;
  closed: number;
  updatedAt: Temporal.Instant;
}

/** The popup counts per (Market, popup, day, device), as the primary key keeps them. */
export class InMemoryPopupCounts implements PopupCountRepository {
  readonly rows = new Map<string, InMemoryPopupCount>();

  add(
    market: MarketContext,
    day: Temporal.PlainDate,
    at: Temporal.Instant,
    event: Pick<PopupEvent, 'popupId' | 'device' | 'type'>,
  ) {
    const key = [market.marketId, event.popupId, day.toString(), event.device].join('|');
    const row = this.rows.get(key) ?? {
      marketId: market.marketId,
      popupId: event.popupId,
      day: day.toString(),
      device: event.device,
      shown: 0,
      used: 0,
      closed: 0,
      updatedAt: at,
    };
    row[event.type] += 1;
    row.updatedAt = at;
    this.rows.set(key, row);
    return Promise.resolve();
  }

  byDay(
    market: MarketContext,
    popupIds: readonly Id<'StorefrontPopup'>[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ): Promise<PopupDayRow[]> {
    const asked = new Set<string>(popupIds);
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(
          ([, row]) =>
            row.marketId === market.marketId &&
            asked.has(row.popupId) &&
            row.day >= from.toString() &&
            row.day <= to.toString(),
        )
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([, { popupId, day, device, shown, used, closed }]) => ({
          popupId,
          day: T.PlainDate.from(day),
          device,
          shown,
          used,
          closed,
        })),
    );
  }

  purgeBefore(market: MarketContext, day: Temporal.PlainDate) {
    let removed = 0;
    for (const [key, row] of this.rows) {
      if (row.marketId === market.marketId && row.day < day.toString()) {
        this.rows.delete(key);
        removed += 1;
      }
    }
    return Promise.resolve(removed);
  }
}

/** Storefront's live popup versions per Market, set by the test. */
export class FakeLivePopup implements LivePopupVersion {
  readonly live = new Map<string, number>();
  /** Every popup id asked about, in order. */
  readonly asked: string[] = [];

  serve(marketId: string, popupId: string, versionNo: number) {
    this.live.set(`${marketId}|${popupId}`, versionNo);
  }

  of(context: CallContext, popupId: string) {
    this.asked.push(popupId);
    return Promise.resolve(this.live.get(`${context.market.marketId}|${popupId}`) ?? null);
  }

  /** The popups that are a sign-up form; any other answers null there. */
  readonly signUpForms = new Set<string>();

  ofSignUpForm(context: CallContext, popupId: string) {
    return this.signUpForms.has(popupId) ? this.of(context, popupId) : Promise.resolve(null);
  }
}
