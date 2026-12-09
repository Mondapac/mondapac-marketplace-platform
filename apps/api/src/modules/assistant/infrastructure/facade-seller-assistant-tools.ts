import type { CallContext } from '@mondapac/shared-kernel';
import type { CatalogSellerAssistantFacade } from '../../catalog';
import type {
  SellerAssistantTools,
  SellerToolOutcome,
} from '../application/ports/seller-assistant';
import { meaningOf, type SellerReadToolRequest } from '../domain/seller-tools';
import { sellerText } from './facade-assistant-tools';

const answer = (forModel: unknown): SellerToolOutcome => ({
  forModel: JSON.stringify(forModel),
  isError: false,
});

const refusal = (error: string): SellerToolOutcome => ({
  forModel: JSON.stringify({ error }),
  isError: true,
});

const NOT_FOUND = refusal("not found among this seller's offers; say so and do not guess");
const FAILED = refusal('could not read the offers now; say so and do not guess');
const DENIED = refusal(
  "this seller user may not see the offers; tell them to ask their store's owner for access",
);

/** Text a person wrote, marked as data for the model (the marker cannot be forged inside it). */
const fenced = (text: string | null): string | null => sellerText(text, 200);

/** A code and the server's meaning of it: the model explains the meaning and guesses nothing. */
const coded = (code: string) => ({ code, meaning: meaningOf(code) });

/**
 * The seller tools over catalog's seller-assistant facade, with the seller's own `CallContext`
 * unchanged: the facade runs the seller panel's own use cases, so the gate, the permission and
 * the ownership check are the panel's (ADR-0019 R3). Product names and SKUs were written by
 * people: they are fenced as data for the model (R9).
 */
export class FacadeSellerAssistantTools implements SellerAssistantTools {
  constructor(private readonly catalog: CatalogSellerAssistantFacade) {}

  async run(context: CallContext, request: SellerReadToolRequest): Promise<SellerToolOutcome> {
    try {
      return request.tool === 'list_my_offers'
        ? await this.list(context, request.text, request.status)
        : await this.offer(context, request.offerId);
    } catch {
      return FAILED;
    }
  }

  private async list(
    context: CallContext,
    text: string | null,
    status: string | null,
  ): Promise<SellerToolOutcome> {
    const read = await this.catalog.ownOffers(context, { text, status });
    if (!read.ok) return read.error.code === 'access.denied' ? DENIED : FAILED;
    return answer({
      counts: read.value.counts,
      offers: read.value.items.map((row) => ({
        offer_id: row.offerId,
        product_name: fenced(row.productName),
        sku: fenced(row.sellerSku),
        status: coded(row.status),
        on_sale: row.status === 'published' && row.listed && row.offSaleCauses.length === 0,
      })),
    });
  }

  private async offer(context: CallContext, offerId: string): Promise<SellerToolOutcome> {
    const read = await this.catalog.ownOffer(context, offerId);
    if (!read.ok) {
      if (read.error.code === 'access.denied') return DENIED;
      return read.error.code === 'offer.not-found' ? NOT_FOUND : FAILED;
    }
    const offer = read.value;
    return answer({
      offer_id: offer.offerId,
      product_name: fenced(offer.productName),
      sku: fenced(offer.sellerSku),
      status: coded(offer.status),
      taken_off_sale_by_seller: offer.status === 'published' && !offer.listed,
      not_on_sale_because: offer.offSaleCauses.map(coded),
      change_waiting:
        offer.heldChange === null
          ? null
          : {
              status: coded(offer.heldChange.status),
              reasons: offer.heldChange.reasons.map(coded),
            },
      sent_back_because: offer.takeDownReason === null ? null : coded(offer.takeDownReason),
    });
  }
}
