import type { FactoryProvider } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { PrismaService } from '../../../../platform/persistence/prisma.service';
import {
  SELLER_ACCOUNT_READER,
  type OpenSellerOwnerInvitation,
  type OwnedSellerQuery,
  type OwnerlessSeller,
  type SellerAccessStateRecord,
  type SellerAccountReader,
  type SellerActivityRecord,
  type SellerAccountRecord,
  type ReapplyFilter,
  type SellerStateCounts,
} from '../../application/ports/seller-account-reader';
import type { SellerAccessStateCode, SellerOrigin } from '../../domain/seller-access';

const STATES_NOT_REJECTED: readonly SellerAccessStateRecord['state'][] = [
  'pending',
  'approved',
  'suspended',
];

const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * The membership filter of the Seller Owner (the rule of `readSellerPeople`): active, of an
 * account of the seller population whose one assignment is the system role of the seller
 * scope; with `verified`, an account whose email is confirmed. `market_id` in every level.
 */
function ownerMembership(market: MarketContext, verified: boolean) {
  const marketId = market.marketId;
  return {
    marketId,
    state: 'active',
    account: {
      marketId,
      population: 'seller',
      ...(verified ? { emailVerifiedAt: { not: null } } : {}),
      roleAssignments: {
        some: { marketId, role: { marketId, scope: 'seller', kind: 'system' } },
      },
    },
  };
}

/** The seller columns of a record; the owner is read separately (Mojtaba R1 on PR #222). */
const SELLER_COLUMNS = {
  sellerId: true,
  origin: true,
  state: true,
  stateChangedAt: true,
  reapplyCount: true,
  extraReapply: true,
} as const;

interface SellerRow {
  readonly sellerId: string;
  readonly origin: string;
  readonly state: string;
  readonly stateChangedAt: Date;
  readonly reapplyCount: number;
  readonly extraReapply: boolean;
}

interface OwnerRow {
  readonly id: string;
  readonly email: string;
  readonly displayName: string | null;
  readonly emailVerifiedAt: Date | null;
}

/** No re-application left, as `SellerAccess.reapplyLimitReached` (R-7). */
const atLimit = (limit: number) => ({ reapplyCount: { gte: limit }, extraReapply: false });

function recordOf(row: SellerRow, owner: OwnerRow | undefined): SellerAccountRecord {
  return {
    sellerId: row.sellerId as Id<'Seller'>,
    // The CHECKs of `seller_access` hold the codes (data design 3.9).
    origin: row.origin as SellerOrigin,
    state: row.state as SellerAccessStateCode,
    stateChangedAt: toInstant(row.stateChangedAt),
    reapplyCount: row.reapplyCount,
    extraReapply: row.extraReapply,
    owner:
      owner === undefined
        ? null
        : {
            accountId: owner.id as Id<'Account'>,
            email: owner.email,
            displayName: owner.displayName,
            emailVerified: owner.emailVerifiedAt !== null,
          },
  };
}

/**
 * {@link SellerAccountReader} on `identity`'s own tables (data design 3.3, 3.9, 3.10; slice 9b):
 * every statement through `PrismaService.tx(market)` with `marketId` at the top level of
 * `where` and in each relation filter. No table of `sellers` is read. The indexes are those
 * Mojtaba named for 9b, so no new one: by state `seller_access_market_id_state_state_changed_at_idx`;
 * the exact email `accounts_market_id_population_email_normalized_key`, then
 * `seller_memberships_market_id_account_id_idx`; the owners of a page or of the summaries
 * `seller_memberships_market_id_seller_id_state_idx` and the `accounts` key `(market_id, id)`.
 * Selects the address and the name, never a credential or a token hash. Each read is a fixed
 * number of flat statements, whatever the page size.
 */
export class PrismaSellerAccountReader implements SellerAccountReader {
  constructor(private readonly prisma: PrismaService) {}

  async ownedSellers(
    market: MarketContext,
    query: OwnedSellerQuery,
  ): Promise<SellerAccountRecord[]> {
    if (query.sellerIds !== null && query.sellerIds.length === 0) return [];
    const rows = await this.prisma.tx(market).identitySellerAccess.findMany({
      where: {
        marketId: market.marketId,
        registeredAt: { not: null },
        erasedAt: null,
        ...(query.state === null ? {} : { state: query.state }),
        sellerId: {
          ...(query.after === null ? {} : { gt: query.after }),
          ...(query.sellerIds === null ? {} : { in: [...query.sellerIds] }),
        },
        memberships: {
          some: {
            ...ownerMembership(market, true),
            ...(query.ownerAccountId === null ? {} : { accountId: query.ownerAccountId }),
          },
        },
      },
      select: SELLER_COLUMNS,
      orderBy: { sellerId: 'asc' },
      take: query.limit,
    });
    return this.withOwners(market, rows, true);
  }

