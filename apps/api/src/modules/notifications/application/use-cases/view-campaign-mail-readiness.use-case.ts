import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_VIEW, type CampaignMailReadiness } from '../../../marketing';
import { campaignMailReadiness } from '../campaign-mail-flow';
import type { MarketingDependencies } from '../marketing-mail-flow';

type Input = { readonly at: Temporal.Instant };

/** Whether campaign mail could go at an instant, for the admin's page. Two flags only. */
export class ViewCampaignMailReadiness extends UseCase<Input, CampaignMailReadiness, never> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.view-campaign-mail-readiness',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: Input) {
    return ok(await campaignMailReadiness(this.deps, context, input.at));
  }
}
