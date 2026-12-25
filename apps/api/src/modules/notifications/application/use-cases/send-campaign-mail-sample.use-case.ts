import { ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MARKETING_CAMPAIGN_MANAGE,
  type CampaignMail,
  type CampaignMailSampleOutcome,
} from '../../../marketing';
import { sendCampaignMailSample } from '../campaign-mail-flow';
import type { MarketingDependencies } from '../marketing-mail-flow';

type Input = { readonly mail: CampaignMail };

/** Sends a campaign email to the calling admin's own address, marked as a test. */
export class SendCampaignMailSample extends UseCase<Input, CampaignMailSampleOutcome, never> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-campaign-mail-sample',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: Input) {
    return ok(await sendCampaignMailSample(this.deps, context, input.mail));
  }
}
