import { err, ok, type CallContext, type Result } from '@mondapac/shared-kernel';
import type { MailTransport } from '../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../platform/mail/texts/mail-texts-in-force';
import { parseSupportMessage } from '../domain/support-message';
import { supportMessageMail } from './admin-mails';
import type { NotificationsDependencies } from './notifications-dependencies';

/** The contact form's use case needs the mail transport and the edited texts besides the shared ports. */
export interface SupportMessageDependencies extends NotificationsDependencies {
  readonly transport: MailTransport;
  readonly mailTexts: MailTextsReader;
}

export type SupportMessageFailure =
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** The Market has no support address, so nobody would read the message. */
  | { readonly code: 'notifications.support-unavailable' };

export interface SupportMessageSent {
  readonly sent: true;
}

/**
 * Sends a buyer's contact form message to the Market's support address by mail. Anonymous: the
 * form is public, and the shopper types the address the team replies to. The address in force is
 * the one an admin set, else the Market default. A mail failure throws (the controller answers
 * 503) and nothing is stored, so the shopper can send the form again.
 */
export async function sendSupportMessage(
  deps: SupportMessageDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<SupportMessageSent, SupportMessageFailure>> {
  const parsed = parseSupportMessage(input);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems });
  const to = await deps.unitOfWork.run<string | null, never>(
    context.market,
    async () => {
      const latest = await deps.contacts.latest(context.market);
      return ok(latest === null ? deps.policy.defaultSupportEmail(context.market) : latest.email);
    },
    { readOnly: true },
  );
  if (!to.ok || to.value === null) return err({ code: 'notifications.support-unavailable' });
  await deps.transport.send({
    ...supportMessageMail(parsed.value, await deps.mailTexts.inForce(context.market)),
    to: to.value,
    from: deps.policy.mailSender(context.market),
    marketId: context.market.marketId,
    whenBlocked: 'fail',
  });
  return ok({ sent: true });
}
