import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { PurgedApplications } from '../../application/ports/purged-applications';
import type {
  SellerPurgeMarkBinding,
  SellerPurgeMarkSource,
} from '../../contracts/seller-purge-mark.binding';

/** {@link PurgedApplications} that `sellers` binds at start (identity imports no module). */
export class LateBoundPurgedApplications implements PurgedApplications, SellerPurgeMarkBinding {
  #source: SellerPurgeMarkSource | null = null;

  bind(source: SellerPurgeMarkSource): void {
    this.#source = source;
  }

  async wasPurged(context: CallContext, sellerId: Id<'Seller'>): Promise<boolean> {
    if (this.#source === null) throw new Error('identity: the purge mark of sellers is not bound');
    return this.#source.wasPurged(context, sellerId);
  }
}
