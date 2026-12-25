import { timingSafeEqual } from 'node:crypto';
import { parseMarketId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import {
  InvitationAlreadyPendingError,
  type InvitationRepository,
  type PendingAdminInvitation,
  type PendingStaffInvitation,
} from '../../application/ports/invitation.repository';
import {
  ALL_INVITATION_KINDS,
  INVITATION_STATES,
  Invitation,
  type InvitationKind,
  type InvitationState,
  type InvitationStateCode,
} from '../../domain/invitation';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toOptionalDate = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const toOptionalInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

/** The partial unique indexes of data design 3.10 (M12): one answer, `already-pending`. */
const PENDING_KEYS: ReadonlySet<string> = new Set([
  'invitations_market_id_seller_id_email_pending_key',
  'invitations_market_id_email_pending_platform_key',
  'invitations_market_id_email_agent_pending_key',
  'invitations_market_id_seller_id_owner_pending_key',
  'invitations_market_id_email_seller_owner_pending_key',
]);

const SELECTED = {
  id: true,
  marketId: true,
  kind: true,
  email: true,
  emailNormalized: true,
  displayName: true,
  roleId: true,
  sellerId: true,
  invitedByAccountId: true,
  tokenHash: true,
  expiresAt: true,
  heldForApproval: true,
  state: true,
  decidedAt: true,
  acceptedAccountId: true,
  version: true,
  createdAt: true,
} as const;

interface SelectedRow {
  readonly id: string;
  readonly marketId: string;
  readonly kind: string;
  readonly email: string | null;
  readonly emailNormalized: string | null;
  readonly displayName: string | null;
  /** NULL only on an agent invitation (ADR-0045 decision 3). */
  readonly roleId: string | null;
  readonly sellerId: string | null;
  readonly invitedByAccountId: string | null;
  readonly tokenHash: Uint8Array | null;
  readonly expiresAt: Date | null;
  readonly heldForApproval: boolean;
  readonly state: string;
  readonly decidedAt: Date | null;
  readonly acceptedAccountId: string | null;
  readonly version: number;
  readonly createdAt: Date;
}

/**
 * {@link InvitationRepository} on `identity.invitations` (data design 3.10). Every statement goes
 * through `PrismaService.tx(market)` with `marketId` at the top level of `where` (P 4); single
 * statements, never nested (C10). The invited address is personal data and the token hash a
 * secret: neither is logged, and a unique violation is mapped to its domain error without any
 * driver detail (I15).
 */
export class PrismaInvitationRepository implements InvitationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async lockForAcceptance(market: MarketContext, id: Id<'Invitation'>): Promise<void> {
    await this.prisma.namedQuery(market, 'identity.lock-invitation', { invitationId: id });
  }

  async findById(market: MarketContext, id: Id<'Invitation'>): Promise<Invitation | null> {
    const row = await this.prisma.tx(market).identityInvitation.findFirst({
      where: { marketId: market.marketId, id, kind: { not: 'agent' } },
      select: SELECTED,
    });
    return row === null ? null : restore(row);
  }

  async findAgentInvitation(
    market: MarketContext,
    id: Id<'Invitation'>,
  ): Promise<Invitation | null> {
    const row = await this.prisma.tx(market).identityInvitation.findFirst({
      where: { marketId: market.marketId, id, kind: 'agent' },
      select: SELECTED,
    });
    return row === null ? null : restore(row);
  }

  findByTokenHash(market: MarketContext, tokenHash: Uint8Array): Promise<Invitation | null> {
    return this.findByHash(market, tokenHash, false);
  }

  findAgentInvitationByTokenHash(
    market: MarketContext,
    tokenHash: Uint8Array,
  ): Promise<Invitation | null> {
    return this.findByHash(market, tokenHash, true);
  }

  private async findByHash(
    market: MarketContext,
    tokenHash: Uint8Array,
    agent: boolean,
  ): Promise<Invitation | null> {
    const presented = Uint8Array.from(tokenHash);
    const row = await this.prisma.tx(market).identityInvitation.findFirst({
      where: {
        marketId: market.marketId,
        tokenHash: presented,
        kind: agent ? 'agent' : { not: 'agent' },
      },
      select: SELECTED,
    });
    if (
      row === null ||
      row.tokenHash === null ||
      row.tokenHash.length !== presented.length ||
      !timingSafeEqual(row.tokenHash, presented)
    ) {
      return null;
    }
    return restore(row);
  }

  async findPendingFor(
    market: MarketContext,
    sellerId: Id<'Seller'> | null,
    emailNormalized: string,
  ): Promise<Invitation | null> {
    // On the partial unique keys of data design 8.4 (pending, by scope and address). The
    // platform's key holds admin invitations only since the agents A1 migration.
    const row = await this.prisma.tx(market).identityInvitation.findFirst({
      where: {
        marketId: market.marketId,
        sellerId,
        emailNormalized,
        state: 'pending',
        kind: sellerId === null ? 'admin' : { in: ['seller-owner', 'staff'] },
      },
      select: SELECTED,
    });
    return row === null ? null : restore(row);
  }

  async findPendingAgentInvitationFor(
    market: MarketContext,
    emailNormalized: string,
  ): Promise<Invitation | null> {
    // The predicate of the partial unique key `invitations_market_id_email_agent_pending_key`.
    const row = await this.prisma.tx(market).identityInvitation.findFirst({
      where: { marketId: market.marketId, emailNormalized, state: 'pending', kind: 'agent' },
      select: SELECTED,
    });
    return row === null ? null : restore(row);
  }

  async findPendingOwnerInvitation(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<Invitation | null> {
    // The predicate of the partial unique key `invitations_market_id_seller_id_owner_pending_key`.
    const row = await this.prisma.tx(market).identityInvitation.findFirst({
      where: { marketId: market.marketId, sellerId, kind: 'seller-owner', state: 'pending' },
      select: SELECTED,
    });
    return row === null ? null : restore(row);
  }

  async findPendingOwnerInvitationByEmail(
    market: MarketContext,
    emailNormalized: string,
  ): Promise<Invitation | null> {
    // The predicate of the partial unique key `invitations_market_id_email_seller_owner_pending_key`.
    const row = await this.prisma.tx(market).identityInvitation.findFirst({
      where: { marketId: market.marketId, emailNormalized, kind: 'seller-owner', state: 'pending' },
      select: SELECTED,
    });
    return row === null ? null : restore(row);
  }

  async pendingAdminInvitations(
    market: MarketContext,
    after: Id<'Invitation'> | null,
    limit: number,
  ): Promise<PendingAdminInvitation[]> {
    // The predicate of the partial key `invitations_market_id_email_pending_platform_key`
    // (pending, platform scope), so the planner can use it; a Market holds few such rows. A
    // summary: never `token_hash` (Hassan L1 on PR #196).
    const rows = await this.prisma.tx(market).identityInvitation.findMany({
      where: {
        marketId: market.marketId,
        sellerId: null,
        state: 'pending',
        kind: 'admin',
        ...(after === null ? {} : { id: { gt: after } }),
      },
      select: {
        id: true,
        email: true,
        roleId: true,
        invitedByAccountId: true,
        expiresAt: true,
        heldForApproval: true,
        createdAt: true,
      },
      orderBy: { id: 'asc' },
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id as Id<'Invitation'>,
      state: 'pending',
      // `invitations_email_pending_check`: a pending invitation holds its address.
      email: row.email ?? '',
      roleId: row.roleId as Id<'Role'>,
      invitedByAccountId: row.invitedByAccountId as Id<'Account'> | null,
      expiresAt: toOptionalInstant(row.expiresAt),
      heldForApproval: row.heldForApproval,
      createdAt: toInstant(row.createdAt),
    }));
  }

  async pendingStaffInvitations(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    after: Id<'Invitation'> | null,
    limit: number,
  ): Promise<PendingStaffInvitation[]> {
    // The predicate of the partial key `invitations_market_id_seller_id_email_pending_key` with
    // the kind, and the seller index (`market_id`, `seller_id`). A summary: never `token_hash`.
    const rows = await this.prisma.tx(market).identityInvitation.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        state: 'pending',
        kind: 'staff',
        ...(after === null ? {} : { id: { gt: after } }),
      },
      select: {
        id: true,
        email: true,
        roleId: true,
        invitedByAccountId: true,
        expiresAt: true,
        heldForApproval: true,
        createdAt: true,
      },
      orderBy: { id: 'asc' },
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id as Id<'Invitation'>,
      state: 'pending',
      // `invitations_email_pending_check`: a pending invitation holds its address.
      email: row.email ?? '',
      roleId: row.roleId as Id<'Role'>,
      invitedByAccountId: row.invitedByAccountId as Id<'Account'> | null,
      expiresAt: toOptionalInstant(row.expiresAt),
      heldForApproval: row.heldForApproval,
      createdAt: toInstant(row.createdAt),
    }));
  }

  async countPendingStaff(market: MarketContext, sellerId: Id<'Seller'>): Promise<number> {
    return this.prisma.tx(market).identityInvitation.count({
      where: { marketId: market.marketId, sellerId, state: 'pending', kind: 'staff' },
    });
  }

  async add(market: MarketContext, invitation: Invitation): Promise<void> {
    const state = invitation.state;
    if (invitation.persistedVersion !== null) {
      throw new Error('add: the invitation is already stored');
    }
    try {
      await this.prisma.tx(market).identityInvitation.create({
        data: {
          id: state.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          kind: state.kind,
          roleId: state.roleId,
          sellerId: state.sellerId,
          invitedByAccountId: state.invitedByAccountId,
          createdAt: toDate(state.createdAt),
          ...columns(state),
        },
        select: { id: true },
      });
    } catch (error) {
      const constraint = this.prisma.violatedConstraint(error);
      if (constraint !== null && PENDING_KEYS.has(constraint)) {
        throw new InvitationAlreadyPendingError();
      }
      throw error;
    }
  }

  async save(market: MarketContext, invitation: Invitation): Promise<void> {
    const state = invitation.state;
    const expected = invitation.persistedVersion;
    if (expected === null) throw new Error('save: the invitation was never stored; use add');
    if (state.version === expected) return;
    const { count } = await this.prisma.tx(market).identityInvitation.updateMany({
      where: { marketId: market.marketId, id: state.id, version: expected },
      data: columns(state),
    });
    if (count !== 1) throw new StaleAggregateError('invitation', state.id);
  }

  async purge(
    market: MarketContext,
    now: Temporal.Instant,
    decidedBefore: Temporal.Instant,
    undispatchedCreatedBefore: Readonly<Partial<Record<InvitationKind, Temporal.Instant>>> = {},
  ): Promise<number> {
    // A never-dispatched invitation (no token, so no expiry) still holds its pending keys; it
    // goes once it is older than its kind's lifetime (Ali 2026-10-08; data design 9).
    const undispatched = ALL_INVITATION_KINDS.flatMap((kind) => {
      const before = undispatchedCreatedBefore[kind];
      return before === undefined
        ? []
        : [{ state: 'pending', kind, tokenHash: null, createdAt: { lt: toDate(before) } }];
    });
    const { count } = await this.prisma.tx(market).identityInvitation.deleteMany({
      where: {
        marketId: market.marketId,
        OR: [
          { state: 'pending', expiresAt: { lt: toDate(now) } },
          { state: 'revoked', decidedAt: { lt: toDate(decidedBefore) } },
          // An accepted admin invitation is kept (Hassan M1 on PR #1058): it is the only link from
          // an invitation's System request to the account it created, so a reject can still
          // disable that admin. It holds ids only (the address went with the acceptance), and
          // there is one per admin ever invited.
          {
            state: 'accepted',
            kind: { not: 'admin' },
            decidedAt: { lt: toDate(decidedBefore) },
          },
          ...undispatched,
        ],
      },
    });
    return count;
  }

  async removeAllOfSeller(market: MarketContext, sellerId: Id<'Seller'>): Promise<number> {
    // On the index (market_id, seller_id) of invitations (data design 3.10).
    const { count } = await this.prisma.tx(market).identityInvitation.deleteMany({
      where: { marketId: market.marketId, sellerId },
    });
    return count;
  }
}

