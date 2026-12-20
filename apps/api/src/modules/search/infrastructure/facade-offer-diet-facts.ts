import type { CallContext, Id } from '@mondapac/shared-kernel';
import { MAX_FACADE_BATCH, type CatalogFacade } from '../../catalog';
import type { OfferDietIndexFacts, OfferDietSource } from '../application/ports/offer-diet-facts';

/**
 * {@link OfferDietSource} over catalog's `dietFacts`, in calls of at most {@link MAX_FACADE_BATCH}
 * Offers. Any refusal or fault (`catalog.unavailable` when the shop-level list could not be read)
 * is `null`; there is no partial answer. An Offer whose product holds no food facts is `null` in
 * the map; one catalog did not answer is absent.
 */
export class FacadeOfferDietFacts implements OfferDietSource {
  constructor(private readonly catalog: CatalogFacade) {}

  async dietFacts(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, OfferDietIndexFacts | null> | null> {
    const distinct = [...new Set(offerIds)];
    const out = new Map<Id<'Offer'>, OfferDietIndexFacts | null>();
    try {
      for (let at = 0; at < distinct.length; at += MAX_FACADE_BATCH) {
        const answer = await this.catalog.dietFacts(
          context,
          distinct.slice(at, at + MAX_FACADE_BATCH),
        );
        if (!answer.ok) return null;
        for (const [offerId, facts] of answer.value) {
          if (!facts.recorded) {
            out.set(offerId, null);
            continue;
          }
          out.set(offerId, {
            contains: [...facts.contains],
            mayContain: [...facts.mayContain],
            statementComplete: facts.statementComplete,
            freeFrom: [...facts.freeFrom],
            diets: [...facts.diets],
          });
        }
      }
    } catch {
      return null;
    }
    return out;
  }
}
