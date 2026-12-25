import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CampaignMailReadiness } from '../../../marketing';
import { campaignMailReadiness } from '../campaign-mail-flow';
import type { MarketingDependencies } from '../marketing-mail-flow';

type Input = { readonly at: Temporal.Instant };

/** {@link ViewCampaignMailReadiness} for the job of marketing (rule `system`). */
export class ViewCampaignMailReadinessSystem extends UseCase<Input, CampaignMailReadiness, never> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.view-campaign-mail-readiness-system',
    rule: { kind: 'system' },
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