/** The columns a save writes; kind, role, seller and inviter never change (3.4). */
function columns(state: InvitationState) {
  return {
    email: state.email?.typed ?? null,
    emailNormalized: state.email?.normalized ?? null,
    displayName: state.displayName,
    tokenHash: state.tokenHash === null ? null : Uint8Array.from(state.tokenHash),
    expiresAt: toOptionalDate(state.expiresAt),
    heldForApproval: state.heldForApproval,
    state: state.state,
    decidedAt: toOptionalDate(state.decidedAt),
    acceptedAccountId: state.acceptedAccountId,
    version: state.version,
  };
}

function restore(row: SelectedRow): Invitation {
  const marketId = parseMarketId(row.marketId);
  if (
    !marketId.ok ||
    !(ALL_INVITATION_KINDS as readonly string[]).includes(row.kind) ||
    !(INVITATION_STATES as readonly string[]).includes(row.state) ||
    (row.email === null) !== (row.emailNormalized === null) ||
    // Only an agent invitation has no role (the CHECK `invitations_role_id_check`).
    (row.kind === 'agent') !== (row.roleId === null)
  ) {
    throw new Error('identity.invitations: a stored invitation is malformed');
  }
  return Invitation.restore({
    id: row.id as Id<'Invitation'>,
    marketId: marketId.value,
    kind: row.kind as InvitationKind,
    email:
      row.email === null || row.emailNormalized === null
        ? null
        : { typed: row.email, normalized: row.emailNormalized },
    displayName: row.displayName,
    roleId: row.roleId as Id<'Role'> | null,
    sellerId: row.sellerId as Id<'Seller'> | null,
    invitedByAccountId: row.invitedByAccountId as Id<'Account'> | null,
    tokenHash: row.tokenHash === null ? null : Uint8Array.from(row.tokenHash),
    expiresAt: toOptionalInstant(row.expiresAt),
    heldForApproval: row.heldForApproval,
    state: row.state as InvitationStateCode,
    decidedAt: toOptionalInstant(row.decidedAt),
    acceptedAccountId: row.acceptedAccountId as Id<'Account'> | null,
    createdAt: toInstant(row.createdAt),
    version: row.version,
  });
}
