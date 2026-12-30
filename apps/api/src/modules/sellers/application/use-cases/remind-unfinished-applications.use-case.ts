import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { reminderDue, reminderWindow } from '../../domain/application-reminder';
import {
  countReminder,
  reminderFactsOf,
  type ReminderReadDependencies,
} from '../application-reminder-flow';
import type { ApplicationReminderPolicy, ReminderCandidate } from '../ports/application-reminders';
import type { SellerAccessReader } from '../ports/seller-access-reader';

/** Files one step reads; the limit of the access reader. */
export const REMINDER_PAGE_SIZE = 100;
/** Reminders one run counts in a Market; the next run, an hour later, goes on. */
export const REMINDERS_PER_RUN = 500;

export interface RemindUnfinishedApplicationsDependencies extends ReminderReadDependencies {
  readonly reminderPolicy: ApplicationReminderPolicy;
  readonly accessReader: Pick<SellerAccessReader, 'accessOfMany'>;
  readonly outbox: OutboxWriter;
  readonly clock: Clock;
}

export interface RemindedApplications {
  readonly reminded: number;
  readonly failed: number;
}

/**
 * `sellers.remind-unfinished-applications` (seller sign-up journey PR 4.1), system actor, one Market per
 * run: counts a reminder for every application that was started, never submitted and left alone for 1, 3
 * or 7 days, and records the event that mails it, both in one unit. Nothing happens while the admin's
 * switch is off or sellers cannot sign up. An application of a seller that is decided, or whose address
 * is outside the open areas, is passed over. Two runs at once count one. One seller never stops the others.
 */
export class RemindUnfinishedApplications extends UseCase<
  void,
  RemindedApplications,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.remind-unfinished-applications',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('RemindUnfinishedApplications');

  constructor(
    gate: UseCaseGate,
    private readonly deps: RemindUnfinishedApplicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<RemindedApplications, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { reminderPolicy, reminders, accessReader, unitOfWork, clock } = this.deps;
    const counts = { reminded: 0, failed: 0 };
    if (!(await reminderPolicy.automatic(context))) return ok(counts);
    if (!(await reminderPolicy.signUpOpen(context))) return ok(counts);

    let after: Id<'Seller'> | null = null;
    for (;;) {
      const now = clock.now();
      const page = await unitOfWork.run<readonly ReminderCandidate[], never>(
        market,
        async () =>
          ok(await reminders.candidates(market, reminderWindow(now), after, REMINDER_PAGE_SIZE)),
        { readOnly: true },
      );
      if (!page.ok) throw new Error('remind-unfinished-applications: the read unit failed');
      const due = page.value.filter(({ lastWorkAt, sent }) => reminderDue(lastWorkAt, sent, now));
      const access =
        due.length === 0
          ? new Map()
          : await accessReader.accessOfMany(
              context,
              due.map(({ sellerId }) => sellerId),
            );
      for (const { sellerId, sent } of due) {
        if (access.get(sellerId) !== 'pending') continue;
        if (counts.reminded >= REMINDERS_PER_RUN) return ok(counts);
        try {
          const facts = await reminderFactsOf(this.deps, context, sellerId);
          if (facts.kind !== 'unfinished') continue;
          const counted = await unitOfWork.run<boolean, never>(market, async () =>
            ok(await countReminder(this.deps, context, sellerId, sent, now, true)),
          );
          if (counted.ok && counted.value) counts.reminded += 1;
        } catch (error) {
          counts.failed += 1;
          this.#logger.error({
            msg: 'sellers.remind-unfinished-applications.seller-failed',
            error: error instanceof Error ? error.name : 'unknown',
            sellerId,
            marketId: market.marketId,
            correlationId: context.correlationId,
          });
        }
      }
      if (page.value.length < REMINDER_PAGE_SIZE) return ok(counts);
      after = page.value.at(-1)!.sellerId;
    }
  }
}
