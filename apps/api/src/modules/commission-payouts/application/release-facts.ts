import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { CommissionPayoutsDependencies } from './commission-payouts-dependencies';
import type { EligibilityAnchor } from './ports/eligibility-anchor.repository';

export interface LedgerRelease {
  /** Null while the delivery is not anchored, by the seller the ledger names. */
  readonly anchor: EligibilityAnchor | null;
  readonly onHold: boolean;
  readonly disputeLost: boolean;
}

/**
 * Whether a seller order's money is held, released or lost, inside the caller's unit. Null when the
 * ledger holds no such seller order.
 */
export async function releaseOf(
  deps: Pick<CommissionPayoutsDependencies, 'ledger' | 'anchors' | 'holds' | 'disputes'>,
  market: MarketContext,
  sellerOrderId: Id<'SellerOrder'>,
): Promise<LedgerRelease | null> {
  const seller = await deps.ledger.sellerOfSellerOrder(market, sellerOrderId);
  if (seller === null) return null;
  const anchor = await deps.anchors.find(market, sellerOrderId);
  const rows = await deps.ledger.listSellerOrder(market, sellerOrderId);
  const sum = (kind: string) =>
    rows.reduce((total, row) => (row.kind === kind ? total + row.amount.amount : total), 0n);
  const onHold = await deps.holds.hasActiveCovering(market, seller, sellerOrderId);
  // A lost chargeback the platform chose to bear writes no ledger row, but has a decision on the
  // seller order all the same (Hassan L-6).
  const decided = (await deps.disputes.decisionsForSeller(market, seller)).some(
    (decision) => decision.sellerOrderId === sellerOrderId,
  );
  return {
    anchor: anchor?.sellerId === seller ? anchor : null,
    onHold,
    disputeLost: sum('dispute-debit') > sum('dispute-reinstate') || decided,
  };
}
