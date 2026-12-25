import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CampaignPush, CampaignPushOutcome } from '../../../marketing';
import { sendCampaignPush, type CampaignPushDependencies } from '../campaign-push-flow';

type Input = { readonly push: CampaignPush; readonly accountId: Id<'Account'> };

/** Sends a campaign notification to the devices of one customer who agreed (rule `system`: marketing's job). */
export class SendCampaignPush extends UseCase<Input, CampaignPushOutcome, never> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-campaign-push',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignPushDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: Input) {
    return ok(await sendCampaignPush(this.deps, context, input.push, input.accountId));
  }
}
