import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { CampaignPartnerRecord } from '../../domain/campaign-link';
import { renameCampaignPartner, type CampaignLinkDependencies } from '../campaign-link-flow';
import type { MarketingFailure } from '../failures';

type Input = {
  readonly partnerId?: unknown;
  readonly expectedVersion?: unknown;
  readonly name?: unknown;
};

/** `marketing.rename-campaign-partner`: corrects the name of a partner. */
export class RenameCampaignPartner extends UseCase<Input, CampaignPartnerRecord, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.rename-campaign-partner',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignLinkDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return renameCampaignPartner(this.deps, context, input);
  }
}
