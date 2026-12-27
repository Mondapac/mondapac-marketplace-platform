import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { Role, RoleAssignment, RoleEdit, RoleScope, SeedUpgrade } from '../../domain/role';
import type { SellerMembership } from '../../domain/seller-membership';

/**
 * The memberships of `identity` (identity design 2.1, 2.3; data design 3.9). Every method runs in
 * the caller's open unit and takes the `MarketContext` only.
 */
export interface SellerMembershipRepository {
  /** The active membership of this account (at most one in Phase 2), or null. */
  findActiveByAccount(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<SellerMembership | null>;

  /** Every membership of this account, active or removed (the unverified purge). */
  findAllByAccount(market: MarketContext, accountId: Id<'Account'>): Promise<SellerMembership[]>;

  /**
   * Every membership of this seller, active or removed, by account id (the erasure of a seller
   * that was never approved).
   */
  findAllBySeller(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerMembership[]>;

  /** Whether the seller has a membership of any state (HF5 "never had a member"; the purge). */
  sellerHasMembers(market: MarketContext, sellerId: Id<'Seller'>): Promise<boolean>;

  /**
   * The accounts with an active membership of the seller, by id (slice 9): the seller's owner
   * and Staff, whose open challenges a rejection or a suspension voids (HF11), and among whom the
   * owner is found by its grant.
   */
  activeMembersOf(market: MarketContext, sellerId: Id<'Seller'>): Promise<Id<'Account'>[]>;

  add(market: MarketContext, membership: SellerMembership): Promise<void>;

  /**
   * Stores a membership that left the team (slice 11) if its version is still the one read;
   * otherwise throws `StaleAggregateError`.
   */
  save(market: MarketContext, membership: SellerMembership): Promise<void>;

  /** Deletes a membership with the version read (the unverified purge, an erasure); else stale. */
  remove(market: MarketContext, membership: SellerMembership): Promise<void>;
}

/**
 * Roles (identity design 2.1, 5.6; data design 3.9). Slice 5 reads and seeds the system roles;
 * slice 8a-1 the default roles, their stored keys (`role_permissions`) and seed upgrades. Every
 * role read loads its stored keys.
 */
export interface RoleRepository {
  /** The system role of this scope in this Market, or null when the seed has not run. */
  findSystemRole(market: MarketContext, scope: RoleScope): Promise<Role | null>;

  /** The role with this id, or null. */
  findById(market: MarketContext, id: Id<'Role'>): Promise<Role | null>;

  /**
   * The platform roles of this Market, by id, each with its stored keys (the role catalogue,
   * slice 10a). It takes no scope on purpose: a seller's role is never read through it (Ali's
   * 10a ruling; the seller scope joins with slice 10). A Market holds few platform roles (2.3).
   */
  platformRoles(market: MarketContext): Promise<Role[]>;

  /**
   * The seller-scope roles a seller sees (slice 10): the shared system and default roles of the
   * Market and this seller's own custom roles, by id, each with its stored keys and name. Another
   * seller's custom role is never read: the seller id is a required argument (R6, R9).
   */
  sellerRoles(market: MarketContext, sellerId: Id<'Seller'>): Promise<Role[]>;

  /**
   * How many custom roles the owner holds: the seller's in seller scope, the Market's in
   * platform scope (`sellerId` null), for the limit of identity design 2.3.
   */
  countCustom(
    market: MarketContext,
    scope: RoleScope,
    sellerId: Id<'Seller'> | null,
  ): Promise<number>;

  /**
   * Whether a custom role of this owner already has the normalised name (M10; the partial unique
   * indexes are the backstop), leaving `exceptRoleId` out.
   */
  nameTaken(
    market: MarketContext,
    scope: RoleScope,
    sellerId: Id<'Seller'> | null,
    nameNormalized: string,
    exceptRoleId?: Id<'Role'>,
  ): Promise<boolean>;

  /** Stores a new custom role with its keys (slice 10). */
  addCustom(market: MarketContext, role: Role): Promise<void>;

  /**
   * Stores an edit of a custom role: the name, the version at the version read (else
   * `StaleAggregateError`), then the key rows added and removed (slice 10).
   */
  saveCustom(market: MarketContext, edit: RoleEdit): Promise<void>;

  /** Deletes a custom role at the version read (else stale); its key rows go with it. */
  deleteCustom(market: MarketContext, role: Role): Promise<void>;

  /** The seeded role of this scope and seed code (the seed routine's key, 8.3), or null. */
  findBySeedCode(market: MarketContext, scope: RoleScope, seedCode: string): Promise<Role | null>;

  /**
   * Stores a seeded role, with its stored keys, unless a role with its scope and seed code (or
   * a second system role of the scope) exists; answers whether it stored it. A concurrent seed
   * run converges (data design 8.3): the loser stores nothing.
   */
  addSeeded(market: MarketContext, role: Role): Promise<boolean>;

  /**
   * Stores a seed upgrade (5.6): the role's `seed_version` and version at the version read
   * (else `StaleAggregateError`, so a concurrent run converges), then the added key rows
   * and the removed ones, key by key (`role_permissions` rows are never updated).
   */
  applySeed(market: MarketContext, upgrade: SeedUpgrade): Promise<void>;
}

/** The role assignments (identity design 2.1, 2.3; data design 3.9). */
export interface RoleAssignmentRepository {
  /** Which of these roles any account holds (the role editor's `role.in-use`, slice 10). */
  heldRoles(
    market: MarketContext,
    roleIds: readonly Id<'Role'>[],
  ): Promise<ReadonlySet<Id<'Role'>>>;

  /** The one assignment of this account in Phase 2, or null. */
  findByAccount(market: MarketContext, accountId: Id<'Account'>): Promise<RoleAssignment | null>;

  add(market: MarketContext, assignment: RoleAssignment): Promise<void>;

  /**
   * Whether this role has a holder that can sign in: an active account with a verified email
   * (identity design 5.5, R3 "can sign in"; HF5 (b): an admin invitation without an inviter is
   * refused once the Market has an active Platform Administrator). One read on the
   * `(market_id, role_id)` index with a filter on the account.
   */
  hasActiveHolder(market: MarketContext, roleId: Id<'Role'>): Promise<boolean>;

  /**
   * The holders of this role that can sign in, as account ids: active, with a verified email
   * (identity design 5.5, `LastHolderPolicy`; slice 8a-2). The read of {@link hasActiveHolder},
   * returning every id; run in the caller's serializable unit (HF8), so a concurrent change of
   * any holder it read makes one of the two units retry.
   *
   * **Platform roles only** (Mojtaba F2 on PR #187): a platform role has a handful of holders,
   * so the read is an index scan with few predicate locks. A role with thousands of holders
   * turns it into a full scan of `accounts` that a serializable unit locks whole; seller holders
   * go through memberships (data design 3.9).
   */
  activeHoldersOf(market: MarketContext, roleId: Id<'Role'>): Promise<Id<'Account'>[]>;

  /**
   * The holders of {@link activeHoldersOf} with the instant each counts from: the later of the
   * assignment of the role and the last time the account was enabled again (tax section PR 1.1).
   * Platform roles only.
   */
  activeHoldersSince(
    market: MarketContext,
    roleId: Id<'Role'>,
  ): Promise<readonly { readonly accountId: Id<'Account'>; readonly since: Temporal.Instant }[]>;

  /**
   * The instant this account counts from as an admin, as {@link activeHoldersSince} has it, whichever
   * platform role it holds; null when it holds none or cannot sign in.
   */
  activePlatformHolderSince(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<Temporal.Instant | null>;

  /**
   * How many holders of this role can sign in (the read of {@link activeHoldersOf}), counting at
   * most `limit`: a bounded count for the System requests impact (Hassan I1 on PR #1146), read in
   * a read-only unit.
   */
  countActiveHolders(market: MarketContext, roleId: Id<'Role'>, limit: number): Promise<number>;

  /**
   * The holders of this role in one seller that can sign in: accounts with an active membership
   * of `sellerId` and an assignment of `roleId`, active and with a verified email (identity design
   * 5.5, `LastHolderPolicy` for the Seller Owner role; slice 11). Read in the caller's
   * serializable unit (HF8). A seller has a handful of owners, so it is a small scan.
   */
  activeHoldersOfInSeller(
    market: MarketContext,
    roleId: Id<'Role'>,
    sellerId: Id<'Seller'>,
  ): Promise<Id<'Account'>[]>;

  /**
   * Stores a changed assignment (a new role, slice 8a-2) if its version is still the one read;
   * otherwise throws `StaleAggregateError` (platform persistence 10).
   */
  save(market: MarketContext, assignment: RoleAssignment): Promise<void>;

  /** Deletes an assignment with the version read (the unverified purge, an erasure); else stale. */
  remove(market: MarketContext, assignment: RoleAssignment): Promise<void>;
}

/** Nest tokens. */
export const SELLER_MEMBERSHIP_REPOSITORY = Symbol('SELLER_MEMBERSHIP_REPOSITORY');
export const ROLE_REPOSITORY = Symbol('ROLE_REPOSITORY');
export const ROLE_ASSIGNMENT_REPOSITORY = Symbol('ROLE_ASSIGNMENT_REPOSITORY');
