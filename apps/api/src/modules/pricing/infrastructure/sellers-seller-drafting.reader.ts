import type { CallContext } from '@mondapac/shared-kernel';
import type { SellersFacade } from '../../sellers';
import type { SellerDraftingReader } from '../application/ports/seller-drafting.reader';

/** {@link SellerDraftingReader} on `sellers.draftingEligibility`: a thrown error is `closed`. */
export class SellersSellerDraftingReader implements SellerDraftingReader {
  constructor(private readonly sellers: Pick<SellersFacade, 'draftingEligibility'>) {}

  async draftingEligibility(context: CallContext): Promise<'approved' | 'drafting' | 'closed'> {
    try {
      return await this.sellers.draftingEligibility(context);
    } catch {
      return 'closed';
    }
  }
}
