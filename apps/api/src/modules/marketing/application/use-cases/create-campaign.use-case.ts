import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { CampaignRecord } from '../../domain/campaign';
import { createCampaign } from '../campaign-write-flow';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';

type Input = { readonly terms?: unknown };

/** `marketing.create-campaign`: a new campaign, as a draft. */
export class CreateCampaign extends UseCase<Input, CampaignRecord, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.create-campaign',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return createCampaign(this.deps, context, input);
  }
}
