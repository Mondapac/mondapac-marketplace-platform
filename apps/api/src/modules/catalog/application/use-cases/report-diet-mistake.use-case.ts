import { Logger } from '@nestjs/common';
import { ALLERGEN_CODES, err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  DIET_REPORT_WINDOW_HOURS,
  DIET_REPORTS_PER_DAY,
  isDietReportReason,
  type DietReportReason,
} from '../../domain/diet-report';
import {
  DietReview,
  dietReviewReasonsOf,
  fingerprintFactsOf,
  hasNoFoodFacts,
} from '../../domain/diet-review';
import { DietReviewReported } from '../../domain/events';
import { checkFoodFacts } from '../../domain/food-facts';
import { isActingAsSession } from '../acting-as';
import { foodFactsHashOf } from '../diet-review/facts-hash';
import type { FoodBuyerDisplayReader } from '../ports/diet-facts';
import type {
  DietReportRepository,
  DietReviewRepository,
  DietReviewSampler,
  DietReviewSourceReader,
} from '../ports/diet-review';

export interface ReportDietMistakeInput {
  /** The product whose food facts the buyer saw (the id the food facts read answers). */
  readonly productId?: unknown;
  /** One of {@link DIET_REPORT_REASONS}. */
  readonly reason?: unknown;
}

export interface ReportDietMistakeOutput {
  readonly reported: true;
}

