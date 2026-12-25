import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import type { RoleGrant } from '../../application/access/effective-keys';
import type { RoleGrantReader } from '../../application/ports/role-grant-reader';

const SCOPES: ReadonlySet<string> = new Set(['platform', 'seller']);
const KINDS: ReadonlySet<string> = new Set(['system', 'default', 'custom']);

/**
 * {@link RoleGrantReader} on `identity.role_assignments`, `identity.roles` and
 * `identity.role_permissions` (data design 3.9; slice 8a-1). Three single-table reads, each with
 * `marketId` at the top level of `where`, no join: the assignments by `(market_id, account_id)`
 * (the unique key), the roles by `(market_id, id)`, and the stored keys of the roles that store
 * keys by `(market_id, role_id, …)`, the primary key's prefix. System roles store none (R3), so
 * their keys are never read. Runs in the caller's unit; no cache (R4).
 *
 * A default seller role may also have **additions** (`identity.role_access_additions`, R15): keys a
 * member holds only when the store of its active membership has reached their team access revision
 * (`identity.seller_team_access`). They are added here, in the one grant read, so the gate, the
 * grant policy and every list see the same keys. No membership or no confirmation: none of them.
 * Roles without additions cost one more read, by the key's prefix, and nothing else.
 *
 * A row this code does not recognise (a scope or kind outside the CHECKs) grants nothing: the
 * account is left out, as one without an assignment, so a corrupt row can only narrow access.
 */
export class PrismaRoleGrantReader implements RoleGrantReader {
  constructor(private readonly prisma: PrismaService) {}

  async grantsOf(
    market: MarketContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<Id<'Account'>, RoleGrant>> {
    const grants = new Map<Id<'Account'>, RoleGrant>();
    const ids = [...new Set(accountIds)];
    if (ids.length === 0) return grants;
    const tx = this.prisma.tx(market);
    const assignments = await tx.identityRoleAssignment.findMany({
      where: { marketId: market.marketId, accountId: { in: ids } },
      select: { accountId: true, roleId: true },
    });
    if (assignments.length === 0) return grants;
    const roleIds = [...new Set(assignments.map((a) => a.roleId))];
    const roles = await tx.identityRole.findMany({
      where: { marketId: market.marketId, id: { in: roleIds } },
      select: { id: true, scope: true, kind: true, sellerId: true },
    });
    const storing = roles.filter((role) => role.kind !== 'system').map((role) => role.id);
    const keyRows =
      storing.length === 0
        ? []
        : await tx.identityRolePermission.findMany({
            where: { marketId: market.marketId, roleId: { in: storing } },
            select: { roleId: true, permissionKey: true },
          });
    const keysOf = new Map<string, string[]>();
    for (const row of keyRows) {
      const keys = keysOf.get(row.roleId) ?? [];
      keys.push(row.permissionKey);
      keysOf.set(row.roleId, keys);
    }
    const additions = await this.additionsFor(market, roles, assignments);
    const byId = new Map<string, RoleGrant>();
    for (const role of roles) {
      if (!SCOPES.has(role.scope) || !KINDS.has(role.kind)) continue;
      byId.set(
        role.id,
        Object.freeze({
          roleId: role.id as Id<'Role'>,
          kind: role.kind as RoleGrant['kind'],
          scope: role.scope as RoleGrant['scope'],
          sellerId: role.sellerId as Id<'Seller'> | null,
          storedKeys: Object.freeze(
            role.kind === 'system' ? [] : [...(keysOf.get(role.id) ?? [])].sort(),
          ),
        }),
      );
    }
    for (const assignment of assignments) {
      const grant = byId.get(assignment.roleId);
      if (grant === undefined) continue;
      const added = additions.get(assignment.accountId) ?? [];
      grants.set(
        assignment.accountId as Id<'Account'>,
        added.length === 0
          ? grant
          : Object.freeze({
              ...grant,
              storedKeys: Object.freeze([...new Set([...grant.storedKeys, ...added])].sort()),
            }),
      );
    }
    return grants;
  }

  /** The added keys each account holds, by the revision its own store has reached. */
  private async additionsFor(
    market: MarketContext,
    roles: readonly { readonly id: string; readonly scope: string; readonly kind: string }[],
    assignments: readonly { readonly accountId: string; readonly roleId: string }[],
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    const held = new Map<string, readonly string[]>();
    const defaults = roles
      .filter((role) => role.scope === 'seller' && role.kind === 'default')
      .map((role) => role.id);
    if (defaults.length === 0) return held;
    const tx = this.prisma.tx(market);
    const additions = await tx.identityRoleAccessAddition.findMany({
      where: { marketId: market.marketId, roleId: { in: defaults } },
      select: { roleId: true, permissionKey: true, revision: true },
    });
    const offering = new Set(additions.map((addition) => addition.roleId));
    const holders = assignments.filter((assignment) => offering.has(assignment.roleId));
    if (holders.length === 0) return held;
    const memberships = await tx.identitySellerMembership.findMany({
      where: {
        marketId: market.marketId,
        accountId: { in: holders.map((holder) => holder.accountId) },
        state: 'active',
      },
      select: { accountId: true, sellerId: true },
    });
    if (memberships.length === 0) return held;
    const reached = await tx.identitySellerTeamAccess.findMany({
      where: {
        marketId: market.marketId,
        sellerId: { in: [...new Set(memberships.map((membership) => membership.sellerId))] },
      },
      select: { sellerId: true, revision: true },
    });
    const revisionOf = new Map<string, number>();
    for (const { sellerId, revision } of reached) {
      revisionOf.set(sellerId, Math.max(revision, revisionOf.get(sellerId) ?? 0));
    }
    const sellerOf = new Map(memberships.map((m) => [m.accountId, m.sellerId]));
    for (const { accountId, roleId } of holders) {
      const revision = revisionOf.get(sellerOf.get(accountId) ?? '') ?? 0;
      held.set(
        accountId,
        additions
          .filter((addition) => addition.roleId === roleId && addition.revision <= revision)
          .map((addition) => addition.permissionKey),
      );
    }
    return held;
  }
}
