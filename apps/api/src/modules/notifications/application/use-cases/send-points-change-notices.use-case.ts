import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { LoyaltyNoticeFacade, ProgramNotice } from '../../../loyalty';
import { pointsChangeMail } from '../points-change-mail';
import { isNoticeDue, nextNoticeTry } from '../../domain/points-change-notice';
import { buyerLanguage, type BuyerTextDependencies } from '../buyer-texts';
import { messageOf } from '../typed-mail';
import type { PointsChangeNoticeRepository } from '../ports/points-change-notice.repository';

/** Buyers read per page. */
export const POINTS_NOTICE_PAGE_SIZE = 500;
/** Attempts per run, and how long a run goes on; the next run continues. */
export const MAX_POINTS_NOTICES_PER_RUN = 2000;
export const POINTS_NOTICE_RUN_MS = 240_000;
/** This many refusals in a row end the run: the mail provider refuses everything. */
export const MAX_NOTICE_REFUSALS_IN_A_ROW = 5;
/**
 * A row is kept this long. It must outlive the change it is about, which can be planned 400 days
 * ahead: without its row a buyer would be told again.
 */
export const POINTS_NOTICE_KEPT_DAYS = 500;
/** Rows deleted per unit, and units per run; the next run continues. */
export const POINTS_NOTICE_PURGE_BATCH = 1000;
export const MAX_POINTS_NOTICE_PURGE_BATCHES = 10;

export interface PointsChangeNoticeDependencies extends BuyerTextDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly loyalty: LoyaltyNoticeFacade;
  readonly notices: PointsChangeNoticeRepository;
  readonly transport: MailTransport;
  /** The mail texts an admin put in force (ADR-0075). */
  readonly mailTexts: MailTextsReader;
  readonly clock: Clock;
}

type Counts = { sent: number; 'no-address': number; failed: number };

export interface SendPointsChangeNoticesOutput {
  /** The version that was announced; null when no change waits. */
  readonly version: number | null;
  readonly outcomes: Readonly<Counts>;
  readonly purged: number;
}

export type SendPointsChangeNoticesFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'notifications.points-change-notices-failed' };

/** What ends a run early, by a code that is safe to log. */
class RunFailed extends Error {}

/**
 * `notifications.send-points-change-notices` (marketing plan R20, PR 6.2; rule `system`, run by the
 * job `notifications.points-change-notices` for each hosted Market): tells every buyer with points
 * what a published change of the points program takes away, before it starts. An account notice, not
 * marketing: no consent, quiet hours or weekly limit. It asks loyalty again before each mail whether
 * the change still waits, so nobody is told about a cancelled one. An attempt is taken before the
 * send and the row closed after it: a mail that did not leave is tried again, later each time, and
 * a crash between the two can send one a second time. Buyers who get their first points while the
 * change waits are told too. Safe to run twice and concurrently.
 */
