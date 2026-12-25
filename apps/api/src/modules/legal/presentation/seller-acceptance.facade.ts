import type { CallContext } from '@mondapac/shared-kernel';
import type { AcceptSellerDocuments } from '../application/use-cases/accept-seller-documents.use-case';
import type { AdminSellerAcceptance } from '../application/use-cases/admin-seller-acceptance.use-case';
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
  ) {}

  currentSellerDocuments(context: CallContext) {
    return this.view.execute(context, {});
  }

  acceptSellerDocuments(context: CallContext, shown: AcceptedVersions) {
    return this.accept.execute(context, shown);
  }

  sellerAcceptanceOf(
    context: CallContext,
    input: Parameters<SellerAcceptanceFacade['sellerAcceptanceOf']>[1],
  ) {
    return this.admin.execute(context, input);
  }
}