  async summariesOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<SellerAccountRecord[]> {
    if (sellerIds.length === 0) return [];
    const rows = await this.prisma.tx(market).identitySellerAccess.findMany({
      where: {
        marketId: market.marketId,
        registeredAt: { not: null },
        erasedAt: null,
        sellerId: { in: [...sellerIds] },
      },
      select: SELLER_COLUMNS,
    });
    return this.withOwners(market, rows, false);
  }

  /**
   * The owners of a page or of the summaries, in two flat statements with the Market as a
   * scalar (Mojtaba R1 on PR #222): the owner memberships by `seller_id = ANY` (the index
   * `seller_memberships_market_id_seller_id_state_idx`), then their accounts by `id = ANY`
   * (the `accounts` key). A nested relation select would repeat the Market in an `IN` list per
   * parent, which PostgreSQL may price into a sequential scan. One owner per seller in Phase 2;
   * a second would be a broken store, and the lowest account id is answered, deterministically.
   */
  private async withOwners(
    market: MarketContext,
    rows: readonly SellerRow[],
    verified: boolean,
  ): Promise<SellerAccountRecord[]> {
    if (rows.length === 0) return [];
    const memberships = await this.prisma.tx(market).identitySellerMembership.findMany({
      where: {
        ...ownerMembership(market, verified),
        sellerId: { in: rows.map((row) => row.sellerId) },
      },
      select: { sellerId: true, accountId: true },
    });
    const ownerOf = new Map<string, string>();
    for (const { sellerId, accountId } of memberships) {
      const known = ownerOf.get(sellerId);
      if (known === undefined || accountId < known) ownerOf.set(sellerId, accountId);
    }
    const accounts =
      ownerOf.size === 0
        ? []
        : await this.prisma.tx(market).identityAccount.findMany({
            where: { marketId: market.marketId, id: { in: [...new Set(ownerOf.values())] } },
            select: { id: true, email: true, displayName: true, emailVerifiedAt: true },
          });
    const byId = new Map(accounts.map((account) => [account.id, account]));
    return rows.map((row) => {
      const accountId = ownerOf.get(row.sellerId);
      return recordOf(row, accountId === undefined ? undefined : byId.get(accountId));
    });
  }

  async sellerIdsInState(
    market: MarketContext,
    query: {
      readonly state: SellerAccessStateCode;
      readonly before: Id<'Seller'> | null;
      readonly limit: number;
      readonly reapply: ReapplyFilter | null;
    },
  ): Promise<Id<'Seller'>[]> {
    // `seller_access_market_id_state_state_changed_at_idx` narrows by Market and state.
    const rows = await this.prisma.tx(market).identitySellerAccess.findMany({
      where: {
        marketId: market.marketId,
        registeredAt: { not: null },
        erasedAt: null,
        state: query.state,
        ...(query.reapply === null
          ? {}
          : query.reapply.reapplyLimitReached
            ? atLimit(query.reapply.limit)
            : { NOT: atLimit(query.reapply.limit) }),
        ...(query.before === null ? {} : { sellerId: { lt: query.before } }),
      },
      select: { sellerId: true },
      orderBy: { sellerId: 'desc' },
      take: query.limit,
    });
    return rows.map((row) => row.sellerId as Id<'Seller'>);
  }

  async stateCounts(market: MarketContext): Promise<SellerStateCounts> {
    const groups = await this.prisma.tx(market).identitySellerAccess.groupBy({
      by: ['state'],
      where: { marketId: market.marketId, registeredAt: { not: null }, erasedAt: null },
      _count: { _all: true },
    });
    const counts = { pending: 0, approved: 0, rejected: 0, suspended: 0 };
    for (const group of groups) {
      // The CHECK of `seller_access` holds the four codes (data design 3.9).
      counts[group.state as SellerAccessStateCode] = group._count._all;
    }
    return counts;
  }

  async statesNotRejected(market: MarketContext): Promise<SellerAccessStateRecord[]> {
    const rows = await this.prisma.tx(market).identitySellerAccess.findMany({
      where: {
        marketId: market.marketId,
        registeredAt: { not: null },
        erasedAt: null,
        state: { in: [...STATES_NOT_REJECTED] },
      },
      select: { sellerId: true, state: true, stateChangedAt: true },
    });
    return rows.map((row) => ({
      sellerId: row.sellerId as Id<'Seller'>,
      state: row.state as SellerAccessStateRecord['state'],
      stateChangedAt: toInstant(row.stateChangedAt),
    }));
  }

