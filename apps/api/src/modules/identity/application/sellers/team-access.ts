import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SealedPermissionCatalogue } from '../../../../platform/authz';
import type { Role } from '../../domain/role';
import type { RoleSeed } from '../ports/role-seed';
import type { TeamAccessRepository } from '../ports/team-access.repository';

// The team access revision of a store (seller panel upgrade 0.3; Hassan R15). A default seller role
// is one shared row of the Market, so a key put in it reaches every store at once. A key added after
// stores use the role is therefore an "addition" with a revision, and a store's members hold it only
// from the revision the store has reached: the newest for a new store, and for an existing one the
// revision its owner read and confirmed once.

/** The newest revision of the checked-in seed; 0 when no role has an addition. */
export function newestRevisionOf(seed: RoleSeed): number {
  return Math.max(
    0,
    ...seed.roles().flatMap((role) => (role.additions ?? []).map((addition) => addition.revision)),
  );
}

/** A new store has the full roles from the start: nobody works there yet, so nobody is widened. */
export async function foundTeamAccess(
  deps: { readonly seed: RoleSeed; readonly teamAccess: Pick<TeamAccessRepository, 'add'> },
  market: MarketContext,
  sellerId: Id<'Seller'>,
  now: Temporal.Instant,
): Promise<void> {
  const revision = newestRevisionOf(deps.seed);
  if (revision === 0) return;
  await deps.teamAccess.add(market, { sellerId, revision, confirmedBy: null, reachedAt: now });
}

/** One default role that would confer more once the owner confirms. */
export interface PendingRoleAccess {
  readonly roleId: Id<'Role'>;
  readonly seedCode: string;
  /** Sorted. */
  readonly addedKeys: readonly string[];
}

export interface PendingTeamAccess {
  /** The revision a confirmation takes the store to; it covers exactly the keys listed. */
  readonly revision: number;
  readonly roles: readonly PendingRoleAccess[];
}

/**
 * What waits for the owner of a store at revision `reached`, or null. A waiting key this build does
 * not declare (an older build beside a newer seed) cannot be shown, so nothing is offered until the
 * builds agree: the owner never confirms a key that was not on the list. For the same reason nothing
 * is offered or accepted until every default role is stored at the build's `seedVersion`: each role is
 * seeded in a transaction of its own, a step names a revision and not its keys, and the keys of a
 * role seeded after the confirmation would reach its members unread.
 */
export function pendingTeamAccess(
  roles: readonly Role[],
  reached: number,
  permissions: Pick<SealedPermissionCatalogue, 'get'>,
  seed: RoleSeed,
): PendingTeamAccess | null {
  const stored = new Map(roles.map(({ state }) => [state.seedCode, state.seedVersion]));
  const seeded = seed
    .roles()
    .every(
      (role) =>
        role.scope !== 'seller' ||
        role.kind !== 'default' ||
        stored.get(role.seedCode) === role.seedVersion,
    );
  if (!seeded) return null;
  const waiting = roles.flatMap((role) => {
    const additions = role.additions.filter((addition) => addition.revision > reached);
    return additions.length === 0 ? [] : [{ role, additions }];
  });
  const additions = waiting.flatMap((entry) => entry.additions);
  if (additions.length === 0) return null;
  if (additions.some((addition) => permissions.get(addition.key) === undefined)) return null;
  return {
    revision: Math.max(...additions.map((addition) => addition.revision)),
    roles: waiting.map((entry) => ({
      roleId: entry.role.state.id,
      seedCode: entry.role.state.seedCode!,
      addedKeys: entry.additions.map((addition) => addition.key),
    })),
  };
}
