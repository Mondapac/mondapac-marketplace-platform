import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CatalogFacade } from '../../../catalog';
import type { FirstPriceCheckStore, PostReviewFlag } from '../ports/first-price-reference';
import { referToCatalog } from '../reference/refer-to-catalog';

/** One delivery of `catalog.offer-published.v1`. */
export interface ReferPublishedOfferInput {
  readonly delivery: EventDelivery;
  readonly offerId: Id<'Offer'>;
  readonly sellerId: Id<'Seller'>;
}

export type ReferPublishedOfferFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'pricing.post-review.refused'; readonly catalogCode: string };

export interface ReferPublishedOfferDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reference: { readonly checks: Pick<FirstPriceCheckStore, 'postReviewFlagsOf'> };
  readonly catalog: Pick<CatalogFacade, 'referOfferForPostReview'>;
}

/**
 * The handler `pricing.refer-published-offer` (ADR-0071 decision 2; ADR-0051, R4). A first price set
 * before the seller's approval is checked and stored, and no admin list hears of it: the draft is
 * private. When its Offer is published, this handler hands the stored flags to catalog's
 * post-publication review list. Rule `system`, from `catalog.offer-published.v1`.
 *
 * The stored flags of the Offer are handed over, sent before or not: catalog keeps each (Offer,
 * reason, record) once, also after the review was decided, so a flag it already has and a redelivery
 * change nothing (no inbox row needed). A refusal is returned, and the subscriber throws so the
 * delivery is retried. Logs hold ids, codes and counts only.
 */
export class ReferPublishedOffer extends UseCase<
  ReferPublishedOfferInput,
  { readonly flags: number },
  ReferPublishedOfferFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'pricing.refer-published-offer',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('ReferPublishedOffer');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReferPublishedOfferDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReferPublishedOfferInput,
  ): Promise<Result<{ readonly flags: number }, ReferPublishedOfferFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { offerId, sellerId } = input;
    const read = await this.deps.unitOfWork.run<readonly PostReviewFlag[], never>(
      market,
      async () => ok(await this.deps.reference.checks.postReviewFlagsOf(market, offerId)),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('pricing.refer-published-offer: the unit failed');
    let refused: string | null = null;
    for (const flag of read.value) {
      const referred = await referToCatalog(this.deps.catalog, context, {
        offerId,
        sellerId,
        ...flag,
      });
      if (!referred.ok) {
        refused = referred.error.code;
        break;
      }
    }
    if (read.value.length > 0) {
      this.#logger.log({
        msg: 'pricing.refer-published-offer',
        code: refused ?? 'ok',
        flags: read.value.length,
        offerId,
        eventId: input.delivery.eventId,
        attempt: input.delivery.attempt,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return refused === null
      ? ok({ flags: read.value.length })
      : err({ code: 'pricing.post-review.refused', catalogCode: refused });
  }
}
