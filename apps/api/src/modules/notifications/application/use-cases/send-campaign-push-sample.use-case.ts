import { ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MARKETING_CAMPAIGN_MANAGE,
  type CampaignPush,
  type CampaignPushSampleOutcome,
} from '../../../marketing';
import { sendCampaignPushSample, type CampaignPushDependencies } from '../campaign-push-flow';

type Input = { readonly push: CampaignPush; readonly pageUrl: string };

/** Emails the texts of a campaign notification to the calling admin's own address. */
export class SendCampaignPushSample extends UseCase<Input, CampaignPushSampleOutcome, never> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-campaign-push-sample',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignPushDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: Input) {
    return ok(await sendCampaignPushSample(this.deps, context, input.push, input.pageUrl));
  }
}
