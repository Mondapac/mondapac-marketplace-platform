import type { CallContext } from '@mondapac/shared-kernel';
import type { LiveSlideIds } from '../application/ports/live-slides';
import type { StorefrontFacade } from '../../storefront';

/**
 * {@link LiveSlideIds} on storefront's public facade. The caller's `CallContext` goes through
 * unchanged. A refusal counts as "nothing is live", so nothing is counted.
 */
export class FacadeLiveSlides implements LiveSlideIds {
  constructor(private readonly storefront: StorefrontFacade) {}

  async of(
    context: CallContext,
    sliderIds: readonly string[],
  ): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
    if (sliderIds.length === 0) return new Map();
    const answer = await this.storefront.liveSlides(context, sliderIds);
    return answer.ok
      ? new Map(answer.value.map((slider) => [slider.id, new Set(slider.slideIds)] as const))
      : new Map();
  }
}
