import type { DisputeCaseSources } from '../application/ports/dispute-case-sources';

/**
 * {@link DisputeCaseSources} until `DisputeEvidenceModule` binds the real ones at start (ordering,
 * shipping, notifications and customers reach this module, so it cannot import them). Before that
 * every read fails, which a caller shows as "not loaded" or refuses.
 */
export class LateBoundDisputeCaseSources implements DisputeCaseSources {
  #bound: DisputeCaseSources | null = null;

  readonly ordering: DisputeCaseSources['ordering'] = {
    orderFacts: async (context, orderId) => this.#sources().ordering.orderFacts(context, orderId),
    receipt: async (context, orderId) => this.#sources().ordering.receipt(context, orderId),
    buyer: async (context, orderId) => this.#sources().ordering.buyer(context, orderId),
  };
  readonly orderMails: DisputeCaseSources['orderMails'] = {
    buyerMailsOf: async (context, orderId) =>
      this.#sources().orderMails.buyerMailsOf(context, orderId),
  };
  readonly shipping: DisputeCaseSources['shipping'] = {
    adminCarrierDetail: async (context, sellerOrderId) =>
      this.#sources().shipping.adminCarrierDetail(context, sellerOrderId),
  };
  readonly reveals: DisputeCaseSources['reveals'] = {
    countReveal: async (context) => this.#sources().reveals.countReveal(context),
    noteAddressShown: async (context, accountId) =>
      this.#sources().reveals.noteAddressShown(context, accountId),
  };

  bind(sources: DisputeCaseSources): void {
    this.#bound = sources;
  }

  #sources(): DisputeCaseSources {
    if (this.#bound === null) {
      throw new Error('commission-payouts.dispute-case-sources: not bound');
    }
    return this.#bound;
  }
}
