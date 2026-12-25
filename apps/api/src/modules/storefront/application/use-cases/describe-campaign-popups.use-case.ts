import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_READ } from '../../contracts/permissions';
import type {
  CampaignContentFacts,
  CampaignContentRef,
} from '../../contracts/storefront-campaign.facade';
import { campaignPopups } from '../campaign-content-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.describe-campaign-popups`: the popups linked to a marketing campaign, with their state. */
export class DescribeCampaignPopups extends UseCase<
  { readonly refs: readonly CampaignContentRef[] },
  readonly CampaignContentFacts[],
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.describe-campaign-popups',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly refs: readonly CampaignContentRef[] }) {
    return campaignPopups(this.deps, context, input.refs);
  }
}
