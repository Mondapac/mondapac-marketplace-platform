import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ReviewsFacade } from '../../../reviews';
import type { TypedMailId } from '../../../../platform/mail/texts/mail-registry';
import { buyerLanguage } from '../buyer-texts';
import {
  noMarketingMailOutcomes,
  sendMarketingMail,
  type MarketingDependencies,
  type MarketingMailOutcome,
} from '../marketing-mail-flow';
import { marketingMailHold, type MarketingMailHold } from '../marketing-mail-limits-flow';
import { messageOf, renderMail } from '../typed-mail';
import type {
  ReviewRequest,
  ReviewRequestRepository,
  ReviewRequestStage,
} from '../ports/review-request.repository';

const HOUR_MS = 60 * 60 * 1000;

/**
 * The two mails of one delivered seller order (reviews v2 phase 5): delivered at least `fromHours`
 * and less than `toHours` ago. A stage that a run did not reach within its three days is not
 * sent late; a delivery older than 10 days gets nothing more.
 */
export const REVIEW_REQUEST_STAGES = [
  { stage: 1, fromHours: 48, toHours: 120, mail: 'notifications.review-request-first' },
  { stage: 2, fromHours: 168, toHours: 240, mail: 'notifications.review-request-second' },
] as const satisfies readonly {
  stage: ReviewRequestStage;
  fromHours: number;
  toHours: number;
  mail: TypedMailId;
}[];

/** Requests read per page, and pages per stage and run; the next run continues. */
export const REVIEW_REQUEST_PAGE_SIZE = 200;
export const MAX_REVIEW_REQUEST_PAGES = 10;
/** A request is kept this many days after its delivery (well past the 10-day window). */
export const REVIEW_REQUEST_RETENTION_DAYS = 30;
/** Rows deleted per unit, and units per run; the next run continues. */
export const REVIEW_REQUEST_PURGE_BATCH = 1000;
export const MAX_REVIEW_REQUEST_PURGE_BATCHES = 10;

export interface ReviewRequestDependencies extends MarketingDependencies {
  readonly reviews: ReviewsFacade;
  readonly requests: ReviewRequestRepository;
}

/** What happened to one due request: a mail outcome, or why no mail was tried. */
export type ReviewRequestOutcome = MarketingMailOutcome | 'reviewed' | 'closed';

export interface SendReviewRequestsOutput {
  readonly mode: 'off' | 'test' | 'live';
  /** What kept all marketing mail back in this run (or from some point on); null when nothing did. */
  readonly held: MarketingMailHold | null;
  readonly outcomes: Readonly<Record<ReviewRequestOutcome, number>>;
  readonly purged: number;
}

export type SendReviewRequestsFailure =
  { readonly code: 'access.denied' } | { readonly code: 'notifications.review-requests-failed' };

/**
 * `notifications.send-review-requests` (reviews v2 phase 5; rule `system`, run by the job
 * `notifications.review-requests` for each hosted Market): the "How was your order?" email. For
 * each stage it reads the delivered seller orders that are due, asks reviews whether the buyer may
 * still be asked (reviews on, window open, not reviewed or rated yet), takes the stage, and sends
 * through the marketing mail rule, which asks `legal` for the consent right before the send (owner
 * decision 2026-12-06: only buyers who agreed to marketing email); so an unsubscribe stops the
 * next mail. `test` mode reads only the configured test accounts. A stage is taken before its
 * send, also when reviews answer `reviewed` or `closed`: at most once, and a failed send is not
 * repeated. The first failure ends the run. Safe to run twice and concurrently.
 */