export type ReportDietMistakeFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'catalog.food-data-off' }
  | { readonly code: 'catalog.product-not-found' }
  | { readonly code: 'catalog.diet-report-limit' }
  | { readonly code: 'conflict.retry' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

export interface ReportDietMistakeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly dietReviews: DietReviewRepository;
  readonly dietReports: DietReportRepository;
  readonly dietSources: DietReviewSourceReader;
  readonly dietSampler: DietReviewSampler;
  readonly foodBuyerDisplay: FoodBuyerDisplayReader;
  /** `catalog.diet-review-reported.v1` when the report opened a row: search re-indexes. */
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

const ATTEMPTS = 3;

/**
 * What a report did, logged as `diet-report.<outcome>` (codes only). `reopened` is the abuse
 * signal: the report opened a row of facts an admin had approved, so they hide again.
 */
type Outcome = 'joined' | 'opened' | 'reopened' | 'repeated';

/**
 * `catalog.report-diet-mistake` (diet and allergen plan section 8, DA2 part 4): a signed-in buyer
 * reports a mistake in the food facts a product shows now, with one reason code. Rule
 * `own-resources` (the buyer's own report; the customer population, never an acting-as session).
 * Refused while the Market's "Show diet and allergen data to buyers" switch is off or unreadable
 * (`catalog.food-data-off`: the buyer saw nothing to report), for a product that is not published
 * in the Market or holds no food fact (`catalog.product-not-found`), and past 20 reports of the
 * account in 24 hours (`catalog.diet-report-limit`). In one unit:
 * - the same account reporting the same facts again changes nothing (idempotent; same answer);
 * - an open row of these facts gains the reason `buyer-report`;
 * - otherwise (no open row, an open row of older facts, or facts an admin decided before) a row of
 *   the current facts opens with `buyer-report` and the rules' reasons, superseding the older open
 *   row, and `catalog.diet-review-reported.v1` asks search to re-index: the permissive facts hide
 *   until an admin decides;
 * - the report is stored with the row it joined or opened (the admin sees counts per reason).
 * The answer never says which of these happened. Codes only in the log: never the buyer, a value
 * or an ingredient. A report that opens a row of facts an admin had approved logs
 * `diet-report.reopened` and is stored with `reopenedApproval` (the abuse signal the admin sees).
 */
export class ReportDietMistake extends UseCase<
  ReportDietMistakeInput,
  ReportDietMistakeOutput,
  ReportDietMistakeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.report-diet-mistake',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('ReportDietMistake');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReportDietMistakeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReportDietMistakeInput,
  ): Promise<Result<ReportDietMistakeOutput, ReportDietMistakeFailure>> {
    const result = await this.#report(context, input);
    this.#logger.log({
      msg: 'catalog.report-diet-mistake',
      code: result.ok ? `diet-report.${result.value}` : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result.ok ? ok({ reported: true }) : result;
  }

  async #report(
    context: CallContext,
    input: ReportDietMistakeInput,
  ): Promise<Result<Outcome, ReportDietMistakeFailure>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'customer') {
      return err({ code: 'access.denied' });
    }
    if (isActingAsSession(actor)) return err({ code: 'access.denied' });
    const productId =
      typeof input?.productId === 'string' ? parseId<'Product'>(input.productId) : null;
    if (productId === null || !productId.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'productId', code: 'format' }] });
    }
    const reason = input.reason;
    if (!isDietReportReason(reason)) {
      return err({ code: 'validation.failed', fields: [{ path: 'reason', code: 'value' }] });
    }
    // Read outside any unit; it never throws and answers false on any doubt (fail closed).
    if (!(await this.deps.foodBuyerDisplay.shown(context))) {
      return err({ code: 'catalog.food-data-off' });
    }
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      try {
        return await this.#write(context, actor.accountId, productId.value, reason);
      } catch (error) {
        if (!(error instanceof StaleAggregateError)) throw error;
      }
    }
    return err({ code: 'conflict.retry' });
  }

  async #write(
    context: CallContext,
    accountId: Id<'Account'>,
    productId: Id<'Product'>,
    reason: DietReportReason,
  ): Promise<Result<Outcome, ReportDietMistakeFailure>> {
    const { market } = context;
    const { deps } = this;
    const now = deps.clock.now();
    return deps.unitOfWork.run<Outcome, ReportDietMistakeFailure>(market, async () => {
      const source = await deps.dietSources.published(market, productId);
      const facts = source === null ? null : fingerprintFactsOf(source.attributeValues);
      if (source === null || facts === null || hasNoFoodFacts(facts)) {
        return err({ code: 'catalog.product-not-found' } as const);
      }
      const hash = foodFactsHashOf(facts);
      if (await deps.dietReports.exists(market, productId, hash, accountId)) {
        return ok('repeated' as const);
      }
      const since = now.subtract({ hours: DIET_REPORT_WINDOW_HOURS });
      if ((await deps.dietReports.countSince(market, accountId, since)) >= DIET_REPORTS_PER_DAY) {
        return err({ code: 'catalog.diet-report-limit' } as const);
      }
      const open = await deps.dietReviews.findOpenByProduct(market, productId);
      let review: DietReview;
      let outcome: Outcome;
      if (open !== null && open.state.factsHash === hash) {
        const added = open.addReason('buyer-report', now);
        if (!added.ok) throw new StaleAggregateError('diet-review', open.state.id);
        if (added.value && !(await deps.dietReviews.save(market, open))) {
          throw new StaleAggregateError('diet-review', open.state.id);
        }
        review = open;
        outcome = 'joined';
      } else {
        if (open !== null) {
          // Older facts than the published ones (the intake has not run yet): newer facts win.
          if (!open.supersede(now).ok || !(await deps.dietReviews.save(market, open))) {
            throw new StaleAggregateError('diet-review', open.state.id);
          }
        }
        // The abuse signal: these very facts were approved before, and this report hides them again.
        const reopenedApproval =
          (await deps.dietReviews.latestDecision(market, productId, hash)) === 'approved';
        const { warnings } = checkFoodFacts(facts, ALLERGEN_CODES);
        const rules = dietReviewReasonsOf({
          facts,
          warnings,
          sampleBucket: deps.dietSampler.bucketOf(market, productId, hash),
        });
        const opened = DietReview.open({
          id: deps.ids.next<'DietReview'>(),
          marketId: market.marketId,
          productId,
          ownerSellerId: source.ownerSellerId,
          revisionId: source.revisionId,
          factsHash: hash,
          reasons: ['buyer-report', ...rules.filter((one) => one !== 'sample')],
          now,
        });
        if (!opened.ok) throw new Error(`catalog.report-diet-mistake: ${opened.error.code}`);
        // The partial unique refuses a second open row: StaleAggregateError, asked again.
        await deps.dietReviews.insert(market, opened.value);
        review = opened.value;
        outcome = reopenedApproval ? 'reopened' : 'opened';
      }
      const stored = await deps.dietReports.insert(market, {
        id: deps.ids.next<'DietReport'>(),
        marketId: market.marketId,
        productId,
        factsHash: hash,
        accountId,
        reason,
        reviewId: review.state.id,
        reopenedApproval: outcome === 'reopened',
        reportedAt: now,
      });
      // Another request of the same buyer won the unique meanwhile: undo this unit, ask again.
      if (!stored) throw new StaleAggregateError('diet-report', productId);
      if (outcome === 'opened' || outcome === 'reopened') {
        await deps.outbox.append(context, [
          DietReviewReported.record({
            aggregateId: review.state.id,
            aggregateVersion: review.state.version,
            occurredAt: now,
            payload: { dietReviewId: review.state.id, productId },
          }),
        ]);
      }
      return ok(outcome);
    });
  }
}
