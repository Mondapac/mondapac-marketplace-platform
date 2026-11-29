import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { SellersFacade } from './sellers.facade';

/** sellers' batch limit. */
const BATCH = 100;

/**
 * The store names a module shows for sellers (BUG-043 follow-up), through the sellers facade,
 * one map entry per answered id (null: no name known). For an admin caller it asks
 * `adminSellerNames`, so a seller that is not approved yet shows the store name of its file; an
 * admin without `sellers.seller.view` (`access.denied`) and every other caller get the public
 * name of `sellerSummaries` only, as before. Larger lists are split to sellers' batch limit. Any
 * other refusal is `'unavailable'`; the caller decides how to degrade.
 */
export async function readAdminStoreNames(
  sellers: Pick<SellersFacade, 'adminSellerNames' | 'sellerSummaries'>,
  context: CallContext,
  sellerIds: readonly Id<'Seller'>[],
): Promise<Map<Id<'Seller'>, string | null> | 'unavailable'> {
  const ids = [...new Set(sellerIds)];
  const names = new Map<Id<'Seller'>, string | null>();
  let admin = context.actor.kind === 'authenticated' && context.actor.population === 'admin';
  for (let at = 0; at < ids.length; at += BATCH) {
    const batch = ids.slice(at, at + BATCH);
    if (admin) {
      const answer = await sellers.adminSellerNames(context, batch);
      if (answer.ok) {
        for (const row of answer.value) names.set(row.sellerId, row.storeName);
        continue;
      }
      if (answer.error.code !== 'access.denied') return 'unavailable';
      // Without the key the public names only, for this batch and the next.
      admin = false;
    }
    const summaries = await sellers.sellerSummaries(context, batch);
    if (!summaries.ok) return 'unavailable';
    for (const summary of summaries.value) names.set(summary.sellerId, summary.storeName);
  }
  return names;
}
