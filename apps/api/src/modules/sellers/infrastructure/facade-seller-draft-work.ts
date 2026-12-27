import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { DraftWork, SellerDraftWork } from '../application/ports/abandoned-applications';

/** What `catalog`, `pricing` and `certification` offer for the purge: each the same one question. */
export interface SellerDraftWorkFacade {
  sellerDraftWork(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, DraftWork>, { readonly code: string }>>;
}

/** {@link SellerDraftWork} on one module's facade; a refusal throws, so nobody is purged. */
export class FacadeSellerDraftWork implements SellerDraftWork {
  constructor(
    private readonly module: string,
    private readonly facade: SellerDraftWorkFacade,
  ) {}

  async workOf(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    const answer = await this.facade.sellerDraftWork(context, sellerIds);
    if (!answer.ok) throw new Error(`${this.module}.sellerDraftWork refused: ${answer.error.code}`);
    return answer.value;
  }
}
