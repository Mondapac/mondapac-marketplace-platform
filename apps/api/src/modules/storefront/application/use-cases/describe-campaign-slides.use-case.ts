import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_READ } from '../../contracts/permissions';
import type {
  CampaignContentFacts,
  CampaignContentRef,
} from '../../contracts/storefront-campaign.facade';
import { campaignSlides } from '../campaign-content-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.describe-campaign-slides`: the slides linked to a marketing campaign, with their state. */
export class DescribeCampaignSlides extends UseCase<
  { readonly refs: readonly CampaignContentRef[] },
  readonly CampaignContentFacts[],
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.describe-campaign-slides',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly refs: readonly CampaignContentRef[] }) {
    return campaignSlides(this.deps, context, input.refs);
  }
}
