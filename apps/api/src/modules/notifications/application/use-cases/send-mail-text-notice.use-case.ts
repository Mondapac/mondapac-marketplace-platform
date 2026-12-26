import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import { mailDefinition, registeredMailId } from '../../../../platform/mail/texts/mail-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { IdentityFacade } from '../../../identity';
import { mailTextNotice } from '../../domain/mail-text-notice';
import { fanOut, type FanOutCounts } from '../mail-fan-out';
import type { MailTextAdminRepository } from '../ports/mail-text-admin.repository';
import type { NotificationsPolicy } from '../ports/notifications-policy';

export interface MailTextNoticeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly texts: Pick<MailTextAdminRepository, 'findById' | 'revision'>;
  readonly identity: Pick<IdentityFacade, 'mailTextAlert'>;
  readonly transport: MailTransport;
  readonly policy: NotificationsPolicy;
}

export interface MailTextNoticeInput {
  readonly delivery: EventDelivery;
  /** The changed text, or one of them when every email went back at once. */
  readonly textId: Id<'MailText'>;
  readonly revision: number;
  /** How many emails went back at once; null for a change of one. */
  readonly returned: number | null;
}

export type MailTextNoticeOutput =
  | ({ readonly code: 'mail-text-notice.sent'; readonly recipients: number } & FanOutCounts)
  | { readonly code: 'mail-text-notice.already-handled' };

export type MailTextNoticeFailure = { readonly code: 'access.denied' };

/** One send may take this long, and all sends of one change together. */
export const MAIL_TEXT_NOTICE_LIMITS = { sendTimeoutMs: 5_000, budgetMs: 20_000 } as const;

/**
 * Tells every admin who may publish email texts, the author too, that a text in force changed. Rule
 * `system`. At most once, as the mail about search engine indexing: everything is read and composed first
 * (a failure there is retried), then the delivery is marked, and only the run that marked it sends. The log
 * has counts, never a name or an address.
 */
export class SendMailTextNotice extends UseCase<
  MailTextNoticeInput,
  MailTextNoticeOutput,
  MailTextNoticeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-mail-text-notice',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendMailTextNotice');

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailTextNoticeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { delivery, textId, revision, returned }: MailTextNoticeInput,
  ): Promise<Result<MailTextNoticeOutput, MailTextNoticeFailure>> {
    const { deps } = this;
    const { market } = context;
    const fields = {
      eventId: delivery.eventId,
      attempt: delivery.attempt,
      marketId: market.marketId,
      correlationId: context.correlationId,
    };
    const read = await deps.unitOfWork.run(
      market,
      async () =>
        ok({
          text: await deps.texts.findById(market, textId),
          change: await deps.texts.revision(market, textId, revision),
        }),
      { readOnly: true },
    );
    if (!read.ok || read.value.text === null || read.value.change === null) {
      throw new Error('notifications.mail-text-notice: the change could not be read');
    }
    const { text, change } = read.value;
    const alert = await deps.identity.mailTextAlert(context, change.changedBy);
    if (!alert.ok) {
      if (alert.error.code === 'access.denied') return err({ code: 'access.denied' });
      throw new Error('notifications.mail-text-notice: the recipients could not be read');
    }
    const { recipients, changedByName } = alert.value;
    const mail = registeredMailId(text.mailId);
    const name = mail === null ? text.mailId : mailDefinition(mail).name;
    const composed = mailTextNotice({
      action: change.action,
      emails: returned === null ? name : `All that were edited (${returned})`,
      changedByName,
      at: change.changedAt,
      timezone: deps.policy.marketTimezone(market),
      marketId: market.marketId,
      locale: deps.policy.defaultLocale(market),
    });
    const from = deps.policy.mailSender(market);
    const marked = await deps.unitOfWork.runOnce(market, delivery, () =>
      Promise.resolve(ok(undefined)),
    );
    if (!marked.ok) throw new Error('notifications.mail-text-notice: the inbox unit failed');
    if (!marked.value.handled) return ok({ code: 'mail-text-notice.already-handled' });
    if (recipients.length === 0) {
      this.#logger.warn({ msg: 'notifications.mail-text-notice.no-recipients', ...fields });
    }
    const counts = await fanOut(
      deps.transport,
      recipients.map((to) => ({
        mail: 'notifications.mail-text-changed',
        to,
        from,
        subject: composed.subject,
        text: composed.text,
        family: composed.family,
        marketId: market.marketId,
      })),
      MAIL_TEXT_NOTICE_LIMITS,
    );
    const output = {
      code: 'mail-text-notice.sent' as const,
      recipients: recipients.length,
      ...counts,
    };
    const log = { msg: 'notifications.mail-text-notice.sent', ...output, ...fields };
    if (counts.sent < recipients.length) this.#logger.warn(log);
    else this.#logger.log(log);
    return ok(output);
  }
}
