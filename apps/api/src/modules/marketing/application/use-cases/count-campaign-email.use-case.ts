import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import {
  type CampaignEmailDependencies,
  countCampaignEmail,
  type EmailTargetInput,
} from '../campaign-email-flow';
import type { MarketingFailure } from '../failures';

type Input = EmailTargetInput;

/** `marketing.count-campaign-email`: asks for a fresh count of a draft. */
export class CountCampaignEmail extends UseCase<
  Input,
  { readonly id: Id<'CampaignEmail'> },
  MarketingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.count-campaign-email',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignEmailDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return countCampaignEmail(this.deps, context, input);
  }
}