  async lastActivityOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<SellerActivityRecord[]> {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    const inBatch = { in: [...sellerIds] };
    const rows = await tx.identitySellerAccess.findMany({
      where: { marketId, sellerId: inBatch, registeredAt: { not: null }, erasedAt: null },
      select: { sellerId: true, state: true, stateChangedAt: true },
    });
    const members = await tx.identitySellerMembership.groupBy({
      by: ['sellerId'],
      where: { marketId, sellerId: inBatch },
      _max: { createdAt: true },
    });
    const invitations = await tx.identityInvitation.groupBy({
      by: ['sellerId'],
      where: { marketId, sellerId: inBatch },
      _max: { createdAt: true },
    });
    const allowances = await tx.identityReapplyAllowance.groupBy({
      by: ['sellerId'],
      where: { marketId, sellerId: inBatch },
      _max: { allowedAt: true },
    });
    const newest = new Map<string, number>();
    for (const [sellerId, at] of [
      ...[...members, ...invitations].map((row) => [row.sellerId, row._max.createdAt] as const),
      ...allowances.map((row) => [row.sellerId, row._max.allowedAt] as const),
    ]) {
      if (sellerId === null || at === null) continue;
      newest.set(sellerId, Math.max(newest.get(sellerId) ?? 0, at.getTime()));
    }
    return rows.map((row) => ({
      sellerId: row.sellerId as Id<'Seller'>,
      state: row.state as SellerAccessStateCode,
      lastActivityAt: Temporal.Instant.fromEpochMilliseconds(
        Math.max(row.stateChangedAt.getTime(), newest.get(row.sellerId) ?? 0),
      ),
    }));
  }

  async rejectedAtLimit(market: MarketContext, limit: number): Promise<number> {
    return this.prisma.tx(market).identitySellerAccess.count({
      where: {
        marketId: market.marketId,
        registeredAt: { not: null },
        erasedAt: null,
        state: 'rejected',
        ...atLimit(limit),
      },
    });
  }

  async sellersOfAddress(
    market: MarketContext,
    emailNormalized: string,
  ): Promise<{ readonly accountId: Id<'Account'>; readonly sellerIds: Id<'Seller'>[] } | null> {
    // Equality on the three columns of the unique key, as `findByEmail`.
    const account = await this.prisma.tx(market).identityAccount.findFirst({
      where: { marketId: market.marketId, population: 'seller', emailNormalized },
      select: { id: true },
    });
    if (account === null) return null;
    const memberships = await this.prisma.tx(market).identitySellerMembership.findMany({
      where: { marketId: market.marketId, accountId: account.id, state: 'active' },
      select: { sellerId: true },
      orderBy: { sellerId: 'asc' },
    });
    return {
      accountId: account.id as Id<'Account'>,
      sellerIds: memberships.map((row) => row.sellerId as Id<'Seller'>),
    };
  }

  async ownerlessSellers(
    market: MarketContext,
    query: { readonly after: Id<'Seller'> | null; readonly limit: number },
  ): Promise<OwnerlessSeller[]> {
    const marketId = market.marketId;
    // One flat statement; `marketId` at the top level and inside both relation filters.
    const rows = await this.prisma.tx(market).identitySellerAccess.findMany({
      where: {
        marketId,
        registeredAt: { not: null },
        erasedAt: null,
        origin: 'invitation',
        ...(query.after === null ? {} : { sellerId: { gt: query.after } }),
        memberships: { none: { marketId } },
        invitations: { none: { marketId, kind: 'seller-owner', state: 'pending' } },
      },
      select: { sellerId: true, state: true, stateChangedAt: true, createdAt: true },
      orderBy: { sellerId: 'asc' },
      take: query.limit,
    });
    return rows.map((row) => ({
      sellerId: row.sellerId as Id<'Seller'>,
      state: row.state as SellerAccessStateCode,
      stateChangedAt: toInstant(row.stateChangedAt),
      createdAt: toInstant(row.createdAt),
    }));
  }

  async openOwnerInvitations(
    market: MarketContext,
    query: {
      readonly emailNormalized: string | null;
      readonly after: Id<'Invitation'> | null;
      readonly limit: number;
    },
  ): Promise<OpenSellerOwnerInvitation[]> {
    const rows = await this.prisma.tx(market).identityInvitation.findMany({
      where: {
        marketId: market.marketId,
        kind: 'seller-owner',
        state: 'pending',
        sellerId: { not: null },
        ...(query.emailNormalized === null ? {} : { emailNormalized: query.emailNormalized }),
        ...(query.after === null ? {} : { id: { gt: query.after } }),
      },
      select: {
        id: true,
        sellerId: true,
        email: true,
        displayName: true,
        invitedByAccountId: true,
        expiresAt: true,
        createdAt: true,
      },
      orderBy: { id: 'asc' },
      take: query.limit,
    });
    return rows.map((row) => ({
      id: row.id as Id<'Invitation'>,
      sellerId: row.sellerId as Id<'Seller'>,
      state: 'pending' as const,
      // A pending invitation keeps its address (the CHECK of data design 3.10).
      email: row.email ?? '',
      displayName: row.displayName,
      invitedByAccountId: row.invitedByAccountId as Id<'Account'> | null,
      expiresAt: row.expiresAt === null ? null : toInstant(row.expiresAt),
      createdAt: toInstant(row.createdAt),
    }));
  }
}

/** Binds {@link SELLER_ACCOUNT_READER} (only `infrastructure/` may reach `PrismaService`). */
export const sellerAccountReaderProvider: FactoryProvider<SellerAccountReader> = {
  provide: SELLER_ACCOUNT_READER,
  inject: [PrismaService],
  useFactory: (prisma: PrismaService) => new PrismaSellerAccountReader(prisma),
};
