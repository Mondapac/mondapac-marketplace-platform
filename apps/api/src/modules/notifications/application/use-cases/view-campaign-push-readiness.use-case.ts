import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_VIEW, type CampaignPushReadiness } from '../../../marketing';
import { campaignPushReadiness, type CampaignPushDependencies } from '../campaign-push-flow';

type Input = { readonly at: Temporal.Instant };

/** Whether campaign notifications could go at an instant, for the admin's page. Two flags only. */
export class ViewCampaignPushReadiness extends UseCase<Input, CampaignPushReadiness, never> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.view-campaign-push-readiness',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignPushDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return Promise.resolve(ok(campaignPushReadiness(this.deps, context, input.at)));
  }
}
