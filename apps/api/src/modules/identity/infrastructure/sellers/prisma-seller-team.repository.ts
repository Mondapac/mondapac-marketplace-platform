import { parseMarketId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, MarketId } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type {
  RoleAssignmentRepository,
  RoleRepository,
  SellerMembershipRepository,
} from '../../application/ports/seller-team.repository';
import type {
  TeamAccessRepository,
  TeamAccessStep,
} from '../../application/ports/team-access.repository';
import {
  Role,
  RoleAssignment,
  type RoleAddition,
  type RoleEdit,
  type RoleKind,
  type RoleScope,
  type SeedUpgrade,
} from '../../domain/role';
import { SellerMembership, type SellerMembershipStateCode } from '../../domain/seller-membership';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

function marketOf(table: string, value: string): MarketId {
  const parsed = parseMarketId(value);
  if (!parsed.ok) throw new Error(`identity.${table}: a stored row is malformed`);
  return parsed.value;
}

const MEMBERSHIP = {
  id: true,
  marketId: true,
  accountId: true,
  sellerId: true,
  state: true,
  removedAt: true,
  version: true,
  createdAt: true,
} as const;

function restoreMembership(row: {
  id: string;
  marketId: string;
  accountId: string;
  sellerId: string;
  state: string;
  removedAt: Date | null;
  version: number;
  createdAt: Date;
}): SellerMembership {
  return SellerMembership.restore({
    id: row.id as Id<'SellerMembership'>,
    marketId: marketOf('seller_memberships', row.marketId),
    accountId: row.accountId as Id<'Account'>,
    sellerId: row.sellerId as Id<'Seller'>,
    state: row.state as SellerMembershipStateCode,
    removedAt: row.removedAt === null ? null : toInstant(row.removedAt),
    version: row.version,
    createdAt: toInstant(row.createdAt),
  });
}

/**
 * {@link SellerMembershipRepository} on `identity.seller_memberships` (data design 3.9): every
 * statement with `marketId` at the top level of `where`, single-table writes.
 */
