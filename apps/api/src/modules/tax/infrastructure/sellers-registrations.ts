import { Logger } from '@nestjs/common';
import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import {
  MAX_TAX_REGISTRATION_IDS,
  type SellerTaxRegistrationReader,
} from '../../sellers/contracts/seller-tax-registration.contract';
import type { SellerRegistrations } from '../application/ports/seller-registrations';
import type { SellerRegistration } from '../contracts/tax.facade';

/**
 * {@link SellerRegistrations} over `sellers`' restricted contract, in batches at one instant. A read
 * that fails stops checkouts, so it is logged: a fixed reason, never a seller, status or period.
 */
export class SellersRegistrations implements SellerRegistrations {
  readonly #logger = new Logger('TaxSellerRegistrations');

  constructor(private readonly sellers: SellerTaxRegistrationReader) {}

  async at(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
    instant: Temporal.Instant,
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerRegistration> | null> {
    const ids = [...new Set(sellerIds)];
    const found = new Map<Id<'Seller'>, SellerRegistration>();
    try {
      for (let from = 0; from < ids.length; from += MAX_TAX_REGISTRATION_IDS) {
        const batch = ids.slice(from, from + MAX_TAX_REGISTRATION_IDS);
        const answer = await this.sellers.taxRegistrationOf(context, batch, instant);
        if (!answer.ok) return this.#failed(context, answer.error.code);
        for (const id of batch) {
          const registration = answer.value.get(id);
          if (registration === undefined) return this.#failed(context, 'seller-missing');
          found.set(id, registration);
        }
      }
    } catch {
      return this.#failed(context, 'fault');
    }
    return found;
  }

  #failed(context: CallContext, reason: string): null {
    this.#logger.error({
      msg: 'tax.seller-registration-unavailable',
      reason,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return null;
  }
}
