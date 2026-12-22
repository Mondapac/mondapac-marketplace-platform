import { parseId } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { PromotionsFacade, PublicOffer } from '../../promotions';
import type { ReviewsFacade } from '../../reviews';
import type { SellersFacade } from '../../sellers';
import type { ShippingFacade } from '../../shipping';
import type { ServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import type { AssistantTools, ToolOutcome } from '../application/ports/assistant-tools';
import type {
  AssistantCard,
  DeliveryAreaCard,
  OfferLine,
  OffersCard,
  RatingCard,
} from '../domain/cards';
import type { ToolRequest } from '../domain/tools';
import { sellerText } from './facade-assistant-tools';

const SHORT_LIMIT = 200;

const shown = (card: AssistantCard, forModel: unknown): ToolOutcome => ({
  forModel: JSON.stringify(forModel),
  isError: false,
  cards: [card],
  notices: [],
});

const notFound: ToolOutcome = Object.freeze({
  forModel: JSON.stringify({ error: 'not found in this store; say so and do not guess' }),
  isError: true,
  cards: [],
  notices: [],
});

const failed: ToolOutcome = Object.freeze({
  forModel: JSON.stringify({ error: 'could not read the store; say so and do not guess' }),
  isError: true,
  cards: [],
  notices: ['tool-failed' as const],
});

/** Reviews or promotions are switched off in the Market: nothing to show, nothing guessed. */
const switchedOff = (what: string): ToolOutcome => ({
  forModel: JSON.stringify({ status: `${what} are not offered in this store; say so briefly` }),
  isError: false,
  cards: [],
  notices: [],
});

const offerLineOf = (offer: PublicOffer): OfferLine | null =>
  offer.ref.kind !== 'promotion'
    ? null
    : {
        promotionId: offer.ref.id,
        reward: offer.reward,
        cap: offer.cap,
        minSpend: offer.minSpend,
        endsAt: offer.endsAt === null ? null : offer.endsAt.toString(),
        timeZone: offer.timeZone,
        audience: offer.audience,
        oncePerCustomer: offer.oncePerCustomer,
        limitedAreas: offer.limitedAreas,
        limitedItems: offer.limitedItems,
      };

/**
 * The buyer service tools of stage 4 (`check_delivery_area`, `review_summary`, `list_offers`) on
 * the READ facades of `shipping`, `reviews`, `promotions` and `sellers`, each called with the
 * buyer's `CallContext` unchanged (ADR-0019 R3); every other tool goes to `inner`. The buyer gets
 * a card built from those reads; the model gets only yes or no, or a count, never an amount, a
 * star average or a delivery fee, so it has nothing to repeat (the reply guard is the second
 * line). A failed read is reported as such: nothing is guessed.
 */
export class ServiceAssistantTools implements AssistantTools {
  constructor(
    private readonly inner: AssistantTools,
    private readonly shipping: ShippingFacade,
    private readonly areas: ServiceAreaReader,
    private readonly sellers: SellersFacade,
    private readonly reviews: ReviewsFacade,
    private readonly promotions: PromotionsFacade,
  ) {}

  async run(context: CallContext, request: ToolRequest): Promise<ToolOutcome> {
    if (
      request.tool !== 'check_delivery_area' &&
      request.tool !== 'review_summary' &&
      request.tool !== 'list_offers'
    ) {
      return this.inner.run(context, request);
    }
    try {
      switch (request.tool) {
        case 'check_delivery_area':
          return await this.deliveryArea(context, request.postcode, request.sellerId);
        case 'review_summary':
          return await this.rating(context, request.subject, request.id);
        case 'list_offers':
          return await this.offers(context, request.sellerId);
      }
    } catch {
      return failed;
    }
  }

  /** The published store of a seller id (slug, name, area), or null when it has none. */
  private async store(context: CallContext, sellerId: string) {
    const parsed = parseId<'Seller'>(sellerId);
    if (!parsed.ok) return { ok: true as const, store: null };
    const slugs = await this.sellers.publishedStoreSlugs(context, [parsed.value]);
    if (!slugs.ok) return { ok: false as const };
    const slug = slugs.value.get(parsed.value);
    if (slug === undefined) return { ok: true as const, store: null };
    const store = await this.sellers.publishedStore(context, slug);
    if (!store.ok) {
      return store.error.code === 'sellers.store-not-found'
        ? { ok: true as const, store: null }
        : { ok: false as const };
    }
    return {
      ok: true as const,
      store: {
        sellerId,
        slug,
        name: store.value.name,
        serviceAreaCode: store.value.serviceAreaCode,
      },
    };
  }

  private async deliveryArea(
    context: CallContext,
    postcode: string,
    sellerId: string | null,
  ): Promise<ToolOutcome> {
    const delivers = await this.shipping.deliversTo(context, postcode);
    if (!delivers.ok) return failed;
    const directory = await this.areas.directoryOf(context.market);
    const area = directory.areaFor(context.market.marketId, postcode);
    let store: DeliveryAreaCard['store'] = null;
    if (sellerId !== null) {
      const found = await this.store(context, sellerId);
      if (!found.ok) return failed;
      if (found.store === null) return notFound;
      const serves =
        delivers.value &&
        area !== undefined &&
        directory.sellerMayServe(context.market.marketId, found.store.serviceAreaCode, area.code);
      store = {
        sellerId: found.store.sellerId,
        slug: found.store.slug,
        name: found.store.name,
        serves,
      };
    }
    const card: DeliveryAreaCard = {
      kind: 'delivery-area',
      postcode,
      delivers: delivers.value,
      areaName: delivers.value ? (area?.names['en'] ?? null) : null,
      store,
    };
    return shown(card, {
      postcode,
      delivers: card.delivers,
      ...(store === null
        ? {}
        : { store: sellerText(store.name, SHORT_LIMIT), storeDelivers: store.serves }),
      shownToBuyer: 'the delivery area card; fees and times show in the cart and at checkout',
    });
  }

  private async rating(
    context: CallContext,
    subject: 'product' | 'seller',
    id: string,
  ): Promise<ToolOutcome> {
    let card: RatingCard;
    if (subject === 'product') {
      const productId = parseId<'Product'>(id);
      if (!productId.ok) return notFound;
      const read = await this.reviews.productSummary(context, productId.value);
      if (!read.ok) return read.error.code === 'reviews.disabled' ? switchedOff('reviews') : failed;
      const summary = read.value;
      const shownNow = summary.shown && summary.count > 0;
      card = {
        kind: 'rating',
        subject,
        id,
        count: summary.count,
        averageTimes100: shownNow ? summary.averageTimes100 : null,
        histogram: shownNow ? summary.histogram : null,
        shown: shownNow,
      };
    } else {
      const found = await this.store(context, id);
      if (!found.ok) return failed;
      if (found.store === null) return notFound;
      const sellerId = parseId<'Seller'>(id);
      if (!sellerId.ok) return notFound;
      const read = await this.reviews.sellerSummary(context, sellerId.value);
      if (!read.ok) return read.error.code === 'reviews.disabled' ? switchedOff('reviews') : failed;
      const summary = read.value;
      // Under the Market minimum the stars are not shown: one buyer's answer stays private.
      const shownNow = summary.meetsMinimum && summary.averageTimes100 !== null;
      card = {
        kind: 'rating',
        subject,
        id,
        count: summary.count,
        averageTimes100: shownNow ? summary.averageTimes100 : null,
        histogram: shownNow ? summary.histogram : null,
        shown: shownNow,
      };
    }
    return shown(card, {
      subject,
      id,
      reviews: card.count,
      shownToBuyer: card.shown
        ? 'the rating card with the stars; do not quote or judge them'
        : 'the rating card saying there are no ratings to show yet',
    });
  }

  private async offers(context: CallContext, sellerId: string | null): Promise<ToolOutcome> {
    let seller: ReturnType<typeof parseId<'Seller'>> | null = null;
    if (sellerId !== null) {
      const found = await this.store(context, sellerId);
      if (!found.ok) return failed;
      if (found.store === null) return notFound;
      seller = parseId<'Seller'>(sellerId);
      if (!seller.ok) return notFound;
    }
    const read = await this.promotions.liveOffers(context, {
      sellerId: seller !== null && seller.ok ? seller.value : null,
    });
    if (!read.ok) {
      return read.error.code === 'promotions.disabled' ? switchedOff('offers') : failed;
    }
    const offers = read.value.map(offerLineOf).filter((line): line is OfferLine => line !== null);
    const card: OffersCard = { kind: 'offers', sellerId, offers };
    return shown(card, {
      offers: offers.length,
      shownToBuyer:
        offers.length > 0
          ? 'the offers card with the terms; discounts apply in the cart at checkout, no code'
          : 'the offers card saying there are no offers right now',
    });
  }
}
