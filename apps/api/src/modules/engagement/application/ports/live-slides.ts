import type { CallContext } from '@mondapac/shared-kernel';

/**
 * Which slides of which sliders buyers may be shown now (storefront's public contract, behind a
 * port so the application layer imports no other module). Ids only.
 */
export interface LiveSlideIds {
  /**
   * For the sliders among `sliderIds` (at most 6) that are published, not paused and not archived
   * in the call's Market, the ids of their slides that are on and inside their dates now. Any
   * other slider is left out, and so is every slider when storefront cannot answer, so nothing is
   * counted for it.
   */
  of(
    context: CallContext,
    sliderIds: readonly string[],
  ): Promise<ReadonlyMap<string, ReadonlySet<string>>>;
}

export const LIVE_SLIDE_IDS = Symbol('LIVE_SLIDE_IDS');
