import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { CampaignEmailRecord } from '../../domain/campaign-email';
import {
  approveCampaignEmail,
  type CampaignEmailDependencies,
  type EmailTargetInput,
} from '../campaign-email-flow';
import type { MarketingFailure } from '../failures';

type Input = EmailTargetInput;

/** `marketing.approve-campaign-email`: the second person's yes to a large email (two-step code). */
export class ApproveCampaignEmail extends UseCase<Input, CampaignEmailRecord, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.approve-campaign-email',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignEmailDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return approveCampaignEmail(this.deps, context, input);
  }
}
