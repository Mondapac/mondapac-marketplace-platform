import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SHOWCASE_READ } from '../../contracts/permissions';
import type {
  CampaignContentFacts,
  CampaignContentRef,
} from '../../contracts/storefront-campaign.facade';
import { campaignShowcases } from '../campaign-content-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.describe-campaign-showcases`: the showcases linked to a marketing campaign, with their state. */
export class DescribeCampaignShowcases extends UseCase<
  { readonly refs: readonly CampaignContentRef[] },
  readonly CampaignContentFacts[],
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.describe-campaign-showcases',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SHOWCASE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly refs: readonly CampaignContentRef[] }) {
    return campaignShowcases(this.deps, context, input.refs);
  }
}
