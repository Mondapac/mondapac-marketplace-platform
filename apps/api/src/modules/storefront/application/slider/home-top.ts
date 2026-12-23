import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import { madeBeforeMove } from '../../domain/home-slider';
import type { PageRecord } from '../ports/page.repository';
import type { SliderStore } from '../ports/slider.store';

// Home top after the move of today's slides (slider PR 1.4). Kept apart from the move itself so the
// page writes can ask it without importing the move, which imports them.

export const HOME_KEY = 'home';

/**
 * Home top for a home version older than the move (slider design v5, section 11): the slider to put
 * first when a restore or a scheduled publish brings back such a version without it; null when the
 * page is not home, the Market has no move or no Home top, or the version is newer than the move.
 */
export async function homeTopForOldVersion(
  deps: { readonly sliders: SliderStore },
  context: CallContext,
  page: Pick<PageRecord, 'systemKey'>,
  madeAt: Temporal.Instant | null,
): Promise<Id<'StorefrontSlider'> | null> {
  if (page.systemKey !== HOME_KEY) return null;
  const move = await deps.sliders.moveOf(context.market);
  if (move === null || move.homeSliderId === null || !madeBeforeMove(madeAt, move.movedAt)) {
    return null;
  }
  // An archived Home top is not put back (an archive needs it off every page first).
  return (await deps.sliders.find(context.market, move.homeSliderId)) === null
    ? null
    : move.homeSliderId;
}
