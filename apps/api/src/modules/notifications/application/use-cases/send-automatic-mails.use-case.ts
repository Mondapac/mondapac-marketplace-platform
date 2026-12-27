import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  AUTOMATIC_MAIL_KEPT_DAYS,
  AUTOMATIC_MAILS,
  type AutomaticMail,
  type AutomaticMailTimes,
} from '../../domain/automatic-mail';
import {
  AutomaticMailReadError,
  candidatesOf,
  sendAutomaticMail,
  switchedOnOf,
  withoutBlocked,
  type AutomaticMailDependencies,
  type AutomaticMailResult,
} from '../automatic-mail-flow';
import type { MarketingMailOutcome } from '../marketing-mail-flow';
import { marketingMailHold } from '../marketing-mail-limits-flow';
import type { AutomaticMailSettings } from '../ports/notifications-policy';

/** Customers read per page. */
export const AUTOMATIC_MAIL_PAGE_SIZE = 500;
/** Each message stops taking customers after this long; the next run goes on where it stopped. */
export const AUTOMATIC_MAIL_MESSAGE_MS = 80_000;
/** This many refusals in a row end the run: the mail provider refuses everything. */
export const MAX_REFUSALS_IN_A_ROW = 5;
/** Rows deleted per unit, and units per run; the next run continues. */
export const AUTOMATIC_MAIL_PURGE_BATCH = 1000;
export const MAX_AUTOMATIC_MAIL_PURGE_BATCHES = 10;

export type AutomaticMailCounts = Readonly<Record<Exclude<AutomaticMailResult, 'skipped'>, number>>;

export interface SendAutomaticMailsOutput {
  readonly mode: 'off' | 'test' | 'live';
  /** What kept all marketing mail back in this run (or from some point on); null when nothing did. */
  readonly held: MarketingMailOutcome | null;
  /** What became of the customers of each message that is switched on. */
  readonly messages: Readonly<Partial<Record<AutomaticMail, AutomaticMailCounts>>>;
  readonly purged: number;
}

export type SendAutomaticMailsFailure =
  { readonly code: 'access.denied' } | { readonly code: 'notifications.automatic-mails-failed' };

type Stop = { readonly held: MarketingMailOutcome } | { readonly failed: string };

/**
 * `notifications.send-automatic-mails` (marketing plan PR 5.4; rule `system`, run by the job
 * `notifications.automatic-mails` for each hosted Market): the welcome, coupon-ending and win-back
 * emails. A message goes out only while the Market's mode lets it and an admin has it switched on, at
 * the times the admin set; times that cannot be read end the run with nothing sent.
 * It pages the customers it may be due for, drops those who have had it, and sends each through
 * {@link sendAutomaticMail}. In `test` mode only the configured test accounts are mailed. A hold of
 * all marketing mail, a send without an answer, five refusals in a row or a read that fails end the
 * run. Safe to run twice and concurrently.
 */
