import type { CallContext } from '@mondapac/shared-kernel';
import type {
  SiteOffer,
  SiteOfferAnswer,
  SiteOfferReadOptions,
  SiteOfferSource,
  SlideOfferRef,
} from '../../storefront';
import { slideOfferKey } from '../../storefront';
import type { OfferRef, PromotionsFacade, SiteOfferStanding } from '../contracts';
import { MAX_SITE_OFFERS, siteOfferKey } from '../application/offer-flow';

/** The site offer of one standing: the facts the line is written from, never a code or a budget. */
function siteOfferOf(standing: SiteOfferStanding): SiteOffer {
  const { offer } = standing;
  return {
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
  };
}

/**
 * Storefront's site offers for platform offers (`promotion`, `first-order`), answered from
 * promotions' own public facade in one read. What promotions leaves out is `missing`; a failed read
 * leaves every ref out, so the registry answers `unavailable`.
 */
export class StorefrontSiteOffers implements SiteOfferSource {
  constructor(private readonly promotions: PromotionsFacade) {}

  async list(context: CallContext, ask: { readonly text: string | null }) {
    try {
      const read = await this.promotions.advertisableOffers(context, ask);
      if (!read.ok) {
        return read.error.code === 'promotions.disabled'
          ? ({ status: 'off' } as const)
          : ({ status: 'unavailable' } as const);
      }
      return {
        status: 'found',
        offers: read.value.offers.flatMap((standing) =>
          standing.ref.kind === 'promotion'
            ? [
                {
                  ref: { kind: 'promotion', id: standing.ref.id } as const,
                  offer: siteOfferOf(standing),
                },
              ]
            : [],
        ),
        more: read.value.more,
      } as const;
    } catch {
      return { status: 'unavailable' } as const;
    }
  }

  async describeMany(
    context: CallContext,
    refs: readonly SlideOfferRef[],
    options: SiteOfferReadOptions = {},
  ) {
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
          options,
        );
        if (!read.ok) continue;
        for (const { key, ref } of part) {
          const standing = read.value.get(siteOfferKey(ref));
          answers.set(
            key,
            standing === undefined
              ? { status: 'missing' }
              : { status: 'found', offer: siteOfferOf(standing) },
          );
        }
      } catch {
        // Left out: unavailable.
      }
    }
    return answers;
  }
}
