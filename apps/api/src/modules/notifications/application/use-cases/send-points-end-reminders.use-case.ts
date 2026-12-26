import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { EndingPoints, EndingPointsPage, LoyaltyEndingFacade } from '../../../loyalty';
import { isNoticeDue } from '../../domain/points-change-notice';
import { nextReminderTry, reminderFor } from '../../domain/points-end-reminder';
import { buyerLanguage, type BuyerTextDependencies } from '../buyer-texts';
import { pointsEndingMail } from '../points-ending-mail';
import type {
  PointsEndReminderKey,
  PointsEndReminderRepository,
} from '../ports/points-end-reminder.repository';
import { messageOf } from '../typed-mail';

/** Buyers read per page. */
export const END_REMINDER_PAGE_SIZE = 500;
/** Attempts per run, and how long a run goes on; the next run continues. */
export const MAX_END_REMINDERS_PER_RUN = 2000;
export const END_REMINDER_RUN_MS = 240_000;
/** This many refusals in a row end the run: the mail provider refuses everything. */
export const MAX_REMINDER_REFUSALS_IN_A_ROW = 5;
/** A row is kept this long after the end it is about. */
export const END_REMINDER_KEPT_DAYS = 90;
/** Rows deleted per unit, and units per run; the next run continues. */
export const END_REMINDER_PURGE_BATCH = 1000;
export const MAX_END_REMINDER_PURGE_BATCHES = 10;

export interface PointsEndReminderDependencies extends BuyerTextDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly loyalty: LoyaltyEndingFacade;
  readonly reminders: PointsEndReminderRepository;
  readonly transport: MailTransport;
  /** The mail texts an admin put in force (ADR-0075). */
  readonly mailTexts: MailTextsReader;
  readonly clock: Clock;
}

type Counts = { sent: number; 'no-address': number; failed: number };

export interface SendPointsEndRemindersOutput {
  readonly outcomes: Readonly<Counts>;
  readonly purged: number;
}

export type SendPointsEndRemindersFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'notifications.points-end-reminders-failed' };

/** What ends a run early, by a code that is safe to log. */
class RunFailed extends Error {}

/**
 * `notifications.send-points-end-reminders` (marketing PR 6.7; rule `system`, run by the job
 * `notifications.points-end-reminders` for each hosted Market): reminds a buyer about 30 days and
 * again 7 days before unused points end. An account notice, not marketing: no consent, quiet hours or
 * weekly limit. It asks loyalty about the buyer again before each mail, so one who bought meanwhile is
 * not told. An attempt is taken before the send and the row closed after it: a mail that did not leave
 * is tried again, and a crash between the two can send one a second time. Safe to run twice and
 * concurrently.
 */
