import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { IdentityFacade } from '../../../identity';
import { seoIndexingChangedMail } from '../../domain/seo-indexing-mail';
import type { NotificationsPolicy } from '../ports/notifications-policy';
import { fanOut } from '../mail-fan-out';

export interface SeoIndexingMailDependencies {
  readonly unitOfWork: UnitOfWork;
  /** The recipients: identity's reviewer rule over `storefront.seo.manage` (senior admins). */
  readonly identity: Pick<IdentityFacade, 'seoIndexingAlertRecipients'>;
  readonly transport: MailTransport;
  readonly policy: NotificationsPolicy;
}

/** One delivery of `storefront.seo-indexing-changed.v2`: the new value and the version. */
export interface SeoIndexingMailInput {
  readonly delivery: EventDelivery;
  readonly indexing: 'on' | 'off';
  readonly version: number;
}

export type SeoIndexingMailOutput =
  | {
      readonly code: 'seo-indexing-mail.sent';
      readonly recipients: number;
      readonly sent: number;
      /** Not confirmed: rejected, or cut off by its timeout or the budget (it may still arrive). */
      readonly failed: number;
      readonly notAttempted: number;
    }
  | { readonly code: 'seo-indexing-mail.already-handled' };

/** One send may take this long; then it counts as failed and the next one starts. */
export const SEO_INDEXING_MAIL_SEND_TIMEOUT_MS = 5_000;
/** All sends of one change, from the first, may take this long. */
export const SEO_INDEXING_MAIL_BUDGET_MS = 20_000;

export type SeoIndexingMailFailure = { readonly code: 'access.denied' };

/**
 * The senior admins' mail when the Market's search-engine indexing switch changes (SEO settings
 * phase 3, design 4.1), from the subscription `notifications.seo-indexing-changed-mail` on
 * `storefront.seo-indexing-changed.v2`. Rule `system`. The recipients are identity's answer for
 * `seoIndexingAlertRecipients`: admins of the Market who hold `storefront.seo.manage`, are active,
 * verified and have an active second factor; at most 50. One plain-text mail each, with the new
 * value, the Market and the settings version only.
 *
 * At most once: the recipients are read first (a failed read throws, so the delivery is retried),
 * then the delivery is recorded in the inbox, and only the run that recorded it sends. A failed
 * send is therefore not repeated (the change itself is in the SEO tab's history and the audit log);
 * sends run one after another, each within its timeout and all within the budget. Logs carry counts
 * only, never an address.
 */
export class SendSeoIndexingChangedMail extends UseCase<
  SeoIndexingMailInput,
  SeoIndexingMailOutput,
  SeoIndexingMailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-seo-indexing-changed-mail',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendSeoIndexingChangedMail');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SeoIndexingMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SeoIndexingMailInput,
  ): Promise<Result<SeoIndexingMailOutput, SeoIndexingMailFailure>> {
    const { deps } = this;
    const { market } = context;
    const fields = {
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: market.marketId,
      correlationId: context.correlationId,
    };
    const read = await deps.identity.seoIndexingAlertRecipients(context);
    if (!read.ok) {
      if (read.error.code === 'access.denied') return err({ code: 'access.denied' });
      throw new Error('notifications.seo-indexing-mail: the recipients could not be read');
    }
    const recipients = read.value;
    // Composed before the inbox mark: Market configuration that cannot be read throws, so the
    // delivery is retried instead of being marked with nothing sent.
    const composed = seoIndexingChangedMail({
      indexing: input.indexing,
      version: input.version,
      marketId: market.marketId,
      locale: deps.policy.defaultLocale(market),
    });
    const from = deps.policy.mailSender(market);
    const marked = await deps.unitOfWork.runOnce(market, input.delivery, () =>
      Promise.resolve(ok(undefined)),
    );
    if (!marked.ok) throw new Error('notifications.seo-indexing-mail: the inbox unit failed');
    if (!marked.value.handled) {
      this.#logger.log({ msg: 'notifications.seo-indexing-mail.already-handled', ...fields });
      return ok({ code: 'seo-indexing-mail.already-handled' });
    }
    if (recipients.length === 0) {
      // Never silent: operations see that no senior admin gets the mail.
      this.#logger.warn({ msg: 'notifications.seo-indexing-mail.no-recipients', ...fields });
    }
    const counts = await fanOut(
      deps.transport,
      recipients.map((to) => ({
        mail: 'notifications.seo-indexing-changed',
        to,
        from,
        subject: composed.subject,
        text: composed.text,
        family: composed.family,
        marketId: market.marketId,
      })),
      { sendTimeoutMs: SEO_INDEXING_MAIL_SEND_TIMEOUT_MS, budgetMs: SEO_INDEXING_MAIL_BUDGET_MS },
    );
    const output = {
      code: 'seo-indexing-mail.sent' as const,
      recipients: recipients.length,
      ...counts,
    };
    const log = {
      msg: 'notifications.seo-indexing-mail.sent',
      ...output,
      indexing: input.indexing,
      ...fields,
    };
    if (counts.failed > 0 || counts.notAttempted > 0) this.#logger.warn(log);
    else this.#logger.log(log);
    return ok(output);
  }
}
