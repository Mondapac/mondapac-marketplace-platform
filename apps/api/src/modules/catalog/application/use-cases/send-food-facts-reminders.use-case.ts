import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { fingerprintFactsOf, hasNoFoodFacts } from '../../domain/diet-review';
import { FoodFactsConfirmationDue } from '../../domain/events';
import {
  FOOD_FACTS_CONFIRM_EVERY_DAYS,
  foodVerificationDueAt,
  remindedNow,
} from '../../domain/food-verification';
import { foodFactsHashOf } from '../diet-review/facts-hash';
import type { DietReviewSourceReader, FoodVerificationRepository } from '../ports/diet-review';

/** Products reminded in one run; the next run takes the rest. */
const BATCH = 200;

export interface SendFoodFactsRemindersDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly dietSources: DietReviewSourceReader;
  readonly foodVerifications: FoodVerificationRepository;
  readonly outbox: OutboxWriter;
  readonly clock: Clock;
}

/**
 * `catalog.send-food-facts-reminders` (diet and allergen DA2 part 4, plan 15b): the yearly "Still
 * correct?" reminder. Each seller product whose food facts were last verified a year ago or more,
 * and not reminded since, gets `reminded_at` and one `catalog.food-facts-confirmation-due.v1`, in
 * its own unit, conditional on the version read: a confirmation or a publish that won is never
 * overwritten (the product is skipped and the next verification starts its own year). The product
 * must still be the seller's, published, and show the facts the row verified; otherwise the row is
 * marked without a reminder (so it never blocks the scan), and the intake records any new facts. PLATFORM products are not reminded (no seller to
 * ask; their admin sees the due date). Rule `system`. No email (seller mail text needs the owner).
 */
export class SendFoodFactsReminders extends UseCase<
  Record<string, never>,
  { readonly reminded: number },
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.send-food-facts-reminders',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendFoodFactsReminders');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendFoodFactsRemindersDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<{ readonly reminded: number }, never>> {
    const { market } = context;
    const { deps } = this;
    const verifiedBefore = deps.clock.now().subtract({ hours: FOOD_FACTS_CONFIRM_EVERY_DAYS * 24 });
    const due = await deps.unitOfWork.run<readonly Id<'Product'>[], never>(
      market,
      async () => ok(await deps.foodVerifications.listDue(market, verifiedBefore, BATCH)),
      { readOnly: true },
    );
    if (!due.ok) return due;
    let reminded = 0;
    for (const productId of due.value) {
      try {
        if (await this.#remind(context, productId)) reminded += 1;
      } catch (error) {
        if (!(error instanceof StaleAggregateError)) throw error;
      }
    }
    this.#logger.log({
      msg: 'catalog.send-food-facts-reminders',
      reminded,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok({ reminded });
  }

  async #remind(context: CallContext, productId: Id<'Product'>): Promise<boolean> {
    const { market } = context;
    const { deps } = this;
    const done = await deps.unitOfWork.run<boolean, never>(market, async () => {
      const now = deps.clock.now();
      const stored = await deps.foodVerifications.find(market, productId);
      if (stored === null || stored.remindedAt !== null) return ok(false);
      if (foodVerificationDueAt(stored.verifiedAt).epochMilliseconds > now.epochMilliseconds) {
        return ok(false);
      }
      const source = await deps.dietSources.published(market, productId);
      const facts = source === null ? null : fingerprintFactsOf(source.attributeValues);
      const sellerId = source?.ownerSellerId ?? null;
      // Not the facts the row verified (removed, or changed and the intake has not run): no
      // reminder, but the row is marked all the same so it never heads the next scan again and
      // starves the others. Changed facts get a new row (reminded_at empty) from the intake.
      const asks =
        sellerId !== null &&
        facts !== null &&
        !hasNoFoodFacts(facts) &&
        foodFactsHashOf(facts) === stored.factsHash;
      const next = remindedNow(stored, now);
      if (!(await deps.foodVerifications.save(market, next))) {
        throw new StaleAggregateError('food-verification', productId);
      }
      if (!asks || sellerId === null) return ok(false);
      await deps.outbox.append(context, [
        FoodFactsConfirmationDue.record({
          aggregateId: productId,
          aggregateVersion: next.version,
          occurredAt: now,
          payload: { productId, sellerId },
        }),
      ]);
      return ok(true);
    });
    return done.ok && done.value;
  }
}