export class SendPointsChangeNotices extends UseCase<
  Record<string, never>,
  SendPointsChangeNoticesOutput,
  SendPointsChangeNoticesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-points-change-notices',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendPointsChangeNotices');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PointsChangeNoticeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SendPointsChangeNoticesOutput, SendPointsChangeNoticesFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const outcomes: Counts = { sent: 0, 'no-address': 0, failed: 0 };
    let version: number | null = null;
    let failed = false;
    try {
      const notice = answer(await this.deps.loyalty.pendingNotice(context));
      if (notice !== null) {
        version = notice.version;
        await this.#tellAll(context, notice, outcomes);
      }
    } catch (error) {
      failed = true;
      this.#warn(context, error, outcomes);
    }
    // The retention runs also when no change waits or the mails failed.
    const purged = await this.#purge(context);
    return failed || purged === null
      ? err({ code: 'notifications.points-change-notices-failed' })
      : ok({ version, outcomes, purged });
  }

  async #tellAll(context: CallContext, notice: ProgramNotice, outcomes: Counts): Promise<void> {
    const { clock, loyalty, notices, policy, unitOfWork } = this.deps;
    const { market } = context;
    const pointsUrl = policy.pointsPage(market);
    if (pointsUrl === null) throw new RunFailed('points-page.unset');
    const start = clock.now();
    let after: Id<'Account'> | null = null;
    let tried = 0;
    let refusals = 0;
    const timeIsUp = () =>
      clock.now().epochMilliseconds - start.epochMilliseconds > POINTS_NOTICE_RUN_MS;
    while (!timeIsUp()) {
      const buyers: readonly Id<'Account'>[] = answer(
        await loyalty.buyersWithPoints(context, { after, limit: POINTS_NOTICE_PAGE_SIZE }),
      );
      const records = answer(
        await unitOfWork.run(
          market,
          async () => ok(await notices.recordsOf(market, notice.version, buyers)),
          { readOnly: true },
        ),
      );
      for (const accountId of buyers) {
        const now = clock.now();
        const record = records.get(accountId);
        if (!isNoticeDue(record, now)) continue;
        if (tried === MAX_POINTS_NOTICES_PER_RUN || timeIsUp()) return;
        // Cancelled or started meanwhile: nobody else is told.
        if (!answer(await loyalty.isPending(context, notice.version))) return;
        const attempts = record?.attempts ?? 0;
        const key = { version: notice.version, accountId };
        const taken = answer(
          await unitOfWork.run(market, async () =>
            ok(
              await notices.take(market, key, attempts, {
                now,
                nextTryAt: nextNoticeTry(attempts + 1, now),
              }),
            ),
          ),
        );
        if (!taken) continue;
        tried += 1;
        const outcome = await this.#tell(context, notice, pointsUrl, accountId);
        outcomes[outcome] += 1;
        if (outcome === 'failed') refusals += 1;
        if (outcome === 'sent') {
          refusals = 0;
          await unitOfWork.run(market, async () => {
            await notices.markSent(market, key, clock.now());
            return ok(undefined);
          });
        }
        if (refusals === MAX_NOTICE_REFUSALS_IN_A_ROW) throw new RunFailed('mail.refused');
      }
      if (buyers.length < POINTS_NOTICE_PAGE_SIZE) return;
      after = buyers.at(-1) ?? null;
    }
  }

  /** One buyer's mail. A fault stays with this buyer: one bad address must not stop the others. */
  async #tell(
    context: CallContext,
    notice: ProgramNotice,
    pointsUrl: string,
    accountId: Id<'Account'>,
  ): Promise<keyof Counts> {
    const { identity, mailTexts, policy, transport } = this.deps;
    try {
      const to = await identity.contactEmailOf(context, { kind: 'customer', accountId });
      if (!to.ok) return 'failed';
      if (to.value === null) return 'no-address';
      const chosen = await buyerLanguage(this.deps, context, accountId);
      const mail = pointsChangeMail({
        notice,
        pointsUrl,
        locale: policy.formatLocale(context.market),
        translated: chosen?.messages,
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
    const { clock, notices, unitOfWork } = this.deps;
    const cutoff = clock.now().subtract({ hours: POINTS_NOTICE_KEPT_DAYS * 24 });
    let purged = 0;
    try {
      for (let batch = 0; batch < MAX_POINTS_NOTICE_PURGE_BATCHES; batch += 1) {
        const done = answer(
          await unitOfWork.run(market, async () =>
            ok(await notices.purgeCreatedBefore(market, cutoff, POINTS_NOTICE_PURGE_BATCH)),
          ),
        );
        purged += done;
        if (done < POINTS_NOTICE_PURGE_BATCH) break;
      }
      return purged;
    } catch {
      return null;
    }
  }

  #warn(context: CallContext, error: unknown, outcomes: Counts): void {
    this.#logger.warn({
      msg: 'notifications.points-change-notices.failed',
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

/** The value of an answer; a refusal ends the run with its code. */
function answer<T>(result: Result<T, { readonly code: string }>): T {
  if (!result.ok) throw new RunFailed(result.error.code);
  return result.value;
}
