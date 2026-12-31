import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import { endedByAccount } from '../../domain/acting-session';
import { sessionIsLive } from '../../domain/session';
import type { EffectiveKeyResolver } from '../access/effective-keys';
import type { ActingSessionForAuthentication } from '../ports/acting-session.repository';
import type { RoleGrantReader } from '../ports/role-grant-reader';
import { mayOpenSellerPanel } from './end-acting-sessions';

/**
 * Whether everything an opening stands on still holds (SEL-08, ADR-0088), read in the caller's
 * unit: the admin session it came from is live, the admin is active and still holds
 * `identity.seller-panel.open`, the seller is approved, its owner is active, and no bulk end of the
 * admin's or the owner's sessions came after it. The hand-over and every request ask the same.
 */
export async function actingSessionHolds(
  deps: { readonly grants: RoleGrantReader; readonly effectiveKeys: EffectiveKeyResolver },
  market: MarketContext,
  found: ActingSessionForAuthentication,
  now: Temporal.Instant,
): Promise<boolean> {
  const { session, adminSession } = found;
  if (
    session.marketId !== market.marketId ||
    !found.adminActive ||
    !found.ownerActive ||
    found.sellerAccessState !== 'approved' ||
    adminSession.accountId !== session.adminAccountId ||
    adminSession.population !== 'admin' ||
    !sessionIsLive(adminSession, now) ||
    endedByAccount(session, found.adminSessionsInvalidatedAt) ||
    endedByAccount(session, found.ownerSessionsInvalidatedAt)
  ) {
    return false;
  }
  const grants = await deps.grants.grantsOf(market, [session.adminAccountId]);
  return mayOpenSellerPanel(
    deps.effectiveKeys,
    session.adminAccountId,
    grants.get(session.adminAccountId),
  );
}
