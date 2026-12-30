import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type {
  CommissionAnnouncement,
  CommissionAnnouncementsFacade,
} from '../../../commission-payouts';
import type { IdentityFacade } from '../../../identity';
import type { ApprovedSellersReader } from '../../../sellers';
import {
  MAX_NOTICE_CATEGORY,
  NOTICES_PER_SELLER,
  PAYOUT_SETTING_CODES,
  SELLER_CATEGORY_COMMISSION_CHANGED,
  SELLER_COMMISSION_RATE_CHANGED,
  SELLER_DISPUTE_DEADLINE_CHANGED,
  SELLER_EXCLUSIVE_COMMISSION_CHANGED,
  SELLER_MOVED_PRODUCTS_COMMISSION_CHANGED,
  SELLER_PAYOUT_SETTING_CHANGED,
} from '../../domain/in-app-notice';
import { isNoticeDue, nextNoticeTry, type NoticeRecord } from '../../domain/points-change-notice';
import { commissionChangeMail } from '../commission-change-mail';
import type { CommissionChangeNoticeRepository } from '../ports/commission-change-notice.repository';
import type { InAppNoticeRepository, NewNotice } from '../ports/in-app-notice.repository';
import type { NotificationsPolicy } from '../ports/notifications-policy';

/** Sellers read per page. */
export const COMMISSION_NOTICE_PAGE_SIZE = 500;
/** Attempts per run, and how long a run goes on; the next run continues. */
export const MAX_COMMISSION_NOTICES_PER_RUN = 2000;
export const COMMISSION_NOTICE_RUN_MS = 240_000;
/** This many refusals in a row end the run: the mail provider refuses everything. */
export const MAX_COMMISSION_REFUSALS_IN_A_ROW = 5;
/** A row is kept longer than a change can be planned ahead: without it a seller is told again. */
export const COMMISSION_NOTICE_KEPT_DAYS = 500;
/** Rows deleted per unit, and units per run; the next run continues. */
export const COMMISSION_NOTICE_PURGE_BATCH = 1000;
export const MAX_COMMISSION_NOTICE_PURGE_BATCHES = 10;

export interface CommissionChangeNoticeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly commission: CommissionAnnouncementsFacade;
  readonly sellers: ApprovedSellersReader;
  readonly records: CommissionChangeNoticeRepository;
  readonly notices: InAppNoticeRepository;
  readonly identity: IdentityFacade;
  readonly transport: MailTransport;
  /** The mail texts an admin put in force (ADR-0075). */
  readonly mailTexts: MailTextsReader;
  readonly policy: NotificationsPolicy;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

type Counts = { sent: number; 'panel-only': number; 'no-address': number; failed: number };

export interface SendCommissionChangeNoticesOutput {
  /** The moments that were looked at; 0 when nothing has to be told. */
  readonly announcements: number;
  readonly outcomes: Readonly<Counts>;
  readonly purged: number;
}

export type SendCommissionChangeNoticesFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'notifications.commission-change-notices-failed' };

/** What ends a run early, by a code that is safe to log. */
class RunFailed extends Error {}

/** What a run has done so far. */
interface Run {
  readonly outcomes: Counts;
  readonly startedAt: number;
  tried: number;
  refusals: number;
}

/** The end of a long text: of "Pantry > Dates" the last name says which category it is. */
const endOf = (text: string, most: number): string => {
  const characters = Array.from(text);
  return characters.length <= most ? text : `…${characters.slice(1 - most).join('')}`;
};

const sameMoment = (a: CommissionAnnouncement, b: CommissionAnnouncement) =>
  a.versionId === b.versionId && a.moment === b.moment;

/**
 * `notifications.send-commission-change-notices` (ADR-0077, commission settings PR 2; rule `system`, run
 * by the job `notifications.commission-change-notices` for each hosted Market): tells every approved
 * seller what changes in the Market's commission and payout terms, and one seller what changes in its own
 * terms. Something worse is told in the panel and by email as soon as it is scheduled, and until it starts
 * to a seller approved meanwhile; its cancellation to those who were told; anything else in the panel once
 * it is in force. A value of the Market is not told to a seller whose own value holds. An account notice,
 * not marketing: no consent or weekly limit.
 *
 * The first attempt writes the notice of the panel with the seller's row, so it is written once. The row
 * closes after the mail: one that did not leave is tried again, later each time, and a crash between the
 * two can send one a second time. Before each seller it asks again whether the moment still holds. Safe
 * to run twice and concurrently.
 */
