import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import type { PopupSpanCounts, PopupStatsSource } from '../../storefront';
import type { ViewPopupStats } from '../application/use-cases/view-popup-stats.use-case';
import { MAX_POPUP_STATS_IDS } from '../domain/popup-count';

/**
 * The popup numbers of storefront's popups list, through the admin's own read
 * (`engagement.view-popup-stats`) with the caller's context, so its key and Market rule. A read
 * that is refused answers null: the list then says Unknown.
 */
export class StorefrontPopupStats implements PopupStatsSource {
  constructor(private readonly view: Pick<ViewPopupStats, 'execute'>) {}

  async countsOf(
    context: CallContext,
    popupIds: readonly string[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ): Promise<ReadonlyMap<string, PopupSpanCounts> | null> {
    const counts = new Map<string, PopupSpanCounts>();
    for (let first = 0; first < popupIds.length; first += MAX_POPUP_STATS_IDS) {
      const answer = await this.view.execute(context, {
        query: {
          ids: popupIds.slice(first, first + MAX_POPUP_STATS_IDS).join(','),
          from: from.toString(),
          to: to.toString(),
        },
      });
      if (!answer.ok) return null;
      for (const { popupId, shown, used } of answer.value.popups) {
        counts.set(popupId, { shown, used });
      }
    }
    return counts;
  }
}
