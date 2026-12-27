import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { AcceptSellerDocuments } from '../application/use-cases/accept-seller-documents.use-case';
import type { AcceptSellerTerms } from '../application/use-cases/accept-seller-terms.use-case';
import type { AdminSellerAcceptance } from '../application/use-cases/admin-seller-acceptance.use-case';
import type { EraseSellerAcceptances } from '../application/use-cases/erase-seller-acceptances.use-case';
import type { SellerTermsAcceptedBy } from '../application/use-cases/seller-terms-accepted-by.use-case';
import type { ViewSellerDocuments } from '../application/use-cases/view-seller-documents.use-case';
import type {
  AcceptedVersions,
  SellerAcceptanceFacade,
} from '../contracts/seller-acceptance.facade';

/** {@link SellerAcceptanceFacade}: each method runs one use case, so the gate runs. */
export class SellerAcceptanceFacadeImplementation implements SellerAcceptanceFacade {
  constructor(
    private readonly view: ViewSellerDocuments,
    private readonly accept: AcceptSellerDocuments,
    private readonly admin: AdminSellerAcceptance,
    private readonly erase: EraseSellerAcceptances,
    private readonly acceptTerms: AcceptSellerTerms,
    private readonly acceptedBy: SellerTermsAcceptedBy,
  ) {}

  currentSellerDocuments(context: CallContext) {
    return this.view.execute(context, {});
  }

  acceptSellerDocuments(context: CallContext, shown: AcceptedVersions) {
    return this.accept.execute(context, shown);
  }

  acceptSellerTerms(context: CallContext, shown: Pick<AcceptedVersions, 'sellerTerms'>) {
    return this.acceptTerms.execute(context, shown);
  }

  sellerTermsAcceptedBy(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    return this.acceptedBy.execute(context, { sellerIds });
  }

  sellerAcceptanceOf(
    context: CallContext,
    input: Parameters<SellerAcceptanceFacade['sellerAcceptanceOf']>[1],
  ) {
    return this.admin.execute(context, input);
  }

  eraseSellerAcceptances(context: CallContext, sellerId: Id<'Seller'>) {
    return this.erase.execute(context, { sellerId });
  }
}
