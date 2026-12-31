import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { TEAM_MEMBER_REMOVE } from '../../contracts/permissions';
import { SellerMemberSignedOutAudit } from '../../domain/audit';
import type { EffectiveKeyResolver } from '../access/effective-keys';
import type { AccountRepository } from '../ports/account.repository';
import type { RoleGrantReader } from '../ports/role-grant-reader';
import type { SellerAccessRepository } from '../ports/seller-access.repository';
import type {
  RoleAssignmentRepository,
  RoleRepository,
  SellerMembershipRepository,
} from '../ports/seller-team.repository';
import type { SessionRepository } from '../ports/session.repository';
import type { SignInChallengeRepository } from '../ports/sign-in-challenge.repository';
import { mayActOnAdmin } from '../accounts/admin-verdicts';
import type { GrantSubject } from '../roles/granting';
import { readActingSellerGrants, sellerSubjectOf } from '../sellers/seller-team';

const RULE_KEYS = [TEAM_MEMBER_REMOVE.key];

export interface SignOutTeamMemberInput {
  readonly accountId: Id<'Account'>;
}

export interface SignOutTeamMemberOutput {
  readonly code: 'member.signed-out';
  readonly accountId: Id<'Account'>;
  /** Sessions ended; 0 when the member was signed in nowhere. */
  readonly revokedSessions: number;
}

export type SignOutTeamMemberFailure =
  /** No active member of the actor's seller with this id (another seller's too): "not found". */
  | { readonly code: 'account.unknown' }
  | { readonly code: 'member.self' }
  | { readonly code: 'member.outranks-actor' }
  | { readonly code: 'access.denied' };

export interface SignOutTeamMemberDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly roles: RoleRepository;
  readonly memberships: SellerMembershipRepository;
  readonly sellerAccess: SellerAccessRepository;
  readonly assignments: RoleAssignmentRepository;
  readonly grants: RoleGrantReader;
  readonly effectiveKeys: EffectiveKeyResolver;
  readonly sessions: SessionRepository;
  readonly challenges: SignInChallengeRepository;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

/**
 * Signs a member of the seller's team out of every device (panel sound, phase 3): the way to end
 * the sign-in of the shop's Counter screen tablet, which may last 30 days, without removing the
 * member. Rule `permissions [identity.team-member.remove]`, the key that already ends the same
 * sessions by removing the member; denied while the seller is not approved. No two-step code: it
 * only takes access away, and a lost tablet must be cut off at once.
 *
 * In one serializable unit, as `RemoveTeamMember` does it: the account's credential lock first,
 * so a sign-in racing it either commits its session first, and it is ended here, or starts after;
 * the actor and the target are read again (a member of the actor's own seller only, else
 * `account.unknown`; never oneself; never a member who holds a permission the actor lacks); every
 * session is revoked (`owner-signed-out`) and every open sign-in voided. Always audited, ids only.
 * The member stays on the team and may sign in again.
 */
export class SignOutTeamMember extends UseCase<
  SignOutTeamMemberInput,
  SignOutTeamMemberOutput,
  SignOutTeamMemberFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.sign-out-team-member',
    rule: { kind: 'permissions', allOf: [TEAM_MEMBER_REMOVE.key] },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('SignOutTeamMember');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SignOutTeamMemberDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SignOutTeamMemberInput,
  ): Promise<Result<SignOutTeamMemberOutput, SignOutTeamMemberFailure>> {
    const { market } = context;
    const self = sellerSubjectOf(context);
    if (self === null || self.sellerId === null) return err({ code: 'access.denied' });
    const sellerId = self.sellerId;
    const { accountId } = input;
    const result = await this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<SignOutTeamMemberOutput, SignOutTeamMemberFailure>> => {
        if (!(await this.deps.accounts.lockCredential(market, accountId))) {
          return err({ code: 'account.unknown' });
        }
        const subject: GrantSubject = { accountId, population: 'seller', sellerId };
        const reading = await readActingSellerGrants(this.deps, market, self, [subject], RULE_KEYS);
        if (reading === null) return err({ code: 'access.denied' });
        const membership = await this.deps.memberships.findActiveByAccount(market, accountId);
        if (membership === null || membership.state.sellerId !== sellerId) {
          return err({ code: 'account.unknown' });
        }
        const assignment = await this.deps.assignments.findByAccount(market, accountId);
        const systemRole = await this.deps.roles.findSystemRole(market, 'seller');
        const verdict = mayActOnAdmin(
          reading.actor,
          reading.targets.get(accountId)!,
          assignment?.state.roleId ?? null,
          systemRole?.state.id ?? null,
        );
        if (!verdict.ok) return err(verdict.error);
        const revokedSessions = await this.deps.sessions.revokeAllOf(
          context,
          accountId,
          'owner-signed-out',
          this.deps.clock.now(),
          null,
        );
        await this.deps.challenges.voidAllOf(market, accountId);
        await this.deps.audit.record(
          context,
          SellerMemberSignedOutAudit.entry(accountId, { after: { sellerId } }),
        );
        return ok({ code: 'member.signed-out', accountId, revokedSessions });
      },
      { isolation: 'serializable' },
    );
    this.#logger.log({
      msg: 'identity.sign-out-team-member',
      outcome: result.ok ? result.value.code : result.error.code,
      accountId,
      ...(result.ok ? { revokedSessions: result.value.revokedSessions } : {}),
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
