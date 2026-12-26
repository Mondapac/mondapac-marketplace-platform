import type {
  CallContext,
  Id,
  IdGenerator,
  MarketContext,
  Temporal,
} from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { Account } from '../../domain/account';
import { accountRoleAssigned, SellerAccessFounded, SellerMemberAdded } from '../../domain/audit';
import { RoleAssignment, scopeOfPopulation, type Role } from '../../domain/role';
import type { SellerAccess } from '../../domain/seller-access';
import { SellerMembership } from '../../domain/seller-membership';
import type { AccountRepository } from '../ports/account.repository';
import type { RoleSeed } from '../ports/role-seed';
import type { SellerAccessRepository } from '../ports/seller-access.repository';
import type {
  RoleAssignmentRepository,
  SellerMembershipRepository,
} from '../ports/seller-team.repository';
import type { TeamAccessRepository } from '../ports/team-access.repository';
import { foundTeamAccess } from './team-access';

export interface FoundSellerDependencies {
  readonly accounts: AccountRepository;
  readonly sellerAccess: SellerAccessRepository;
  readonly teamAccess: Pick<TeamAccessRepository, 'add'>;
  readonly seed: RoleSeed;
  readonly memberships: SellerMembershipRepository;
  readonly assignments: RoleAssignmentRepository;
  readonly ids: IdGenerator;
}

/**
 * Stores a self-registered seller with its owner, inside the caller's serializable unit: the
 * seller access and its data key, the owner's account, the membership and the founding assignment
 * of the seller scope's system role (identity design 5.5: the creation of the scope, not a grant).
 * Answers the account store's refusal, which the caller turns into an error so that all of it
 * rolls back. No event is appended and no audit row written here.
 */
export async function foundSelfRegisteredSeller(
  deps: FoundSellerDependencies,
  market: MarketContext,
  input: {
    readonly access: SellerAccess;
    readonly account: Account;
    readonly ownerRole: Role;
    readonly now: Temporal.Instant;
  },
): ReturnType<AccountRepository['add']> {
  const { access, account, ownerRole, now } = input;
  await deps.sellerAccess.add(market, access);
  await foundTeamAccess(deps, market, access.state.sellerId, now);
  const added = await deps.accounts.add(market, account);
  if (!added.ok) return added;
  await deps.memberships.add(
    market,
    SellerMembership.found({
      id: deps.ids.next<'SellerMembership'>(),
      marketId: market.marketId,
      accountId: account.state.id,
      sellerId: access.state.sellerId,
      now,
    }),
  );
  await deps.assignments.add(
    market,
    RoleAssignment.found({
      id: deps.ids.next<'RoleAssignment'>(),
      account: account.state,
      role: ownerRole,
      now,
    }),
  );
  return added;
}

/**
 * The three founding rows of identity design 5.5 (`platform-audit.md` 5, Q1): the seller access
 * founded, the Seller Owner's membership and the assignment of the seller's system role, each
 * naming `sellerId`, `accountId` and `boundSubjectId` (the account the proven mailbox and password
 * bind, W4a). The writer derives the `ANONYMOUS` actor from the context. Any refusal throws, so the
 * verification, the event and the session of the caller's unit roll back with it (fail closed).
 */
export async function recordSellerFounding(
  deps: { readonly audit: AuditWriter; readonly assignments: RoleAssignmentRepository },
  context: CallContext,
  seller: SellerAccess,
  accountId: Id<'Account'>,
): Promise<void> {
  const { audit, assignments } = deps;
  const assignment = await assignments.findByAccount(context.market, accountId);
  const scope = scopeOfPopulation('seller');
  if (assignment === null || scope === null) {
    throw new Error('recordSellerFounding: a self-registered owner has no founding assignment');
  }
  const { sellerId } = seller.state;
  const { roleId } = assignment.state;
  const named = { sellerId, accountId, boundSubjectId: accountId };
  await audit.record(
    context,
    SellerAccessFounded.entry(sellerId, {
      after: { ...named, state: seller.state.state, origin: seller.state.origin },
    }),
  );
  await audit.record(
    context,
    SellerMemberAdded.entry(sellerId, { after: { ...named, roleId, founding: true } }),
  );
  await audit.record(
    context,
    accountRoleAssigned(accountId, { ...named, roleId, scope, founding: true }),
  );
}
