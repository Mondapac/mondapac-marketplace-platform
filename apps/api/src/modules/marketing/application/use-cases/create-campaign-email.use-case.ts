import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { CampaignEmailRecord } from '../../domain/campaign-email';
import {
  type CampaignEmailDependencies,
  createCampaignEmail,
  type EmailTermsInput,
} from '../campaign-email-flow';
import type { MarketingFailure } from '../failures';

type Input = EmailTermsInput & { readonly campaignId?: unknown };

/** `marketing.create-campaign-email`: writes a draft email of a campaign. */
export class CreateCampaignEmail extends UseCase<Input, CampaignEmailRecord, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.create-campaign-email',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignEmailDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return createCampaignEmail(this.deps, context, input);
  }
}
