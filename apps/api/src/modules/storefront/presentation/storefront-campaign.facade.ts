import type { CallContext } from '@mondapac/shared-kernel';
import type { DescribeCampaignPages } from '../application/use-cases/describe-campaign-pages.use-case';
import type { DescribeCampaignPopups } from '../application/use-cases/describe-campaign-popups.use-case';
import type { DescribeCampaignShowcases } from '../application/use-cases/describe-campaign-showcases.use-case';
import type { DescribeCampaignSlides } from '../application/use-cases/describe-campaign-slides.use-case';
import type {
  CampaignContentKind,
  CampaignContentRef,
  StorefrontCampaignFacade,
} from '../contracts/storefront-campaign.facade';

/** Passes the caller's `CallContext` unchanged to the use case of the kind, so its gate runs. */
export class StorefrontCampaignFacadeImplementation implements StorefrontCampaignFacade {
  constructor(
    private readonly byKind: {
      readonly PAGE: DescribeCampaignPages;
      readonly POPUP: DescribeCampaignPopups;
      readonly SLIDE: DescribeCampaignSlides;
      readonly SHOWCASE: DescribeCampaignShowcases;
    },
  ) {}

  contentOf(context: CallContext, kind: CampaignContentKind, refs: readonly CampaignContentRef[]) {
    return this.byKind[kind].execute(context, { refs });
  }
}
