import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { CampaignRecord } from '../../domain/campaign';
import { setCampaignContent } from '../campaign-content-flow';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';

type Input = {
  readonly campaignId?: unknown;
  readonly expectedVersion?: unknown;
  readonly content?: unknown;
};

/** `marketing.set-campaign-content`: the site content of a campaign, replaced as a set. */
export class SetCampaignContent extends UseCase<Input, CampaignRecord, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.set-campaign-content',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return setCampaignContent(this.deps, context, input);
  }
}