export class SendCommissionChangeNotices extends UseCase<
  Record<string, never>,
  SendCommissionChangeNoticesOutput,
  SendCommissionChangeNoticesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-commission-change-notices',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendCommissionChangeNotices');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionChangeNoticeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SendCommissionChangeNoticesOutput, SendCommissionChangeNoticesFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const run: Run = {
      outcomes: { sent: 0, 'panel-only': 0, 'no-address': 0, failed: 0 },
      startedAt: this.deps.clock.now().epochMilliseconds,
      tried: 0,
      refusals: 0,
    };
    let announcements = 0;
    let failed = false;
    try {
      const due = answer(await this.deps.commission.dueAnnouncements(context));
      announcements = due.length;
      for (const change of due) await this.#tellAll(context, change, run);
      // Too few sellers for the limit of refusals: say it all the same, and try again later.
      if (run.outcomes.failed > 0 && run.outcomes.sent === 0) {
        this.#warn(context, new RunFailed('mail.none-sent'), run.outcomes);
      }
    } catch (error) {
      failed = true;
      this.#warn(context, error, run.outcomes);
    }
    // The retention runs also when nothing is told or the mails failed.
    const purged = await this.#purge(context);
    return failed || purged === null
      ? err({ code: 'notifications.commission-change-notices-failed' })
      : ok({ announcements, outcomes: run.outcomes, purged });
  }

  #isOver({ tried, startedAt }: Run): boolean {
    const spent = this.deps.clock.now().epochMilliseconds - startedAt;
    return tried >= MAX_COMMISSION_NOTICES_PER_RUN || spent > COMMISSION_NOTICE_RUN_MS;
  }

  async #tellAll(context: CallContext, change: CommissionAnnouncement, run: Run): Promise<void> {
    const { clock, commission, records, sellers, unitOfWork } = this.deps;
    const { market } = context;
    let after: Id<'Seller'> | null = null;
    while (!this.#isOver(run)) {
      // The terms of one seller are told whatever its state is: it may still have money to be paid.
      const page: readonly Id<'Seller'>[] =
        change.sellerId === null
          ? answer(
              await sellers.approvedSellers(context, { after, limit: COMMISSION_NOTICE_PAGE_SIZE }),
            )
          : [change.sellerId];
      const read = answer(
        await unitOfWork.run(
          market,
          async () =>
            ok({
              own: await records.recordsOf(market, change, page),
              told:
                change.moment === 'cancelled'
                  ? await records.recordsOf(market, { ...change, moment: 'scheduled' }, page)
                  : null,
            }),
          { readOnly: true },
        ),
      );
      const { own, told } = read;
      const due = page.filter(
        (id) => isNoticeDue(own.get(id), clock.now()) && (told === null || told.has(id)),
      );
      // Who was told of a change hears of its cancellation, whatever values they have now.
      const untouched =
        due.length === 0 || change.sellerId !== null || change.moment === 'cancelled'
          ? new Set<Id<'Seller'>>()
          : answer(await commission.untouchedSellers(context, change, due));
      for (const sellerId of due) {
        if (untouched.has(sellerId)) continue;
        if (this.#isOver(run)) return;
        // Cancelled or started meanwhile: nobody else is told of this moment.
        const now = answer(await commission.dueAnnouncements(context));
        if (!now.some((other) => sameMoment(other, change))) return;
        await this.#tell(context, change, sellerId, own.get(sellerId), run);
      }
      if (page.length < COMMISSION_NOTICE_PAGE_SIZE) return;
      after = page.at(-1) ?? null;
    }
  }

  /** One attempt for one seller: the panel's notice with the first one, then the mail. */
  async #tell(
    context: CallContext,
    change: CommissionAnnouncement,
    sellerId: Id<'Seller'>,
    record: NoticeRecord | undefined,
    run: Run,
  ): Promise<void> {
    const { clock, notices, records, unitOfWork } = this.deps;
    const { market } = context;
    const { versionId, moment } = change;
    const key = { versionId, moment, sellerId };
    const attempts = record?.attempts ?? 0;
    const now = clock.now();
    const taken = answer(
      await unitOfWork.run(market, async () => {
        const nextTryAt = nextNoticeTry(attempts + 1, now);
        if (!(await records.take(market, key, attempts, { now, nextTryAt }))) return ok(false);
        if (attempts === 0) {
          const notice = this.#noticeOf(change, sellerId, now);
          await notices.add(market, [notice]);
          await notices.trim(market, notice.owner, NOTICES_PER_SELLER, notice.kind);
        }
        return ok(true);
      }),
    );
    if (!taken) return;
    run.tried += 1;
    const outcome = await this.#mail(context, change, sellerId);
    run.outcomes[outcome] += 1;
    if (outcome === 'failed') run.refusals += 1;
    if (outcome === 'sent' || outcome === 'panel-only') {
      if (outcome === 'sent') run.refusals = 0;
      await unitOfWork.run(market, async () => {
        await records.markSent(market, key, clock.now());
        return ok(undefined);
      });
    }
    if (run.refusals === MAX_COMMISSION_REFUSALS_IN_A_ROW) throw new RunFailed('mail.refused');
  }

  #noticeOf(
    { setting, moment, before, after, category, moved, startsAt, timeZone }: CommissionAnnouncement,
    sellerId: Id<'Seller'>,
    createdAt: NewNotice['createdAt'],
  ): NewNotice {
    const day = startsAt.toZonedDateTimeISO(timeZone);
    const params = { moment, startsOn: (day.year * 100 + day.month) * 100 + day.day };
    const notice = {
      id: this.deps.ids.next<'InAppNotice'>(),
      owner: { audience: 'seller' as const, sellerId },
      createdAt,
    };
    if (setting === 'exclusive-customer') {
      return { ...notice, kind: SELLER_EXCLUSIVE_COMMISSION_CHANGED, params };
    }
    if (setting === 'dispute-lead-days') {
      if (before === null || after === null || !('leadDays' in before) || !('leadDays' in after)) {
        throw new RunFailed('commission.no-lead-days');
      }
      const change = after.leadDays > before.leadDays ? 'earlier' : 'later';
      const { startsOn } = params;
      return { ...notice, kind: SELLER_DISPUTE_DEADLINE_CHANGED, params: { change, startsOn } };
    }
    const payout = PAYOUT_SETTING_CODES.find((code) => code === setting);
    if (payout !== undefined) {
      if (before === null || after === null || !('number' in before) || !('number' in after)) {
        throw new RunFailed('commission.no-number');
      }
      return {
        ...notice,
        kind: SELLER_PAYOUT_SETTING_CHANGED,
        params: { ...params, setting: payout, from: before.number, to: after.number },
      };
    }
    if (before === null || after === null || !('rateBps' in before) || !('rateBps' in after)) {
      throw new RunFailed('commission.no-rate');
    }
    const rates = { ...params, fromBps: Number(before.rateBps), toBps: Number(after.rateBps) };
    if (moved !== null) {
      return {
        ...notice,
        kind: SELLER_MOVED_PRODUCTS_COMMISSION_CHANGED,
        params: {
          ...rates,
          products: moved.products,
          category: endOf(moved.to, MAX_NOTICE_CATEGORY),
        },
      };
    }
    if (category !== null) {
      const name = endOf(category.path, MAX_NOTICE_CATEGORY);
      return {
        ...notice,
        kind: SELLER_CATEGORY_COMMISSION_CHANGED,
        params: { ...rates, category: name },
      };
    }
    return { ...notice, kind: SELLER_COMMISSION_RATE_CHANGED, params: rates };
  }

  /** One seller's mail. A fault stays with this seller: one bad address must not stop the others. */
  async #mail(
    context: CallContext,
    change: CommissionAnnouncement,
    sellerId: Id<'Seller'>,
  ): Promise<keyof Counts> {
    const { identity, mailTexts, policy, transport } = this.deps;
    const { market } = context;
    try {
      const mail = commissionChangeMail(
        change,
        { locale: policy.formatLocale(market), signInPage: policy.sellerSignInPage(market) },
        await mailTexts.inForce(market),
      );
      if (mail === null) return 'panel-only';
      const to = await identity.contactEmailOf(context, { kind: 'seller-owner', sellerId });
      if (!to.ok) return 'failed';
      if (to.value === null) return 'no-address';
      await transport.send({
        ...mail,
        to: to.value,
        from: policy.mailSender(market),
        marketId: market.marketId,
      });
      return 'sent';
    } catch {
      return 'failed';
    }
  }

  /** Deletes the rows past their retention; null when that fails. */
  async #purge({ market }: CallContext): Promise<number | null> {
    const { clock, records, unitOfWork } = this.deps;
    const cutoff = clock.now().subtract({ hours: COMMISSION_NOTICE_KEPT_DAYS * 24 });
    let purged = 0;
    try {
      for (let batch = 0; batch < MAX_COMMISSION_NOTICE_PURGE_BATCHES; batch += 1) {
        const done = answer(
          await unitOfWork.run(market, async () =>
            ok(await records.purgeCreatedBefore(market, cutoff, COMMISSION_NOTICE_PURGE_BATCH)),
          ),
        );
        purged += done;
        if (done < COMMISSION_NOTICE_PURGE_BATCH) break;
      }
      return purged;
    } catch {
      return null;
    }
  }

  #warn(context: CallContext, error: unknown, outcomes: Counts): void {
    this.#logger.warn({
      msg: 'notifications.commission-change-notices.failed',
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
