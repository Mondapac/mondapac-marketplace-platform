import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import { removeCampaignLink, type CampaignLinkDependencies } from '../campaign-link-flow';
import type { MarketingFailure } from '../failures';

type Input = {
  readonly linkId?: unknown;
  readonly expectedVersion?: unknown;
};

/** `marketing.remove-campaign-link`: removes a link nobody used yet. */
export class RemoveCampaignLink extends UseCase<
  Input,
  { readonly id: Id<'CampaignLink'> },
  MarketingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.remove-campaign-link',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignLinkDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return removeCampaignLink(this.deps, context, input);
  }
}
