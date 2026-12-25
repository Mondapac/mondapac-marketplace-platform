import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { CampaignEmailRecord } from '../../domain/campaign-email';
import {
  type CampaignEmailDependencies,
  editCampaignEmail,
  type EmailTargetInput,
  type EmailTermsInput,
} from '../campaign-email-flow';
import type { MarketingFailure } from '../failures';

type Input = EmailTargetInput & EmailTermsInput;

/** `marketing.edit-campaign-email`: changes a draft. */
export class EditCampaignEmail extends UseCase<Input, CampaignEmailRecord, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.edit-campaign-email',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignEmailDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return editCampaignEmail(this.deps, context, input);
  }
}
