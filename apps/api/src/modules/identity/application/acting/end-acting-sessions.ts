import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { SELLER_PANEL_OPEN } from '../../contracts/permissions';
import type { ActingEndedReason } from '../../domain/acting-session';
import { SellerPanelClosedAudit } from '../../domain/audit';
import { holdsEvery, type EffectiveKeyResolver } from '../access/effective-keys';
import type { ActingSelector, ActingSessionRepository } from '../ports/acting-session.repository';
import type { RoleGrantReader } from '../ports/role-grant-reader';

export interface EndActingSessionsDependencies {
  readonly acting: ActingSessionRepository;
  readonly audit: AuditWriter;
}

/**
 * The one way an opening of a seller's panel ends (SEL-08, ADR-0088): inside the unit of what ends
 * it, with one `identity.seller-panel.closed` row for each. Answers how many it ended.
 */
export async function endActingSessions(
  deps: EndActingSessionsDependencies,
  context: CallContext,
  selector: ActingSelector,
  reason: ActingEndedReason,
  now: Temporal.Instant,
): Promise<number> {
  const ended = await deps.acting.end(context.market, selector, reason, now);
  for (const session of ended) {
    await deps.audit.record(
      context,
      SellerPanelClosedAudit.entry(session.sellerId, {
        after: {
          boundSubjectId: session.adminAccountId,
          actingSessionId: session.id,
          ownerAccountId: session.ownerAccountId,
          reason,
        },
      }),
    );
  }
  return ended.length;
}

export interface EndUnpermittedDependencies extends EndActingSessionsDependencies {
  readonly grants: RoleGrantReader;
  readonly effectiveKeys: EffectiveKeyResolver;
}

/**
 * After a role or an assignment changed, in the same unit: ends the openings of every admin who no
 * longer holds `identity.seller-panel.open`. Almost always there is none open, and this is one read.
 */
export async function endUnpermittedActingSessions(
  deps: EndUnpermittedDependencies,
  context: CallContext,
  now: Temporal.Instant,
): Promise<number> {
  const { market } = context;
  const admins = await deps.acting.adminsWithOpen(market);
  if (admins.length === 0) return 0;
  const grants = await deps.grants.grantsOf(market, admins);
  let ended = 0;
  for (const adminAccountId of admins) {
    if (mayOpenSellerPanel(deps.effectiveKeys, adminAccountId, grants.get(adminAccountId)))
      continue;
    ended += await endActingSessions(deps, context, { adminAccountId }, 'permission-lost', now);
  }
  return ended;
}

/** Whether this admin's role holds `identity.seller-panel.open` now. */
export function mayOpenSellerPanel(
  effectiveKeys: EffectiveKeyResolver,
  accountId: Id<'Account'>,
  grant: Parameters<EffectiveKeyResolver>[0]['grant'] | undefined,
): boolean {
  const held = effectiveKeys({ population: 'admin', accountId, grant: grant ?? null });
  return holdsEvery(held, [SELLER_PANEL_OPEN.key]);
}
