import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { CampaignEmailRecord } from '../../domain/campaign-email';
import {
  type CampaignEmailDependencies,
  type EmailTargetInput,
  unscheduleCampaignEmail,
} from '../campaign-email-flow';
import type { MarketingFailure } from '../failures';

type Input = EmailTargetInput;

/** `marketing.unschedule-campaign-email`: takes an email that has not started back to a draft. */
export class UnscheduleCampaignEmail extends UseCase<Input, CampaignEmailRecord, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.unschedule-campaign-email',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignEmailDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return unscheduleCampaignEmail(this.deps, context, input);
  }
}