export class SendReviewRequests extends UseCase<
  Record<string, never>,
  SendReviewRequestsOutput,
  SendReviewRequestsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-review-requests',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendReviewRequests');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewRequestDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SendReviewRequestsOutput, SendReviewRequestsFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { requests, unitOfWork, policy, clock } = this.deps;
    const outcomes: Record<ReviewRequestOutcome, number> = {
      ...noMarketingMailOutcomes(),
      reviewed: 0,
      closed: 0,
    };
    const settings = policy.reviewRequests(market);
    const mode = settings?.mode ?? 'off';
    const now = clock.now();
    let failed = false;

    // `test` reads only the test accounts' requests; with none listed it reads nothing.
    const accountIds =
      mode === 'test' ? (settings?.testAccountIds ?? []).map((id) => id as Id<'Account'>) : null;
    const sends =
      settings !== null && mode !== 'off' && (accountIds === null || accountIds.length > 0);
    // Asked before any stage is taken: a stage held back now is still due when mail may go again.
    let held = sends ? await marketingMailHold(this.deps, context) : null;
    if (sends && held === null) {
      // The first failure ends the run: a systemic one (reviews, legal, identity or the transport
      // down) must not take, and so lose, every stage due in this run.
      run: for (const stage of REVIEW_REQUEST_STAGES) {
        let after: ReviewRequest | null = null;
        for (let page = 0; page < MAX_REVIEW_REQUEST_PAGES; page += 1) {
          const due = await unitOfWork.run(
            market,
            async () =>
              ok(
                await requests.due(market, {
                  stage: stage.stage,
                  deliveredFrom: now.subtract({ milliseconds: stage.toHours * HOUR_MS }),
                  deliveredTo: now.subtract({ milliseconds: stage.fromHours * HOUR_MS }),
                  after,
                  limit: REVIEW_REQUEST_PAGE_SIZE,
                  ...(accountIds === null ? {} : { accountIds }),
                }),
              ),
            { readOnly: true },
          );
          if (!due.ok) {
            this.#warn(context, stage.stage, 'read-refused');
            failed = true;
            break run;
          }
          for (const request of due.value) {
            held = await marketingMailHold(this.deps, context);
            if (held !== null) break run;
            const outcome = await this.ask(context, stage, request, settings.reviewsPage, now);
            if (outcome === 'failed') {
              failed = true;
              break run;
            }
            if (outcome !== 'taken-before') outcomes[outcome] += 1;
            // The hold began between the check above and the send: only this stage is used up.
            if (outcome === 'quiet-hours' || outcome === 'sender-unconfigured') {
              held = outcome;
              break run;
            }
          }
          if (due.value.length < REVIEW_REQUEST_PAGE_SIZE) break;
          after = due.value[due.value.length - 1]!;
        }
      }
    }

    // The retention runs in every mode, so rows kept before a switch-off still leave.
    let purged = 0;
    const cutoff = now.subtract({ milliseconds: REVIEW_REQUEST_RETENTION_DAYS * 24 * HOUR_MS });
    try {
      for (let batch = 0; batch < MAX_REVIEW_REQUEST_PURGE_BATCHES; batch += 1) {
        const done = await unitOfWork.run(market, async () =>
          ok(await requests.purgeDeliveredBefore(market, cutoff, REVIEW_REQUEST_PURGE_BATCH)),
        );
        if (!done.ok) {
          failed = true;
          break;
        }
        purged += done.value;
        if (done.value < REVIEW_REQUEST_PURGE_BATCH) break;
      }
    } catch {
      failed = true;
    }
    if (failed) return err({ code: 'notifications.review-requests-failed' });
    return ok({ mode, held, outcomes, purged });
  }

  /** Asks reviews, takes one stage of one seller order, then sends it. No id leaves in an error. */
  private async ask(
    context: CallContext,
    stage: (typeof REVIEW_REQUEST_STAGES)[number],
    request: ReviewRequest,
    reviewsPage: string,
    now: ReturnType<Clock['now']>,
  ): Promise<ReviewRequestOutcome | 'taken-before' | 'failed'> {
    try {
      const state = await this.deps.reviews.sellerOrderReviewState(context, request);
      if (!state.ok) {
        this.#warn(context, stage.stage, state.error.code);
        return 'failed';
      }
      const taken = await this.deps.unitOfWork.run(context.market, async () =>
        ok(await this.deps.requests.take(context.market, request.sellerOrderId, stage.stage, now)),
      );
      if (!taken.ok) {
        this.#warn(context, stage.stage, 'take-refused');
        return 'failed';
      }
      if (!taken.value) return 'taken-before';
      if (state.value !== 'open') return state.value;
      const chosen = await buyerLanguage(this.deps, context, request.accountId);
      const mail = renderMail(
        stage.mail,
        { reviewsUrl: reviewsLinkOf(reviewsPage, request.sellerOrderId) },
        chosen?.messages,
        await this.deps.mailTexts.inForce(context.market),
      );
      return await sendMarketingMail(this.deps, context, {
        accountId: request.accountId,
        kind: 'review-requests',
        // One language for the whole mail: its footer is translated only when the mail is.
        translated: mail.translated ? chosen?.messages : undefined,
        ...messageOf(mail, chosen),
        topic: 'order',
      });
    } catch (error) {
      // The error's class only: its message may carry an address.
      this.#warn(context, stage.stage, error instanceof Error ? error.name : 'unknown');
      return 'failed';
    }
  }

  #warn(context: CallContext, stage: ReviewRequestStage, cause: string): void {
    this.#logger.warn({
      msg: 'notifications.review-requests.failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
      stage,
      cause,
    });
  }
}

/**
 * The reviews page opened on this seller order's form (reviews v2 phase 5b). The id is only a
 * pointer: the page needs the buyer's own sign-in, shows nothing of another account and posts
 * nothing by itself, so the link carries no token.
 */
export function reviewsLinkOf(reviewsPage: string, sellerOrderId: string): string {
  const url = new URL(reviewsPage);
  url.searchParams.set('order', sellerOrderId);
  return url.toString();
}
