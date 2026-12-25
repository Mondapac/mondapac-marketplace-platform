import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CampaignMail, CampaignMailOutcome } from '../../../marketing';
import { sendCampaignMail } from '../campaign-mail-flow';
import type { MarketingDependencies } from '../marketing-mail-flow';

type Input = { readonly mail: CampaignMail; readonly accountId: Id<'Account'> };

/** Sends a campaign email to one customer who agreed to it (rule `system`: marketing's job). */
export class SendCampaignMail extends UseCase<Input, CampaignMailOutcome, never> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-campaign-mail',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: Input) {
    return ok(await sendCampaignMail(this.deps, context, input.mail, input.accountId));
  }
}
