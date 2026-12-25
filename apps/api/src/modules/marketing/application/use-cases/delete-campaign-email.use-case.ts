import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import {
  type CampaignEmailDependencies,
  deleteCampaignEmail,
  type EmailTargetInput,
} from '../campaign-email-flow';
import type { MarketingFailure } from '../failures';

type Input = EmailTargetInput;

/** `marketing.delete-campaign-email`: deletes a draft. */
export class DeleteCampaignEmail extends UseCase<
  Input,
  { readonly id: Id<'CampaignEmail'> },
  MarketingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.delete-campaign-email',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignEmailDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return deleteCampaignEmail(this.deps, context, input);
  }
}
