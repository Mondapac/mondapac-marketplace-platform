import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_VIEW } from '../../contracts/permissions';
import { campaignFormOptions, type CampaignFormOptions } from '../campaign-read-flow';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';

export type { CampaignFormOptions } from '../campaign-read-flow';

type Input = Record<string, never>;

/** `marketing.view-campaign-form-options`: what the campaign form must know about the Market. */
export class ViewCampaignFormOptions extends UseCase<Input, CampaignFormOptions, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-campaign-form-options',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<CampaignFormOptions, MarketingFailure>> {
    return Promise.resolve(campaignFormOptions(this.deps, context));
  }
}
