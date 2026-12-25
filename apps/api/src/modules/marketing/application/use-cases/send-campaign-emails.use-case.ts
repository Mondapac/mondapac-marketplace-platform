import { ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  runCampaignEmails,
  type CampaignEmailRun,
  type EmailSendDependencies,
} from '../campaign-email-send-flow';

/**
 * `marketing.send-campaign-emails`: one run of the job for one Market (rule `system`): counts the
 * drafts, sends what is due for a limited time, ends and clears up. Not exposed over HTTP.
 */
export class SendCampaignEmails extends UseCase<Record<string, never>, CampaignEmailRun, never> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.send-campaign-emails',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: EmailSendDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext) {
    return ok(await runCampaignEmails(this.deps, context));
  }
}
