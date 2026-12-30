import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { SELLERS_SELLER_FILE_REVIEW } from '../../contracts/permissions';
import { reminderRefusal, type ReminderRefusal } from '../../domain/application-reminder';
import { ApplicationReminderSent } from '../../domain/audit';
import {
  countReminder,
  reminderFactsOf,
  type ReminderReadDependencies,
} from '../application-reminder-flow';
import type { SellersUnavailable } from '../draft/draft-support';
import type { FileNotFound } from '../draft/draft-view';
import type { ApplicationReminderPolicy } from '../ports/application-reminders';
import type { SellerAccessReader } from '../ports/seller-access-reader';

export interface SendApplicationReminderInput {
  readonly sellerId?: unknown;
}

export interface ApplicationReminderSentView {
  /** How many went out for this application now, the automatic ones included. */
  readonly sentCount: number;
  readonly lastSentAt: Temporal.Instant;
}

export type SendApplicationReminderFailure =
  | FileNotFound
  | SellersUnavailable
  | { readonly code: 'access.denied' }
  | { readonly code: `reminder.${ReminderRefusal}` }
  /** Submitted, decided, outside the open areas, or sellers cannot sign up now. */
  | { readonly code: 'reminder.not-needed' }
  | { readonly code: 'conflict.stale' };

export interface SendApplicationReminderDependencies extends ReminderReadDependencies {
  readonly reminderPolicy: Pick<ApplicationReminderPolicy, 'signUpOpen'>;
  readonly accessReader: Pick<SellerAccessReader, 'accessOfMany'>;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

/**
 * `sellers.send-application-reminder` (seller sign-up journey PR 4.1): an admin sends the reminder of an
 * unfinished application by hand, also while the automatic ones are off. Rule `permissions
 * [sellers.seller-file.review]`. It is one of the at most three of the application and never within a day
 * of the one before; a seller that stopped the reminders gets none. The count, the event that mails it
 * and the audit row are one unit. An unknown, malformed or foreign id is `file.not-found`.
 */
export class SendApplicationReminder extends UseCase<
  SendApplicationReminderInput,
  ApplicationReminderSentView,
  SendApplicationReminderFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.send-application-reminder',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_FILE_REVIEW.key] },
  };

  readonly #logger = new Logger('SendApplicationReminder');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendApplicationReminderDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendApplicationReminderInput,
  ): Promise<Result<ApplicationReminderSentView, SendApplicationReminderFailure>> {
    let result: Result<ApplicationReminderSentView, SendApplicationReminderFailure>;
    try {
      result = await this.#remind(context, input ?? {});
    } catch (error) {
      this.#logger.error({
        msg: 'sellers.send-application-reminder.failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      result = err({ code: 'sellers.unavailable' });
    }
    this.#logger.log({
      msg: 'sellers.send-application-reminder',
      code: result.ok ? 'sent' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #remind(
    context: CallContext,
    input: SendApplicationReminderInput,
  ): Promise<Result<ApplicationReminderSentView, SendApplicationReminderFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const parsed = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
    if (parsed === null || !parsed.ok) return err({ code: 'file.not-found' });
    const sellerId = parsed.value;
    const { deps } = this;
    const facts = await reminderFactsOf(deps, context, sellerId);
    if (facts.kind === 'none') return err({ code: 'file.not-found' });
    if (facts.kind !== 'unfinished' || !(await deps.reminderPolicy.signUpOpen(context))) {
      return err({ code: 'reminder.not-needed' });
    }
    const access = await deps.accessReader.accessOfMany(context, [sellerId]);
    if (access.get(sellerId) !== 'pending') return err({ code: 'reminder.not-needed' });
    const now = deps.clock.now();
    const refusal = reminderRefusal(facts.sent, now);
    if (refusal !== null) return err({ code: `reminder.${refusal}` });

    return deps.unitOfWork.run<ApplicationReminderSentView, SendApplicationReminderFailure>(
      context.market,
      async () => {
        if (!(await countReminder(deps, context, sellerId, facts.sent, now, false))) {
          return err({ code: 'conflict.stale' });
        }
        const sentCount = (facts.sent?.sentCount ?? 0) + 1;
        await deps.audit.record(
          context,
          ApplicationReminderSent.entry(sellerId, { after: { reminder: sentCount } }),
        );
        return ok({ sentCount, lastSentAt: now });
      },
    );
  }
}
