import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CampaignPushReadiness } from '../../../marketing';
import { campaignPushReadiness, type CampaignPushDependencies } from '../campaign-push-flow';

type Input = { readonly at: Temporal.Instant };

/** {@link ViewCampaignPushReadiness} for the job of marketing (rule `system`). */
export class ViewCampaignPushReadinessSystem extends UseCase<Input, CampaignPushReadiness, never> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.view-campaign-push-readiness-system',
    rule: { kind: 'system' },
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
