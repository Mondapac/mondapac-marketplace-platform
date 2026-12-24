import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { CampaignRecord } from '../../domain/campaign';
import { endCampaign } from '../campaign-write-flow';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';

type Input = { readonly campaignId?: unknown; readonly expectedVersion?: unknown };

/** `marketing.end-campaign`: a running campaign ends now; its promotions go on by their terms. */
export class EndCampaign extends UseCase<Input, CampaignRecord, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.end-campaign',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return endCampaign(this.deps, context, input);
  }
}
