import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PopupDayRow, PopupEvent } from '../../domain/popup-count';

/**
 * `engagement.popup_counts`: the daily shown, used and closed counts of the popups, per device
 * class, in the caller's Market. Aggregate numbers only; runs inside the caller's unit of work.
 */
export interface PopupCountRepository {
  /**
   * Adds one to the event's counter in the row of its popup and device class on `day`, creating
   * the row on the first event of the day.
   */
  add(
    market: MarketContext,
    day: Temporal.PlainDate,
    at: Temporal.Instant,
    event: Pick<PopupEvent, 'popupId' | 'device' | 'type'>,
  ): Promise<void>;

  /**
   * The Market's rows of the popups from `from` to `to` (UTC days, both included), by popup, day
   * and device class. At most one row per popup, day and device class exists. Read-only.
   */
  byDay(
    market: MarketContext,
    popupIds: readonly Id<'StorefrontPopup'>[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ): Promise<PopupDayRow[]>;

  /** Deletes the Market's rows of days before `day`; answers how many went. */
  purgeBefore(market: MarketContext, day: Temporal.PlainDate): Promise<number>;
}

export const POPUP_COUNT_REPOSITORY = Symbol('POPUP_COUNT_REPOSITORY');
