import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_VIEW } from '../../contracts/permissions';
import {
  type CampaignEmailDependencies,
  type CampaignEmailsView,
  viewCampaignEmails,
} from '../campaign-email-flow';
import type { MarketingFailure } from '../failures';

type Input = { readonly campaignId?: unknown };

export type { CampaignEmailsView, CampaignEmailView } from '../campaign-email-flow';

/** `marketing.view-campaign-emails`: the emails of a campaign: numbers and states, never who gets them. */
export class ViewCampaignEmails extends UseCase<Input, CampaignEmailsView, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-campaign-emails',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignEmailDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return viewCampaignEmails(this.deps, context, input);
  }
}
