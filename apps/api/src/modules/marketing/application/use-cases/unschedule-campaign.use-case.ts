import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { CampaignRecord } from '../../domain/campaign';
import { unscheduleCampaign } from '../campaign-write-flow';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';

type Input = { readonly campaignId?: unknown; readonly expectedVersion?: unknown };

/** `marketing.unschedule-campaign`: a planned campaign that has not started goes back to a draft. */
export class UnscheduleCampaign extends UseCase<Input, CampaignRecord, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.unschedule-campaign',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return unscheduleCampaign(this.deps, context, input);
  }
}
