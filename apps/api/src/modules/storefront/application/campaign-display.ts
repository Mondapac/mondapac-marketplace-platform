import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { CampaignContentRef } from '../contracts/storefront-campaign.facade';
import { joinedSpans } from '../domain/sliders';
import { campaignContentKey, type CampaignTime } from './ports/campaign-display';
import type { StorefrontDependencies } from './storefront-dependencies';

// Popups, slides and showcases by the dates of their campaigns (marketing plan PR 4.2, part 2;
// owner, 24 Dec 2026). A campaign only takes away: a piece still needs its own approval and dates.
// One that planned campaigns hold is shown while at least one of them runs; one that no planned
// campaign holds is not touched, and a draft campaign decides nothing. The admin's previews never
// ask: they show what will be shown.

export interface CampaignShowing {
  /** False: every campaign that holds it is over or still to come. */
  readonly shows: boolean;
  /** When `shows` next changes by a campaign; null: never. */
  readonly changesAt: Temporal.Instant | null;
}

const UNTOUCHED: CampaignShowing = { shows: true, changesAt: null };
const HIDDEN: CampaignShowing = { shows: false, changesAt: null };

/** What campaigns with these times say of a piece at `now`. */
export function showingAt(times: readonly CampaignTime[], now: Temporal.Instant): CampaignShowing {
  const ahead = joinedSpans(times).find(({ end }) => Temporal.Instant.compare(now, end) < 0);
  if (ahead === undefined) return HIDDEN;
  return Temporal.Instant.compare(ahead.start, now) <= 0
    ? { shows: true, changesAt: ahead.end }
    : { shows: false, changesAt: ahead.start };
}

export interface CampaignShowings {
  /** False: the campaigns could not be read, so every piece is hidden and nothing is cached. */
  readonly known: boolean;
  of(ref: CampaignContentRef): CampaignShowing;
}

/** What the campaigns say of these pieces at `now`. Outside any unit. */
export async function campaignShowings(
  deps: Pick<StorefrontDependencies, 'campaignDisplay'>,
  context: CallContext,
  refs: readonly CampaignContentRef[],
  now: Temporal.Instant,
): Promise<CampaignShowings> {
  if (deps.campaignDisplay === undefined || refs.length === 0) {
    return { known: true, of: () => UNTOUCHED };
  }
  const times = await deps.campaignDisplay.timesOf(context, refs);
  if (times === null) return { known: false, of: () => HIDDEN };
  return {
    known: true,
    of: (ref) => {
      const held = times.get(campaignContentKey(ref));
      return held === undefined ? UNTOUCHED : showingAt(held, now);
    },
  };
}

export const popupRef = (id: string): CampaignContentRef => ({ kind: 'POPUP', id, slideId: null });
export const slideRef = (sliderId: string, slideId: string): CampaignContentRef => ({
  kind: 'SLIDE',
  id: sliderId,
  slideId,
});
export const showcaseRef = (id: string): CampaignContentRef => ({
  kind: 'SHOWCASE',
  id,
  slideId: null,
});