export class SendPointsEndReminders extends UseCase<
  Record<string, never>,
  SendPointsEndRemindersOutput,
  SendPointsEndRemindersFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-points-end-reminders',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendPointsEndReminders');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PointsEndReminderDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SendPointsEndRemindersOutput, SendPointsEndRemindersFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const outcomes: Counts = { sent: 0, 'no-address': 0, failed: 0 };
    let failed = false;
    try {
      await this.#remindAll(context, outcomes);
    } catch (error) {
      failed = true;
      this.#warn(context, error, outcomes);
    }
    // The retention runs also when nothing ends or the mails failed.
    const purged = await this.#purge(context);
    return failed || purged === null
      ? err({ code: 'notifications.points-end-reminders-failed' })
      : ok({ outcomes, purged });
  }

  async #remindAll(context: CallContext, outcomes: Counts): Promise<void> {
    const { clock, loyalty, policy, reminders, unitOfWork } = this.deps;
    const { market } = context;
    const start = clock.now();
    const timeIsUp = () =>
      clock.now().epochMilliseconds - start.epochMilliseconds > END_REMINDER_RUN_MS;
    let after: Id<'Account'> | null = null;
    let tried = 0;
    let refusals = 0;
    while (!timeIsUp()) {
      const page: EndingPointsPage | null = answer(
        await loyalty.endingSoon(context, { after, limit: END_REMINDER_PAGE_SIZE }),
      );
      if (page === null) return;
      const pointsUrl = policy.pointsPage(market);
      if (pointsUrl === null) throw new RunFailed('points-page.unset');
      const records = answer(
        await unitOfWork.run(
          market,
          async () =>
            ok(
              await reminders.recordsOf(
                market,
                page.buyers.map(({ accountId }) => accountId),
              ),
            ),
          { readOnly: true },
        ),
      );
      const byKey = new Map(records.map((record) => [keyText(record), record]));
      for (const { accountId, endsAt } of page.buyers) {
        const now = clock.now();
        const days = reminderFor(endsAt, page.timeZone, now);
        if (days === null) continue;
        const key: PointsEndReminderKey = { accountId, endsAt, days };
        const record = byKey.get(keyText(key));
        if (!isNoticeDue(record, now)) continue;
        if (tried === MAX_END_REMINDERS_PER_RUN || timeIsUp()) return;
        // Bought or used meanwhile, or everything was switched off: nothing ends on that day.
        const ending = answer(await loyalty.endingOf(context, accountId));
        if (ending === null || !ending.endsAt.equals(endsAt)) continue;
        const attempts = record?.attempts ?? 0;
        const taken = answer(
          await unitOfWork.run(market, async () =>
            ok(
              await reminders.take(market, key, attempts, {
                now,
                nextTryAt: nextReminderTry(attempts + 1, now),
              }),
            ),
          ),
        );
        if (!taken) continue;
        tried += 1;
        const outcome = await this.#remind(context, page, pointsUrl, ending);
        outcomes[outcome] += 1;
        if (outcome === 'failed') refusals += 1;
        if (outcome === 'sent') {
          refusals = 0;
          answer(
            await unitOfWork.run(market, async () =>
              ok(await reminders.markSent(market, key, clock.now())),
            ),
          );
        }
        if (refusals === MAX_REMINDER_REFUSALS_IN_A_ROW) throw new RunFailed('mail.refused');
      }
      after = page.next;
      if (after === null) return;
    }
  }

  /** One buyer's mail. A fault stays with this buyer: one bad address must not stop the others. */
  async #remind(
    context: CallContext,
    { pointsName, timeZone }: EndingPointsPage,
    pointsUrl: string,
    ending: EndingPoints,
  ): Promise<keyof Counts> {
    const { identity, mailTexts, policy, transport } = this.deps;
    const { accountId } = ending;
    try {
      const to = await identity.contactEmailOf(context, { kind: 'customer', accountId });
      if (!to.ok) return 'failed';
      if (to.value === null) return 'no-address';
      const chosen = await buyerLanguage(this.deps, context, accountId);
      const mail = pointsEndingMail({
        ending,
        pointsName,
        timeZone,
        pointsUrl,
        locale: policy.formatLocale(context.market),
        translated: chosen,
        edited: await mailTexts.inForce(context.market),
      });
      await transport.send({
        ...messageOf(mail, chosen),
        to: to.value,
        from: policy.mailSender(context.market),
        marketId: context.market.marketId,
      });
      return 'sent';
    } catch {
      return 'failed';
    }
  }

  /** Deletes the rows past their retention; null when that fails. */
  async #purge({ market }: CallContext): Promise<number | null> {
    const { clock, reminders, unitOfWork } = this.deps;
    const cutoff = clock.now().subtract({ hours: END_REMINDER_KEPT_DAYS * 24 });
    let purged = 0;
    try {
      for (let batch = 0; batch < MAX_END_REMINDER_PURGE_BATCHES; batch += 1) {
        const done = answer(
          await unitOfWork.run(market, async () =>
            ok(await reminders.purgeEndedBefore(market, cutoff, END_REMINDER_PURGE_BATCH)),
          ),
        );
        purged += done;
        if (done < END_REMINDER_PURGE_BATCH) break;
      }
      return purged;
    } catch {
      return null;
    }
  }

  #warn(context: CallContext, error: unknown, outcomes: Counts): void {
    this.#logger.warn({
      msg: 'notifications.points-end-reminders.failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
      // This run's own code, else the error's class only: its message may carry an address.
      cause:
        error instanceof RunFailed
          ? error.message
          : error instanceof Error
            ? error.name
            : 'unknown',
      ...outcomes,
    });
  }
}

const keyText = ({ accountId, endsAt, days }: PointsEndReminderKey) =>
  `${accountId}|${endsAt.epochMilliseconds}|${days}`;

/** The value of an answer; a refusal ends the run with its code. */
function answer<T>(result: Result<T, { readonly code: string }>): T {
  if (!result.ok) throw new RunFailed(result.error.code);
  return result.value;
}
