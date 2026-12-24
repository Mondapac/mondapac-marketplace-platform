import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { CampaignLinkRecord } from '../../domain/campaign-link';
import { createCampaignLink, type CampaignLinkDependencies } from '../campaign-link-flow';
import type { MarketingFailure } from '../failures';

type Input = {
  readonly campaignId?: unknown;
  readonly slug?: unknown;
  readonly label?: unknown;
  readonly path?: unknown;
};

/** `marketing.create-campaign-link`: adds a link with its fixed address. */
export class CreateCampaignLink extends UseCase<Input, CampaignLinkRecord, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.create-campaign-link',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignLinkDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return createCampaignLink(this.deps, context, input);
  }
}
