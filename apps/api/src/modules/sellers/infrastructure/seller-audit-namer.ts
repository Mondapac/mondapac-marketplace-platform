import type { Id } from '@mondapac/shared-kernel';
import type { AuditTargetNamer } from '../../../platform/audit/audit-target-names';
import type { SellersFacade } from '../contracts/sellers.facade';

/**
 * Names shops in the admin's audit by their store name. The facade checks `sellers.seller.view`
 * with the caller's context; a refusal names nothing. The people of a shop are never named.
 */
export function sellerAuditNamer(sellers: SellersFacade): AuditTargetNamer {
  return {
    targetTypes: ['sellers.seller'],
    async namesOf(context, _targetType, ids) {
      const answer = await sellers.adminSellerNames(context, ids as Id<'Seller'>[]);
      if (!answer.ok) return new Map();
      return new Map(
        answer.value.flatMap((seller) =>
          seller.storeName === null ? [] : [[seller.sellerId, seller.storeName] as const],
        ),
      );
    },
  };
}
