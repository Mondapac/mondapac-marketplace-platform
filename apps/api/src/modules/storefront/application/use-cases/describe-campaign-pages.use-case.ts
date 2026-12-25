import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_READ } from '../../contracts/permissions';
import type {
  CampaignContentFacts,
  CampaignContentRef,
} from '../../contracts/storefront-campaign.facade';
import { campaignPages } from '../campaign-content-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.describe-campaign-pages`: the pages linked to a marketing campaign, with their state. */
export class DescribeCampaignPages extends UseCase<
  { readonly refs: readonly CampaignContentRef[] },
  readonly CampaignContentFacts[],
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.describe-campaign-pages',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly refs: readonly CampaignContentRef[] }) {
    return campaignPages(this.deps, context, input.refs);
  }
}
