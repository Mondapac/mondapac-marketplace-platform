import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import { removeCampaignPartner, type CampaignLinkDependencies } from '../campaign-link-flow';
import type { MarketingFailure } from '../failures';

type Input = {
  readonly partnerId?: unknown;
  readonly expectedVersion?: unknown;
};

/** `marketing.remove-campaign-partner`: takes a partner off a code no order used. */
export class RemoveCampaignPartner extends UseCase<
  Input,
  { readonly id: Id<'CampaignPartner'> },
  MarketingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.remove-campaign-partner',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignLinkDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return removeCampaignPartner(this.deps, context, input);
  }
}