export class PrismaSellerMembershipRepository implements SellerMembershipRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findActiveByAccount(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<SellerMembership | null> {
    const row = await this.prisma.tx(market).identitySellerMembership.findFirst({
      where: { marketId: market.marketId, accountId, state: 'active' },
      select: MEMBERSHIP,
    });
    return row === null ? null : restoreMembership(row);
  }

  async findAllByAccount(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<SellerMembership[]> {
    const rows = await this.prisma.tx(market).identitySellerMembership.findMany({
      where: { marketId: market.marketId, accountId },
      select: MEMBERSHIP,
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(restoreMembership);
  }

  async findAllBySeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<SellerMembership[]> {
    // On the index (market_id, seller_id, state) of seller_memberships (data design 3.9).
    const rows = await this.prisma.tx(market).identitySellerMembership.findMany({
      where: { marketId: market.marketId, sellerId },
      select: MEMBERSHIP,
      orderBy: { accountId: 'asc' },
    });
    return rows.map(restoreMembership);
  }

  async sellerHasMembers(market: MarketContext, sellerId: Id<'Seller'>): Promise<boolean> {
    const row = await this.prisma.tx(market).identitySellerMembership.findFirst({
      where: { marketId: market.marketId, sellerId },
      select: { id: true },
    });
    return row !== null;
  }

  async activeMembersOf(market: MarketContext, sellerId: Id<'Seller'>): Promise<Id<'Account'>[]> {
    // On the index (market_id, seller_id, state) of seller_memberships (data design 3.9).
    const rows = await this.prisma.tx(market).identitySellerMembership.findMany({
      where: { marketId: market.marketId, sellerId, state: 'active' },
      select: { accountId: true },
      orderBy: { accountId: 'asc' },
    });
    return rows.map((row) => row.accountId as Id<'Account'>);
  }

  async add(market: MarketContext, membership: SellerMembership): Promise<void> {
    const state = membership.state;
    await this.prisma.tx(market).identitySellerMembership.create({
      data: {
        id: state.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        accountId: state.accountId,
        sellerId: state.sellerId,
        state: state.state,
        removedAt: state.removedAt === null ? null : toDate(state.removedAt),
        version: state.version,
        createdAt: toDate(state.createdAt),
      },
      select: { id: true },
    });
  }

  async save(market: MarketContext, membership: SellerMembership): Promise<void> {
    const state = membership.state;
    const expected = membership.persistedVersion;
    if (expected === null) throw new Error('save: the membership was never stored; use add');
    if (state.version === expected) return;
    const { count } = await this.prisma.tx(market).identitySellerMembership.updateMany({
      where: { marketId: market.marketId, id: state.id, version: expected },
      data: {
        state: state.state,
        removedAt: state.removedAt === null ? null : toDate(state.removedAt),
        version: state.version,
      },
    });
    if (count !== 1) throw new StaleAggregateError('seller-membership', state.id);
  }

  async remove(market: MarketContext, membership: SellerMembership): Promise<void> {
    const expected = membership.persistedVersion;
    if (expected === null) throw new Error('remove: the membership was never stored');
    const { count } = await this.prisma.tx(market).identitySellerMembership.deleteMany({
      where: { marketId: market.marketId, id: membership.state.id, version: expected },
    });
    if (count !== 1) throw new StaleAggregateError('seller-membership', membership.state.id);
  }
}

const ROLE = {
  id: true,
  marketId: true,
  scope: true,
  kind: true,
  seedCode: true,
  seedVersion: true,
  sellerId: true,
  name: true,
  version: true,
  createdAt: true,
} as const;

type RoleRow = {
  id: string;
  marketId: string;
  scope: string;
  kind: string;
  seedCode: string | null;
  seedVersion: number | null;
  sellerId: string | null;
  name: string | null;
  version: number;
  createdAt: Date;
};

function restoreRole(
  row: RoleRow,
  permissionKeys: readonly string[],
  additions: readonly RoleAddition[],
): Role {
  // The aggregate re-checks scope, kind, seed, seller and keys (RoleInvariantError).
  return Role.restore({
    id: row.id as Id<'Role'>,
    marketId: marketOf('roles', row.marketId),
    scope: row.scope as RoleScope,
    kind: row.kind as RoleKind,
    seedCode: row.seedCode,
    seedVersion: row.seedVersion,
    sellerId: row.sellerId as Id<'Seller'> | null,
    name: row.name,
    permissionKeys,
    additions,
    version: row.version,
    createdAt: toInstant(row.createdAt),
  });
}

/**
 * {@link RoleRepository} on `identity.roles` and `identity.role_permissions` (data design 3.9):
 * single-table statements with `marketId` at the top level of `where`, no join. A role's stored
 * keys are read with it, by `(market_id, role_id)`, the primary key's prefix.
 */
export class PrismaRoleRepository implements RoleRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findSystemRole(market: MarketContext, scope: RoleScope): Promise<Role | null> {
    // One system role per scope and Market (`roles_market_id_scope_system_key`).
    const row = await this.prisma.tx(market).identityRole.findFirst({
      where: { marketId: market.marketId, scope, kind: 'system' },
      select: ROLE,
    });
    return this.withKeys(market, row);
  }

  async findById(market: MarketContext, id: Id<'Role'>): Promise<Role | null> {
    const row = await this.prisma.tx(market).identityRole.findFirst({
      where: { marketId: market.marketId, id },
      select: ROLE,
    });
    return this.withKeys(market, row);
  }

  async platformRoles(market: MarketContext): Promise<Role[]> {
    // `roles_market_id_scope_seed_code_key` serves the `(market_id, scope)` prefix; a platform
    // role never has a seller (R9), and the filter keeps it so.
    const rows = await this.prisma.tx(market).identityRole.findMany({
      where: { marketId: market.marketId, scope: 'platform', sellerId: null },
      select: ROLE,
      orderBy: { id: 'asc' },
    });
    return this.withKeysOf(market, rows);
  }

  async sellerRoles(market: MarketContext, sellerId: Id<'Seller'>): Promise<Role[]> {
    // The shared seller-scope roles (no seller: system and default) and this seller's own custom
    // roles (`roles_market_id_seller_id_idx`); another seller's role cannot match (R9).
    const rows = await this.prisma.tx(market).identityRole.findMany({
      where: {
        marketId: market.marketId,
        scope: 'seller',
        OR: [{ sellerId: null }, { sellerId }],
      },
      select: ROLE,
      orderBy: { id: 'asc' },
    });
    return this.withKeysOf(market, rows);
  }

  async countCustom(
    market: MarketContext,
    scope: RoleScope,
    sellerId: Id<'Seller'> | null,
  ): Promise<number> {
    return this.prisma.tx(market).identityRole.count({
      where: { marketId: market.marketId, scope, kind: 'custom', sellerId },
    });
  }

  async nameTaken(
    market: MarketContext,
    scope: RoleScope,
    sellerId: Id<'Seller'> | null,
    nameNormalized: string,
    exceptRoleId?: Id<'Role'>,
  ): Promise<boolean> {
    // The partial unique indexes `roles_market_id_seller_id_name_custom_key` and
    // `roles_market_id_name_platform_custom_key` serve this probe and are the backstop.
    const row = await this.prisma.tx(market).identityRole.findFirst({
      where: {
        marketId: market.marketId,
        scope,
        kind: 'custom',
        sellerId,
        nameNormalized,
        ...(exceptRoleId === undefined ? {} : { id: { not: exceptRoleId } }),
      },
      select: { id: true },
    });
    return row !== null;
  }

  async addCustom(market: MarketContext, role: Role): Promise<void> {
    const state = role.state;
    if (state.kind !== 'custom' || state.name === null || state.name === undefined) {
      throw new Error('addCustom: only a custom role is added here');
    }
    await this.prisma.tx(market).identityRole.create({
      data: {
        id: state.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        scope: state.scope,
        kind: state.kind,
        seedCode: null,
        seedVersion: null,
        name: state.name,
        nameNormalized: role.nameNormalized,
        sellerId: state.sellerId,
        version: state.version,
        createdAt: toDate(state.createdAt),
      },
      select: { id: true },
    });
    await this.addKeys(market, state.id, state.permissionKeys);
  }

  async saveCustom(market: MarketContext, edit: RoleEdit): Promise<void> {
    const { role } = edit;
    const state = role.state;
    const expected = role.persistedVersion;
    if (expected === null || state.name === null || state.name === undefined) {
      throw new Error('saveCustom: the role was never stored');
    }
    // The version guard first: a concurrent edit makes this one stale before it writes a key.
    const { count } = await this.prisma.tx(market).identityRole.updateMany({
      where: { marketId: market.marketId, id: state.id, version: expected, kind: 'custom' },
      data: { name: state.name, nameNormalized: role.nameNormalized, version: state.version },
    });
    if (count !== 1) throw new StaleAggregateError('role', state.id);
    // Reconcile the key rows to the new set, so a stored key the registry dropped goes too.
    await this.prisma.tx(market).identityRolePermission.deleteMany({
      where: {
        marketId: market.marketId,
        roleId: state.id,
        permissionKey: { notIn: [...state.permissionKeys] },
      },
    });
    if (state.permissionKeys.length > 0) {
      await this.prisma.tx(market).identityRolePermission.createMany({
        data: state.permissionKeys.map((permissionKey) => ({
          marketId: market.marketId,
          tenantId: market.tenantId,
          roleId: state.id,
          permissionKey,
        })),
        skipDuplicates: true,
      });
    }
  }

  async deleteCustom(market: MarketContext, role: Role): Promise<void> {
    const expected = role.persistedVersion;
    if (expected === null) throw new Error('deleteCustom: the role was never stored');
    // The key rows go with it (ON DELETE CASCADE); an assignment would refuse (RESTRICT).
    const { count } = await this.prisma.tx(market).identityRole.deleteMany({
      where: { marketId: market.marketId, id: role.state.id, version: expected, kind: 'custom' },
    });
    if (count !== 1) throw new StaleAggregateError('role', role.state.id);
  }

  async findBySeedCode(
    market: MarketContext,
    scope: RoleScope,
    seedCode: string,
  ): Promise<Role | null> {
    // `roles_market_id_scope_seed_code_key`.
    const row = await this.prisma.tx(market).identityRole.findFirst({
      where: { marketId: market.marketId, scope, seedCode },
      select: ROLE,
    });
    return this.withKeys(market, row);
  }

  async addSeeded(market: MarketContext, role: Role): Promise<boolean> {
    const state = role.state;
    if (state.kind === 'custom') throw new Error('addSeeded: a custom role is not seeded');
    // `INSERT … ON CONFLICT DO NOTHING`: a concurrent or repeated run converges on the seed
    // key or the one-system-role-per-scope key without aborting the unit (data design 8.3).
    const { count } = await this.prisma.tx(market).identityRole.createMany({
      data: [
        {
          id: state.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          scope: state.scope,
          kind: state.kind,
          seedCode: state.seedCode,
          seedVersion: state.seedVersion,
          sellerId: state.sellerId,
          version: state.version,
          createdAt: toDate(state.createdAt),
        },
      ],
      skipDuplicates: true,
    });
    if (count !== 1) return false;
    await this.addKeys(market, state.id, state.permissionKeys);
    await this.addAdditions(market, state.id, role.additions);
    return true;
  }

  async applySeed(market: MarketContext, upgrade: SeedUpgrade): Promise<void> {
    const { role, addedKeys, removedKeys, offered, withdrawnKeys } = upgrade;
    const state = role.state;
    const expected = role.persistedVersion;
    if (expected === null) throw new Error('applySeed: the role was never stored');
    // The version guard first: a concurrent run that upgraded the row meanwhile makes this one
    // stale before it writes a key row (data design 8.3).
    const { count } = await this.prisma.tx(market).identityRole.updateMany({
      where: { marketId: market.marketId, id: state.id, version: expected },
      data: { seedVersion: state.seedVersion, version: state.version },
    });
    if (count !== 1) throw new StaleAggregateError('role', state.id);
    await this.addKeys(market, state.id, addedKeys);
    if (removedKeys.length > 0) {
      await this.prisma.tx(market).identityRolePermission.deleteMany({
        where: {
          marketId: market.marketId,
          roleId: state.id,
          permissionKey: { in: [...removedKeys] },
        },
      });
    }
    // An addition row is never updated: one that waits for a later revision is replaced.
    if (withdrawnKeys.length > 0) {
      await this.prisma.tx(market).identityRoleAccessAddition.deleteMany({
        where: {
          marketId: market.marketId,
          roleId: state.id,
          permissionKey: { in: [...withdrawnKeys] },
        },
      });
    }
    await this.addAdditions(market, state.id, offered);
  }

  private async addAdditions(
    market: MarketContext,
    roleId: Id<'Role'>,
    additions: readonly RoleAddition[],
  ): Promise<void> {
    if (additions.length === 0) return;
    await this.prisma.tx(market).identityRoleAccessAddition.createMany({
      data: additions.map(({ key, revision }) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        roleId,
        permissionKey: key,
        revision,
      })),
    });
  }

  /** The additions of these roles; only a default seller role can have any, so others cost none. */
  private async additionsOf(
    market: MarketContext,
    rows: readonly RoleRow[],
  ): Promise<ReadonlyMap<string, readonly RoleAddition[]>> {
    const byRole = new Map<string, RoleAddition[]>();
    const ids = rows
      .filter((row) => row.scope === 'seller' && row.kind === 'default')
      .map((row) => row.id);
    if (ids.length === 0) return byRole;
    const additions = await this.prisma.tx(market).identityRoleAccessAddition.findMany({
      where: { marketId: market.marketId, roleId: { in: ids } },
      select: { roleId: true, permissionKey: true, revision: true },
    });
    for (const { roleId, permissionKey, revision } of additions) {
      const list = byRole.get(roleId) ?? [];
      list.push({ key: permissionKey, revision });
      byRole.set(roleId, list);
    }
    return byRole;
  }

  private async addKeys(
    market: MarketContext,
    roleId: Id<'Role'>,
    keys: readonly string[],
  ): Promise<void> {
    if (keys.length === 0) return;
    await this.prisma.tx(market).identityRolePermission.createMany({
      data: keys.map((permissionKey) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        roleId,
        permissionKey,
      })),
    });
  }

  /** The roles of these rows with their stored keys: one read on the primary key's prefix. */
  private async withKeysOf(market: MarketContext, rows: readonly RoleRow[]): Promise<Role[]> {
    if (rows.length === 0) return [];
    const keys = await this.prisma.tx(market).identityRolePermission.findMany({
      where: { marketId: market.marketId, roleId: { in: rows.map((row) => row.id) } },
      select: { roleId: true, permissionKey: true },
      orderBy: [{ roleId: 'asc' }, { permissionKey: 'asc' }],
    });
    const byRole = new Map<string, string[]>();
    for (const key of keys) {
      const list = byRole.get(key.roleId) ?? [];
      list.push(key.permissionKey);
      byRole.set(key.roleId, list);
    }
    const additions = await this.additionsOf(market, rows);
    return rows.map((row) =>
      restoreRole(row, byRole.get(row.id) ?? [], additions.get(row.id) ?? []),
    );
  }

  private async withKeys(market: MarketContext, row: RoleRow | null): Promise<Role | null> {
    return row === null ? null : ((await this.withKeysOf(market, [row]))[0] ?? null);
  }
}

