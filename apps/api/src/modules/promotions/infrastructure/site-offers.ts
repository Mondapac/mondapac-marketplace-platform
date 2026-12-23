import type { CallContext } from '@mondapac/shared-kernel';
import type { SiteOfferAnswer, SiteOfferSource, SlideOfferRef } from '../../storefront';
import { slideOfferKey } from '../../storefront';
import type { OfferRef, PromotionsFacade, SiteOfferStanding } from '../contracts';
import { MAX_SITE_OFFERS, siteOfferKey } from '../application/offer-flow';

/** The site offer of one standing: the facts the line is written from, never a code or a budget. */
function answerOf(standing: SiteOfferStanding): SiteOfferAnswer {
  const { offer } = standing;
  return {
    status: 'found',
    offer: {
      standing: standing.standing,
      heldBy: standing.heldBy,
      startsAt: offer?.startsAt ?? null,
      endsAt: offer?.endsAt ?? null,
      timeZone: offer?.timeZone ?? 'UTC',
      label: standing.name,
      line:
        offer === null
          ? null
          : {
              kind: 'reward',
              reward: offer.reward,
              cap: offer.cap,
              minSpend: offer.minSpend,
              audience: offer.audience,
              returningMinDays: offer.returningMinDays,
              oncePerCustomer: offer.oncePerCustomer,
              limitedAreas: offer.limitedAreas,
              limitedItems: offer.limitedItems,
            },
    },
  };
}

/**
 * Storefront's site offers for platform offers (`promotion`, `first-order`), answered from
 * promotions' own public facade in one read. What promotions leaves out is `missing`; a failed read
 * leaves every ref out, so the registry answers `unavailable`.
 */
export class StorefrontSiteOffers implements SiteOfferSource {
  constructor(private readonly promotions: PromotionsFacade) {}

  async describeMany(context: CallContext, refs: readonly SlideOfferRef[]) {
    const answers = new Map<string, SiteOfferAnswer>();
    const asked = refs.flatMap((ref): { key: string; ref: OfferRef }[] => {
      if (ref.kind === 'first-order') return [{ key: slideOfferKey(ref), ref }];
      if (ref.kind === 'promotion') {
        return [{ key: slideOfferKey(ref), ref: { kind: 'promotion', id: ref.id as never } }];
      }
      return [];
    });
    for (let start = 0; start < asked.length; start += MAX_SITE_OFFERS) {
      const part = asked.slice(start, start + MAX_SITE_OFFERS);
      try {
        const read = await this.promotions.siteOffers(
          context,
          part.map(({ ref }) => ref),
        );
        if (!read.ok) continue;
        for (const { key, ref } of part) {
          const standing = read.value.get(siteOfferKey(ref));
          answers.set(key, standing === undefined ? { status: 'missing' } : answerOf(standing));
        }
      } catch {
        // Left out: unavailable.
      }
    }
    return answers;
  }
}
