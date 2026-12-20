import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_PRODUCT_APPROVE } from '../../contracts/permissions';
import {
  offerChecklistBasis,
  type OfferChecklistActivity,
  type OfferChecklistDependencies,
} from '../offer-review-checklist';
import type { OfferRepository } from '../ports/offer.repository';
import type { OfferChecklistTick } from '../ports/offer-review-checklist.store';

export interface OfferReviewChecklistReadInput {
  readonly offerId: string;
}

/** The checklist page of an Offer's review (business activities v2, phase 5). */
export interface OfferReviewChecklistView {
  /** False when the seller already has a published Offer: no tick is needed. */
  readonly required: boolean;
  /** The seller's activities, main first, each with its review checklist. */
  readonly activities: readonly OfferChecklistActivity[];
  /** The ticks stored for this Offer (after its approval). */
  readonly ticks: readonly OfferChecklistTick[];
}

export type OfferReviewChecklistReadFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'offer.not-found' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

export interface OfferReviewChecklistReadDependencies extends OfferChecklistDependencies {
  readonly offers: OfferRepository;
}

/**
 * `offer.review-checklist-read` (business activities v2, phase 5; ADR-0040 decision 4): what the
 * reviewer of an Offer must tick before approving it (the review checklists of the seller's
 * activities, only on the seller's first Offer) and the ticks already stored. Rule: the key
 * `catalog.product.approve` and the admin population. Checklist text is admin-written activity
 * content; no seller data beyond activity ids is read.
 */
export class OfferReviewChecklistRead extends UseCase<
  OfferReviewChecklistReadInput,
  OfferReviewChecklistView,
  OfferReviewChecklistReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.offer-review-checklist-read',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OfferReviewChecklistReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: OfferReviewChecklistReadInput,
  ): Promise<Result<OfferReviewChecklistView, OfferReviewChecklistReadFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const id = parseId<'Offer'>(typeof input?.offerId === 'string' ? input.offerId : '');
    if (!id.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'offerId', code: 'format' }] });
    }
    const offerId: Id<'Offer'> = id.value;
    const { deps } = this;
    const read = await deps.unitOfWork.run(
      market,
      async () => {
        const offer = await deps.offers.findById(market, offerId);
        return ok(offer === null ? null : offer.state.sellerId);
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    if (read.value === null) return err({ code: 'offer.not-found' });
    const basis = await offerChecklistBasis(deps, context, offerId, read.value);
    if (!basis.ok) return err(basis.error);
    const ticks = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.offerChecklist.ticksOf(market, offerId)),
      { readOnly: true },
    );
    if (!ticks.ok) return err({ code: 'access.unavailable' });
    return ok({
      required: basis.value.required,
      activities: basis.value.activities,
      ticks: ticks.value,
    });
  }
}