/**
 * {@link TeamAccessRepository} on `identity.seller_team_access`: insert and select only, one row per
 * revision a store reached, so who confirmed what and when is never overwritten.
 */
export class PrismaTeamAccessRepository implements TeamAccessRepository {
  constructor(private readonly prisma: PrismaService) {}

  async revisionOf(market: MarketContext, sellerId: Id<'Seller'>): Promise<number> {
    const row = await this.prisma.tx(market).identitySellerTeamAccess.findFirst({
      where: { marketId: market.marketId, sellerId },
      select: { revision: true },
      orderBy: { revision: 'desc' },
    });
    return row?.revision ?? 0;
  }

  async add(market: MarketContext, step: TeamAccessStep): Promise<boolean> {
    // `ON CONFLICT DO NOTHING`: of two confirmations at once, one writes the row.
    const { count } = await this.prisma.tx(market).identitySellerTeamAccess.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerId: step.sellerId,
          revision: step.revision,
          confirmedByAccountId: step.confirmedBy,
          reachedAt: toDate(step.reachedAt),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }
}

/** The later of the assignment of the role and the last time the account was enabled again. */
const sinceOf = (row: {
  readonly assignedAt: Date;
  readonly account: { readonly enabledAt: Date | null };
}): Temporal.Instant => {
  const { enabledAt } = row.account;
  return toInstant(enabledAt !== null && enabledAt > row.assignedAt ? enabledAt : row.assignedAt);
};

