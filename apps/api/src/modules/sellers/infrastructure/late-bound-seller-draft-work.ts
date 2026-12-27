import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { DraftWork, SellerDraftWork } from '../application/ports/abandoned-applications';

/**
 * {@link SellerDraftWork} as `SellersModule` provides it: catalog, pricing and certification import sellers, so
 * `SellerDraftWorkModule` binds them at start. Until then a read throws and nobody is purged.
 */
export class LateBoundSellerDraftWork implements SellerDraftWork {
  #sources: readonly SellerDraftWork[] | null = null;

  /** Binds every source at once; a second bind is a wiring fault and throws. */
  bind(...sources: readonly [SellerDraftWork, ...SellerDraftWork[]]): void {
    if (this.#sources !== null) throw new Error('LateBoundSellerDraftWork is already bound');
    this.#sources = sources;
  }

  async workOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, DraftWork>> {
    if (this.#sources === null) throw new Error('seller-draft-work: the sources are not bound');
    const merged = new Map<Id<'Seller'>, DraftWork>();
    for (const source of this.#sources) {
      for (const [sellerId, work] of await source.workOf(context, sellerIds)) {
        const known = merged.get(sellerId);
        merged.set(sellerId, known === undefined ? work : bothOf(known, work));
      }
    }
    return merged;
  }
}

function bothOf(one: DraftWork, other: DraftWork): DraftWork {
  const times = [one.lastWorkAt, other.lastWorkAt]
    .filter((at) => at !== null)
    .sort((a, b) => b.epochMilliseconds - a.epochMilliseconds);
  return { lastWorkAt: times[0] ?? null, beyondDraft: one.beyondDraft || other.beyondDraft };
}
