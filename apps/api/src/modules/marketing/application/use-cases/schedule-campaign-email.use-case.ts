import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { CampaignEmailRecord } from '../../domain/campaign-email';
import {
  type CampaignEmailDependencies,
  type EmailTargetInput,
  scheduleCampaignEmail,
} from '../campaign-email-flow';
import type { MarketingFailure } from '../failures';

type Input = EmailTargetInput & { readonly sendAt?: unknown };

/** `marketing.schedule-campaign-email`: schedules a tested draft (two-step code). */
export class ScheduleCampaignEmail extends UseCase<Input, CampaignEmailRecord, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.schedule-campaign-email',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignEmailDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return scheduleCampaignEmail(this.deps, context, input);
  }
}
