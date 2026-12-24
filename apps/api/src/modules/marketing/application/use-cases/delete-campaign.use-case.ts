import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import { deleteCampaign } from '../campaign-write-flow';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';

type Input = { readonly campaignId?: unknown; readonly expectedVersion?: unknown };

/** `marketing.delete-campaign`: a draft is deleted; its promotions stay as they are. */
export class DeleteCampaign extends UseCase<
  Input,
  { readonly id: Id<'Campaign'> },
  MarketingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.delete-campaign',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return deleteCampaign(this.deps, context, input);
  }
}
