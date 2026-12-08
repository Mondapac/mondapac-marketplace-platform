import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { OwnOfferRead } from '../application/use-cases/own-offer-read.use-case';
import type {
  OwnOffersList,
  OwnOffersPageOutput,
} from '../application/use-cases/own-offers-list.use-case';
import type {
  CatalogSellerAssistantFacade,
  SellerAssistantOffer,
  SellerAssistantOfferFailure,
  SellerAssistantOfferRow,
  SellerAssistantOffers,
} from '../contracts/catalog-seller-assistant.facade';

/** At most this many rows reach the model from one list call. */
export const SELLER_ASSISTANT_OFFER_ROWS = 10;

/** The fields both use cases answer and the assistant reads. */
type OwnOfferView = Pick<
  OwnOffersPageOutput['items'][number],
  'offerId' | 'product' | 'sellerSku' | 'status' | 'listed' | 'offSaleCauses'
>;

const rowOf = (view: OwnOfferView): SellerAssistantOfferRow => ({
  offerId: view.offerId,
  productName: view.product.name,
  sellerSku: view.sellerSku,
  status: view.status,
  listed: view.listed,
  offSaleCauses: view.offSaleCauses,
});

const failureOf = (code: string): SellerAssistantOfferFailure =>
  code === 'access.denied' ||
  code === 'access.unauthenticated' ||
  code === 'access.seller-not-approved'
    ? { code: 'access.denied' }
    : code === 'offer.not-found' || code === 'validation.failed'
      ? { code: 'offer.not-found' }
      : { code: 'catalog.unavailable' };

/**
 * Passes the caller's `CallContext` unchanged to the seller panel's own Offer reads, so the gate,
 * the permission and the seller's ownership checks run as for the panel. Only codes and names
 * leave: the use cases' answers carry no price, cost or stock, and the reviewer's note, the
 * proposed fields and the description are dropped here.
 */
export class CatalogSellerAssistantFacadeImplementation implements CatalogSellerAssistantFacade {
  constructor(
    private readonly list: OwnOffersList,
    private readonly read: OwnOfferRead,
  ) {}

  async ownOffers(
    context: CallContext,
    query: { readonly text: string | null; readonly status: string | null },
  ): Promise<Result<SellerAssistantOffers, SellerAssistantOfferFailure>> {
    const result = await this.list.execute(context, {
      page: 1,
      pageSize: 25,
      ...(query.text === null ? {} : { q: query.text }),
      ...(query.status === null ? {} : { status: query.status }),
    });
    if (!result.ok) return { ok: false, error: failureOf(result.error.code) };
    // Any list key selects the list mode, which always answers a page.
    const page = result.value as OwnOffersPageOutput;
    return {
      ok: true,
      value: {
        items: page.items.slice(0, SELLER_ASSISTANT_OFFER_ROWS).map(rowOf),
        counts: { ...page.counts },
      },
    };
  }

  async ownOffer(
    context: CallContext,
    offerId: string,
  ): Promise<Result<SellerAssistantOffer, SellerAssistantOfferFailure>> {
    const result = await this.read.execute(context, { offerId });
    if (!result.ok) return { ok: false, error: failureOf(result.error.code) };
    const view = result.value;
    const held = view.pendingChange ?? null;
    return {
      ok: true,
      value: {
        ...rowOf(view),
        heldChange: held === null ? null : { status: held.status, reasons: [...held.reasons] },
        takeDownReason: view.takeDown?.reasonCode ?? null,
      },
    };
  }
}
