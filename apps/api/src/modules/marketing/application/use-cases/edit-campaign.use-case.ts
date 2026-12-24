import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { CampaignRecord } from '../../domain/campaign';
import { editCampaign } from '../campaign-write-flow';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';

type Input = {
  readonly campaignId?: unknown;
  readonly expectedVersion?: unknown;
  readonly terms?: unknown;
};

/** `marketing.edit-campaign`: all terms of a campaign sent again; a larger budget of a planned campaign above the Market threshold needs a fresh two-step code. */
export class EditCampaign extends UseCase<Input, CampaignRecord, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.edit-campaign',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return editCampaign(this.deps, context, input);
  }
}