export class SendAutomaticMails extends UseCase<
  Record<string, never>,
  SendAutomaticMailsOutput,
  SendAutomaticMailsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-automatic-mails',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendAutomaticMails');

  /**
   * Where a message stopped when its time ran out. In memory: a new process starts from the first
   * customer again, which costs time only, never a second mail.
   */
  readonly #resumeAfter = new Map<string, Id<'Account'>>();

  constructor(
    gate: UseCaseGate,
    private readonly deps: AutomaticMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SendAutomaticMailsOutput, SendAutomaticMailsFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const settings = this.deps.policy.automaticMails(context.market);
    const mode = settings?.mode ?? 'off';
    const messages: Partial<Record<AutomaticMail, AutomaticMailCounts>> = {};
    let stop: Stop | null = null;
    let failed = false;
    if (
      settings !== null &&
      (mode === 'live' || (mode === 'test' && settings.testAccountIds.length > 0))
    ) {
      try {
        const held = await marketingMailHold(this.deps, context);
        const on = held === null ? await switchedOnOf(this.deps, context) : null;
        stop = held === null ? null : { held };
        for (const message of AUTOMATIC_MAILS) {
          const times = on?.get(message);
          if (times === undefined || stop !== null) continue;
          const counts = {
            sent: 0,
            'held-out': 0,
            'weekly-limit': 0,
            'no-consent': 0,
            'no-address': 0,
            failed: 0,
          };
          messages[message] = counts;
          stop = await this.#sendAll(context, settings, message, times, counts);
        }
      } catch (error) {
        // The error's class, or a code of this module: another message may carry an address.
        stop = {
          failed:
            error instanceof AutomaticMailReadError
              ? error.message
              : error instanceof Error
                ? error.name
                : 'unknown',
        };
      }
      if (stop !== null && 'failed' in stop) {
        failed = true;
        this.#logger.warn({
          msg: 'notifications.automatic-mails.failed',
          marketId: context.market.marketId,
          correlationId: context.correlationId,
          cause: stop.failed,
          messages,
        });
      }
    }
    // The retention runs in every mode, so rows taken before a switch-off still leave.
    const purged = await this.#purge(context);
    if (failed || purged === null) return err({ code: 'notifications.automatic-mails-failed' });
    return ok({
      mode,
      held: stop !== null && 'held' in stop ? stop.held : null,
      messages,
      purged,
    });
  }

  /** Every customer one message is due for; answers what ends the run, or null. */
  async #sendAll(
    context: CallContext,
    settings: AutomaticMailSettings,
    message: AutomaticMail,
    times: AutomaticMailTimes,
    counts: Record<Exclude<AutomaticMailResult, 'skipped'>, number>,
  ): Promise<Stop | null> {
    const { clock } = this.deps;
    const start = clock.now();
    const place = `${context.market.marketId}|${message}`;
    const testers = settings.mode === 'test' ? new Set<string>(settings.testAccountIds) : null;
    let after: Id<'Account'> | null = this.#resumeAfter.get(place) ?? null;
    this.#resumeAfter.delete(place);
    let last = after;
    let refusals = 0;
    do {
      const now = clock.now();
      const page = await candidatesOf(this.deps, context, message, times, {
        now,
        after,
        limit: AUTOMATIC_MAIL_PAGE_SIZE,
      });
      const due = await withoutBlocked(
        this.deps,
        context,
        message,
        page.accountIds.filter((accountId) => testers === null || testers.has(accountId)),
        now,
      );
      for (const accountId of due) {
        const at = clock.now();
        if (at.epochMilliseconds - start.epochMilliseconds > AUTOMATIC_MAIL_MESSAGE_MS) {
          if (last !== null) this.#resumeAfter.set(place, last);
          this.#logger.warn({
            msg: 'notifications.automatic-mails.time-ran-out',
            marketId: context.market.marketId,
            correlationId: context.correlationId,
            message,
          });
          return null;
        }
        last = accountId;
        const { result, stop } = await sendAutomaticMail(
          this.deps,
          context,
          settings,
          message,
          times,
          accountId,
          at,
        );
        if (result !== 'skipped') counts[result] += 1;
        if (stop !== null) return stop;
        if (result === 'failed') refusals += 1;
        else if (result === 'sent') refusals = 0;
        if (refusals === MAX_REFUSALS_IN_A_ROW) return { failed: 'mail.transport-refused' };
      }
      after = page.nextAfter;
    } while (after !== null);
    return null;
  }

  /** Deletes the rows past their retention; null when that fails. */
  async #purge({ market }: CallContext): Promise<number | null> {
    const { clock, mails, unitOfWork } = this.deps;
    const cutoff = clock.now().subtract({ hours: AUTOMATIC_MAIL_KEPT_DAYS * 24 });
    let purged = 0;
    try {
      for (let batch = 0; batch < MAX_AUTOMATIC_MAIL_PURGE_BATCHES; batch += 1) {
        const done = await unitOfWork.run(market, async () =>
          ok(await mails.purgeTakenBefore(market, cutoff, AUTOMATIC_MAIL_PURGE_BATCH)),
        );
        if (!done.ok) return null;
        purged += done.value;
        if (done.value < AUTOMATIC_MAIL_PURGE_BATCH) break;
      }
      return purged;
    } catch {
      return null;
    }
  }
}
