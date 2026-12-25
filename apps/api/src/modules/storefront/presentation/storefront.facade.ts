import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { LiveShowcasesToCheck } from '../application/use-cases/live-showcases-to-check.use-case';
import type { RedeemStorefrontPagePreview } from '../application/use-cases/redeem-page-preview.use-case';
import type { RecordShowcaseHealth } from '../application/use-cases/record-showcase-health.use-case';
import type { ViewLiveShowcasesSystem } from '../application/use-cases/view-live-showcases-system.use-case';
import type { ViewLiveShowcases } from '../application/use-cases/view-live-showcases.use-case';
import type { ViewHandPickedProducts } from '../application/use-cases/view-hand-picked-products.use-case';
import type { ViewHandPickedProductsSystem } from '../application/use-cases/view-hand-picked-products-system.use-case';
import type { ViewLivePopup } from '../application/use-cases/view-live-popup.use-case';
import type { ViewLiveSlides } from '../application/use-cases/view-live-slides.use-case';
import type { ViewServedPlacements } from '../application/use-cases/view-served-placements.use-case';
import type { ShowcaseHealthReport, StorefrontFacade } from '../contracts/storefront.facade';

/** The use cases behind {@link StorefrontFacadeImplementation}. */
export interface StorefrontFacadeUseCases {
  readonly servedPlacements: ViewServedPlacements;
  readonly liveShowcases: ViewLiveShowcases;
  readonly liveShowcasesSystem: ViewLiveShowcasesSystem;
  readonly liveShowcasesToCheck: LiveShowcasesToCheck;
  readonly recordShowcaseHealth: RecordShowcaseHealth;
  readonly redeemPagePreview: RedeemStorefrontPagePreview;
  readonly handPickedProducts: ViewHandPickedProducts;
  readonly handPickedProductsSystem: ViewHandPickedProductsSystem;
  readonly liveSlides: ViewLiveSlides;
  readonly livePopup: ViewLivePopup;
}

/**
 * The implementation of {@link StorefrontFacade}: each method passes the caller's `CallContext`
 * unchanged to one use case through `execute`, so the gate runs.
 */
export class StorefrontFacadeImplementation implements StorefrontFacade {
  constructor(private readonly useCases: StorefrontFacadeUseCases) {}

  servedPlacements(context: CallContext, pageId: Id<'StorefrontPage'>) {
    return this.useCases.servedPlacements.execute(context, { pageId });
  }

  liveShowcases(context: CallContext, ids: readonly string[], language?: string) {
    // The one decision of the facade: which of the pair. The gate still checks the rule.
    if (context.actor.kind === 'system') {
      return this.useCases.liveShowcasesSystem.execute(context, { ids });
    }
    return this.useCases.liveShowcases.execute(context, {
      ids,
      ...(language !== undefined ? { language } : {}),
    });
  }

  handPickedProducts(context: CallContext, ids: readonly string[]) {
    // Which of the pair; the gate still checks the rule.
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.handPickedProductsSystem
        : this.useCases.handPickedProducts;
    return useCase.execute(context, { ids });
  }

  liveSlides(context: CallContext, ids: readonly string[]) {
    return this.useCases.liveSlides.execute(context, { ids });
  }

  livePopup(context: CallContext, id: string) {
    return this.useCases.livePopup.execute(context, { id });
  }

  liveShowcasesToCheck(context: CallContext) {
    return this.useCases.liveShowcasesToCheck.execute(context, {});
  }

  redeemPagePreview(context: CallContext, token: unknown) {
    return this.useCases.redeemPagePreview.execute(context, { token });
  }

  recordShowcaseHealth(context: CallContext, reports: readonly ShowcaseHealthReport[]) {
    return this.useCases.recordShowcaseHealth.execute(context, { reports });
  }
}
