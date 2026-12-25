import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import {
  type CampaignEmailDependencies,
  type EmailTargetInput,
  sendCampaignEmailSample,
} from '../campaign-email-flow';
import type { MarketingFailure } from '../failures';

type Input = EmailTargetInput;

/** `marketing.send-campaign-email-sample`: sends a draft to the calling admin alone. */
export class SendCampaignEmailSample extends UseCase<
  Input,
  { readonly id: Id<'CampaignEmail'> },
  MarketingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.send-campaign-email-sample',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignEmailDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return sendCampaignEmailSample(this.deps, context, input);
  }
}