/** {@link RoleAssignmentRepository} on `identity.role_assignments` (data design 3.9). */
export class PrismaRoleAssignmentRepository implements RoleAssignmentRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByAccount(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<RoleAssignment | null> {
    const row = await this.prisma.tx(market).identityRoleAssignment.findFirst({
      where: { marketId: market.marketId, accountId },
      select: {
        id: true,
        marketId: true,
        accountId: true,
        roleId: true,
        assignedByAccountId: true,
        assignedAt: true,
        version: true,
      },
    });
    if (row === null) return null;
    return RoleAssignment.restore({
      id: row.id as Id<'RoleAssignment'>,
      marketId: marketOf('role_assignments', row.marketId),
      accountId: row.accountId as Id<'Account'>,
      roleId: row.roleId as Id<'Role'>,
      assignedByAccountId: row.assignedByAccountId as Id<'Account'> | null,
      assignedAt: toInstant(row.assignedAt),
      version: row.version,
    });
  }

  async heldRoles(
    market: MarketContext,
    roleIds: readonly Id<'Role'>[],
  ): Promise<ReadonlySet<Id<'Role'>>> {
    if (roleIds.length === 0) return new Set();
    // `(market_id, role_id)`: the role foreign key's index; distinct roles that have a holder.
    const rows = await this.prisma.tx(market).identityRoleAssignment.findMany({
      where: { marketId: market.marketId, roleId: { in: [...roleIds] } },
      select: { roleId: true },
      distinct: ['roleId'],
    });
    return new Set(rows.map((row) => row.roleId as Id<'Role'>));
  }

  async hasActiveHolder(market: MarketContext, roleId: Id<'Role'>): Promise<boolean> {
    const row = await this.prisma.tx(market).identityRoleAssignment.findFirst({
      where: {
        marketId: market.marketId,
        roleId,
        account: { status: 'active', emailVerifiedAt: { not: null } },
      },
      select: { id: true },
    });
    return row !== null;
  }

  async activeHoldersOf(market: MarketContext, roleId: Id<'Role'>): Promise<Id<'Account'>[]> {
    // The same read as hasActiveHolder: `(market_id, role_id)`, then the account by its key
    // with the status and verification filter (data design 3.9).
    const rows = await this.prisma.tx(market).identityRoleAssignment.findMany({
      where: {
        marketId: market.marketId,
        roleId,
        account: { status: 'active', emailVerifiedAt: { not: null } },
      },
      select: { accountId: true },
    });
    return rows.map((row) => row.accountId as Id<'Account'>);
  }

  async activeHoldersSince(
    market: MarketContext,
    roleId: Id<'Role'>,
  ): Promise<readonly { readonly accountId: Id<'Account'>; readonly since: Temporal.Instant }[]> {
    // The read of activeHoldersOf, with the two instants.
    const rows = await this.prisma.tx(market).identityRoleAssignment.findMany({
      where: {
        marketId: market.marketId,
        roleId,
        account: { status: 'active', emailVerifiedAt: { not: null } },
      },
      select: { accountId: true, assignedAt: true, account: { select: { enabledAt: true } } },
    });
    return rows.map((row) => ({ accountId: row.accountId as Id<'Account'>, since: sinceOf(row) }));
  }

  async activePlatformHolderSince(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<Temporal.Instant | null> {
    // `(market_id, account_id)`, unique; the account and the role by their keys.
    const row = await this.prisma.tx(market).identityRoleAssignment.findFirst({
      where: {
        marketId: market.marketId,
        accountId,
        account: { status: 'active', emailVerifiedAt: { not: null } },
        role: { scope: 'platform' },
      },
      select: { assignedAt: true, account: { select: { enabledAt: true } } },
    });
    return row === null ? null : sinceOf(row);
  }

  async countActiveHolders(
    market: MarketContext,
    roleId: Id<'Role'>,
    limit: number,
  ): Promise<number> {
    // The read of activeHoldersOf, counted and stopped at `limit` rows.
    return this.prisma.tx(market).identityRoleAssignment.count({
      where: {
        marketId: market.marketId,
        roleId,
        account: { status: 'active', emailVerifiedAt: { not: null } },
      },
      take: limit,
    });
  }

  async activeHoldersOfInSeller(
    market: MarketContext,
    roleId: Id<'Role'>,
    sellerId: Id<'Seller'>,
  ): Promise<Id<'Account'>[]> {
    // `(market_id, role_id)`, then the account by its key with the status and verification
    // filter, and an active membership of this seller (`seller_memberships_market_id_seller_id_
    // state_idx`): one statement over identity's own tables (data design 3.9).
    const rows = await this.prisma.tx(market).identityRoleAssignment.findMany({
      where: {
        marketId: market.marketId,
        roleId,
        account: {
          status: 'active',
          emailVerifiedAt: { not: null },
          sellerMemberships: { some: { marketId: market.marketId, sellerId, state: 'active' } },
        },
      },
      select: { accountId: true },
    });
    return rows.map((row) => row.accountId as Id<'Account'>);
  }

  async save(market: MarketContext, assignment: RoleAssignment): Promise<void> {
    const state = assignment.state;
    const expected = assignment.persistedVersion;
    if (expected === null) throw new Error('save: the assignment was never stored; use add');
    if (state.version === expected) return;
    const { count } = await this.prisma.tx(market).identityRoleAssignment.updateMany({
      where: { marketId: market.marketId, id: state.id, version: expected },
      data: {
        roleId: state.roleId,
        assignedByAccountId: state.assignedByAccountId,
        assignedAt: toDate(state.assignedAt),
        version: state.version,
      },
    });
    if (count !== 1) throw new StaleAggregateError('role-assignment', state.id);
  }

  async add(market: MarketContext, assignment: RoleAssignment): Promise<void> {
    const state = assignment.state;
    await this.prisma.tx(market).identityRoleAssignment.create({
      data: {
        id: state.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        accountId: state.accountId,
        roleId: state.roleId,
        assignedByAccountId: state.assignedByAccountId,
        assignedAt: toDate(state.assignedAt),
        version: state.version,
      },
      select: { id: true },
    });
  }

  async remove(market: MarketContext, assignment: RoleAssignment): Promise<void> {
    const expected = assignment.persistedVersion;
    if (expected === null) throw new Error('remove: the assignment was never stored');
    const { count } = await this.prisma.tx(market).identityRoleAssignment.deleteMany({
      where: { marketId: market.marketId, id: assignment.state.id, version: expected },
    });
    if (count !== 1) throw new StaleAggregateError('role-assignment', assignment.state.id);
  }
}
